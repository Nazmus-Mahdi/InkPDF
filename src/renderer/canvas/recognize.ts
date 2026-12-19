// Shape recognition for "hold to make shapes": a hand-drawn stroke is matched to a
// straight line, an ellipse, a rectangle or a polygon (3 to 6 corners). Pure geometry;
// points are in scene units, and every threshold is relative to the stroke's size.

export type P = { x: number; y: number };

export type Recognized =
  | { kind: 'line'; a: P; b: P }
  | { kind: 'ellipse'; a: P; b: P }
  | { kind: 'rect'; a: P; b: P }
  | { kind: 'polygon'; pts: P[] };

const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);

function length(pts: P[]): number {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]);
  return L;
}

/** Distance from p to the segment a-b. */
function segDist(p: P, a: P, b: P): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (!l2) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Ramer–Douglas–Peucker simplification of an open polyline. */
function simplify(pts: P[], eps: number): P[] {
  if (pts.length < 3) return pts.slice();
  let worst = 0, at = 0;
  const a = pts[0], b = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(pts[i], a, b);
    if (d > worst) { worst = d; at = i; }
  }
  if (worst <= eps) return [a, b];
  const left = simplify(pts.slice(0, at + 1), eps);
  const right = simplify(pts.slice(at), eps);
  return left.slice(0, -1).concat(right);
}

/** Corners of a closed stroke: simplify from the point farthest from the start, so the
 *  seam where the pen started is not counted as a corner of its own. */
function corners(pts: P[], eps: number): P[] {
  const ring = pts.slice();
  if (dist(ring[0], ring[ring.length - 1]) > 0) ring.push(ring[0]);
  let far = 0, fd = 0;
  for (let i = 0; i < ring.length; i++) {
    const d = dist(ring[i], ring[0]);
    if (d > fd) { fd = d; far = i; }
  }
  const half1 = simplify(ring.slice(0, far + 1), eps);
  const half2 = simplify(ring.slice(far), eps);
  let poly = half1.slice(0, -1).concat(half2.slice(0, -1));
  // Drop near-straight vertices (also merges the start seam into its neighbours).
  let changed = true;
  while (changed && poly.length > 3) {
    changed = false;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[(i - 1 + poly.length) % poly.length], q = poly[i], r = poly[(i + 1) % poly.length];
      if (segDist(q, p, r) < eps || dist(p, q) < eps * 1.5) {
        poly.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return poly;
}

/** Mean relative misfit of the points to the ellipse inscribed in their bounding box. */
function ellipseError(pts: P[], box: { x0: number; y0: number; x1: number; y1: number }): number {
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2;
  const rx = (box.x1 - box.x0) / 2, ry = (box.y1 - box.y0) / 2;
  if (rx <= 0 || ry <= 0) return Infinity;
  let e = 0;
  for (const p of pts) e += Math.abs(Math.hypot((p.x - cx) / rx, (p.y - cy) / ry) - 1);
  return e / pts.length;
}

function angleOff(a: P, b: P): number {
  // Degrees away from the nearest horizontal or vertical direction (0..45).
  const deg = Math.abs((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI) % 90;
  return Math.min(deg, 90 - deg);
}

/**
 * Matches a stroke to a clean shape, or returns null when it does not look like one.
 * `minSize` is the smallest stroke (in scene units) that is worth recognizing.
 */
export function recognize(raw: P[], minSize = 6): Recognized | null {
  const pts = raw.filter((p, i) => i === 0 || dist(p, raw[i - 1]) > 1e-6);
  if (pts.length < 3) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  const box = { x0, y0, x1, y1 };
  const diag = Math.hypot(x1 - x0, y1 - y0);
  if (diag < minSize) return null;
  const L = length(pts);
  const first = pts[0], last = pts[pts.length - 1];
  const chord = dist(first, last);

  // Straight line: the stroke stays close to the line between its ends.
  if (chord > 0 && L / chord < 1.12) {
    let worst = 0;
    for (const p of pts) worst = Math.max(worst, segDist(p, first, last));
    if (worst < Math.max(chord * 0.07, minSize * 0.3)) return { kind: 'line', a: first, b: last };
  }

  // Everything else must be closed: the pen comes back near where it started
  // (or runs a little past it, onto the first part of the stroke).
  let gap = chord;
  for (let i = 0; i < pts.length * 0.3; i++) gap = Math.min(gap, dist(last, pts[i]));
  if (gap > Math.max(diag * 0.22, minSize)) return null;
  const w = x1 - x0, h = y1 - y0;
  if (Math.min(w, h) < diag * 0.08) return null; // a flat scribble, not a shape
  // Gone round more than about once and a half: a scribble or a filled-in blob.
  if (L > 2 * (w + h) * 1.5) return null;

  const poly = corners(pts, diag * 0.075);
  const eErr = ellipseError(pts, box);

  // A clean round stroke is an ellipse whatever its corner count; a pentagon or hexagon
  // fits an ellipse less well (about 0.09 and up), and a hand-drawn circle better.
  if (poly.length >= 5 && eErr < 0.075) return { kind: 'ellipse', a: { x: x0, y: y0 }, b: { x: x1, y: y1 } };
  if (poly.length === 4) {
    const straight = poly.every((p, i) => angleOff(p, poly[(i + 1) % 4]) < 18);
    if (straight) return { kind: 'rect', a: { x: x0, y: y0 }, b: { x: x1, y: y1 } };
    return { kind: 'polygon', pts: poly };
  }
  if (poly.length === 3) return { kind: 'polygon', pts: poly };
  if (poly.length <= 6) return { kind: 'polygon', pts: poly };
  if (eErr < 0.16) return { kind: 'ellipse', a: { x: x0, y: y0 }, b: { x: x1, y: y1 } };
  return null;
}
