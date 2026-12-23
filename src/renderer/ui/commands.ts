// Search for a command: every menu item, tool and switch in one list, found by typing (Ctrl+Shift+P, and
// Ctrl+P in notes as in Obsidian). Built from the menus themselves, so a new menu item is in it by itself.
import { clear, h, icon } from './dom';
import { showDialog, type MenuItem } from './overlay';

export interface Command {
  label: string;
  /** The menu it is in ("Pages"), or ''. */
  path: string;
  icon?: string;
  hint?: string;
  checked?: boolean;
  /** Other words for it, that people from other apps would type. */
  words?: string;
  run: () => void;
}

/** The items of a menu and of the menus inside it. What can't be used now is left out. */
export function commandsIn(items: MenuItem[], path = ''): Command[] {
  return items.flatMap(it => {
    if (it.separator || it.disabled || !it.label) return [];
    const label = it.label.replace(/…$/, '');
    if (it.sub) return commandsIn(it.sub(), path ? `${path} › ${label}` : label);
    return it.action ? [{ label, path, icon: it.icon, hint: it.hint === '›' ? undefined : it.hint, checked: it.checked, words: it.words, run: it.action }] : [];
  });
}

const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f’']/g, '');

/** How well a command fits what was typed: smaller is better, -1 when it doesn't. */
export function rank(c: Command, query: string): number {
  const label = plain(c.label), all = `${label} ${plain(c.path)} ${plain(c.words ?? '')}`, words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.every(w => all.includes(w))) return -1;
  const starts = words.filter(w => label.startsWith(w) || label.includes(' ' + w)).length, inside = words.filter(w => label.includes(w)).length;
  return (label.startsWith(plain(query).trim()) ? 0 : 10) + (words.length - starts) * 3 + (words.length - inside) * 5 + label.length / 100;
}

const KEY = 'ink.commands';
const recent = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } };
const idOf = (c: Command) => `${c.path}/${c.label}`;

/** Shows the search. The command runs after the window has closed, so it can open one of its own. */
export async function searchCommands(list: Command[]): Promise<void> {
  const input = h('input', { type: 'text', class: 'field qs-in', placeholder: 'What do you want to do?', spellcheck: false, autofocus: true, 'aria-label': 'Search commands' });
  const box = h('div', { class: 'qs-list', role: 'listbox' });
  const used = recent();
  let rows: Command[] = [], sel = 0, chosen: Command | null = null, close: () => void = () => {};
  const pick = (i: number) => { chosen = rows[i] ?? null; if (chosen) close(); };
  const mark = () => {
    [...box.children].forEach((el, i) => el.classList.toggle('on', i === sel));
    (box.children[sel] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
  };
  const render = () => {
    const q = input.value.trim();
    rows = q
      ? list.map(c => ({ c, s: rank(c, q) })).filter(x => x.s >= 0).sort((a, b) => a.s - b.s).map(x => x.c).slice(0, 60)
      // Nothing typed yet: what was used last, then the rest as in the menus.
      : [...list].sort((a, b) => (used.indexOf(idOf(a)) + 1 || 99) - (used.indexOf(idOf(b)) + 1 || 99));
    sel = 0;
    clear(box);
    rows.forEach((c, i) => {
      const row = h('div', { class: 'qs-row cmd', role: 'option' },
        h('span', { class: 'cmd-ic' }, c.checked ? '✓' : c.icon ? icon(c.icon, 15) : ''),
        h('span', { class: 'cmd-t' }, c.label, c.path ? h('span', { class: 'dim' }, c.path) : null),
        c.hint ? h('kbd', {}, c.hint) : null);
      row.addEventListener('mousedown', e => { e.preventDefault(); pick(i); });
      box.append(row);
    });
    if (!rows.length) box.append(h('p', { class: 'qs-none' }, 'No command has these words.'));
    mark();
  };
  input.addEventListener('input', render);
  input.addEventListener('keydown', e => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (step) { sel = Math.max(0, Math.min(rows.length - 1, sel + step)); mark(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(sel); }
  });
  const shown = showDialog({ title: 'Search commands', body: h('div', { class: 'qs' }, input, box), actions: [] });
  const dlg = input.closest('dialog') as HTMLDialogElement;
  dlg.classList.add('qs-dialog');
  close = () => (dlg.querySelector('header button.icon') as HTMLButtonElement | null)?.click();
  render();
  requestAnimationFrame(() => input.focus());
  await shown;
  const c = chosen as Command | null;
  if (!c) return;
  localStorage.setItem(KEY, JSON.stringify([idOf(c), ...used.filter(x => x !== idOf(c))].slice(0, 8)));
  c.run();
}
