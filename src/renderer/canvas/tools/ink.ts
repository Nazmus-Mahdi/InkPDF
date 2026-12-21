// Pen and highlighter. Strokes are pressure-sensitive outlines from perfect-freehand,
// stored as filled Fabric paths. The input points are kept on the object (`ink`)
// so the eraser can split a stroke later.
import { highlighterCursor, penCursor } from '../cursors';
import { Path, Point, util, type FabricObject } from 'fabric';
import { getStroke } from 'perfect-freehand';
import type { Surface as Board } from '../surface';
import { isDark } from '../surface';
import type { InkData } from '../props';
import { toolSettings } from '../settings';
import type { Tool } from '../tool';
import { recognize, type Recognized } from '../recognize';
import { makePolygon, makeShape, type ShapeStyle } from './shapes';
import { rulerHook } from '../rulerState';
import { isScribble, underScribble } from '../scribble';
import { insideLoop, isLoop } from '../circleSelect';

/** Keep the pen this still (screen px) for this long (ms) to turn the stroke into a shape. */
const HOLD_PX = 4;
const HOLD_MS = 550;

export function strokeOptions(d: Pick<InkData, 'size' | 'thinning' | 'simulate'>, last = true) {
  return {
    size: d.size,
    thinning: d.thinning,
    smoothing: 0.55,
    streamline: d.thinning ? 0.45 : 0.6,
    simulatePressure: d.simulate,
    last,
    start: { cap: true },
    end: { cap: true },
  };
}

/** Closed SVG path through the outline points, smoothed with quadratic curves. */
export function outlineToSvg(pts: number[][]): string {
  const n = pts.length;
  if (n < 3) return '';
  const f = (v: number) => (Math.round(v * 100) / 100).toString();
  let d = `M ${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    d += ` Q ${f(a[0])} ${f(a[1])} ${f((a[0] + b[0]) / 2)} ${f((a[1] + b[1]) / 2)}`;
  }
  return d + ' Z';
}

export interface InkStyle {
  kind: 'ink' | 'highlight';
  color: string;
  opacity: number;
  composite: GlobalCompositeOperation;
}

/** Builds a stroke object from points in scene coordinates. */
export function makeInkPath(pts: number[][], data: Omit<InkData, 'pts'>, style: InkStyle): Path | null {
  const d = outlineToSvg(getStroke(pts, strokeOptions(data)));
  if (!d) return null;
  const flat: number[] = [];
  for (const p of pts) flat.push(round(p[0]), round(p[1]), round(p[2] ?? 0.5, 100));
  return new Path(d, {
    fill: style.color,
    stroke: null,
    strokeWidth: 0,
    opacity: style.opacity,
    globalCompositeOperation: style.composite,
    kind: style.kind,
    ink: { ...data, pts: flat },
  } as any);
}

/** The stroke's input points mapped to scene coordinates, with the current size. */
export function inkScenePoints(o: FabricObject): { pts: number[][]; size: number } | null {
  const ink = o.ink;
  if (!ink) return null;
  const m = o.calcTransformMatrix();
  const off = (o as Path).pathOffset;
  const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  const pts: number[][] = [];
  for (let i = 0; i < ink.pts.length; i += 3) {
    const p = util.transformPoint(new Point(ink.pts[i] - off.x, ink.pts[i + 1] - off.y), m);
    pts.push([p.x, p.y, ink.pts[i + 2]]);
  }
  return { pts, size: ink.size * scale };
}

export function styleOf(o: FabricObject): InkStyle {
  return {
    kind: o.kind === 'highlight' ? 'highlight' : 'ink',
    color: o.fill as string,
    opacity: o.opacity ?? 1,
    composite: (o.globalCompositeOperation ?? 'source-over') as GlobalCompositeOperation,
  };
}

function round(v: number, k = 100) {
  return Math.round(v * k) / k;
}

export class InkTool implements Tool {
  fabricInput = false;
  get cursor() {
    return this.name === 'pen' ? penCursor(toolSettings.pen.color) : highlighterCursor(toolSettings.highlighter.color);
  }
  private pts: number[][] = [];
  private simulate = true;
  private active = false;
  /** Set once a held stroke has been recognized; the stroke is then drawn as this. */
  private shape: Recognized | null = null;
  private still: { x: number; y: number } | null = null;
  private holdTimer: number | undefined;
  private holdSeq = 0;
  /** Set when the stroke started next to the ruler: its edge in scene units. */
  private ruled: { ax: number; ay: number; dx: number; dy: number } | null = null;

  constructor(readonly name: 'pen' | 'highlighter', private board: Board) {}

  activate() {}
  deactivate(b: Board) {
    this.active = false;
    this.shape = null;
    clearTimeout(this.holdTimer);
    b.clearTop();
  }

  private get holdOn() {
    return this.name === 'pen' ? toolSettings.pen.hold : toolSettings.highlighter.hold;
  }

  /** Restarts the hold timer whenever the pen moves more than HOLD_PX. */
  private watchHold(p: { x: number; y: number }) {
    if (!this.holdOn || this.shape) return;
    const tol = HOLD_PX / this.board.zoom;
    if (this.still && Math.hypot(p.x - this.still.x, p.y - this.still.y) <= tol) return;
    this.still = { x: p.x, y: p.y };
    const seq = ++this.holdSeq;
    clearTimeout(this.holdTimer);
    // After a busy moment, pen moves can still be waiting when the timer fires. They are handled
    // before the next frame, so check there that the pen really stayed still.
    this.holdTimer = setTimeout(() => requestAnimationFrame(() => { if (seq === this.holdSeq) this.onHold(); }), HOLD_MS) as unknown as number;
  }

  private onHold() {
    if (!this.active || this.shape) return;
    const pts = this.pts.map(p => ({ x: p[0], y: p[1] }));
    const r = recognize(pts, 12 / this.board.zoom);
    if (!r) return;
    // The highlighter only straightens; it has no shapes.
    if (this.name === 'highlighter' && r.kind !== 'line') return;
    this.shape = r;
    this.draw();
  }

  private shapeStyle(): ShapeStyle {
    return { color: toolSettings.pen.color, size: toolSettings.pen.size, fill: false };
  }

  /** Points of a straight stroke from a to b, for the highlighter. */
  private straight(a: { x: number; y: number }, b: { x: number; y: number }): number[][] {
    const n = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2));
    const out: number[][] = [];
    for (let i = 0; i <= n; i++) out.push([a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n, 0.5]);
    return out;
  }

  private shapeObject(r: Recognized): FabricObject | null {
    if (this.name === 'highlighter') {
      return r.kind === 'line' ? makeInkPath(this.straight(r.a, r.b), this.data(), this.style()) : null;
    }
    if (r.kind === 'polygon') return makePolygon(r.pts, this.shapeStyle());
    return makeShape(r.kind, r.a, r.b, this.shapeStyle());
  }

  private data() {
    const hl = this.name === 'highlighter';
    const s = hl ? toolSettings.highlighter : toolSettings.pen;
    return { size: s.size, thinning: hl ? 0 : 0.55, simulate: hl ? false : this.simulate };
  }

  private style(): InkStyle {
    if (this.name === 'highlighter') {
      const paper = this.board.note?.paper ?? '#ffffff';
      return {
        kind: 'highlight',
        color: toolSettings.highlighter.color,
        opacity: toolSettings.highlighter.opacity,
        composite: isDark(paper) ? 'source-over' : 'multiply',
      };
    }
    return { kind: 'ink', color: toolSettings.pen.color, opacity: 1, composite: 'source-over' };
  }

  /** Moves a point onto the ruler's edge when the stroke follows the ruler. */
  private onRuler(p: { x: number; y: number; pressure: number }): number[] {
    const r = this.ruled;
    if (!r) return [p.x, p.y, p.pressure];
    const t = ((p.x - r.ax) * r.dx + (p.y - r.ay) * r.dy) / (r.dx * r.dx + r.dy * r.dy);
    return [r.ax + t * r.dx, r.ay + t * r.dy, p.pressure];
  }

  down(e: PointerEvent, p: { x: number; y: number; pressure: number }) {
    this.simulate = e.pointerType !== 'pen';
    const edge = rulerHook.near?.(e.clientX, e.clientY);
    this.ruled = null;
    if (edge && this.board.clientToScene) {
      const a = this.board.clientToScene(edge.a.x, edge.a.y), b = this.board.clientToScene(edge.b.x, edge.b.y);
      this.ruled = { ax: a.x, ay: a.y, dx: b.x - a.x, dy: b.y - a.y };
    }
    this.pts = [this.onRuler(p)];
    this.active = true;
    this.shape = null;
    this.still = null;
    this.watchHold(p);
    this.draw();
  }

  move(_e: PointerEvent, pts: { x: number; y: number; pressure: number }[]) {
    if (!this.active) return;
    if (this.shape) {
      // After the snap, a line's far end still follows the pen.
      if (this.shape.kind === 'line' && pts.length) {
        const [x, y] = this.onRuler(pts[pts.length - 1]);
        this.shape = { kind: 'line', a: this.shape.a, b: { x, y } };
        this.draw();
      }
      return;
    }
    for (const p of pts) this.pts.push(this.onRuler(p));
    if (pts.length) this.watchHold(pts[pts.length - 1]);
    this.draw();
  }

  up() {
    if (!this.active) return;
    this.active = false;
    clearTimeout(this.holdTimer);
    // Scribble to erase: a back-and-forth scrub over ink erases it, and is not kept itself.
    if (this.name === 'pen' && !this.shape && toolSettings.pen.scribble) {
      const pts = this.pts.map(p => ({ x: p[0], y: p[1] }));
      if (isScribble(pts, this.board.zoom)) {
        const under = underScribble(this.board.canvas.getObjects(), pts);
        if (under.length) {
          this.board.clearTop();
          this.board.canvas.remove(...under);
          this.board.commit();
          this.pts = [];
          return;
        }
      }
    }
    // Circle to select: a loop around existing notes offers to select them.
    let circled: FabricObject[] = [];
    if (this.name === 'pen' && !this.shape && toolSettings.pen.circle && this.board.offerSelect) {
      const pts = this.pts.map(p => ({ x: p[0], y: p[1] }));
      if (isLoop(pts, this.board.zoom)) circled = insideLoop(this.board.canvas.getObjects(), pts);
    }
    const obj = this.shape ? this.shapeObject(this.shape) : makeInkPath(this.pts, this.data(), this.style());
    this.shape = null;
    this.board.clearTop();
    if (obj) {
      this.board.canvas.add(obj);
      this.board.commit();
      if (circled.length) {
        const end = this.pts[this.pts.length - 1];
        this.board.offerSelect!(circled, obj, { x: end[0], y: end[1] });
      }
    }
    this.pts = [];
  }

  private draw() {
    const ctx = this.board.topContext();
    if (this.shape && this.name === 'pen') {
      const r = this.shape;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = toolSettings.pen.size;
      ctx.strokeStyle = toolSettings.pen.color;
      ctx.beginPath();
      if (r.kind === 'polygon') {
        r.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.closePath();
      } else if (r.kind === 'line') {
        ctx.moveTo(r.a.x, r.a.y);
        ctx.lineTo(r.b.x, r.b.y);
      } else {
        const x = Math.min(r.a.x, r.b.x), y = Math.min(r.a.y, r.b.y);
        const w = Math.abs(r.b.x - r.a.x), h = Math.abs(r.b.y - r.a.y);
        if (r.kind === 'rect') ctx.rect(x, y, w, h);
        else ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      }
      ctx.stroke();
      ctx.restore();
      return;
    }
    const st = this.style();
    if (this.shape && this.shape.kind === 'line') {
      const d = outlineToSvg(getStroke(this.straight(this.shape.a, this.shape.b), strokeOptions(this.data())));
      if (d) {
        ctx.globalAlpha = st.opacity;
        ctx.fillStyle = st.color;
        ctx.fill(new Path2D(d));
      }
      ctx.restore();
      return;
    }
    const d = outlineToSvg(getStroke(this.pts, strokeOptions(this.data(), false)));
    if (d) {
      ctx.globalAlpha = st.opacity;
      ctx.fillStyle = st.color;
      ctx.fill(new Path2D(d));
    }
    ctx.restore();
  }
}
