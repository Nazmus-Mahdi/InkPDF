// Handwriting inside a note. A drawing is an ordinary .svg picture next to the note, embedded with
// ![[Drawing ….svg]], so Obsidian shows it too. The pen strokes themselves are kept inside the same
// file (<metadata>), so Ink PDF can open the drawing again and go on writing. This file is the model:
// no DOM, unit-tested in tools/unit.mjs. The box you write in is drawingPad.ts.
import { getStroke } from 'perfect-freehand';
import { outlineToSvg } from '../canvas/outline';
import { isScribble, scribbleCovers } from '../canvas/scribble';

export type Paper = 'plain' | 'lines' | 'grid';

export interface Stroke {
  /** Colour, #rrggbb. */
  c: string;
  /** Pen width in drawing units. */
  w: number;
  /** x, y, pressure (0 to 1) of every point, one after another. */
  p: number[];
  /** A highlighter stroke: see-through, one width. */
  hl?: 1;
}

export interface Drawing {
  w: number;
  h: number;
  paper: Paper;
  strokes: Stroke[];
}

export const WIDTH = 720;
export const HEIGHT = 280;
export const MIN_HEIGHT = 80;
export const MAX_HEIGHT = 4000;
const MAX_STROKES = 20000;

export const newDrawing = (): Drawing => ({ w: WIDTH, h: HEIGHT, paper: 'plain', strokes: [] });

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** The stroke's filled outline, as SVG path data. */
export function strokePath(s: Stroke, last = true): string {
  const pts: number[][] = [];
  for (let i = 0; i + 2 < s.p.length; i += 3) pts.push([s.p[i], s.p[i + 1], s.p[i + 2]]);
  if (!pts.length) return '';
  // A tap makes a dot (an outline needs some length).
  if (pts.length === 1) pts.push([pts[0][0] + 0.1, pts[0][1] + 0.1, pts[0][2]]);
  const even = pts.every(p => p[2] === 0.5);
  return outlineToSvg(getStroke(pts, s.hl
    ? { size: s.w, thinning: 0, smoothing: 0.5, streamline: 0.4, simulatePressure: false, last }
    : { size: s.w, thinning: 0.55, smoothing: 0.55, streamline: 0.45, simulatePressure: even, last }));
}

/** Ruled lines or squares behind the writing. */
export function paperPath(d: Drawing): string {
  if (d.paper === 'plain') return '';
  const step = d.paper === 'lines' ? 36 : 24;
  let out = '';
  for (let y = step; y < d.h; y += step) out += `M0 ${y}H${d.w}`;
  if (d.paper === 'grid') for (let x = step; x < d.w; x += step) out += `M${x} 0V${d.h}`;
  return out;
}

export const PAPER_COLOR = '#dfe5ee';

/** The drawing as an SVG file: a white sheet, the strokes as shapes, and the pen data for editing it again. */
export function toSvg(d: Drawing): string {
  const data = JSON.stringify({ v: 1, w: d.w, h: d.h, paper: d.paper, strokes: d.strokes.map(s => ({ c: s.c, w: s.w, ...(s.hl ? { hl: 1 } : {}), p: s.p.map((v, i) => (i % 3 === 2 ? r2(v) : r1(v))) })) });
  const lines = paperPath(d);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${d.w}" height="${d.h}" viewBox="0 0 ${d.w} ${d.h}">`,
    `<metadata id="ink-pdf-drawing">${data}</metadata>`,
    `<rect width="${d.w}" height="${d.h}" rx="6" fill="#ffffff"/>`,
    ...(lines ? [`<path d="${lines}" fill="none" stroke="${PAPER_COLOR}" stroke-width="1"/>`] : []),
    ...d.strokes.map(s => {
      const p = strokePath(s);
      return p ? `<path d="${p}" fill="${s.c}"${s.hl ? ' fill-opacity="0.38"' : ''}/>` : '';
    }).filter(Boolean),
    '</svg>',
    '',
  ].join('\n');
}

const num = (v: unknown, lo: number, hi: number, or: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or);

/** Reads a drawing back from its file. Null when the picture wasn't drawn here (any other .svg). */
export function fromSvg(svg: string): Drawing | null {
  const m = /<metadata id="ink-pdf-drawing">([\s\S]*?)<\/metadata>/.exec(svg);
  if (!m) return null;
  try {
    const j = JSON.parse(m[1]);
    if (!j || !Array.isArray(j.strokes)) return null;
    const strokes: Stroke[] = [];
    for (const s of j.strokes.slice(0, MAX_STROKES)) {
      if (!s || !Array.isArray(s.p) || !/^#[0-9a-f]{6}$/i.test(s.c)) continue;
      const p = s.p.map((v: unknown) => num(v, -5000, 5000, NaN));
      if (p.some(Number.isNaN) || p.length < 3) continue;
      strokes.push({ c: s.c, w: num(s.w, 0.5, 60, 3), p: p.slice(0, p.length - (p.length % 3)), ...(s.hl ? { hl: 1 as const } : {}) });
    }
    return { w: num(j.w, 100, 4000, WIDTH), h: num(j.h, MIN_HEIGHT, MAX_HEIGHT, HEIGHT), paper: ['lines', 'grid'].includes(j.paper) ? j.paper : 'plain', strokes };
  } catch {
    return null;
  }
}

/** Strokes the eraser touches: any part of the stroke within `r` of the line from a to b. */
export function strokesAt(d: Drawing, ax: number, ay: number, bx: number, by: number, r: number): Stroke[] {
  return d.strokes.filter(s => {
    const reach = r + s.w / 2;
    for (let i = 0; i + 2 < s.p.length; i += 3) {
      const j = i + 3 < s.p.length ? i + 3 : i;
      if (segDist(s.p[i], s.p[i + 1], s.p[j], s.p[j + 1], ax, ay, bx, by) <= reach) return true;
    }
    return false;
  });
}

/** Scribble to erase, as on a PDF: the strokes under `s` when it is a back-and-forth scrub, else none. `zoom`: screen px per drawing unit. */
export function scribbledOut(d: Drawing, s: Stroke, zoom = 1): Stroke[] {
  if (s.hl) return [];
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i + 2 < s.p.length; i += 3) pts.push({ x: s.p[i], y: s.p[i + 1] });
  if (!isScribble(pts, zoom)) return [];
  const covers = scribbleCovers(pts);
  return d.strokes.filter(o => {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (let i = 0; i + 2 < o.p.length; i += 3) {
      l = Math.min(l, o.p[i]); r = Math.max(r, o.p[i]);
      t = Math.min(t, o.p[i + 1]); b = Math.max(b, o.p[i + 1]);
    }
    return covers({ left: l - o.w / 2, top: t - o.w / 2, width: r - l + o.w, height: b - t + o.w });
  });
}

function ptSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** Distance between two line pieces (0 when they cross). */
function segDist(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  if (o(ax, ay, bx, by, cx, cy) * o(ax, ay, bx, by, dx, dy) < 0 && o(cx, cy, dx, dy, ax, ay) * o(cx, cy, dx, dy, bx, by) < 0) return 0;
  return Math.min(ptSeg(ax, ay, cx, cy, dx, dy), ptSeg(bx, by, cx, cy, dx, dy), ptSeg(cx, cy, ax, ay, bx, by), ptSeg(dx, dy, ax, ay, bx, by));
}

/** The lowest point any stroke reaches (0 when empty): the box can't be made shorter than this. */
export function inkBottom(d: Drawing): number {
  let y = 0;
  for (const s of d.strokes) for (let i = 1; i < s.p.length; i += 3) y = Math.max(y, s.p[i] + s.w / 2);
  return y;
}

/** An open drawing: its data, undo history, and whether it differs from the file. Shared by every box that shows it. */
export class DrawingDoc {
  private past: string[] = [];
  private future: string[] = [];
  private savedAs: string | null;
  private subs = new Set<() => void>();
  /** Opens the pen tools as soon as the box shows (a drawing just added). */
  startEditing = false;

  /** `isNew`: not a file yet; it is written when the note is saved. */
  constructor(public rel: string, public data: Drawing, isNew: boolean, public mtime = 0) {
    this.savedAs = isNew ? null : this.key();
  }

  private key() {
    return JSON.stringify(this.data);
  }

  get dirty() {
    return this.savedAs === null || this.savedAs !== this.key();
  }

  get isNew() {
    return this.savedAs === null;
  }

  markSaved(mtime: number) {
    this.mtime = mtime;
    this.savedAs = this.key();
  }

  /** Changes the drawing as one Undo step. */
  change(fn: (d: Drawing) => void) {
    const before = this.key();
    fn(this.data);
    if (this.key() === before) return;
    this.past.push(before);
    if (this.past.length > 200) this.past.shift();
    this.future = [];
    this.emit();
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  undo() { this.step(this.past, this.future); }
  redo() { this.step(this.future, this.past); }

  private step(from: string[], to: string[]) {
    const s = from.pop();
    if (s === undefined) return;
    to.push(this.key());
    this.data = JSON.parse(s);
    this.emit();
  }

  on(fn: () => void): () => void {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  private emit() {
    for (const f of [...this.subs]) f();
  }
}
