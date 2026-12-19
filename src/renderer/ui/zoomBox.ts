// Zoom box, like the Zoom Window in GoodNotes and Notability: a strip at the bottom of the
// window shows a small part of the page, enlarged. You write big in the strip and the ink
// lands small on the page, inside the dashed box. Writing near the strip's right end moves
// the box on along the line; at the end of a line, or with the ↵ button, it goes to the next line.
// Strokes are ordinary pen (or highlighter) strokes on the page's layer, so undo, the
// eraser and saving treat them like any other stroke.
import { getStroke } from 'perfect-freehand';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Annotations } from '../canvas/annotations';
import type { PageLayer } from '../canvas/layer';
import { toolSettings } from '../canvas/settings';
import { isDark } from '../canvas/surface';
import { makeInkPath, outlineToSvg, strokeOptions, type InkStyle } from '../canvas/tools/ink';
import { h, iconButton } from './dom';

/** Box widths offered, as a share of the page width: a smaller box means bigger writing in the strip. */
export const ZOOM_SHARES = [0.66, 0.5, 0.4, 0.33, 0.25];
const KEY = 'ink.zoomBox';
/** Strip height in CSS px. */
const STRIP_H = 180;
/** A stroke that ends past this share of the strip's width moves the box on. */
const ADVANCE_AT = 0.75;
/** After moving on, the end of the last stroke sits at this share of the width. */
const KEEP_AT = 0.2;
/** A new line goes down by this share of the box height. */
const LINE_STEP = 0.75;

export interface ZoomBoxHost {
  ann(): Annotations;
  doc(): PDFDocumentProxy | null;
  /** Called before the first stroke so the app is in annotate mode. */
  startAnnotating(): void;
}

interface Box {
  page: number;
  x: number;
  y: number;
  /** Left edge for new lines: where the box was placed. */
  margin: number;
  /** The page's size in points. */
  pw: number;
  ph: number;
}

export class ZoomBox {
  readonly el: HTMLDivElement;
  readonly frame: HTMLDivElement;
  private bg: HTMLCanvasElement;
  private ink: HTMLCanvasElement;
  private live: HTMLCanvasElement;
  private surface: HTMLDivElement;
  private magLabel: HTMLSpanElement;
  box: Box | null = null;
  /** Box width as a share of the page width. */
  share: number;
  on = false;
  private raf = 0;
  private renderTask: { cancel(): void; promise: Promise<void> } | null = null;
  private bgKey = '';
  private pts: number[][] = [];
  private drawing: number | null = null;
  private simulate = true;
  private offChange: (() => void) | null = null;
  private dragging: { id: number; dx: number; dy: number } | null = null;
  /** The tab's annotations the box was opened on; another tab or document closes the box. */
  private owner: Annotations | null = null;

  constructor(private stage: HTMLElement, private host: ZoomBoxHost) {
    const saved = Number(localStorage.getItem(KEY));
    this.share = ZOOM_SHARES.includes(saved) ? saved : 0.4;
    this.bg = h('canvas', { class: 'zb-bg' });
    this.ink = h('canvas', { class: 'zb-ink' });
    this.live = h('canvas', { class: 'zb-live' });
    this.surface = h('div', { class: 'zb-surface' }, this.bg, this.ink, this.live) as HTMLDivElement;
    this.magLabel = h('span', { class: 'zb-mag' });
    const bar = h('div', { class: 'zb-bar' },
      iconButton('newline', 'New line', () => this.newLine()),
      iconButton('prev', 'Move the box back', () => this.step(-1)),
      iconButton('next', 'Move the box on', () => this.step(1)),
      iconButton('zoomOut', 'Smaller writing', () => this.setMag(-1)),
      this.magLabel,
      iconButton('zoomIn', 'Bigger writing', () => this.setMag(1)),
      iconButton('close', 'Close the zoom box (Z)', () => this.set(false)),
    );
    this.el = h('div', { class: 'zoombox', hidden: true, role: 'region', 'aria-label': 'Zoom box' }, this.surface, bar) as HTMLDivElement;
    this.el.style.height = STRIP_H + 'px';
    const grip = h('div', { class: 'zb-grip', title: 'Drag to move the zoom box' });
    this.frame = h('div', { class: 'zb-frame', hidden: true }, grip) as HTMLDivElement;
    stage.append(this.frame, this.el);
    this.wireStrip();
    this.wireGrip(grip);
    new ResizeObserver(() => this.on && this.layout()).observe(this.el);
  }

  /** Strip CSS pixels per PDF point. */
  get mag() {
    return Math.max(40, this.surface.clientWidth) / ((this.box?.pw ?? 612) * this.share);
  }

  /** The box's size on the page, in PDF points. */
  get size() {
    return { w: (this.box?.pw ?? 612) * this.share, h: this.surface.clientHeight / this.mag };
  }

  async set(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    this.el.hidden = this.frame.hidden = !on;
    this.stage.classList.toggle('zoombox-open', on);
    cancelAnimationFrame(this.raf);
    this.offChange?.();
    this.offChange = null;
    if (!on) {
      this.renderTask?.cancel();
      return;
    }
    if (this.owner !== this.host.ann()) this.box = null;
    this.owner = this.host.ann();
    const onChange = () => this.drawInk();
    this.offChange = this.host.ann().on('change', onChange);
    if (!this.box) await this.placeOnCurrentPage();
    this.layout();
    this.tick();
  }

  /** Puts the box at the left of the current page, near the top of what is in view. */
  async placeOnCurrentPage() {
    const l = await this.host.ann().currentLayer();
    if (!l) return;
    const { w: pw, h: ph } = l.sceneSize;
    const sr = this.stage.getBoundingClientRect();
    const top = l.toScene(sr.left + sr.width / 2, sr.top + 40).y;
    const margin = pw * 0.08;
    this.box = { page: l.index, x: margin, y: 0, margin, pw, ph };
    this.box.y = clamp(top, ph * 0.05, ph - this.size.h);
    this.changed();
  }

  /** Moves the box to a page point; used by the grip and by tests. */
  async moveTo(page: number, x: number, y: number) {
    const l = await this.host.ann().ensureLayer(page);
    if (!l) return;
    const { w: pw, h: ph } = l.sceneSize;
    this.box = { page, x: 0, y: 0, margin: 0, pw, ph };
    const { w, h } = this.size;
    this.box.x = this.box.margin = clamp(x, 0, Math.max(0, pw - w));
    this.box.y = clamp(y, 0, Math.max(0, ph - h));
    this.changed();
  }

  newLine() {
    const b = this.box;
    if (!b) return;
    void this.lineFrom(b, b.margin);
  }

  private async lineFrom(b: Box, x: number) {
    const { h } = this.size;
    let y = b.y + h * LINE_STEP;
    let { page, pw, ph } = b;
    if (y + h > ph) {
      const doc = this.host.doc();
      if (doc && page + 1 < doc.numPages) {
        const next = await this.host.ann().ensureLayer(page + 1);
        if (!next) return;
        page++;
        ({ w: pw, h: ph } = next.sceneSize);
        y = ph * 0.05;
      } else y = ph - h;
    }
    this.box = { page, x, y, margin: b.margin, pw, ph };
    this.changed(true);
  }

  /** Moves the box to x along the line; past the end of the line it goes to the next line. */
  private advanceTo(b: Box, x: number) {
    const end = Math.max(0, b.pw - this.size.w);
    if (x > end + 0.01) {
      if (b.x < end - 1) x = end;
      else return this.lineFrom(b, b.margin);
    }
    b.x = Math.max(0, x);
    this.changed(true);
  }

  /** Moves the box along the line by half its width. */
  step(dir: 1 | -1) {
    const b = this.box;
    if (b) void this.advanceTo(b, b.x + dir * this.size.w * 0.5);
  }

  /** dir 1: bigger writing (a smaller box); -1: smaller writing. */
  setMag(dir: 1 | -1) {
    const i = ZOOM_SHARES.indexOf(this.share);
    this.share = ZOOM_SHARES[clamp(i + dir, 0, ZOOM_SHARES.length - 1)];
    localStorage.setItem(KEY, String(this.share));
    const b = this.box;
    if (b) b.x = Math.min(b.x, Math.max(0, b.pw - this.size.w));
    this.layout();
  }

  private layer(): Promise<PageLayer | null> {
    return this.box ? this.host.ann().ensureLayer(this.box.page) : Promise.resolve(null);
  }

  private changed(follow = false) {
    if (!this.on) return;
    this.bgKey = '';
    this.label();
    void this.drawAll();
    if (follow) void this.scrollIntoView();
  }

  private layout() {
    const dpr = devicePixelRatio || 1;
    const w = this.surface.clientWidth, hgt = this.surface.clientHeight;
    for (const c of [this.bg, this.ink, this.live]) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(hgt * dpr);
    }
    this.bgKey = '';
    this.label();
    void this.drawAll();
  }

  /** Shows how much bigger the writing is in the strip than on the page at 100%. */
  private label() {
    this.magLabel.textContent = (Math.round(this.mag * 2) / 2).toString() + '×';
  }

  /** Keeps the frame over the page while the document scrolls or zooms. */
  private tick = () => {
    this.raf = requestAnimationFrame(this.tick);
    if (this.host.ann() !== this.owner || !this.host.doc()) {
      void this.set(false);
      return;
    }
    const b = this.box;
    const l = b && this.host.ann().layers.get(b.page);
    if (!b || !l || !l.el.isConnected) {
      this.frame.style.display = 'none';
      return;
    }
    const { w, h } = this.size;
    const a = l.toClient(b.x, b.y), c = l.toClient(b.x + w, b.y + h);
    const sr = this.stage.getBoundingClientRect();
    Object.assign(this.frame.style, {
      display: '',
      left: Math.min(a.x, c.x) - sr.left + 'px',
      top: Math.min(a.y, c.y) - sr.top + 'px',
      width: Math.abs(c.x - a.x) + 'px',
      height: Math.abs(c.y - a.y) + 'px',
    });
  };

  /** Scrolls so the box is above the strip. */
  private async scrollIntoView() {
    const l = await this.layer();
    const b = this.box;
    if (!l || !b) return;
    const sr = this.stage.getBoundingClientRect();
    const a = l.toClient(b.x, b.y), c = l.toClient(b.x + this.size.w, b.y + this.size.h);
    const bottom = sr.bottom - STRIP_H - 24, top = sr.top + 24;
    const hi = Math.min(a.y, c.y), lo = Math.max(a.y, c.y);
    if (lo > bottom) this.host.ann().scrollBy(0, lo - bottom);
    else if (hi < top) this.host.ann().scrollBy(0, hi - top);
  }

  // ---------------------------------------------------------------- drawing the strip

  /** Strip canvas px per scene unit, and the transform scene -> strip canvas. */
  private get scale() {
    return this.mag * (devicePixelRatio || 1);
  }

  private async drawAll() {
    await this.drawBackground();
    this.drawInk();
  }

  private async drawBackground() {
    const b = this.box;
    const doc = this.host.doc();
    if (!b || !doc || !this.on) return;
    const s = this.scale;
    const key = [b.page, b.x, b.y, s, this.bg.width, this.bg.height].join();
    if (key === this.bgKey) return;
    this.bgKey = key;
    this.renderTask?.cancel();
    const ctx = this.bg.getContext('2d')!;
    const page = await doc.getPage(b.page + 1);
    if (key !== this.bgKey) return;
    const tmp = document.createElement('canvas');
    tmp.width = this.bg.width;
    tmp.height = this.bg.height;
    const tctx = tmp.getContext('2d')!;
    tctx.fillStyle = '#ffffff';
    tctx.fillRect(0, 0, tmp.width, tmp.height);
    const viewport = page.getViewport({ scale: s, offsetX: -b.x * s, offsetY: -b.y * s });
    const task = page.render({ canvasContext: tctx, viewport, canvas: tmp } as any);
    this.renderTask = task;
    try {
      await task.promise;
    } catch {
      return; // cancelled by a newer render
    }
    if (key !== this.bgKey) return;
    ctx.clearRect(0, 0, this.bg.width, this.bg.height);
    ctx.drawImage(tmp, 0, 0);
  }

  /** Draws the page's annotations that fall in the box. */
  private drawInk() {
    const b = this.box;
    const ctx = this.ink.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.ink.width, this.ink.height);
    const l = b && this.host.ann().layers.get(b.page);
    if (!b || !l) return;
    const s = this.scale;
    const c = l.canvas as any;
    const skip = c.skipOffscreen;
    c.skipOffscreen = false;
    try {
      for (const o of l.canvas.getObjects()) {
        const cache = o.objectCaching;
        o.objectCaching = false;
        ctx.save();
        ctx.setTransform(s, 0, 0, s, -b.x * s, -b.y * s);
        o.render(ctx);
        ctx.restore();
        o.objectCaching = cache;
      }
    } finally {
      c.skipOffscreen = skip;
    }
  }

  // ---------------------------------------------------------------- writing in the strip

  private stripToScene(e: PointerEvent) {
    const r = this.live.getBoundingClientRect();
    const b = this.box!;
    return [b.x + (e.clientX - r.left) / this.mag, b.y + (e.clientY - r.top) / this.mag, e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5];
  }

  private wireStrip() {
    const el = this.live;
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.pointerType === 'touch' || !this.box) return;
      e.preventDefault();
      e.stopPropagation();
      this.host.startAnnotating();
      el.setPointerCapture(e.pointerId);
      this.drawing = e.pointerId;
      this.simulate = e.pointerType !== 'pen';
      this.pts = [this.stripToScene(e)];
      this.drawLive();
    });
    el.addEventListener('pointermove', e => {
      if (e.pointerId !== this.drawing) return;
      const list = e.getCoalescedEvents?.() ?? [e];
      for (const ce of list.length ? list : [e]) this.pts.push(this.stripToScene(ce as PointerEvent));
      this.drawLive();
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== this.drawing) return;
      this.drawing = null;
      void this.finish();
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  private hl() {
    return this.host.ann().toolName === 'highlighter';
  }

  private data() {
    const hl = this.hl();
    return { size: hl ? toolSettings.highlighter.size : toolSettings.pen.size, thinning: hl ? 0 : 0.55, simulate: hl ? false : this.simulate };
  }

  private style(l: PageLayer | null | undefined): InkStyle {
    if (this.hl()) {
      const paper = l?.note?.paper ?? '#ffffff';
      return { kind: 'highlight', color: toolSettings.highlighter.color, opacity: toolSettings.highlighter.opacity, composite: isDark(paper) ? 'source-over' : 'multiply' };
    }
    return { kind: 'ink', color: toolSettings.pen.color, opacity: 1, composite: 'source-over' };
  }

  private drawLive() {
    const ctx = this.live.getContext('2d')!;
    const b = this.box!;
    const s = this.scale;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.live.width, this.live.height);
    const d = outlineToSvg(getStroke(this.pts, strokeOptions(this.data(), false)));
    if (!d) return;
    const st = this.style(null);
    ctx.setTransform(s, 0, 0, s, -b.x * s, -b.y * s);
    ctx.globalAlpha = st.opacity;
    ctx.fillStyle = st.color;
    ctx.fill(new Path2D(d));
  }

  private async finish() {
    const pts = this.pts;
    this.pts = [];
    const b = this.box;
    const l = await this.layer();
    const ctx = this.live.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.live.width, this.live.height);
    if (!l || !b || !pts.length) return;
    const path = makeInkPath(pts, this.data(), this.style(l));
    if (!path) return;
    l.canvas.add(path);
    l.canvas.requestRenderAll();
    l.commit();
    this.drawInk();
    // Writing near the right end moves the box on, like turning to fresh paper.
    const { w } = this.size;
    const right = Math.max(...pts.map(p => p[0]));
    if (right - b.x > w * ADVANCE_AT) await this.advanceTo(b, right - w * KEEP_AT);
  }

  // ---------------------------------------------------------------- moving the box by hand

  private wireGrip(grip: HTMLElement) {
    grip.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const r = this.frame.getBoundingClientRect();
      this.dragging = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
      grip.setPointerCapture(e.pointerId);
    });
    grip.addEventListener('pointermove', e => {
      const d = this.dragging;
      if (!d || e.pointerId !== d.id) return;
      const sr = this.stage.getBoundingClientRect();
      this.frame.style.left = e.clientX - d.dx - sr.left + 'px';
      this.frame.style.top = e.clientY - d.dy - sr.top + 'px';
      cancelAnimationFrame(this.raf);
    });
    const end = (e: PointerEvent) => {
      const d = this.dragging;
      if (!d || e.pointerId !== d.id) return;
      this.dragging = null;
      const x = e.clientX - d.dx, y = e.clientY - d.dy;
      const l = this.layerAt(x + 4, y + 4) ?? this.layerAt(e.clientX, e.clientY);
      if (l) {
        const p = l.toScene(x, y);
        void this.moveTo(l.index, p.x, p.y);
      }
      cancelAnimationFrame(this.raf);
      this.tick();
    };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  }

  /** The page layer under a client point, if any. */
  private layerAt(x: number, y: number): PageLayer | null {
    for (const el of document.elementsFromPoint(x, y)) {
      const n = (el as HTMLElement).closest?.('.ink-layer') as HTMLElement | null;
      if (n?.dataset.page) {
        const l = this.host.ann().layers.get(Number(n.dataset.page) - 1);
        if (l) return l;
      }
    }
    return null;
  }
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
