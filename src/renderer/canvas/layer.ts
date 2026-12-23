// One Fabric canvas per PDF page, laid over the page that pdf.js draws.
// Scene units are PDF points in the page's unrotated-by-the-user viewport at scale 1
// (the page's own /Rotate and crop box are applied), so stored objects do not depend
// on zoom or on view rotation.
import { Point, ActiveSelection, Canvas, util, type FabricObject, type TMat2D } from 'fabric';
import { AligningGuidelines } from 'fabric/extensions';
import { uid } from '../core/util';
import { applyLock } from './props';
import { toolSettings } from './settings';
import type { Surface } from './surface';
import type { Tool, ToolName } from './tool';
import { EraserTool } from './tools/eraser';
import { InkTool } from './tools/ink';
import { SelectTool } from './tools/select';
import { ShapeTool } from './tools/shapes';
import { LaserTool } from './tools/laser';
import { SnipTool } from './tools/snip';
import { CommentTool } from './tools/comment';
import { VoiceTool } from './tools/voice';
import { MeasureTool } from './tools/measure';
import { iconAt, iconTip, isIcon, KEEPS_PRESS } from './icons';
import { showSelectChip } from './circleSelect';
import { HandTool, TextTool } from './tools/text';

export type Mat = number[];

export function invert(m: Mat): Mat {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/** m ∘ n: apply n first, then m. */
export function mul(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function apply(m: Mat, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export interface LayerHost {
  readonly toolName: ToolName;
  readonly spaceDown: boolean;
  onCommit(layer: PageLayer, before: string[], after: string[]): void;
  onSelection(layer: PageLayer): void;
  /** The selection is being dragged, or was let go (`done`). */
  onDrag(layer: PageLayer, e: { clientX: number; clientY: number }, done: boolean): void;
  onEdit(layer: PageLayer, obj: FabricObject): void;
  onCapture(layer: PageLayer, rect: { x: number; y: number; w: number; h: number }): void;
  /** A voice note is to be recorded at this scene point. */
  onVoice(layer: PageLayer, at: { x: number; y: number }): void;
  /** Right-click while a tool is on. */
  onContext(layer: PageLayer, e: MouseEvent): void;
  /** A comment or voice note was clicked. */
  onIcon(layer: PageLayer, obj: FabricObject): void;
  /** A new object was added by a tool or a paste (not by undo or reloading). */
  onAdded(layer: PageLayer, obj: FabricObject): void;
  scrollBy(dx: number, dy: number): void;
  setTool(name: ToolName): void;
}

export class PageLayer implements Surface {
  readonly el: HTMLDivElement;
  readonly canvas: Canvas;
  readonly note = { paper: '#ffffff' };
  committed: string[] = [];
  awake = true;
  private cache = new WeakMap<FabricObject, string>();
  private tools: Record<ToolName, Tool>;
  private tool: Tool;
  private m: Mat = [1, 0, 0, 1, 0, 0];
  private toolPointer: number | null = null;
  /** The tool of the stroke being made: the active one, or the eraser while the pen is upside down. */
  private using: Tool | null = null;
  private pan: { id: number; x: number; y: number } | null = null;
  /** A press on a comment or voice note: let go without moving, it opens. `start` begins the tool's stroke if it moves. */
  private tap: { id: number; x: number; y: number; slack: number; obj: FabricObject; start: (() => void) | null } | null = null;
  private overIcon = false;
  private guides: AligningGuidelines | null = null;
  private restoring = false;
  w = 1;
  h = 1;

  constructor(readonly index: number, private host: LayerHost, readonly base: Mat) {
    this.el = document.createElement('div');
    this.el.className = 'ink-layer';
    this.el.dataset.page = String(index + 1);
    const c = document.createElement('canvas');
    this.el.append(c);
    this.canvas = new Canvas(c, {
      width: 1,
      height: 1,
      preserveObjectStacking: true,
      selection: false,
      fireMiddleClick: false,
      stopContextMenu: true,
      targetFindTolerance: 4,
      selectionColor: 'rgba(15,108,189,0.08)',
      selectionBorderColor: '#0f6cbd',
      selectionLineWidth: 1,
      uniformScaling: true,
    });
    this.tools = {
      select: new SelectTool(this),
      pen: new InkTool('pen', this),
      highlighter: new InkTool('highlighter', this),
      eraser: new EraserTool(this),
      shape: new ShapeTool(this),
      text: new TextTool(this),
      hand: new HandTool(),
      laser: new LaserTool(this),
      snip: new SnipTool(this),
      comment: new CommentTool(this),
      voice: new VoiceTool(this),
      measure: new MeasureTool(this),
    };
    this.tool = this.tools.select;
    this.wireFabric();
    this.wirePointer();
    this.setTool(host.toolName);
    this.setSnapping(toolSettings.select.snap);
  }

  // ---------------------------------------------------------------- geometry

  /** CSS pixels per scene unit. */
  clientToScene(x: number, y: number) {
    const r = this.canvas.upperCanvasEl.getBoundingClientRect();
    const m = this.canvas.viewportTransform;
    const det = m[0] * m[3] - m[1] * m[2];
    const vx = x - r.left - m[4], vy = y - r.top - m[5];
    return { x: (m[3] * vx - m[2] * vy) / det, y: (-m[1] * vx + m[0] * vy) / det };
  }

  get zoom() {
    return Math.sqrt(Math.abs(this.m[0] * this.m[3] - this.m[1] * this.m[2]));
  }

  /** Sets the canvas size (CSS px) and the scene -> CSS transform. */
  setGeometry(w: number, h: number, m: Mat) {
    this.m = m;
    if (Math.abs(w - this.w) > 0.01 || Math.abs(h - this.h) > 0.01 || !this.awake) {
      this.w = w;
      this.h = h;
      if (this.awake) this.canvas.setDimensions({ width: w, height: h });
    }
    this.canvas.setViewportTransform(m as TMat2D);
    this.canvas.calcOffset();
  }

  /** Frees the bitmap memory of a page that is far off screen. Objects stay in memory. */
  sleep() {
    if (!this.awake) return;
    this.cancelToolStroke();
    if (this.canvas.getActiveObject()) {
      this.canvas.discardActiveObject();
      this.host.onSelection(this);
    }
    this.awake = false;
    this.canvas.setDimensions({ width: 1, height: 1 });
    this.el.hidden = true;
  }

  wake() {
    if (this.awake) return;
    this.awake = true;
    this.el.hidden = false;
    this.canvas.setDimensions({ width: this.w, height: this.h });
    this.canvas.calcOffset();
    this.canvas.requestRenderAll();
  }

  /** Scene point -> client (viewport) coordinates. */
  toClient(x: number, y: number) {
    const r = this.el.getBoundingClientRect();
    const [cx, cy] = apply(this.m, x, y);
    return { x: r.left + cx, y: r.top + cy };
  }

  /** Client coordinates -> scene point. */
  toScene(clientX: number, clientY: number) {
    const r = this.el.getBoundingClientRect();
    const [x, y] = apply(invert(this.m), clientX - r.left, clientY - r.top);
    return { x, y };
  }

  /** The page's scene-space rectangle (its size at scale 1). */
  get sceneSize() {
    const inv = invert(this.m);
    const pts = [apply(inv, 0, 0), apply(inv, this.w, 0), apply(inv, 0, this.h), apply(inv, this.w, this.h)];
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }

  // ---------------------------------------------------------------- objects and history

  async load(objects: string[]) {
    await this.restore(objects);
  }

  entry(o: FabricObject): string {
    let s = this.cache.get(o);
    if (!s) {
      s = JSON.stringify((this.canvas as any)._toObject(o, 'toObject', []));
      this.cache.set(o, s);
    }
    return s;
  }

  invalidate(o: FabricObject | undefined) {
    if (!o) return;
    this.cache.delete(o);
    const kids = (o as any)._objects as FabricObject[] | undefined;
    if (kids && o.type === 'activeselection') kids.forEach(k => this.cache.delete(k));
  }

  serialize(): string[] {
    return this.canvas.getObjects().map(o => this.entry(o));
  }

  get count() {
    return this.canvas.getObjects().length;
  }

  commit() {
    if (this.restoring) return;
    const after = this.serialize();
    const before = this.committed;
    if (before.length === after.length && before.every((s, i) => s === after[i])) return;
    this.committed = after;
    this.host.onCommit(this, before, after);
  }

  async restore(list: string[]) {
    const c = this.canvas;
    this.restoring = true;
    try {
      c.discardActiveObject();
      const objs = await util.enlivenObjects<FabricObject>(list.map(s => JSON.parse(s)));
      const prev = c.renderOnAddRemove;
      c.renderOnAddRemove = false;
      c.remove(...c.getObjects());
      c.add(...objs);
      c.renderOnAddRemove = prev;
      objs.forEach((o, i) => this.cache.set(o, list[i]));
      this.committed = list.slice();
      c.requestRenderAll();
    } finally {
      this.restoring = false;
    }
    this.host.onSelection(this);
  }

  // ---------------------------------------------------------------- Fabric events

  private wireFabric() {
    const c = this.canvas;
    c.on('object:added', ({ target }) => {
      if (!target.id) target.id = uid('o');
      if (!this.restoring) this.host.onAdded(this, target);
      if (target.kind === 'ink' || target.kind === 'highlight' || target.kind === 'texthl') target.perPixelTargetFind = true;
      if (target.kind === 'shape' || target.kind === 'ink' || target.kind === 'highlight') target.strokeUniform = true;
      if (target.locked || target.kind === 'texthl' || target.kind === 'comment' || target.kind === 'measure' || target.kind === 'voice') applyLock(target, !!target.locked);
      if (isIcon(target)) target.hoverCursor = 'pointer';
      target.set({ borderColor: '#0f6cbd', cornerColor: '#ffffff', cornerStrokeColor: '#0f6cbd', cornerStyle: 'circle', transparentCorners: false, cornerSize: 9, borderScaleFactor: 1.2 });
    });
    c.on('object:modified', ({ target, action, e }: any) => {
      this.invalidate(target);
      this.commit();
      this.host.onSelection(this);
      if (action === 'drag' && e && 'clientX' in e) void this.host.onDrag(this, e, true);
    });
    c.on('text:changed', ({ target }) => this.invalidate(target));
    c.on('text:editing:exited', ({ target }) => {
      if (!(target as any).text?.trim()) c.remove(target);
      this.invalidate(target);
      this.commit();
    });
    const sel = () => this.host.onSelection(this);
    c.on('selection:created', sel);
    c.on('selection:updated', sel);
    c.on('selection:cleared', sel);
    c.on('object:moving', ({ e }: any) => { sel(); if (e && 'clientX' in e) void this.host.onDrag(this, e, false); });
    c.on('object:scaling', sel);
    c.on('object:rotating', sel);
    c.on('mouse:dblclick', ({ target }) => {
      if (target && (target.kind === 'equation' || target.kind === 'graph' || target.kind === 'comment' || target.kind === 'voice')) this.host.onEdit(this, target);
    });
  }

  // ---------------------------------------------------------------- tools and input

  setTool(name: ToolName) {
    this.tool?.deactivate(this);
    this.tool = this.tools[name];
    this.overIcon = false;
    const c = this.canvas;
    const fabric = this.tool.fabricInput;
    c.selection = fabric && name === 'select' && !toolSettings.select.lasso;
    c.skipTargetFind = !fabric;
    if (!fabric) c.discardActiveObject();
    c.defaultCursor = this.tool.cursor;
    c.hoverCursor = fabric ? (name === 'text' ? 'text' : 'move') : this.tool.cursor;
    c.setCursor(this.tool.cursor);
    this.tool.activate(this);
    c.requestRenderAll();
  }

  get toolName() {
    return this.tool.name;
  }

  applySelectMode() {
    (this.tools.select as SelectTool).applyMode();
    this.canvas.selection = this.tool.name === 'select' && !toolSettings.select.lasso;
  }

  setSnapping(on: boolean) {
    if (on && !this.guides) {
      this.guides = new AligningGuidelines(this.canvas, { margin: 6, width: 1, color: '#0f6cbd', lineDash: [4, 3] });
    } else if (!on && this.guides) {
      this.guides.dispose();
      this.guides = null;
    }
  }

  private scenePoint(e: PointerEvent) {
    const p = this.canvas.getScenePoint(e);
    return { x: p.x, y: p.y, pressure: e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5 };
  }

  private wirePointer() {
    const el = this.canvas.upperCanvasEl;
    el.addEventListener('pointerdown', e => this.onDown(e), true);
    el.addEventListener('pointermove', e => this.onMove(e), true);
    el.addEventListener('pointerup', e => this.onUp(e), true);
    el.addEventListener('pointercancel', e => this.onUp(e), true);
    el.addEventListener('pointerleave', () => this.tool?.leave?.());
    el.addEventListener('contextmenu', e => {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.host.onContext(this, e);
    }, true);
    el.style.touchAction = 'none';
  }

  /** The comment or voice note under the pointer, when a click on it opens it. */
  private iconUnder(e: PointerEvent) {
    return KEEPS_PRESS.has(this.tool.name) || this.host.spaceDown ? null : iconAt(this, this.clientToScene(e.clientX, e.clientY));
  }

  /** Over a comment or voice note the pointer is a hand and a tooltip says what it is, whatever the tool. */
  private showIconHover(e: PointerEvent) {
    const o = e.buttons || e.pointerType === 'touch' ? null : this.iconUnder(e);
    const tip = o ? iconTip(o) : '';
    if (this.el.title !== tip) this.el.title = tip;
    if (!!o === this.overIcon) return;
    this.overIcon = !!o;
    if (!this.tool.fabricInput) this.canvas.defaultCursor = o ? 'pointer' : this.tool.cursor;
    this.canvas.setCursor(o ? 'pointer' : this.tool.cursor);
  }

  private onDown(e: PointerEvent) {
    this.tap = null;
    // The pen's other end erases, whatever the tool.
    if (e.pointerType === 'pen' && (e.button === 5 || e.buttons & 32)) {
      this.canvas.discardActiveObject();
      this.canvas.upperCanvasEl.setPointerCapture(e.pointerId);
      this.toolPointer = e.pointerId;
      this.using = this.tools.eraser;
      this.using.down?.(e, this.scenePoint(e));
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    const icon = e.button === 0 && !e.shiftKey && !e.ctrlKey ? this.iconUnder(e) : null;
    if (icon) this.tap = { id: e.pointerId, x: e.clientX, y: e.clientY, slack: e.pointerType === 'touch' ? 10 : 4, obj: icon, start: null };
    // Fingers scroll the document; pen and mouse draw.
    if (e.pointerType === 'touch' || e.button === 1 || this.host.spaceDown || this.tool.name === 'hand') {
      this.pan = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this.canvas.upperCanvasEl.setPointerCapture(e.pointerId);
      this.canvas.setCursor('grabbing');
      e.stopImmediatePropagation();
      e.preventDefault();
      return;
    }
    if (!this.tool.fabricInput && e.button === 0) {
      // What a right-click selected lets go when you draw on.
      if (this.canvas.getActiveObject()) this.deselect();
      this.canvas.upperCanvasEl.setPointerCapture(e.pointerId);
      const at = this.scenePoint(e);
      const start = () => {
        this.toolPointer = e.pointerId;
        this.using = this.tool;
        this.tool.down?.(e, at);
      };
      if (this.tap) this.tap.start = start;
      else start();
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  }

  private onMove(e: PointerEvent) {
    const tap = this.tap;
    if (tap && e.pointerId === tap.id) {
      if (Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > tap.slack) {
        this.tap = null;
        tap.start?.();
      } else if (tap.start) return void e.stopImmediatePropagation();
    }
    this.showIconHover(e);
    if (this.pan && e.pointerId === this.pan.id) {
      this.host.scrollBy(this.pan.x - e.clientX, this.pan.y - e.clientY);
      this.pan.x = e.clientX;
      this.pan.y = e.clientY;
      e.stopImmediatePropagation();
      return;
    }
    if (this.toolPointer === e.pointerId) {
      const evs = e.getCoalescedEvents?.() ?? [];
      const pts = (evs.length ? evs : [e]).map(ev => this.scenePoint(ev));
      (this.using ?? this.tool).move?.(e, pts);
      e.stopImmediatePropagation();
      return;
    }
    if (!this.tool.fabricInput && e.pointerType !== 'touch') this.tool.hover?.(this.scenePoint(e));
  }

  private onUp(e: PointerEvent) {
    const tap = this.tap;
    if (tap && e.pointerId === tap.id) {
      this.tap = null;
      // After the click has finished: opened earlier, it would close what opens.
      if (e.type === 'pointerup') setTimeout(() => { if (this.canvas.getObjects().includes(tap.obj)) this.host.onIcon(this, tap.obj); }, 0);
      if (tap.start) return void e.stopImmediatePropagation();
    }
    if (this.pan && e.pointerId === this.pan.id) {
      this.pan = null;
      this.canvas.setCursor(this.host.spaceDown ? 'grab' : this.tool.cursor);
      e.stopImmediatePropagation();
      return;
    }
    if (this.toolPointer === e.pointerId) {
      this.toolPointer = null;
      const used = this.using ?? this.tool;
      used.up?.(e);
      if (used !== this.tool) used.leave?.();
      this.using = null;
      e.stopImmediatePropagation();
    }
  }

  private cancelToolStroke() {
    this.tap = null;
    if (this.toolPointer !== null) {
      this.toolPointer = null;
      this.clearTop();
    }
  }

  setSpaceCursor(down: boolean) {
    this.canvas.setCursor(down ? 'grab' : this.tool.cursor);
  }

  capture(rect: { x: number; y: number; w: number; h: number }) {
    this.host.onCapture(this, rect);
  }

  /** The annotations inside a box (CSS px of the layer), drawn k times larger, without the selection. */
  renderArea(k: number, box: { left: number; top: number; width: number; height: number }): HTMLCanvasElement {
    const active = this.canvas.getActiveObject();
    if (active) this.canvas.discardActiveObject();
    // The alignment guides draw on the top canvas before every render, which an export does not have.
    const guides = !!this.guides;
    if (guides) this.setSnapping(false);
    try {
      return this.canvas.toCanvasElement(k, box);
    } finally {
      if (guides) this.setSnapping(true);
      if (active) {
        this.canvas.setActiveObject(active);
        this.canvas.requestRenderAll();
      }
    }
  }

  recordVoice(at: { x: number; y: number }) {
    this.host.onVoice(this, at);
  }

  editNew(o: FabricObject) {
    this.host.onEdit(this, o);
  }

  /** Scene point to window px. */
  sceneToClient(x: number, y: number) {
    const r = this.canvas.upperCanvasEl.getBoundingClientRect();
    const m = this.canvas.viewportTransform;
    return { x: r.left + m[0] * x + m[2] * y + m[4], y: r.top + m[1] * x + m[3] * y + m[5] };
  }

  offerSelect(objs: FabricObject[], loop: FabricObject, at: { x: number; y: number }) {
    showSelectChip(this.sceneToClient(at.x, at.y), () => {
      const c = this.canvas;
      const keep = objs.filter(o => c.getObjects().includes(o));
      if (c.getObjects().includes(loop)) {
        c.remove(loop);
        this.commit();
      }
      this.host.setTool('select');
      if (!keep.length) return;
      c.setActiveObject(keep.length === 1 ? keep[0] : new ActiveSelection(keep, { canvas: c }));
      c.requestRenderAll();
    });
  }

  topContext(): CanvasRenderingContext2D {
    const ctx = this.canvas.contextTop;
    this.clearTop();
    ctx.save();
    const v = this.canvas.viewportTransform;
    ctx.transform(v[0], v[1], v[2], v[3], v[4], v[5]);
    return ctx;
  }

  clearTop() {
    this.canvas.clearContext(this.canvas.contextTop);
  }

  private glow: HTMLCanvasElement | null = null;
  glowContext(): CanvasRenderingContext2D {
    const up = this.canvas.upperCanvasEl;
    this.glow ??= Object.assign(document.createElement('canvas'), { className: 'glow-layer' });
    if (this.glow.previousSibling !== this.el) this.el.after(this.glow);
    if (this.glow.width !== up.width || this.glow.height !== up.height) Object.assign(this.glow, { width: up.width, height: up.height });
    const ctx = this.glow.getContext('2d')!, k = up.width / this.canvas.getWidth();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, up.width, up.height);
    ctx.save();
    ctx.scale(k, k);
    ctx.transform(...this.canvas.viewportTransform);
    return ctx;
  }

  clearGlow() {
    this.glow?.remove();
    this.glow = null;
  }

  get inverted() { return getComputedStyle(this.el).filter.includes('invert'); }

  // ---------------------------------------------------------------- commands

  selected(): FabricObject[] {
    return this.canvas.getActiveObjects();
  }

  /** Adds objects centred on `at` (scene point), selects them and records an undo step. */
  insert(objs: FabricObject[], at: { x: number; y: number }, select = true) {
    const c = this.canvas;
    if (!objs.length) return;
    const g = objs.length > 1 ? new ActiveSelection(objs) : null;
    const box = g ? g.getCenterPoint() : objs[0].getCenterPoint();
    const dx = at.x - box.x, dy = at.y - box.y;
    for (const o of objs) {
      o.set({ left: (o.left ?? 0) + dx, top: (o.top ?? 0) + dy });
      o.setCoords();
    }
    c.discardActiveObject();
    c.add(...objs);
    if (select) {
      if (this.host.toolName !== 'select') this.host.setTool('select');
      c.setActiveObject(objs.length > 1 ? new ActiveSelection(objs, { canvas: c }) : objs[0]);
    }
    c.requestRenderAll();
    this.commit();
  }

  async insertData(data: string[], at: { x: number; y: number } | null, offset = 0) {
    const objs = await util.enlivenObjects<FabricObject>(data.map(s => JSON.parse(s)));
    for (const o of objs) {
      o.id = uid('o');
      if (!at) o.set({ left: (o.left ?? 0) + offset, top: (o.top ?? 0) + offset });
    }
    if (at) this.insert(objs, at);
    else {
      const c = this.canvas;
      c.discardActiveObject();
      c.add(...objs);
      if (this.host.toolName !== 'select') this.host.setTool('select');
      c.setActiveObject(objs.length > 1 ? new ActiveSelection(objs, { canvas: c }) : objs[0]);
      c.requestRenderAll();
      this.commit();
    }
  }

  /** Adds saved objects with their middles at these scene points, and selects them. */
  async insertAt(data: string[], at: { x: number; y: number }[]) {
    const objs = await util.enlivenObjects<FabricObject>(data.map(s => JSON.parse(s))), c = this.canvas;
    objs.forEach((o, i) => o.setPositionByOrigin(new Point(at[i].x, at[i].y), 'center', 'center'));
    c.discardActiveObject();
    c.add(...objs);
    c.setActiveObject(objs.length > 1 ? new ActiveSelection(objs, { canvas: c }) : objs[0]);
    c.requestRenderAll();
    this.commit();
    this.host.onSelection(this);
  }

  selectionData(): string[] {
    return this.selected().map(o => this.entry(o));
  }

  deleteSelection() {
    const objs = this.selected();
    if (!objs.length) return;
    this.canvas.discardActiveObject();
    this.canvas.remove(...objs);
    this.commit();
  }

  selectAll() {
    const objs = this.canvas.getObjects().filter(o => o.selectable !== false);
    if (!objs.length) return;
    this.canvas.setActiveObject(objs.length === 1 ? objs[0] : new ActiveSelection(objs, { canvas: this.canvas }));
    this.canvas.requestRenderAll();
  }

  deselect() {
    if (!this.canvas.getActiveObject()) return;
    const a = this.canvas.getActiveObject() as any;
    if (a?.isEditing) a.exitEditing();
    this.canvas.discardActiveObject();
    this.canvas.requestRenderAll();
  }

  reorder(dir: 'forward' | 'backward' | 'front' | 'back') {
    const c = this.canvas;
    const objs = this.selected();
    if (!objs.length) return;
    const all = c.getObjects();
    const sorted = [...objs].sort((a, b) => all.indexOf(a) - all.indexOf(b));
    if (dir === 'forward' || dir === 'front') sorted.reverse();
    for (const o of sorted) {
      if (dir === 'forward') c.bringObjectForward(o);
      else if (dir === 'backward') c.sendObjectBackwards(o);
      else if (dir === 'front') c.bringObjectToFront(o);
      else c.sendObjectToBack(o);
    }
    c.requestRenderAll();
    this.commit();
  }

  toggleLock() {
    const objs = this.selected();
    if (!objs.length) return;
    const lock = !objs.every(o => o.locked);
    for (const o of objs) {
      applyLock(o, lock);
      this.invalidate(o);
    }
    const active = this.canvas.getActiveObject();
    if (active?.type === 'activeselection') active.set({ hasControls: !lock, lockMovementX: lock, lockMovementY: lock });
    this.canvas.requestRenderAll();
    this.commit();
    this.host.onSelection(this);
  }

  /** Recolours the selection (ink, shapes, text). */
  recolor(color: string) {
    for (const o of this.selected()) {
      if (o.kind === 'ink' || o.kind === 'highlight' || o.kind === 'texthl') o.set({ fill: color });
      else if (o.kind === 'shape') o.set({ stroke: color, fill: o.fill ? color + '33' : '' });
      else if (o.kind === 'text') o.set({ fill: color });
      else continue;
      this.invalidate(o);
    }
    this.canvas.requestRenderAll();
    this.commit();
  }

  /** Bounding box of the selection in client coordinates. */
  selectionClientRect(): DOMRect | null {
    const a = this.canvas.getActiveObject();
    if (!a || !this.awake) return null;
    const pts = a.getCoords().map(p => this.toClient(p.x, p.y));
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    const x = Math.min(...xs), y = Math.min(...ys);
    return new DOMRect(x, y, Math.max(...xs) - x, Math.max(...ys) - y);
  }

  dispose() {
    this.guides?.dispose();
    this.canvas.dispose();
    this.el.remove();
  }
}
