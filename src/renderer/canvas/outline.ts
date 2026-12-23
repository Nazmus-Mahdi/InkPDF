// The outline of a pen stroke as an SVG path (no canvas library needed, so notes and tests can use it too).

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
