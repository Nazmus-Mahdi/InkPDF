// Owns the per-page layers (or the one layer of an infinite canvas), the active tool, selection, clipboard and one undo history for the document.
import { util, type FabricObject, type Path, type Textbox } from 'fabric';
import { Emitter } from '../core/emitter';
import type { DocViewer } from '../pdf/viewer';
import type { CanvasView } from './canvasView';
import { invert, mul, PageLayer, type LayerHost, type Mat } from './layer';
import { toolSettings } from './settings';
import { inkScenePoints } from './tools/ink';
import { iconAt, iconTip } from './icons';
import { isCover, isPeeking, isQuizMark, makeTextHighlight, mergeLines, onHighlight, selectedTextRects, setQuiz, togglePeek, type Box, type MarkStyle } from './textHighlight';
import type { ToolName } from './tool';

interface Step {
  page: number;
  before: string[];
  after: string[];
  /** Another page changed by the same action (something dragged from one page to the next). */
  also?: Step;
}

const LIMIT = 200;
/** What a double-click while reading opens. Writing and marks lie over the text, where it selects a word. */
const EDITABLE = new Set(['text', 'shape', 'image', 'equation', 'graph', 'measure']);
const TEXT_SIZES = [6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 80];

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
    this.watchReading(view.container);
  }

  /** Clicks and pointing while reading: the drawing layers take no pointer events then. */
  private watchReading(el: HTMLElement) {
    let down = { x: 0, y: 0 }, waiting = false;
    el.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; }, true);
    el.addEventListener('click', e => { if (Math.hypot(e.clientX - down.x, e.clientY - down.y) <= 5) this.peekAt(e); });
    // A double-click on something you added opens it to change, without looking for a tool first.
    el.addEventListener('dblclick', e => {
      if (this.annotating || !this.editTap || (e.target as HTMLElement).closest('a, .annotationLayer section')) return;
      const l = this.layerAt(e.target as HTMLElement);
      if (!l) return;
      const p = l.toScene(e.clientX, e.clientY);
      const o = l.canvas.getObjects().filter(x => EDITABLE.has(x.kind ?? '') && !x.locked && x.visible !== false).reverse().find(x => hitsObject(x, p, 4 / l.zoom));
      if (!o) return;
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      this.editTap(l, o);
    });
    // Over a comment or voice note the pointer becomes a hand, and a tooltip says what it is.
    el.addEventListener('pointermove', e => {
      if (waiting || e.buttons || (this.annotating && !el.title)) return;
      waiting = true;
      requestAnimationFrame(() => {
        waiting = false;
        const l = this.annotating ? null : this.layerAt(e.target as HTMLElement);
        const o = l && iconAt(l, l.toScene(e.clientX, e.clientY));
        el.classList.toggle('over-icon', !!o);
        const tip = o ? iconTip(o) : '';
        if (el.title !== tip) el.title = tip;
      });
    }, { passive: true });
  }

  /** The layer of the page (or canvas) an element belongs to. */
  private layerAt(t: HTMLElement): PageLayer | undefined {
    if (this.canvasView) return this.canvasView.host.contains(t) ? this.layers.get(0) : undefined;
    const pageEl = t.closest('.page') as HTMLElement | null;
    return pageEl ? this.layers.get(Number(pageEl.dataset.pageNumber) - 1) : undefined;
  }

  /** Peeks through (or covers again) the cover under a click while reading. */
  private peekAt(e: MouseEvent) {
    if (this.annotating || e.button !== 0 || window.getSelection()?.toString()) return;
    const l = this.layerAt(e.target as HTMLElement);
    if (!l) return;
    const p = l.toScene(e.clientX, e.clientY);
    // A comment or a voice note lies on top of everything else on the page.
    const ic = iconAt(l, p);
    if (ic && this.iconTap) {
      e.preventDefault();
      e.stopPropagation();
      return this.iconTap(l, ic);
    }
    if (this.canvasView || (e.target as HTMLElement).closest('a, .annotationLayer section')) return;
    // Voice notes, and ink linked to a recording, play when clicked.
    if (this.audioTap) {
      const sound = l.canvas.getObjects().filter(o => o.audio && o.visible !== false).reverse().find(o => hitsObject(o, p, 6 / l.zoom));
      if (sound && this.audioTap(sound)) return;
    }
    const hit = l.canvas.getObjects().filter(o => isCover(o) || (this.quiz && isQuizMark(o))).reverse().find(o => {
      const r = o.getBoundingRect();
      return p.x >= r.left && p.x <= r.left + r.width && p.y >= r.top && p.y <= r.top + r.height;
    });
    if (hit) {
      togglePeek(l.canvas, hit);
      if (isQuizMark(hit)) this.emit('quiz');
      return;
    }
    const mark = this.markTap && l.canvas.getObjects().filter(o => o.kind === 'texthl' && !o.locked).reverse().find(o => onHighlight(o as Path, p));
    if (mark) this.markTap!(l, mark, { x: e.clientX, y: e.clientY });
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
      this.watchReading(canvas.host);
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

  /** One page's annotations, as saved JSON. */
  pageObjects(i: number): string[] {
    return this.layers.get(i)?.serialize() ?? this.model.get(i) ?? [];
  }

  /** Draws a page's annotations on another canvas (a thumbnail). `toPx` maps scene units to its pixels. */
  async drawPage(i: number, ctx: CanvasRenderingContext2D, toPx: Mat) {
    const live = this.layers.get(i)?.canvas;
    const objs = live ? live.getObjects() : await util.enlivenObjects<FabricObject>((this.model.get(i) ?? []).map(s => JSON.parse(s)));
    const skip = live?.skipOffscreen;
    if (live) live.skipOffscreen = false; // what is scrolled out of view belongs in the picture too
    ctx.save();
    ctx.setTransform(toPx[0], toPx[1], toPx[2], toPx[3], toPx[4], toPx[5]);
    for (const o of objs) {
      if (o.visible === false) continue;
      const cached = o.objectCaching;
      o.objectCaching = false;
      o.render(ctx);
      o.objectCaching = cached;
    }
    ctx.restore();
    if (live) live.skipOffscreen = skip!;
  }

  /** The undo history, to keep it when the document is read again (a page was added, moved or removed). */
  get history() {
    return { undo: [...this.undoStack], redo: [...this.redoStack] };
  }

  /** Puts a history back after reset(). `remap` gives each page's new index, or null when its steps can't be used. */
  keepHistory(h: { undo: Step[]; redo: Step[] }, remap: (i: number) => number | null) {
    const move = (list: Step[]) => list.flatMap(s => { const page = remap(s.page); return page === null ? [] : [{ ...s, page }]; });
    this.undoStack = move(h.undo);
    this.redoStack = move(h.redo);
    this.emit('history');
  }

  get hasObjects() {
    return this.snapshot().size > 0;
  }

  /** Stops text editing so its text is part of the next save. */
  finishEditing() {
    this.endNudge();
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
      if (this.quiz) setQuiz(layer.canvas, true);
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

  /** Set by the app: a comment or voice note was clicked, while reading or with a tool that isn't for removing. */
  iconTap: ((layer: PageLayer, o: FabricObject) => void) | null = null;
  /** Set by the app: a text highlight was clicked while reading. */
  /** A double-click while reading on a text box, shape, picture, equation or graph. */
  editTap: ((layer: PageLayer, o: FabricObject) => void) | null = null;
  markTap: ((layer: PageLayer, o: FabricObject, at: { x: number; y: number }) => void) | null = null;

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

  onIcon(layer: PageLayer, obj: FabricObject) {
    this.iconTap?.(layer, obj);
  }

  /** Right-click with a tool on: what is there gets selected, and the app shows a menu for it. */
  onContext(layer: PageLayer, e: MouseEvent) {
    const p = layer.toScene(e.clientX, e.clientY), c = layer.canvas;
    const obj = [...c.getObjects()].reverse().find(o => o.visible !== false && hitsObject(o, p, 6 / layer.zoom)) ?? null;
    if (obj && !layer.selected().includes(obj)) {
      c.setActiveObject(obj);
      c.requestRenderAll();
    } else if (!obj) layer.deselect();
    this.emit('context', { layer, obj, at: p, x: e.clientX, y: e.clientY });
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

  /** Dragged past the edge of its page: what is let go over another page moves there. */
  async onDrag(layer: PageLayer, e: { clientX: number; clientY: number }, done: boolean) {
    const pages = this.canvasView ? [] : [...this.view.container.querySelectorAll<HTMLElement>('.pdfViewer .page')];
    const over = pages.find(p => { const r = p.getBoundingClientRect(); return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom; });
    const i = over ? Number(over.dataset.pageNumber) - 1 : -1, move = i >= 0 && i !== layer.index;
    for (const p of pages) p.classList.toggle('drop-here', !done && move && p === over);
    if (!done || !move) return;
    const objs = layer.selected();
    if (!objs.length || objs.some(o => o.lockMovementX)) return;
    const to = await this.ensureLayer(i);
    if (!to) return;
    this.updateGeometry(to);
    const at = objs.map(o => { const c = o.getCenterPoint(), p = layer.sceneToClient(c.x, c.y); return to.toScene(p.x, p.y); });
    const data = layer.selectionData();
    layer.deleteSelection();
    await to.insertAt(data, at);
    // One action, so one Undo: the drag itself (kept a moment ago), taking it off this page, and putting it on that one.
    const put = this.undoStack.pop(), cut = this.undoStack.pop(), drag = this.undoStack.at(-1)?.page === layer.index ? this.undoStack.pop() : undefined;
    if (put && cut) this.undoStack.push({ ...put, also: { ...cut, before: drag?.before ?? cut.before } });
    this.emit('history');
  }

  // ---------------------------------------------------------------- testing yourself

  quiz = false;

  /** Covers every highlight on screen, to say what is under it before clicking it; or shows them again. */
  setQuiz(on: boolean) {
    this.quiz = on;
    for (const l of this.layers.values()) setQuiz(l.canvas, on);
  }

  /** How many highlights a quiz covers, and how many of them (on pages seen so far) are uncovered. */
  quizCount(): { all: number; seen: number } {
    const all = [...this.snapshot().values()].flat().filter(s => { const o = JSON.parse(s); return o.kind === 'texthl' && !o.mark && o.globalCompositeOperation === 'multiply'; }).length;
    return { all, seen: [...this.layers.values()].flatMap(l => l.canvas.getObjects()).filter(o => isQuizMark(o) && isPeeking(o)).length };
  }

  // ---------------------------------------------------------------- history

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }

  async undo() {
    this.endNudge();
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push(s);
    for (let x: Step | undefined = s; x; x = x.also) await this.applyState(x.page, x.before);
  }

  async redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push(s);
    for (let x: Step | undefined = s; x; x = x.also) await this.applyState(x.page, x.after);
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

  private nudged: PageLayer | null = null;
  private nudgeTimer = 0;
  /** Moves the selection a little (arrow keys). Presses in a row are one step for Undo. */
  nudge(dx: number, dy: number, step: number) {
    const l = this.active, a = l?.canvas.getActiveObject();
    if (!l || !a || l.selected().some(o => o.lockMovementX)) return;
    // Along the screen, also when the page is turned.
    const p = l.toScene(0, 0), q = l.toScene(dx, dy), len = Math.hypot(q.x - p.x, q.y - p.y);
    a.set({ left: a.left + ((q.x - p.x) / len) * step, top: a.top + ((q.y - p.y) / len) * step });
    a.setCoords();
    l.invalidate(a);
    l.canvas.requestRenderAll();
    this.emit('selection');
    if (this.nudged && this.nudged !== l) this.endNudge();
    this.nudged = l;
    clearTimeout(this.nudgeTimer);
    this.nudgeTimer = setTimeout(() => this.endNudge(), 500) as unknown as number;
  }

  private endNudge() {
    clearTimeout(this.nudgeTimer);
    this.nudged?.commit();
    this.nudged = null;
  }

  /** Makes the selected text boxes one step larger or smaller. */
  resizeText(dir: 1 | -1) {
    const l = this.active;
    if (!l) return;
    for (const o of l.selected()) {
      if (o.kind !== 'text') continue;
      const t = o as Textbox, now = t.fontSize * t.scaleY;
      const next = dir > 0 ? TEXT_SIZES.find(n => n > now + 0.01) : [...TEXT_SIZES].reverse().find(n => n < now - 0.01);
      if (!next) continue;
      t.set({ fontSize: next / t.scaleY });
      t.initDimensions();
      t.setCoords();
      l.invalidate(t);
    }
    l.canvas.requestRenderAll();
    l.commit();
    this.emit('selection');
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
  async highlightSelection(color = toolSettings.highlighter.color, opacity = toolSettings.highlighter.opacity, style: MarkStyle = 'highlight'): Promise<number> {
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
      const path = makeTextHighlight(mergeLines(boxes), color, opacity, style);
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
    if (this.annotating) c.setActiveObject(next); // no selection frame while reading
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
