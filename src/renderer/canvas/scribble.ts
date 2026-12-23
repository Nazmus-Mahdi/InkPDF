// Scribble to erase (like GoodNotes and Notability): scrub back and forth with the pen over
// what you wrote, and the ink under the scribble is erased; the scribble itself is not kept.
// A stroke counts as a scribble only when it goes back and forth along one line at least
// five times, nearly full length each time. Normal writing moves on across the page and turns
// only a few times, so it never counts; and a scribble over empty paper stays as ink.
import type { FabricObject } from 'fabric';

type P = { x: number; y: number };

/** Kinds a scribble can erase. Pictures, stamps, notes and math are left alone. */
const ERASABLE = new Set(['ink', 'highlight', 'shape', 'text', 'measure']);

/** How many times the stroke turns back along its main direction (with full-length passes). */
export function scribbleTurns(pts: P[], zoom = 1): number {
  if (pts.length < 12) return 0;
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p.x; cy += p.y; }
  cx /= pts.length; cy /= pts.length;
  let cxx = 0, cyy = 0, cxy = 0;
  for (const p of pts) {
    const dx = p.x - cx, dy = p.y - cy;
    cxx += dx * dx; cyy += dy * dy; cxy += dx * dy;
  }
  const a = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  const ux = Math.cos(a), uy = Math.sin(a);
  const u = pts.map(p => (p.x - cx) * ux + (p.y - cy) * uy);
  const extent = Math.max(...u) - Math.min(...u);
  // Too small to be a deliberate scribble (under about 25 screen px).
  if (extent * zoom < 25) return 0;
  // A pass must cover most of the scribble's length to count.
  const need = Math.max(extent * 0.45, 6 / zoom);
  let turns = 0, dir = 0, ext = u[0], mn = u[0], mx = u[0];
  for (const v of u) {
    if (dir === 0) {
      mn = Math.min(mn, v); mx = Math.max(mx, v);
      if (v - mn > need) { dir = 1; ext = v; } else if (mx - v > need) { dir = -1; ext = v; }
    } else if (dir > 0) {
      if (v > ext) ext = v;
      else if (ext - v > need) { turns++; dir = -1; ext = v; }
    } else {
      if (v < ext) ext = v;
      else if (v - ext > need) { turns++; dir = 1; ext = v; }
    }
  }
  return turns;
}

export function isScribble(pts: P[], zoom = 1) {
  return scribbleTurns(pts, zoom) >= 4;
}

export interface Box { left: number; top: number; width: number; height: number }

/** Tells whether a box is mostly under the scribble: at least 40% of it lies in the scribble's box. */
export function scribbleCovers(pts: P[]): (box: Box) => boolean {
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const s = { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
  return r => {
    // Thin lines still have some area.
    const l = r.left - 1, t = r.top - 1, rr = r.left + r.width + 1, bb = r.top + r.height + 1;
    const w = Math.max(0, Math.min(rr, s.r) - Math.max(l, s.l)), h = Math.max(0, Math.min(bb, s.b) - Math.max(t, s.t));
    return w * h >= 0.4 * (rr - l) * (bb - t);
  };
}

/** The objects mostly under the scribble. */
export function underScribble(objects: FabricObject[], pts: P[]): FabricObject[] {
  const covers = scribbleCovers(pts);
  return objects.filter(o => ERASABLE.has(o.kind ?? '') && !o.locked && covers(o.getBoundingRect()));
}
