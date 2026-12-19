// Measure: lengths and areas on drawings, plans and maps (like Acrobat's measuring tool).
// Drag for a distance; click corner by corner for an area (double-click, or click the first
// corner, to close it). The value uses the document's scale: by default real paper size, or
// a scale set from a line of known length ("Set scale from a line…").
import { FabricText, Group, Path } from 'fabric';
import type { Surface as Board } from '../surface';
import { toolSettings } from '../settings';
import type { Tool } from '../tool';

export type MeasureUnit = 'mm' | 'cm' | 'm' | 'km' | 'in' | 'ft';
export const MEASURE_UNITS: MeasureUnit[] = ['mm', 'cm', 'm', 'km', 'in', 'ft'];
const UNIT_MM: Record<MeasureUnit, number> = { mm: 1, cm: 10, m: 1000, km: 1e6, in: 25.4, ft: 304.8 };
const PT_MM = 25.4 / 72;

/** 1 mm on the paper is `ratio` mm in real life; values are shown in `unit`. */
export interface MeasureScale { ratio: number; unit: MeasureUnit }
export const PAPER_SCALE: MeasureScale = { ratio: 1, unit: 'mm' };

/** What the App provides: the open document's scale, and a calibration in progress. */
export const measureHook: {
  scale: () => MeasureScale;
  /** Set while "Set scale from a line…" waits for the line; gets its length in points. */
  calibrate: ((lengthPt: number) => void) | null;
} = { scale: () => PAPER_SCALE, calibrate: null };

export function realLength(pt: number, s: MeasureScale) {
  return (pt * PT_MM * s.ratio) / UNIT_MM[s.unit];
}
export function realArea(pt2: number, s: MeasureScale) {
  return (pt2 * PT_MM * PT_MM * s.ratio * s.ratio) / (UNIT_MM[s.unit] * UNIT_MM[s.unit]);
}
/** The ratio that makes a line `lengthPt` long on the page measure `real` `unit`. */
export function ratioFor(lengthPt: number, real: number, unit: MeasureUnit) {
  return (real * UNIT_MM[unit]) / (lengthPt * PT_MM);
}

export function formatValue(v: number) {
  const a = Math.abs(v);
  const s = a >= 1000 ? v.toFixed(0) : a >= 100 ? v.toFixed(1) : a >= 10 ? v.toFixed(2) : v.toFixed(3);
  // Thousands separators; no trailing zeros after the point.
  const [i, d] = s.split('.');
  const di = d ? d.replace(/0+$/, '') : '';
  return Number(i).toLocaleString('en-US') + (di ? '.' + di : '');
}
export function formatScale(s: MeasureScale) {
  return s.ratio === 1 && s.unit === 'mm' ? 'Paper size' : `1 : ${formatValue(s.ratio)}`;
}

type P = { x: number; y: number };

function polyLength(p: P[]) {
  let l = 0;
  for (let i = 1; i < p.length; i++) l += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y);
  return l;
}
function polyArea(p: P[]) {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    a += p[i].x * q.y - q.x * p[i].y;
  }
  return Math.abs(a) / 2;
}
function centroid(p: P[]): P {
  let x = 0, y = 0;
  for (const q of p) { x += q.x; y += q.y; }
  return { x: x / p.length, y: y / p.length };
}

export function measureLabel(pts: P[], closed: boolean, s = measureHook.scale()) {
  if (closed) return `${formatValue(realArea(polyArea(pts), s))} ${s.unit}²`;
  return `${formatValue(realLength(polyLength(pts), s))} ${s.unit}`;
}

/** A finished measurement: the line or outline with its value, as one object. */
export function makeMeasure(pts: P[], closed: boolean, color = toolSettings.measure.color, label = measureLabel(pts, closed)): Group {
  const parts: (Path | FabricText)[] = [];
  const d = pts.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ') + (closed ? ' Z' : '');
  parts.push(new Path(d, {
    stroke: color, strokeWidth: 1.2, fill: closed ? color + '1f' : '', strokeLineCap: 'round', strokeLineJoin: 'round', objectCaching: false,
  }));
  let at: P, angle = 0;
  if (!closed) {
    // End ticks, square to the line, like a drawing's dimension line.
    const [a, b] = [pts[0], pts[pts.length - 1]];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len * 5, ny = (b.x - a.x) / len * 5;
    parts.push(new Path(`M ${a.x - nx} ${a.y - ny} L ${a.x + nx} ${a.y + ny} M ${b.x - nx} ${b.y - ny} L ${b.x + nx} ${b.y + ny}`, {
      stroke: color, strokeWidth: 1.2, fill: '', strokeLineCap: 'round',
    }));
    at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    // Keep the label readable: never upside down.
    if (angle > 90) angle -= 180;
    if (angle <= -90) angle += 180;
  } else at = centroid(pts);
  parts.push(new FabricText(label, {
    left: at.x, top: at.y, originX: 'center', originY: closed ? 'center' : 'bottom', angle,
    fontSize: 10, fontFamily: 'Segoe UI, system-ui, sans-serif', fontWeight: '600', fill: color,
    backgroundColor: 'rgba(255,255,255,0.85)',
  }));
  const g = new Group(parts, { kind: 'measure', measure: { pts: pts.flatMap(p => [p.x, p.y]), closed, label } } as any);
  g.set({ hasControls: false, lockScalingX: true, lockScalingY: true, lockRotation: true });
  return g;
}

export class MeasureTool implements Tool {
  readonly name = 'measure' as const;
  fabricInput = false;
  cursor = 'crosshair';
  private start: P | null = null;
  private end: P | null = null;
  private shift = false;
  /** Corners of an area being drawn. */
  private corners: P[] = [];
  private hoverAt: P | null = null;
  private lastDown = 0;

  constructor(private board: Board) {}

  activate() {}
  deactivate(b: Board) {
    this.start = this.end = null;
    this.corners = [];
    this.hoverAt = null;
    b.clearTop();
  }

  private get area() {
    return toolSettings.measure.mode === 'area' && !measureHook.calibrate;
  }

  down(e: PointerEvent, p: P) {
    if (this.area) return this.areaDown(e, p);
    this.start = { x: p.x, y: p.y };
    this.end = { ...this.start };
    this.shift = e.shiftKey;
  }

  move(e: PointerEvent, pts: P[]) {
    if (!pts.length) return;
    const p = pts[pts.length - 1];
    if (this.area) return this.hover(p);
    if (!this.start) return;
    this.shift = e.shiftKey;
    this.end = this.snap(this.start, p);
    this.preview([this.start, this.end], false);
  }

  hover(p: P) {
    if (!this.area || !this.corners.length) return;
    this.hoverAt = { x: p.x, y: p.y };
    this.preview([...this.corners, this.hoverAt], this.corners.length >= 2);
  }

  up() {
    if (this.area) return;
    const { start, end } = this;
    this.start = this.end = null;
    this.board.clearTop();
    if (!start || !end) return;
    const len = Math.hypot(end.x - start.x, end.y - start.y);
    if (len * this.board.zoom < 4) return;
    if (measureHook.calibrate) {
      const done = measureHook.calibrate;
      measureHook.calibrate = null;
      done(len);
      return;
    }
    this.board.canvas.add(makeMeasure([start, end], false));
    this.board.commit();
  }

  leave() {
    if (this.area && this.corners.length) this.preview(this.corners, false);
  }

  private areaDown(_e: PointerEvent, p: P) {
    const now = performance.now();
    const z = this.board.zoom;
    const first = this.corners[0];
    const double = now - this.lastDown < 350;
    this.lastDown = now;
    const nearFirst = first && Math.hypot(p.x - first.x, p.y - first.y) * z < 8;
    if ((nearFirst || double) && this.corners.length >= 3) {
      // A double-click adds the same corner twice: drop the duplicate.
      const last = this.corners[this.corners.length - 1];
      const pts = this.corners.filter((q, i) => i === 0 || Math.hypot(q.x - this.corners[i - 1].x, q.y - this.corners[i - 1].y) * z > 2);
      if (double && last && Math.hypot(p.x - last.x, p.y - last.y) * z > 8) pts.push({ x: p.x, y: p.y });
      this.finishArea(pts);
      return;
    }
    if (double) return;
    this.corners.push({ x: p.x, y: p.y });
    this.preview(this.corners, false);
  }

  private finishArea(pts: P[]) {
    this.corners = [];
    this.hoverAt = null;
    this.board.clearTop();
    if (pts.length < 3) return;
    this.board.canvas.add(makeMeasure(pts, true));
    this.board.commit();
  }

  /** Shift keeps a distance to steps of 15°. */
  private snap(a: P, b: P): P {
    if (!this.shift) return { x: b.x, y: b.y };
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const step = Math.PI / 12;
    const ang = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / step) * step;
    return { x: a.x + len * Math.cos(ang), y: a.y + len * Math.sin(ang) };
  }

  private preview(pts: P[], closed: boolean) {
    const z = this.board.zoom;
    const color = toolSettings.measure.color;
    const ctx = this.board.topContext();
    ctx.lineWidth = 1.5 / z;
    ctx.strokeStyle = color;
    ctx.setLineDash(measureHook.calibrate ? [6 / z, 4 / z] : []);
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    if (closed) {
      ctx.closePath();
      ctx.fillStyle = color + '1f';
      ctx.fill();
    }
    ctx.stroke();
    ctx.setLineDash([]);
    for (const p of this.area ? pts.slice(0, this.corners.length) : []) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3 / z, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.stroke();
    }
    if (pts.length >= 2) {
      const label = measureHook.calibrate ? 'Line for the scale' : measureLabel(pts, closed);
      const at = closed ? centroid(pts) : pts[pts.length - 1];
      ctx.font = `600 ${12 / z}px Segoe UI, system-ui, sans-serif`;
      const w = ctx.measureText(label).width;
      const x = at.x + 10 / z, y = at.y - 10 / z;
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fillRect(x - 3 / z, y - 13 / z, w + 6 / z, 17 / z);
      ctx.fillStyle = color;
      ctx.fillText(label, x, y);
    }
    ctx.restore();
  }
}
