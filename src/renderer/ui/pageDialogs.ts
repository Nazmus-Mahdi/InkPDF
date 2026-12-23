// Dialogs for new documents (pages or infinite canvas) and for inserting a page.
import { CANVAS_TEMPLATES, PAGE_SIZES, TEMPLATES, type NewDocSpec, type SpaceSpec, type Template } from '../pdf/templates';
import { h } from './dom';
import { showDialog } from './overlay';

const LAST = 'ink.newdoc';

/** Small preview of a template, drawn with CSS. */
function swatch(t: Template) {
  return h('span', { class: `tpl-swatch tpl-${t}` });
}

/** A row of selectable cards. Returns the element and a getter. */
function cards<T extends string>(items: { id: T; label: string; art: Node; hint?: string }[], value: T, onChange?: (v: T) => void) {
  let cur = value;
  const g = h('div', { class: 'cards', role: 'radiogroup' });
  const btns = items.map(it => {
    const b = h('button', { type: 'button', class: 'card-opt', role: 'radio', 'data-id': it.id, title: it.hint ?? it.label },
      it.art, h('span', { class: 'card-label' }, it.label), it.hint ? h('span', { class: 'card-hint' }, it.hint) : null);
    b.addEventListener('click', () => {
      cur = it.id;
      sync();
      onChange?.(cur);
    });
    g.append(b);
    return b;
  });
  const sync = () => btns.forEach((b, i) => {
    const on = items[i].id === cur;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  });
  sync();
  return {
    el: g,
    get: () => cur,
    set: (v: T) => { cur = v; sync(); },
    show: (id: T, on: boolean) => { btns[items.findIndex(i => i.id === id)].hidden = !on; },
  };
}

function sizeSelect(value: string, extra?: { id: string; label: string }) {
  const s = h('select', { class: 'field small', 'aria-label': 'Page size' });
  if (extra) s.append(h('option', { value: extra.id, selected: value === extra.id }, extra.label));
  for (const [id, p] of Object.entries(PAGE_SIZES)) s.append(h('option', { value: id, selected: value === id }, p.label));
  return s;
}

function orientSelect(landscape: boolean) {
  return h('select', { class: 'field small', 'aria-label': 'Orientation' },
    h('option', { value: 'portrait', selected: !landscape }, 'Portrait'),
    h('option', { value: 'landscape', selected: landscape }, 'Landscape'));
}

/** Asks what kind of new document to make. */
export async function newDocDialog(): Promise<NewDocSpec | null> {
  let last: any = {};
  try { last = JSON.parse(localStorage.getItem(LAST) ?? '{}'); } catch { /* first run */ }
  const mode = cards<'pages' | 'canvas'>([
    { id: 'pages', label: 'Pages', hint: 'A4, Letter and more', art: h('span', { class: 'mode-art pages' }, h('i'), h('i')) },
    { id: 'canvas', label: 'Infinite canvas', hint: 'Room to grow in every direction', art: h('span', { class: 'mode-art canvas' }) },
  ], last.kind === 'canvas' ? 'canvas' : 'pages', v => {
    pagesOpts.hidden = v !== 'pages';
    fit(v);
  });
  /** An infinite canvas has only the backgrounds that go on in every direction. */
  const fit = (v: string) => {
    for (const t of TEMPLATES) tpl.show(t.id, v === 'pages' || CANVAS_TEMPLATES.includes(t.id));
    if (v === 'canvas' && !CANVAS_TEMPLATES.includes(tpl.get())) tpl.set('dotted');
  };
  const tpl = cards<Template>(TEMPLATES.map(t => ({ id: t.id, label: t.label, art: swatch(t.id) })), (last.template as Template) ?? 'blank');
  const size = sizeSelect(last.size ?? 'A4');
  const orient = orientSelect(!!last.landscape);
  const count = h('input', { type: 'number', class: 'field num', min: '1', max: '500', value: String(last.count ?? 1), 'aria-label': 'Number of pages' });
  const pagesOpts = h('div', { class: 'row wrap' },
    h('span', { class: 'lbl' }, 'Size'), size, orient, h('span', { class: 'grow' }), h('span', { class: 'lbl' }, 'Pages'), count);
  pagesOpts.hidden = mode.get() !== 'pages';
  fit(mode.get());

  const body = h('div', { class: 'stack newdoc' },
    mode.el,
    h('section', {}, h('h3', {}, 'Background'), tpl.el),
    pagesOpts,
  );
  const r = await showDialog({ title: 'New PDF', body, wide: true, actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Create', primary: true }] });
  if (r !== 'ok') return null;
  const spec: NewDocSpec = mode.get() === 'canvas'
    ? { kind: 'canvas', template: tpl.get() as 'blank' | 'grid' | 'dotted' }
    : { kind: 'pages', size: size.value, landscape: orient.value === 'landscape', template: tpl.get(), count: Math.max(1, Math.min(500, Math.round(Number(count.value) || 1))) };
  localStorage.setItem(LAST, JSON.stringify({ ...last, ...spec }));
  return spec;
}

export interface InsertChoice {
  where: 'before' | 'after' | 'end';
  template: Template;
  size: string; // 'same' or a PAGE_SIZES key
  landscape: boolean;
}

/** Asks where to insert a page and what it looks like. */
export async function insertPageDialog(page: number, total: number, initial: 'before' | 'after' = 'after'): Promise<InsertChoice | null> {
  const where = h('select', { class: 'field small', 'aria-label': 'Position' },
    h('option', { value: 'after', selected: initial === 'after' }, `After page ${page}`),
    h('option', { value: 'before', selected: initial === 'before' }, `Before page ${page}`),
    h('option', { value: 'end', disabled: page === total }, 'At the end'));
  const tpl = cards<Template>(TEMPLATES.map(t => ({ id: t.id, label: t.label, art: swatch(t.id) })), (localStorage.getItem('ink.inserttpl') as Template) ?? 'blank');
  const size = sizeSelect('same', { id: 'same', label: `Same as page ${page}` });
  const orient = orientSelect(false);
  orient.disabled = true;
  size.addEventListener('change', () => { orient.disabled = size.value === 'same'; });
  const body = h('div', { class: 'stack newdoc' },
    h('div', { class: 'row wrap' }, h('span', { class: 'lbl' }, 'Insert'), where, h('span', { class: 'grow' }), h('span', { class: 'lbl' }, 'Size'), size, orient),
    h('section', {}, h('h3', {}, 'Background'), tpl.el),
  );
  const r = await showDialog({ title: 'Insert page', body, wide: true, actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Insert', primary: true }] });
  if (r !== 'ok') return null;
  localStorage.setItem('ink.inserttpl', tpl.get());
  return { where: where.value as InsertChoice['where'], template: tpl.get(), size: size.value, landscape: orient.value === 'landscape' };
}

/** Asks where to add room for writing, how much, and on which pages. */
export async function spaceDialog(page: number, total: number): Promise<(SpaceSpec & { all: boolean }) | null> {
  let last: any = {};
  try { last = JSON.parse(localStorage.getItem('ink.space') ?? '{}'); } catch { /* first time */ }
  const side = cards<'right' | 'below'>([
    { id: 'right', label: 'On the right', art: h('span', { class: 'space-art right' }, h('i'), h('b')) },
    { id: 'below', label: 'Below', art: h('span', { class: 'space-art below' }, h('i'), h('b')) },
  ], last.side ?? 'right');
  const share = h('select', { class: 'field small', 'aria-label': 'How much' }, ...([[0.3, 'A third'], [0.5, 'Half a page'], [1, 'A whole page']] as [number, string][]).map(([v, l]) => h('option', { value: String(v), selected: v === (last.share ?? 0.5) }, l)));
  const pages = h('select', { class: 'field small', 'aria-label': 'Pages' }, h('option', { value: 'all' }, total === 1 ? 'The page' : `All ${total} pages`), total > 1 ? h('option', { value: 'one' }, `Only page ${page}`) : null);
  const tpl = cards<Template>(TEMPLATES.filter(t => ['blank', 'lined', 'grid', 'dotted'].includes(t.id)).map(t => ({ id: t.id, label: t.label, art: swatch(t.id) })), last.template ?? 'lined');
  const body = h('div', { class: 'stack newdoc' }, side.el,
    h('div', { class: 'row wrap' }, h('span', { class: 'lbl' }, 'Room for'), share, h('span', { class: 'grow' }), h('span', { class: 'lbl' }, 'On'), pages),
    h('section', {}, h('h3', {}, 'Background'), tpl.el));
  const r = await showDialog({ title: 'Add writing space', body, wide: true, actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Add space', primary: true }] });
  if (r !== 'ok') return null;
  const spec: SpaceSpec = { side: side.get(), share: Number(share.value), template: tpl.get() };
  localStorage.setItem('ink.space', JSON.stringify(spec));
  return { ...spec, all: pages.value === 'all' };
}
