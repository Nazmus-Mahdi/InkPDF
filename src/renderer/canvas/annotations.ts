// Owns the per-page layers (or the one layer of an infinite canvas), the active tool, selection, clipboard and one undo history for the document.
import type { FabricObject } from 'fabric';
import { Emitter } from '../core/emitter';
import type { DocViewer } from '../pdf/viewer';
import type { CanvasView } from './canvasView';
import { invert, mul, PageLayer, type LayerHost, type Mat } from './layer';
import { toolSettings } from './settings';
import { inkScenePoints } from './tools/ink';
import { isCover, makeTextHighlight, mergeLines, selectedTextRects, togglePeek, type Box } from './textHighlight';
import type { ToolName } from './tool';

interface Step {
  page: number;
  before: string[];
  after: string[];
}

const LIMIT = 200;

export class Annotations extends Emitter implements LayerHost {
  readonly layers = new Map<number, PageLayer>();
  /** Objects of pages that have no live layer yet. */
  private model = new Map<number, string[]>();
  private bases = new Map<number, Mat>();
  private creating = new Map<number, Promise<PageLayer | null>>();
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];
  private visible = new Set<number>();
  private io: IntersectionObserver | null = null;
  private mo: MutationObserver | null = null;
  private clipboard: string[] = [];
  private geometryQueued = false;
  toolName: ToolName = 'select';
  annotating = false;
  spaceDown = false;
  active: PageLayer | null = null;
  generation = 0;
  /** Set while an infinite canvas is open: one layer (index 0) driven by its camera. */
  private canvasView: CanvasView | null = null;

  constructor(private view: DocViewer) {
    super();
    const bus = view.eventBus;
    bus.on('pagesinit', () => this.observePages());
    bus.on('pagerendered', ({ pageNumber }: { pageNumber: number }) => this.onRendered(pageNumber - 1));
    bus.on('scalechanging', () => this.queueGeometry());
    bus.on('rotationchanging', () => this.queueGeometry());
    bus.on('spreadmodechanged', () => this.queueGeometry());
    this.mo = new MutationObserver(() => this.reattach());
    this.mo.observe(view.viewer.viewer!, { childList: true, subtree: true });
    // While reading, a click on a cover peeks through it (see textHighlight.ts).
    view.container.addEventListener('click', e => this.peekAt(e));
  }

  /** Peeks through (or covers again) the cover under a click while reading. */
  private peekAt(e: MouseEvent) {
    if (this.annotating || this.canvasView || e.button !== 0 || window.getSelection()?.toString()) return;
    if ((e.target as HTMLElement).closest('a, .annotationLayer section')) return;
    const pageEl = (e.target as HTMLElement).closest('.page') as HTMLElement | null;
    const l = pageEl && this.layers.get(Number(pageEl.dataset.pageNumber) - 1);
    if (!l) return;
    const p = l.toScene(e.clientX, e.clientY);
    // Voice notes, and ink linked to a recording, play when clicked.
    if (this.audioTap) {
      const sound = l.canvas.getObjects().filter(o => o.audio && o.visible !== false).reverse().find(o => hitsObject(o, p, 6 / l.zoom));
      if (sound && this.audioTap(sound)) return;
    }
    const hit = l.canvas.getObjects().filter(isCover).reverse().find(o => {
      const r = o.getBoundingRect();
      return p.x >= r.left && p.x <= r.left + r.width && p.y >= r.top && p.y <= r.top + r.height;
    });
    if (hit) togglePeek(l.canvas, hit);
  }

  // ---------------------------------------------------------------- document lifecycle

  /** Resets for a new document, with the annotations read from its file. */
  reset(pages: Record<number, string[]> = {}, canvas: CanvasView | null = null) {
    for (const l of this.layers.values()) l.dispose();
    this.layers.clear();
    this.creating.clear();
    this.bases.clear();
    this.model = new Map(Object.entries(pages).map(([k, v]) => [Number(k), v]));
    this.undoStack = [];
    this.redoStack = [];
    this.visible.clear();
    this.active = null;
    this.io?.disconnect();
    this.canvasView = canvas;
    if (canvas) {
      this.visible.add(0);
      canvas.onChange(() => this.queueGeometry());
    }
    this.generation++;
    this.emit('history');
    this.emit('selection');
  }

  /** All annotations by page index (only pages with objects). */
  snapshot(): Map<number, string[]> {
    const out = new Map<number, string[]>();
    for (const [i, list] of this.model) if (list.length) out.set(i, list);
    for (const [i, l] of this.layers) {
      const list = l.serialize();
      if (list.length) out.set(i, list);
      else out.delete(i);
    }
    return out;
  }

  get hasObjects() {
    return this.snapshot().size > 0;
  }

  /** Stops text editing so its text is part of the next save. */
  finishEditing() {
    for (const l of this.layers.values()) {
      const a = l.canvas.getActiveObject() as any;
      if (a?.isEditing) a.exitEditing();
    }
  }

  // ---------------------------------------------------------------- layers

  get isCanvas() {
    return !!this.canvasView;
  }

  /** The scrolling area or the canvas: what the user sees through. */
  private get viewportEl(): HTMLElement {
    return this.canvasView?.host ?? this.view.container;
  }

  private observePages() {
    if (this.canvasView) return;
    this.io?.disconnect();
    this.io = new IntersectionObserver(entries => {
      for (const e of entries) {
        const i = Number((e.target as HTMLElement).dataset.pageNumber) - 1;
        if (e.isIntersecting) {
          this.visible.add(i);
          const l = this.layers.get(i);
          if (l) {
            l.wake();
            this.updateGeometry(l);
          } else if (this.wants(i)) void this.ensureLayer(i);
        } else {
          this.visible.delete(i);
          this.layers.get(i)?.sleep();
        }
      }
    }, { root: this.view.container, rootMargin: '600px 0px' });
    for (let i = 0; i < this.view.pageCount; i++) {
      const pv = this.view.pageView(i);
      if (pv?.div) this.io.observe(pv.div);
    }
  }

  private wants(i: number) {
    return this.annotating || (this.model.get(i)?.length ?? 0) > 0;
  }

  private onRendered(i: number) {
    if (this.canvasView) return;
    const l = this.layers.get(i);
    if (l) {
      this.attach(l);
      this.updateGeometry(l);
    } else if (this.wants(i)) void this.ensureLayer(i);
  }

  /** Creates the layer for page i once its pdf.js page is loaded. */
  ensureLayer(i: number): Promise<PageLayer | null> {
    const have = this.layers.get(i);
    if (have) return Promise.resolve(have);
    let p = this.creating.get(i);
    if (p) return p;
    const gen = this.generation;
    p = (async () => {
      let base: Mat = [1, 0, 0, 1, 0, 0];
      if (!this.canvasView) {
        const doc = this.view.doc;
        if (!doc) return null;
        const page = await doc.getPage(i + 1);
        if (gen !== this.generation) return null;
        base = page.getViewport({ scale: 1 }).transform as Mat;
      }
      this.bases.set(i, base);
      const layer = new PageLayer(i, this, base);
      await layer.load(this.model.get(i) ?? []);
      if (gen !== this.generation) {
        layer.dispose();
        return null;
      }
      this.model.delete(i);
      this.layers.set(i, layer);
      this.attach(layer);
      this.updateGeometry(layer);
      if (!this.visible.has(i)) layer.sleep();
      return layer;
    })();
    this.creating.set(i, p);
    p.finally(() => this.creating.delete(i));
    return p;
  }

  private attach(l: PageLayer) {
    if (this.canvasView) {
      if (l.el.parentElement !== this.canvasView.host) this.canvasView.host.append(l.el);
      return;
    }
    const div = this.view.pageView(l.index)?.div as HTMLElement | undefined;
    if (div && l.el.parentElement !== div) div.append(l.el);
  }

  private reattach() {
    for (const l of this.layers.values()) {
      if (!l.el.isConnected) this.attach(l);
    }
  }

  private queueGeometry() {
    if (this.geometryQueued) return;
    this.geometryQueued = true;
    requestAnimationFrame(() => {
      this.geometryQueued = false;
      for (const l of this.layers.values()) if (l.awake) this.updateGeometry(l);
      this.emit('selection');
    });
  }

  private updateGeometry(l: PageLayer) {
    const cv = this.canvasView;
    if (cv) {
      l.setGeometry(cv.width, cv.height, cv.matrix);
      return;
    }
    const pv = this.view.pageView(l.index);
    if (!pv?.viewport) return;
    const vp = pv.viewport;
    const m = mul(vp.transform as Mat, invert(l.base));
    l.setGeometry(vp.width, vp.height, m);
  }

  /** Page base transform (PDF user space -> scene), used when saving. */
  async baseTransform(i: number): Promise<Mat> {
    const b = this.bases.get(i);
    if (b) return b;
    if (this.canvasView) return [1, 0, 0, 1, 0, 0];
    const page = await this.view.doc!.getPage(i + 1);
    return page.getViewport({ scale: 1 }).transform as Mat;
  }

  // ---------------------------------------------------------------- modes and tools

  setAnnotating(on: boolean) {
    if (this.annotating === on) return;
    this.annotating = on;
    if (on) {
      for (const i of this.visible) void this.ensureLayer(i);
    } else {
      for (const l of this.layers.values()) l.deselect();
    }
    this.emit('mode', on);
  }

  setTool(name: ToolName) {
    this.toolName = name;
    for (const l of this.layers.values()) l.setTool(name);
    this.emit('tool', name);
  }

  setSpace(down: boolean) {
    this.spaceDown = down;
    for (const l of this.layers.values()) if (l.awake) l.setSpaceCursor(down);
  }

  applySelectMode() {
    for (const l of this.layers.values()) {
      l.applySelectMode();
      l.setSnapping(toolSettings.select.snap);
    }
  }

  // ---------------------------------------------------------------- LayerHost

  onCommit(layer: PageLayer, before: string[], after: string[]) {
    this.undoStack.push({ page: layer.index, before, after });
    if (this.undoStack.length > LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.emit('history');
    this.emit('change');
  }

  onSelection(layer: PageLayer) {
    if (layer.canvas.getActiveObject()) {
      if (this.active && this.active !== layer) this.active.deselect();
      this.active = layer;
    } else if (this.active === layer) this.active = null;
    this.emit('selection');
  }

  /** Set by the app: called for every new object (audio notes link new ink to the recording). */
  stamp: ((o: FabricObject) => void) | null = null;
  /**
   * Set by the app: a click while reading landed on an object that has a recording.
   * Returns true when it played it (then nothing else handles the click).
   */
  audioTap: ((o: FabricObject) => boolean) | null = null;

  /** While a recording plays: its id and the moment (ms). What was written later shows faded. */
  private replay: { clip: string; t: number } | null = null;
  private replayHooked = new WeakSet<object>();

  /** Fades the ink written after this moment of a recording (screen only), or ends that with null. */
  setReplay(clip: string | null, t = 0) {
    const was = this.replay;
    this.replay = clip ? { clip, t } : null;
    if (!was && !clip) return;
    for (const l of this.layers.values()) {
      const c = l.canvas;
      if (!this.replayHooked.has(c)) {
        this.replayHooked.add(c);
        const saved = new Map<FabricObject, number>();
        c.on('before:render', () => {
          const r = this.replay;
          if (!r) return;
          for (const o of c.getObjects()) if (o.audio && o.audio.clip === r.clip && o.audio.t > r.t && o.kind !== 'voice') { saved.set(o, o.opacity); o.opacity = o.opacity * 0.22; }
        });
        c.on('after:render', () => {
          for (const [o, op] of saved) o.opacity = op;
          saved.clear();
        });
      }
      if (c.getObjects().some(o => o.audio?.clip === (clip ?? was?.clip))) c.requestRenderAll();
    }
  }

  onAdded(_layer: PageLayer, obj: FabricObject) {
    this.stamp?.(obj);
  }

  onVoice(layer: PageLayer, at: { x: number; y: number }) {
    this.emit('voice', { layer, at });
  }

  onEdit(layer: PageLayer, obj: FabricObject) {
    this.emit('edit', { layer, obj });
  }

  onCapture(layer: PageLayer, rect: { x: number; y: number; w: number; h: number }) {
    this.emit('capture', { layer, rect });
  }

  scrollBy(dx: number, dy: number) {
    if (this.canvasView) this.canvasView.pan(dx, dy);
    else this.view.container.scrollBy(dx, dy);
  }

  // ---------------------------------------------------------------- history

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  async undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(s);
    await this.applyState(s.page, s.before);
  }

  async redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(s);
    await this.applyState(s.page, s.after);
  }

  private async applyState(page: number, list: string[]) {
    const l = this.layers.get(page);
    if (l) await l.restore(list);
    else this.model.set(page, list);
    if (!this.canvasView && !this.visible.has(page)) this.view.page = page + 1;
    this.emit('history');
    this.emit('change');
  }

  // ---------------------------------------------------------------- commands on the selection

  get selection(): FabricObject[] {
    return this.active?.selected() ?? [];
  }

  deleteSelection() {
    this.active?.deleteSelection();
  }

  copy() {
    if (this.active) this.clipboard = this.active.selectionData();
    return this.clipboard.length > 0;
  }

  cut() {
    if (this.copy()) this.deleteSelection();
  }

  get hasClipboard() {
    return this.clipboard.length > 0;
  }

  /** Pastes into the selected page (offset), or the centre of the current page. */
  async paste() {
    if (!this.clipboard.length) return;
    const target = this.active ?? (await this.currentLayer());
    if (!target) return;
    if (target === this.active) await target.insertData(this.clipboard, null, 14);
    else await target.insertData(this.clipboard, this.visibleCenter(target));
  }

  async duplicate() {
    if (!this.active) return;
    await this.active.insertData(this.active.selectionData(), null, 14);
  }

  reorder(dir: 'forward' | 'backward' | 'front' | 'back') {
    this.active?.reorder(dir);
  }

  toggleLock() {
    this.active?.toggleLock();
  }

  recolor(c: string) {
    this.active?.recolor(c);
  }

  async selectAll() {
    const l = this.active ?? (await this.currentLayer());
    if (!l) return;
    if (this.toolName !== 'select') this.setTool('select');
    l.selectAll();
  }

  deselectAll() {
    for (const l of this.layers.values()) l.deselect();
  }

  /** The layer of the page most in view. */
  async currentLayer(): Promise<PageLayer | null> {
    return this.ensureLayer(this.canvasView ? 0 : this.view.page - 1);
  }

  /** Scene point at the centre of the visible part of a page. */
  visibleCenter(l: PageLayer) {
    const cr = this.viewportEl.getBoundingClientRect();
    const pr = l.el.getBoundingClientRect();
    const x0 = Math.max(cr.left, pr.left), x1 = Math.min(cr.right, pr.right);
    const y0 = Math.max(cr.top, pr.top), y1 = Math.min(cr.bottom, pr.bottom);
    const cx = x1 > x0 ? (x0 + x1) / 2 : pr.left + pr.width / 2;
    const cy = y1 > y0 ? (y0 + y1) / 2 : pr.top + pr.height / 2;
    return l.toScene(cx, cy);
  }

  /** Inserts objects in the middle of the visible part of the current page. */
  async insert(objs: FabricObject[]) {
    const l = await this.currentLayer();
    if (!l) return;
    if (!this.annotating) this.setAnnotating(true);
    const size = l.sceneSize;
    // Fit large objects inside the page.
    for (const o of objs) {
      const r = o.getBoundingRect();
      const k = Math.min(1, (size.w * 0.8) / r.width, (size.h * 0.8) / r.height);
      if (k < 1) o.scale((o.scaleX ?? 1) * k);
    }
    l.insert(objs, this.visibleCenter(l));
  }

  /**
   * Highlights the text selected in the reading view, one highlight per page.
   * Returns the number of pages that got a highlight.
   */
  async highlightSelection(color = toolSettings.highlighter.color, opacity = toolSettings.highlighter.opacity): Promise<number> {
    if (this.canvasView) return 0;
    const sel = window.getSelection();
    const byPage = selectedTextRects(sel);
    let n = 0;
    for (const [i, rects] of [...byPage].sort((a, b) => a[0] - b[0])) {
      const l = await this.ensureLayer(i);
      if (!l) continue;
      this.updateGeometry(l);
      const boxes: Box[] = rects.map(r => {
        const pts = [l.toScene(r.left, r.top), l.toScene(r.right, r.top), l.toScene(r.left, r.bottom), l.toScene(r.right, r.bottom)];
        const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
        return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
      });
      const path = makeTextHighlight(mergeLines(boxes), color, opacity);
      if (!path) continue;
      l.canvas.add(path);
      l.canvas.requestRenderAll();
      l.commit();
      n++;
    }
    if (n) sel?.removeAllRanges();
    return n;
  }

  /** Replaces an object in place, keeping position, angle, scale, id and stacking. */
  replace(layer: PageLayer, old: FabricObject, next: FabricObject) {
    const c = layer.canvas;
    const center = old.getCenterPoint();
    const idx = c.getObjects().indexOf(old);
    // Equations and graphs share one oversampling factor, so the old scale keeps the user's resize.
    next.set({ angle: old.angle, scaleX: old.scaleX, scaleY: old.scaleY, flipX: old.flipX, flipY: old.flipY, id: old.id });
    next.setPositionByOrigin(center, 'center', 'center');
    c.discardActiveObject();
    c.remove(old);
    c.insertAt(Math.max(0, idx), next);
    c.setActiveObject(next);
    c.requestRenderAll();
    layer.commit();
  }
}

/** Whether a scene point is on an object: on a stroke's line (within `tol`), or inside anything else's box. */
export function hitsObject(o: FabricObject, p: { x: number; y: number }, tol: number): boolean {
  const r = o.getBoundingRect();
  if (p.x < r.left - tol || p.x > r.left + r.width + tol || p.y < r.top - tol || p.y > r.top + r.height + tol) return false;
  const s = inkScenePoints(o);
  if (!s) return true;
  const reach = s.size / 2 + tol;
  return s.pts.some(q => Math.hypot(q[0] - p.x, q[1] - p.y) <= reach);
}
