// The box you write in, inside a note (see drawing.ts for the file it makes). At rest it looks like a
// picture; a click, or a pen coming near, brings up a small row of tools and you write right there.
import { toolSettings } from '../canvas/settings';
import { h, icon } from '../ui/dom';
import { type Drawing, type DrawingDoc, inkBottom, MAX_HEIGHT, MIN_HEIGHT, PAPER_COLOR, paperPath, type Paper, scribbledOut, type Stroke, strokePath, strokesAt } from './drawing';

const COLORS: [string, string][] = [['Black', '#1f1f1f'], ['Blue', '#1c5fd4'], ['Red', '#d92d20'], ['Green', '#2b8a3e']];
const HL_COLOR = '#ffd400';
const WIDTHS: [string, number][] = [['Thin', 2.2], ['Medium', 3.4], ['Thick', 6]];
const HL_WIDTH = 18;
const ERASER = 8;
const PAPERS: [Paper, string, string][] = [['plain', 'Plain paper', 'rect'], ['lines', 'Lined paper', 'paperLines'], ['grid', 'Squared paper', 'paperGrid']];

/** The tool in use, shared by all drawings and kept for the next one. */
const tool = { kind: 'pen' as 'pen' | 'highlighter' | 'eraser', color: COLORS[0][1], width: WIDTHS[1][1] };

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag: string, attrs: Record<string, string>) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

/** Only one box has its tools open at a time. */
let editing: DrawingPad | null = null;

export class DrawingPad {
  readonly el: HTMLElement;
  private sheet = svgEl('svg', { class: 'dp-sheet', preserveAspectRatio: 'xMidYMin meet' }) as SVGSVGElement;
  private paper = svgEl('path', { fill: 'none', stroke: PAPER_COLOR, 'stroke-width': '1' });
  private ink = svgEl('g', {});
  private live = svgEl('path', {});
  private bar: HTMLElement;
  private grip: HTMLElement;
  private hint: HTMLElement;
  private stroke: Stroke | null = null;
  private erased: Set<Stroke> | null = null;
  private last: [number, number] = [0, 0];
  private offs: (() => void)[] = [];
  private syncBar: () => void = () => {};
  private shapes = new Map<Stroke, SVGElement>();

  constructor(private doc: DrawingDoc, private hooks: { resized(): void; done(): void }) {
    this.sheet.append(this.paper, this.ink, this.live);
    this.bar = this.buildBar();
    this.grip = h('div', { class: 'dp-grip', title: 'Drag to make the box taller or shorter' }, h('span', {}));
    this.hint = h('span', { class: 'dp-hint' }, icon('brush', 15), 'Write or draw here');
    this.el = h('div', { class: 'dp', tabindex: '-1', 'data-drawing': doc.rel }, this.bar, h('div', { class: 'dp-body' }, this.sheet, this.hint, this.grip));
    this.el.contentEditable = 'false';

    // A pen in the air above the box: the next touch writes, it doesn't scroll the note.
    this.sheet.addEventListener('pointerover', e => { if (e.pointerType === 'pen') this.el.classList.add('pen-near'); });
    this.sheet.addEventListener('pointerdown', e => this.down(e));
    this.sheet.addEventListener('pointermove', e => this.move(e));
    this.sheet.addEventListener('pointerup', e => this.up(e));
    this.sheet.addEventListener('pointercancel', e => this.up(e));
    this.grip.addEventListener('pointerdown', e => this.resize(e));
    this.el.addEventListener('keydown', e => this.key(e));
    // Presses in the box belong to the box: the note's cursor stays where it is.
    this.el.addEventListener('mousedown', e => { e.preventDefault(); this.el.focus({ preventScroll: true }); });

    this.offs.push(doc.on(() => this.draw()));
    this.draw();
    if (doc.startEditing) {
      doc.startEditing = false;
      requestAnimationFrame(() => { if (this.el.isConnected) this.edit(true); });
    }
  }

  destroy() {
    for (const f of this.offs) f();
    this.offs = [];
    if (editing === this) editing = null;
  }

  /** Shows or hides the tools. */
  edit(on: boolean) {
    if (on === this.el.classList.contains('editing')) return;
    if (on && editing && editing !== this) editing.edit(false);
    editing = on ? this : editing === this ? null : editing;
    this.el.classList.toggle('editing', on);
    this.syncBar();
    if (on) {
      this.el.focus({ preventScroll: true });
      // A press anywhere else in the app puts the tools away.
      const away = (e: Event) => { if (!this.el.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('dialog, .menu')) this.edit(false); };
      document.addEventListener('pointerdown', away, true);
      this.offs.push(() => document.removeEventListener('pointerdown', away, true));
    } else {
      for (const f of this.offs.splice(1)) f();
    }
    this.hooks.resized();
  }

  // ---------------------------------------------------------------- drawing it

  private draw() {
    const d = this.doc.data;
    this.sheet.setAttribute('viewBox', `0 0 ${d.w} ${d.h}`);
    this.sheet.style.aspectRatio = `${d.w} / ${d.h}`;
    this.paper.setAttribute('d', paperPath(d));
    // Shapes are kept per stroke, so a long page of writing isn't made again for each new stroke.
    const old = this.shapes;
    this.shapes = new Map();
    const els = d.strokes.map(s => {
      const e = old.get(s) ?? svgEl('path', { d: strokePath(s), fill: s.c, ...(s.hl ? { 'fill-opacity': '0.38' } : {}) });
      this.shapes.set(s, e);
      return e;
    });
    this.ink.replaceChildren(...els);
    this.hint.hidden = d.strokes.length > 0;
    this.syncBar();
    this.hooks.resized();
  }

  private at(e: PointerEvent): [number, number, number] {
    const r = this.sheet.getBoundingClientRect(), k = this.doc.data.w / r.width;
    return [(e.clientX - r.left) * k, (e.clientY - r.top) * k, e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5];
  }

  private down(e: PointerEvent) {
    const pen = e.pointerType === 'pen';
    // The pen's other end erases, whatever is picked.
    const flipped = pen && (e.button === 5 || !!(e.buttons & 32));
    if (e.button !== 0 && !flipped) return;
    if (!this.el.classList.contains('editing')) {
      this.edit(true);
      // A mouse or finger only opens the tools; a pen starts writing at once.
      if (!pen) return;
    }
    e.preventDefault();
    this.sheet.setPointerCapture(e.pointerId);
    const p = this.at(e);
    this.last = [p[0], p[1]];
    if (tool.kind === 'eraser' || flipped) {
      this.erased = new Set();
      this.erase(p[0], p[1]);
      return;
    }
    const hl = tool.kind === 'highlighter';
    this.stroke = { c: hl ? HL_COLOR : tool.color, w: hl ? HL_WIDTH : tool.width, p, ...(hl ? { hl: 1 as const } : {}) };
    this.live.setAttribute('fill', this.stroke.c);
    this.live.setAttribute('fill-opacity', hl ? '0.38' : '1');
    this.showLive();
  }

  private move(e: PointerEvent) {
    if (this.erased) {
      const p = this.at(e);
      this.erase(p[0], p[1]);
      return;
    }
    if (!this.stroke) return;
    const all = e.getCoalescedEvents?.() ?? [];
    for (const c of all.length ? all : [e]) {
      const p = this.at(c), q = this.stroke.p, n = q.length;
      if (Math.hypot(p[0] - q[n - 3], p[1] - q[n - 2]) < 0.4) continue;
      q.push(...p);
    }
    this.showLive();
  }

  private up(e: PointerEvent) {
    if (this.sheet.hasPointerCapture(e.pointerId)) this.sheet.releasePointerCapture(e.pointerId);
    const s = this.stroke, gone = this.erased;
    this.stroke = null;
    this.erased = null;
    this.live.setAttribute('d', '');
    if (s) {
      // A back-and-forth scrub over writing erases it and isn't kept; one over empty paper stays as ink.
      const zoom = this.sheet.getBoundingClientRect().width / this.doc.data.w;
      const out = new Set(e.type === 'pointerup' && toolSettings.pen.scribble ? scribbledOut(this.doc.data, s, zoom) : []);
      this.doc.change(d => { if (out.size) d.strokes = d.strokes.filter(x => !out.has(x)); else d.strokes.push(s); });
    }
    if (gone?.size) this.doc.change(d => { d.strokes = d.strokes.filter(x => !gone.has(x)); });
  }

  private showLive() {
    this.live.setAttribute('d', strokePath(this.stroke!, false));
  }

  private erase(x: number, y: number) {
    for (const s of strokesAt(this.doc.data, this.last[0], this.last[1], x, y, ERASER)) {
      this.erased!.add(s);
      this.shapes.get(s)?.setAttribute('opacity', '0.15');
    }
    this.last = [x, y];
  }

  private resize(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    this.edit(true);
    const d: Drawing = this.doc.data;
    const k = d.w / this.sheet.getBoundingClientRect().width, y0 = e.clientY, h0 = d.h;
    const least = Math.max(MIN_HEIGHT, Math.ceil(inkBottom(d)) + 8);
    let hNow = h0;
    this.grip.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) => {
      hNow = Math.round(Math.min(MAX_HEIGHT, Math.max(Math.min(least, h0), h0 + (ev.clientY - y0) * k)));
      this.sheet.setAttribute('viewBox', `0 0 ${d.w} ${hNow}`);
      this.sheet.style.aspectRatio = `${d.w} / ${hNow}`;
      this.paper.setAttribute('d', paperPath({ ...d, h: hNow }));
    };
    const end = () => {
      this.grip.removeEventListener('pointermove', mv);
      this.grip.removeEventListener('pointerup', end);
      this.grip.removeEventListener('pointercancel', end);
      this.doc.change(x => { x.h = hNow; });
    };
    this.grip.addEventListener('pointermove', mv);
    this.grip.addEventListener('pointerup', end);
    this.grip.addEventListener('pointercancel', end);
  }

  // ---------------------------------------------------------------- tools

  private buildBar() {
    const b = (name: string, title: string, fn: () => void, cls = '') => h('button', { type: 'button', class: 'nb ' + cls, title, 'aria-label': title, onclick: fn }, icon(name, 16));
    const sep = () => h('span', { class: 'nf-sep' });
    const pick = (fn: () => void) => () => { fn(); this.syncBar(); };
    const colors = COLORS.map(([name, c]) => h('button', { type: 'button', class: 'dp-color', title: name + ' pen', 'aria-label': name + ' pen', style: { '--c': c }, onclick: pick(() => { tool.kind = 'pen'; tool.color = c; }) }));
    const hl = b('highlighter', 'Highlighter', pick(() => { tool.kind = tool.kind === 'highlighter' ? 'pen' : 'highlighter'; }));
    const er = b('eraser', 'Eraser (removes whole strokes)', pick(() => { tool.kind = tool.kind === 'eraser' ? 'pen' : 'eraser'; }));
    const widths = WIDTHS.map(([name, w]) => h('button', { type: 'button', class: 'nb dp-width', title: name, 'aria-label': name, style: { '--w': w * 1.4 + 'px' }, onclick: pick(() => { tool.width = w; if (tool.kind === 'eraser') tool.kind = 'pen'; }) }, h('span', {})));
    const undo = b('undo', 'Undo (Ctrl+Z)', () => this.doc.undo()), redo = b('redo', 'Redo (Ctrl+Y)', () => this.doc.redo());
    const papers = PAPERS.map(([p, title, ic]) => b(ic, title, () => this.doc.change(d => { d.paper = p; })));
    const done = h('button', { type: 'button', class: 'dp-done', onclick: () => { this.edit(false); this.hooks.done(); } }, 'Done');
    this.syncBar = () => {
      colors.forEach((x, i) => x.classList.toggle('on', tool.kind === 'pen' && tool.color === COLORS[i][1]));
      hl.classList.toggle('on', tool.kind === 'highlighter');
      er.classList.toggle('on', tool.kind === 'eraser');
      widths.forEach((x, i) => x.classList.toggle('on', tool.width === WIDTHS[i][1]));
      papers.forEach((x, i) => x.classList.toggle('on', this.doc.data.paper === PAPERS[i][0]));
      undo.disabled = !this.doc.canUndo;
      redo.disabled = !this.doc.canRedo;
      this.sheet.classList.toggle('erasing', tool.kind === 'eraser');
    };
    return h('div', { class: 'dp-bar', role: 'toolbar', 'aria-label': 'Drawing' }, ...colors, sep(), hl, er, sep(), ...widths, sep(), undo, redo, sep(), ...papers, done);
  }

  private key(e: KeyboardEvent) {
    if (!this.el.classList.contains('editing')) return;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (e.key === 'Escape') { this.edit(false); this.hooks.done(); }
    else if (ctrl && !e.shiftKey && k === 'z') this.doc.undo();
    else if (ctrl && (k === 'y' || (e.shiftKey && k === 'z'))) this.doc.redo();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}
