// Menus, dialogs, confirmations and toasts.
import { clear, h, icon } from './dom';

export interface MenuItem {
  label?: string;
  icon?: string;
  hint?: string;
  checked?: boolean;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  /** A menu inside this one. */
  sub?: () => MenuItem[];
  /** Other words for it, for the command search. */
  words?: string;
  action?: () => void;
}

let openMenuEl: HTMLElement | null = null;

// A click on the button of an open menu closes it. The press closes it as any press outside does; without
// this, the click that follows would open it again.
let closedBy: { anchor: Node; at: number } | null = null;

/** Notes that a press on `anchor` has just closed what it opened. */
export function closedByPress(anchor: unknown, e: Event) {
  if (anchor instanceof Node && anchor.contains(e.target as Node)) closedBy = { anchor, at: performance.now() };
}

/** True when this click only closed the menu of this button (asked once, by whatever is about to open it). */
export function onlyCloses(anchor: unknown): boolean {
  const was = closedBy;
  closedBy = null;
  return !!was && was.anchor === anchor && performance.now() - was.at < 800;
}

export function closeMenu() {
  openMenuEl?.remove();
  openMenuEl = null;
}

export function showMenu(anchor: HTMLElement | { x: number; y: number }, items: MenuItem[]) {
  if (onlyCloses(anchor)) return;
  closeMenu();
  const menu = h('div', { class: 'menu', role: 'menu' });
  for (const it of items) {
    if (it.separator) {
      menu.append(h('div', { class: 'sep' }));
      continue;
    }
    const b = h(
      'button',
      {
        class: 'item' + (it.danger ? ' danger' : ''),
        role: it.checked === undefined ? 'menuitem' : 'menuitemradio',
        'aria-checked': it.checked === undefined ? undefined : String(it.checked),
        disabled: it.disabled,
        type: 'button',
        onclick: () => {
          closeMenu();
          if (it.sub) showMenu(anchor, it.sub());
          else it.action?.();
        },
      },
      h('span', { class: 'mi' }, it.checked ? '✓' : it.icon ? icon(it.icon, 15) : ''),
      h('span', { class: 'ml' }, it.label ?? ''),
      it.hint || it.sub ? h('span', { class: 'mh' }, it.hint ?? '›') : null,
    );
    menu.append(b);
  }
  document.body.append(menu);
  const r = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, bottom: anchor.y, top: anchor.y };
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let x = anchor instanceof HTMLElement && r.right - mw > 4 ? r.right - mw : r.left;
  let y = r.bottom + 4;
  if (y + mh > innerHeight - 4) y = Math.max(4, r.top - mh - 4);
  // A long menu that fits neither below nor above: keep it inside the window (it scrolls).
  if (y + mh > innerHeight - 4) y = Math.max(4, innerHeight - 4 - mh);
  x = Math.min(Math.max(4, x), innerWidth - mw - 4);
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
  openMenuEl = menu;
  (menu.querySelector('button:not([disabled])') as HTMLElement | null)?.focus();
  setTimeout(() => {
    const off = (e: Event) => {
      // This menu already closed (an item was chosen, maybe opening a submenu): just stop listening.
      // Closing here would close the submenu under the pointer.
      if (openMenuEl !== menu) {
        document.removeEventListener('pointerdown', off, true);
        return;
      }
      if (!menu.contains(e.target as Node)) {
        closedByPress(anchor, e);
        closeMenu();
        document.removeEventListener('pointerdown', off, true);
      }
    };
    document.addEventListener('pointerdown', off, true);
  });
  menu.addEventListener('keydown', e => {
    const btns = [...menu.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') closeMenu();
    else if (e.key === 'ArrowDown') btns[(i + 1) % btns.length]?.focus();
    else if (e.key === 'ArrowUp') btns[(i - 1 + btns.length) % btns.length]?.focus();
    else return;
    e.preventDefault();
  });
}

/** Opens a modal dialog. Resolves with the action id, or null when closed. */
export function showDialog(opts: {
  title: string;
  body: Node;
  actions: { id: string; label: string; primary?: boolean; danger?: boolean }[];
  wide?: boolean;
  onAction?: (id: string) => boolean | Promise<boolean>; // return false to keep the dialog open
}): Promise<string | null> {
  return new Promise(resolve => {
    const dlg = h('dialog', { class: 'dialog' + (opts.wide ? ' wide' : '') });
    const close = (v: string | null) => {
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    const footer = h('footer', {});
    for (const a of opts.actions) {
      footer.append(
        h('button', {
          type: 'button',
          class: 'btn' + (a.primary ? ' primary' : '') + (a.danger ? ' danger' : ''),
          onclick: async () => {
            if (opts.onAction && (await opts.onAction(a.id)) === false) return;
            close(a.id);
          },
        }, a.label),
      );
    }
    dlg.append(
      h('header', {}, h('h2', {}, opts.title), h('button', { class: 'icon', type: 'button', title: 'Close', onclick: () => close(null) }, icon('close'))),
      h('div', { class: 'dbody' }, opts.body),
      footer,
    );
    dlg.addEventListener('cancel', e => {
      e.preventDefault();
      close(null);
    });
    dlg.addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (footer.querySelector('.primary') as HTMLButtonElement | null)?.click();
    });
    document.body.append(dlg);
    dlg.showModal();
    // Enter answers with the main button (the browser would start on the Close button). A question about
    // deleting starts on Cancel.
    const first = dlg.querySelector('[autofocus]') || dlg.querySelector('.dbody')!.querySelector('input[type="text"], input[type="password"], input:not([type]), textarea')
      || footer.querySelector('.btn.primary:not(.danger)') || footer.querySelector('.btn:not(.danger)');
    (first as HTMLElement | null)?.focus();
  });
}

export async function confirmDialog(title: string, message: string, okLabel = 'Delete', danger = true): Promise<boolean> {
  const r = await showDialog({
    title,
    body: h('p', { class: 'msg' }, message),
    actions: [
      { id: 'cancel', label: 'Cancel' },
      { id: 'ok', label: okLabel, primary: !danger, danger },
    ],
  });
  return r === 'ok';
}

export async function promptDialog(title: string, label: string, value: string, okLabel = 'Save'): Promise<string | null> {
  const input = h('input', { type: 'text', value, autofocus: true, class: 'field' });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') (input.closest('dialog')!.querySelector('.primary') as HTMLButtonElement).click();
  });
  const r = await showDialog({
    title,
    body: h('label', { class: 'stack' }, h('span', {}, label), input),
    actions: [
      { id: 'cancel', label: 'Cancel' },
      { id: 'ok', label: okLabel, primary: true },
    ],
  });
  return r === 'ok' ? input.value : null;
}

let toastTimer: number | undefined;
export function toast(message: string, ms = 2600, action?: { label: string; run: () => void }) {
  let el = document.getElementById('toast');
  if (!el) {
    el = h('div', { id: 'toast', role: 'status' });
    document.body.append(el);
  }
  clear(el);
  el.append(h('span', {}, message));
  if (action) el.append(h('button', { type: 'button', class: 'link', onclick: () => { action.run(); el!.classList.remove('show'); } }, action.label));
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el!.classList.remove('show'), ms) as unknown as number;
}
