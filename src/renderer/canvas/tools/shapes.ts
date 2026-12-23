// Line, arrow, rectangle, ellipse and triangle. Shift keeps proportions or 15° angles.
// With "Snap to corners" on, both ends snap to corners of other shapes, line ends and
// ellipse edge points within SNAP_PX screen pixels; a ring marks the target.
import { Ellipse, FabricImage, Path, Point, Rect, Textbox, Triangle, util, type FabricObject } from 'fabric';
import type { Surface as Board } from '../surface';
import { toolSettings, type DashStyle, type ShapeKind } from '../settings';
import type { Tool } from '../tool';

type P = { x: number; y: number };

const SNAP_PX = 10;

export class ShapeTool implements Tool {
  readonly name = 'shape' as const;
  fabricInput = false;
  cursor = 'crosshair';
  private start: P | null = null;
  private end: P | null = null;
  private shift = false;

  constructor(private board: Board) {}

  activate() {}
  deactivate(b: Board) {
    this.start = null;
    b.clearTop();
  }

  private targets: P[] = [];
  private snapped: P | null = null;

  /** Returns p moved onto the nearest snap target, and remembers it for the ring. */
  private snap(p: P): P {
    this.snapped = null;
    if (!toolSettings.shape.snap) return p;
    const r = SNAP_PX / this.board.zoom;
    let best = r * r;
    for (const t of this.targets) {
      const d = (t.x - p.x) ** 2 + (t.y - p.y) ** 2;
      if (d <= best) { best = d; this.snapped = t; }
    }
    return this.snapped ? { x: this.snapped.x, y: this.snapped.y } : p;
  }

  private ring(ctx: CanvasRenderingContext2D) {
    if (!this.snapped) return;
    const z = this.board.zoom;
    ctx.beginPath();
    ctx.arc(this.snapped.x, this.snapped.y, 5 / z, 0, Math.PI * 2);
    ctx.lineWidth = 1.5 / z;
    ctx.strokeStyle = '#0f6cbd';
    ctx.fillStyle = 'rgba(15,108,189,0.18)';
    ctx.fill();
    ctx.stroke();
  }

  hover(p: P) {
    if (!toolSettings.shape.snap) return;
    this.targets = snapTargets(this.board.canvas.getObjects());
    this.snap(p);
    const ctx = this.board.topContext();
    this.ring(ctx);
    ctx.restore();
  }

  leave() {
    if (!this.start) this.board.clearTop();
  }

  down(e: PointerEvent, p: P) {
    this.targets = snapTargets(this.board.canvas.getObjects());
    const a = this.snap(p);
    this.start = a;
    this.end = { ...a };
    this.shift = e.shiftKey;
  }

  move(e: PointerEvent, pts: P[]) {
    if (!this.start) return;
    this.shift = e.shiftKey;
    const kind = toolSettings.shape.kind;
    const raw = pts[pts.length - 1];
    const snapped = this.snap(raw);
    this.end = this.snapped ? snapped : constrain(kind, this.start, raw, this.shift);
    const ctx = this.board.topContext();
    drawPreview(ctx, kind, this.start, this.end, this.board.zoom);
    this.ring(ctx);
    ctx.restore();
  }

  up() {
    const { start, end } = this;
    this.start = null;
    this.board.clearTop();
    if (!start || !end) return;
    if (Math.hypot(end.x - start.x, end.y - start.y) * this.board.zoom < 4) return;
    const obj = makeShape(toolSettings.shape.kind, start, end);
    this.board.canvas.add(obj);
    this.board.commit();
  }
}

/** Snap targets in scene units: corners and vertices of shapes, pictures and text boxes, line ends. */
export function snapTargets(objs: FabricObject[]): P[] {
  const out: P[] = [];
  for (const o of objs) {
    if (!o.visible) continue;
    const m = o.calcTransformMatrix();
    const at = (x: number, y: number) => {
      const q = util.transformPoint(new Point(x, y), m);
      out.push({ x: q.x, y: q.y });
    };
    const w = (o.width ?? 0) / 2, h = (o.height ?? 0) / 2;
    if (o instanceof Rect || o instanceof FabricImage || o instanceof Textbox) {
      at(-w, -h); at(w, -h); at(w, h); at(-w, h);
    } else if (o instanceof Triangle) {
      at(0, -h); at(w, h); at(-w, h);
    } else if (o instanceof Ellipse) {
      at(-o.rx, 0); at(o.rx, 0); at(0, -o.ry); at(0, o.ry);
    } else if (o instanceof Path && (o as any).kind === 'shape') {
      // Lines are "M a L b"; arrows start the same way, then draw the head.
      const cmds = o.path as any[];
      const off = o.pathOffset;
      for (const [x, y] of lineEnds(cmds)) at(x - off.x, y - off.y);
    }
  }
  return out;
}

/** Both ends of a line or arrow, from its path. An arrow ends with its head: M, L to the tip, L. */
export function lineEnds(cmds: any[]): [number, number][] {
  const head = cmds.length > 3 && cmds.at(-3)[0] === 'M' && cmds.at(-1)[0] === 'L';
  return [cmds[0], head ? cmds.at(-2) : cmds[1]].filter(Boolean).map(c => [c[1], c[2]]);
}

function constrain(kind: ShapeKind, a: P, b: P, shift: boolean): P {
  if (!shift) return { x: b.x, y: b.y };
  const dx = b.x - a.x, dy = b.y - a.y;
  if (kind === 'line' || kind === 'arrow' || kind === 'arrow2') {
    const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 12)) * (Math.PI / 12);
    const len = Math.hypot(dx, dy);
    return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len };
  }
  const s = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: a.x + Math.sign(dx || 1) * s, y: a.y + Math.sign(dy || 1) * s };
}

/** Dashes and gaps for a line of this width. Dots are dashes of no length with round ends. */
export function dashArray(style: DashStyle, width: number): number[] | undefined {
  return style === 'dash' ? [Math.max(4, width * 3), Math.max(4, width * 3)] : style === 'dot' ? [0.01, Math.max(3, width * 2.2)] : undefined;
}

/** The line of an arrow, with its head (or both). Dashes are part of the path, so the head stays whole. */
function arrowPath(a: P, b: P, width: number, both: boolean, dash?: number[]): string {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const on = (t: number) => `${a.x + ux * t} ${a.y + uy * t}`;
  const size = Math.max(9, width * 4.5), spread = Math.PI / 7;
  const head = (p: P, dir: number) => {
    const ang = Math.atan2(uy * dir, ux * dir), w = (s: number) => `${p.x - size * Math.cos(ang + s)} ${p.y - size * Math.sin(ang + s)}`;
    return ` M ${w(-spread)} L ${p.x} ${p.y} L ${w(spread)}`;
  };
  let line = `M ${on(0)} L ${on(len)}`;
  if (dash) {
    line = '';
    for (let t = 0; t < len; t += dash[0] + dash[1]) line += `${line ? ' ' : ''}M ${on(t)} L ${on(Math.min(len, t + dash[0]))}`;
  }
  return line + (both ? head(a, -1) : '') + head(b, 1);
}

/** Stroke style for a shape: the Shapes tool's settings, or the pen's for a held stroke. */
export type ShapeStyle = { color: string; size: number; fill: boolean; dash?: DashStyle };

export function makeShape(kind: ShapeKind, a: P, b: P, s: ShapeStyle = toolSettings.shape): FabricObject {
  const dash = dashArray(s.dash ?? 'solid', s.size);
  const common = {
    ...(dash ? { strokeDashArray: dash } : {}),
    stroke: s.color,
    strokeWidth: s.size,
    fill: s.fill ? s.color + '33' : '',
    strokeUniform: true,
    strokeLineCap: 'round' as const,
    strokeLineJoin: 'round' as const,
    kind: 'shape' as const,
  };
  const left = Math.min(a.x, b.x), top = Math.min(a.y, b.y);
  const width = Math.abs(b.x - a.x), height = Math.abs(b.y - a.y);
  const box = { left, top, originX: 'left' as const, originY: 'top' as const };
  switch (kind) {
    case 'rect':
      return new Rect({ ...common, ...box, width, height });
    case 'ellipse':
      return new Ellipse({ ...common, ...box, rx: width / 2, ry: height / 2 });
    case 'triangle':
      return new Triangle({ ...common, ...box, width, height });
    case 'line':
      return new Path(`M ${a.x} ${a.y} L ${b.x} ${b.y}`, { ...common, fill: '' });
    case 'arrow':
    case 'arrow2':
      return new Path(arrowPath(a, b, s.size, kind === 'arrow2', dash), { ...common, fill: '', strokeDashArray: null });
  }
}

/** A closed polygon through the points (from "hold to make shapes"). */
export function makePolygon(pts: P[], s: ShapeStyle = toolSettings.shape): FabricObject {
  const d = pts.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ') + ' Z';
  return new Path(d, {
    stroke: s.color,
    strokeWidth: s.size,
    fill: s.fill ? s.color + '33' : '',
    strokeUniform: true,
    strokeLineCap: 'round',
    strokeLineJoin: 'round',
    kind: 'shape',
  } as any);
}

function drawPreview(ctx: CanvasRenderingContext2D, kind: ShapeKind, a: P, b: P, zoom: number) {
  const s = toolSettings.shape;
  ctx.strokeStyle = s.color;
  ctx.lineWidth = s.size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.fillStyle = s.color + '33';
  const dash = dashArray(s.dash, s.size);
  if (kind !== 'arrow' && kind !== 'arrow2') ctx.setLineDash(dash ?? []);
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  ctx.beginPath();
  if (kind === 'rect') ctx.rect(x, y, w, h);
  else if (kind === 'ellipse') ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (kind === 'triangle') {
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
  } else if (kind === 'line') {
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  } else {
    const p = new Path2D(arrowPath(a, b, s.size, kind === 'arrow2', dash));
    ctx.stroke(p);
    return;
  }
  if (s.fill && kind !== 'line') ctx.fill();
  ctx.stroke();
  void zoom;
}
