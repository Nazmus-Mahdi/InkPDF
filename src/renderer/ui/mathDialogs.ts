// Equation (LaTeX) and graph dialogs with live previews.
import type { EquationData } from '../canvas/props';
import { INK_COLORS } from '../canvas/settings';
import { debounce } from '../core/util';
import { defaultGraph, graphSvg, GRAPH_COLORS, type GraphConfig } from '../math/graph';
import { texToSvg } from '../math/latex';
import { clear, h, icon } from './dom';
import { showDialog } from './overlay';

const SNIPPETS: [string, string][] = [
  ['\\frac{a}{b}', 'a/b'],
  ['\\sqrt{x}', '√'],
  ['x^{2}', 'x²'],
  ['x_{i}', 'xᵢ'],
  ['\\sum_{i=1}^{n}', 'Σ'],
  ['\\int_{a}^{b}', '∫'],
  ['\\lim_{x \\to 0}', 'lim'],
  ['\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}', '[ ]'],
  ['\\alpha', 'α'],
  ['\\theta', 'θ'],
  ['\\pi', 'π'],
  ['\\infty', '∞'],
];

/** `inNote`: the equation takes the size and colour of the note's text, so those aren't asked. */
export async function equationDialog(initial?: EquationData, inNote = false): Promise<EquationData | null> {
  const data: EquationData = initial ? { ...initial } : { latex: '', color: INK_COLORS[0], fontSize: 20 };
  const ta = h('textarea', { class: 'field mono', rows: 3, spellcheck: false, autofocus: true, placeholder: 'e.g. \\sigma^2 = (\\bar{x}_1 - \\bar{x}_2)^2 \\, w_1 w_2' });
  ta.value = data.latex;
  const preview = h('div', { class: 'preview math' });
  const err = h('div', { class: 'error' });
  const update = debounce(async () => {
    data.latex = ta.value;
    if (!data.latex.trim()) {
      clear(preview);
      preview.append(h('span', { class: 'muted' }, 'Preview'));
      err.textContent = '';
      return;
    }
    try {
      const r = await texToSvg(data.latex, data.color, data.fontSize);
      preview.innerHTML = r.svg;
      const svg = preview.querySelector('svg')!;
      svg.style.width = r.width + 'px';
      svg.style.height = r.height + 'px';
      err.textContent = r.error ?? '';
    } catch (e: any) {
      err.textContent = e.message;
    }
  }, 180);
  ta.addEventListener('input', () => update());

  const snippets = h('div', { class: 'chips' });
  for (const [tex, label] of SNIPPETS) {
    snippets.append(h('button', {
      type: 'button', class: 'chip', title: tex, onclick: () => {
        const s = ta.selectionStart, e = ta.selectionEnd;
        ta.setRangeText(tex, s, e, 'end');
        ta.focus();
        update();
      },
    }, label));
  }

  const colors = h('div', { class: 'swatches' });
  const drawColors = () => {
    clear(colors);
    for (const c of INK_COLORS) colors.append(h('button', { type: 'button', class: 'swatch' + (c === data.color ? ' on' : ''), style: { '--c': c } as any, title: c, onclick: () => { data.color = c; drawColors(); update(); } }));
  };
  drawColors();
  const size = h('select', { class: 'field small' });
  for (const s of [12, 14, 16, 20, 24, 32, 40, 56]) size.append(h('option', { value: s, selected: s === data.fontSize }, s + ' pt'));
  size.addEventListener('change', () => { data.fontSize = Number(size.value); update(); });

  update.flush();
  const body = h('div', { class: 'stack' },
    preview, err, ta, snippets,
    inNote ? null : h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Colour'), colors, h('span', { class: 'grow' }), h('span', { class: 'lbl' }, 'Size'), size),
  );
  let ok = false;
  const r = await showDialog({
    title: initial && !inNote ? 'Edit equation' : 'Insert equation',
    body,
    actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: initial && !inNote ? 'Update' : 'Insert', primary: true }],
    onAction: id => {
      if (id !== 'ok') return true;
      data.latex = ta.value.trim();
      ok = !!data.latex;
      if (!ok) err.textContent = 'Type an equation first.';
      return ok;
    },
  });
  return r === 'ok' && ok ? data : null;
}

export async function graphDialog(initial?: GraphConfig): Promise<GraphConfig | null> {
  const cfg: GraphConfig = initial ? structuredClone(initial) : defaultGraph();
  const preview = h('div', { class: 'preview graph' });
  const err = h('div', { class: 'error' });
  const redraw = debounce(() => {
    const { svg, errors } = graphSvg(cfg);
    preview.innerHTML = svg;
    err.textContent = errors.join(' · ');
  }, 120);

  const fnList = h('div', { class: 'stack tight' });
  const drawFns = () => {
    clear(fnList);
    cfg.fns.forEach((fn, i) => {
      const color = h('select', { class: 'field color-select', title: 'Line colour', style: { color: fn.color } });
      for (const c of GRAPH_COLORS) color.append(h('option', { value: c, selected: c === fn.color, style: { color: c } }, '●'));
      color.addEventListener('change', () => { fn.color = color.value; color.style.color = fn.color; redraw(); });
      const expr = h('input', { class: 'field mono grow', value: fn.expr, placeholder: 'e.g. x^2 - 2 or y = 2sin(x)', spellcheck: false });
      expr.addEventListener('input', () => { fn.expr = expr.value; redraw(); });
      const width = h('select', { class: 'field small', title: 'Line width' });
      for (const w of [1, 1.5, 2, 3, 4]) width.append(h('option', { value: w, selected: w === fn.width }, w + ' pt'));
      width.addEventListener('change', () => { fn.width = Number(width.value); redraw(); });
      const del = h('button', { type: 'button', class: 'icon', title: 'Remove', onclick: () => { cfg.fns.splice(i, 1); drawFns(); redraw(); } }, icon('close', 14));
      fnList.append(h('div', { class: 'row' }, h('span', { class: 'lbl fixed' }, `f${i + 1}`), color, expr, width, del));
    });
    fnList.append(h('button', {
      type: 'button', class: 'btn small', onclick: () => {
        cfg.fns.push({ expr: '', color: GRAPH_COLORS[cfg.fns.length % GRAPH_COLORS.length], width: 2 });
        drawFns();
        (fnList.querySelectorAll('input.mono')[cfg.fns.length - 1] as HTMLInputElement)?.focus();
      },
    }, icon('plus', 14), 'Add function'));
  };
  drawFns();

  const num = (key: 'xMin' | 'xMax' | 'yMin' | 'yMax' | 'w' | 'h', label: string) => {
    const i = h('input', { type: 'number', class: 'field num', value: cfg[key], step: 'any', 'aria-label': label });
    i.addEventListener('input', () => {
      const v = Number(i.value);
      if (Number.isFinite(v) && i.value !== '') { cfg[key] = key === 'w' || key === 'h' ? Math.max(80, Math.min(1200, v)) : v; redraw(); }
    });
    return i;
  };
  const check = (key: 'grid' | 'axes' | 'labels' | 'connect', label: string) => {
    const c = h('input', { type: 'checkbox', checked: cfg[key] });
    c.addEventListener('change', () => { cfg[key] = c.checked; redraw(); });
    return h('label', { class: 'check' }, c, label);
  };
  const bg = h('select', { class: 'field small' }, h('option', { value: 'white', selected: cfg.background === 'white' }, 'White'), h('option', { value: 'none', selected: cfg.background === 'none' }, 'Transparent'));
  bg.addEventListener('change', () => { cfg.background = bg.value as GraphConfig['background']; redraw(); });
  const pts = h('textarea', { class: 'field mono', rows: 3, placeholder: 'Points, one per line: x, y', spellcheck: false });
  pts.value = cfg.points;
  pts.addEventListener('input', () => { cfg.points = pts.value; redraw(); });
  const pc = h('select', { class: 'field color-select', title: 'Point colour', style: { color: cfg.pointColor } });
  for (const c of GRAPH_COLORS) pc.append(h('option', { value: c, selected: c === cfg.pointColor, style: { color: c } }, '●'));
  pc.addEventListener('change', () => { cfg.pointColor = pc.value; pc.style.color = pc.value; redraw(); });

  redraw.flush();
  const body = h('div', { class: 'stack' },
    preview, err,
    h('section', {}, h('h3', {}, 'Functions of x'), fnList),
    h('section', {}, h('h3', {}, 'View'),
      h('div', { class: 'row wrap' }, h('span', { class: 'lbl' }, 'x'), num('xMin', 'x from'), h('span', { class: 'lbl' }, 'to'), num('xMax', 'x to'),
        h('span', { class: 'gap' }), h('span', { class: 'lbl' }, 'y'), num('yMin', 'y from'), h('span', { class: 'lbl' }, 'to'), num('yMax', 'y to')),
      h('div', { class: 'row wrap' }, check('grid', 'Grid'), check('axes', 'Axes'), check('labels', 'Numbers'), h('span', { class: 'grow' }), h('span', { class: 'lbl' }, 'Background'), bg)),
    h('section', {}, h('h3', {}, 'Point table'), pts, h('div', { class: 'row' }, check('connect', 'Connect points'), h('span', { class: 'grow' }), h('span', { class: 'lbl' }, 'Colour'), pc)),
    h('section', {}, h('h3', {}, 'Size (pt)'), h('div', { class: 'row' }, num('w', 'Width'), h('span', { class: 'lbl' }, '×'), num('h', 'Height'))),
  );
  const r = await showDialog({
    title: initial ? 'Edit graph' : 'Insert graph',
    body,
    wide: true,
    actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: initial ? 'Update' : 'Insert', primary: true }],
  });
  if (r !== 'ok') return null;
  cfg.fns = cfg.fns.filter(f => f.expr.trim());
  return cfg;
}
