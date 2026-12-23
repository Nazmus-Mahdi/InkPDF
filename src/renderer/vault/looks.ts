// Icons and colours for folders and notes in the file list, picked from a small box. They are kept in
// one hidden file in the notes folder (.ink-pdf.json), so they travel with the folder. Obsidian
// doesn't read that file: there the names look as usual.
import { h, icon } from '../ui/dom';
import { TEXT_COLORS } from './format';

export interface Look { icon?: string; color?: string }
export type Looks = Record<string, Look>;

/** Icon names as in ui/dom.ts, with the words shown on hover. */
export const LOOK_ICONS: [string, string][] = [
  ['folder', 'Folder'], ['file', 'Page'], ['notebook', 'Notebook'], ['book', 'Book'], ['study', 'Study'], ['lab', 'Lab'],
  ['microscope', 'Research'], ['calculator', 'Calculation'], ['graph', 'Chart'], ['equation', 'Maths'], ['map', 'Map'], ['globe', 'World'],
  ['waves', 'Water'], ['rain', 'Rain'], ['mountain', 'Land'], ['leaf', 'Nature'], ['building', 'Building'], ['wrench', 'Tools'],
  ['code', 'Code'], ['database', 'Data'], ['idea', 'Idea'], ['target', 'Goal'], ['fmtTasks', 'To do'], ['calendar', 'Calendar'],
  ['star', 'Star'], ['heart', 'Heart'], ['flag', 'Flag'], ['people', 'People'], ['work', 'Work'], ['home', 'Home'],
  ['camera', 'Photos'], ['archive', 'Archive'], ['pen', 'Writing'], ['comment', 'Talk'], ['bookmark', 'Bookmark'], ['lock', 'Private'],
];
const NAMES = new Set(LOOK_ICONS.map(i => i[0]));

/** Keeps only icons and colours this app knows (the file can be edited by hand or by another version). */
export function cleanLooks(v: unknown): Looks {
  const out: Looks = {};
  const items = v && typeof v === 'object' ? (v as { looks?: unknown }).looks : null;
  if (!items || typeof items !== 'object') return out;
  for (const [rel, l] of Object.entries(items as Record<string, Look>)) {
    const look: Look = {};
    if (typeof l?.icon === 'string' && NAMES.has(l.icon)) look.icon = l.icon;
    if (typeof l?.color === 'string' && /^#[0-9a-f]{6}$/i.test(l.color)) look.color = l.color;
    if (look.icon || look.color) out[rel] = look;
  }
  return out;
}

/** After a rename or move: the look goes along, for a folder's contents too. */
export function moveLooks(looks: Looks, from: string, to: string): Looks {
  return Object.fromEntries(Object.entries(looks).map(([rel, l]) => [rel === from || rel.startsWith(from + '/') ? to + rel.slice(from.length) : rel, l]));
}

/** After a delete. */
export function dropLooks(looks: Looks, gone: string): Looks {
  return Object.fromEntries(Object.entries(looks).filter(([rel]) => rel !== gone && !rel.startsWith(gone + '/')));
}

/** The box with icons and colours. Each click shows at once in the list; the box stays open. */
export function lookPicker(at: { x: number; y: number }, name: string, now: Look, base: string, set: (l: Look) => void) {
  let cur = { ...now };
  const icons = LOOK_ICONS.map(([n, label]) => h('button', { type: 'button', class: 'nb', title: label, 'aria-label': label, onclick: () => apply({ ...cur, icon: cur.icon === n ? undefined : n }) }, icon(n, 17)));
  const colors = TEXT_COLORS.map(([label, c]) => h('button', { type: 'button', class: 'nf-swatch', title: label, 'aria-label': label, style: { '--c': c }, onclick: () => apply({ ...cur, color: cur.color === c ? undefined : c }) }));
  const preview = h('span', { class: 'lk-now' });
  const pop = h('div', { class: 'nf-pop lk-pop', role: 'dialog', 'aria-label': `Icon and colour for ${name}` },
    h('div', { class: 'lk-head' }, preview, h('b', {}, name)),
    h('div', { class: 'lk-icons' }, ...icons),
    h('div', { class: 'lk-colors' }, ...colors),
    h('button', { type: 'button', class: 'nf-none', onclick: () => { apply({}); close(); } }, 'No icon or colour'));
  const show = () => {
    icons.forEach((b, i) => b.classList.toggle('on', cur.icon === LOOK_ICONS[i][0]));
    colors.forEach((b, i) => b.classList.toggle('on', cur.color === TEXT_COLORS[i][1]));
    preview.replaceChildren(icon(cur.icon ?? base, 18));
    pop.style.setProperty('--look', cur.color ?? 'var(--text-2)');
  };
  const apply = (l: Look) => { cur = l; show(); set({ ...cur }); };
  const close = () => { pop.remove(); document.removeEventListener('pointerdown', off, true); document.removeEventListener('keydown', esc, true); };
  const off = (e: Event) => { if (!pop.contains(e.target as Node)) close(); };
  const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  show();
  document.body.append(pop);
  pop.style.left = Math.max(8, Math.min(at.x, innerWidth - pop.offsetWidth - 8)) + 'px';
  pop.style.top = Math.max(8, Math.min(at.y, innerHeight - pop.offsetHeight - 8)) + 'px';
  setTimeout(() => { document.addEventListener('pointerdown', off, true); document.addEventListener('keydown', esc, true); });
}
