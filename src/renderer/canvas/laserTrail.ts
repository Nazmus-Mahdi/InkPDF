// How the laser looks: a white-hot core in a coloured line with a soft glow around it. The tail gets thinner as it
// gets older, like a comet's. Used on the page and by the small picture in the laser's options.

export interface LaserPoint { x: number; y: number; t: number }
export interface LaserLook {
  color: string;
  /** Seconds until a point is gone. */
  time: number;
  /** Width of the coloured line in screen pixels. */
  size: number;
}

export const LASER_TIME = { min: 0.5, max: 10, step: 0.5, start: 1.5 };
export const LASER_SIZE = { min: 4, max: 20, step: 1, start: 9 };

interface Sample { x: number; y: number; life: number }

/**
 * What is left of a point, 1 to 0. With a short time the tail thins all along. With a long one the line stays whole
 * for most of it (you circled something and talk about it), and thins only at the end.
 */
export function lifeLeft(age: number, time: number): number {
  const ms = time * 1000, thin = Math.max(0.3, Math.min(1, 1500 / ms));
  return Math.max(0, Math.min(1, (1 - age / ms) / thin));
}

/** The points as a smooth line, close enough together that no corner shows. */
function smooth(pts: LaserPoint[], life: (p: LaserPoint) => number, gap: number): Sample[] {
  const out: Sample[] = [];
  const add = (x: number, y: number, l: number) => {
    const last = out.at(-1);
    if (!last || Math.hypot(x - last.x, y - last.y) >= gap) out.push({ x, y, life: l });
  };
  const mid = (a: LaserPoint, b: LaserPoint): LaserPoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, t: (a.t + b.t) / 2 });
  add(pts[0].x, pts[0].y, life(pts[0]));
  for (let i = 1; i < pts.length - 1; i++) {
    const a = i === 1 ? pts[0] : mid(pts[i - 1], pts[i]), b = pts[i], c = i === pts.length - 2 ? pts[i + 1] : mid(pts[i], pts[i + 1]);
    const steps = Math.max(2, Math.min(16, Math.ceil((Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(c.x - b.x, c.y - b.y)) / (gap * 4))));
    for (let k = 1; k <= steps; k++) {
      const u = k / steps, v = 1 - u;
      add(v * v * a.x + 2 * v * u * b.x + u * u * c.x, v * v * a.y + 2 * v * u * b.y + u * u * c.y, life({ x: 0, y: 0, t: v * v * a.t + 2 * v * u * b.t + u * u * c.t }));
    }
  }
  const end = pts.at(-1)!;
  if (pts.length === 2) add(end.x, end.y, life(end));
  return out;
}

/** One layer of the line, `half` its half width at full life, as a single shape: no beads where pieces meet. */
function ribbon(ctx: CanvasRenderingContext2D, s: Sample[], half: number) {
  const left: number[] = [], right: number[] = [];
  let nx = 0, ny = -1;
  for (let i = 0; i < s.length; i++) {
    const a = s[Math.max(0, i - 1)], b = s[Math.min(s.length - 1, i + 1)], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (len > 1e-4) {
      const mx = -dy / len, my = dx / len;
      // At a sharp turn back the two sides must not change places.
      const flip = i > 0 && mx * nx + my * ny < 0 ? -1 : 1;
      nx = mx * flip;
      ny = my * flip;
    }
    const r = half * s[i].life ** 0.72;
    left.push(s[i].x + nx * r, s[i].y + ny * r);
    right.push(s[i].x - nx * r, s[i].y - ny * r);
  }
  ctx.beginPath();
  ctx.moveTo(left[0], left[1]);
  for (let i = 2; i < left.length; i += 2) ctx.lineTo(left[i], left[i + 1]);
  // A round tip, as part of the same outline.
  const tip = s.at(-1)!, r = half * tip.life ** 0.72;
  for (let k = 1; k < 10; k++) {
    const a = (k / 10) * Math.PI, side = Math.cos(a) * r, ahead = Math.sin(a) * r;
    ctx.lineTo(tip.x + nx * side + ny * ahead, tip.y + ny * side - nx * ahead);
  }
  for (let i = right.length - 2; i >= 0; i -= 2) ctx.lineTo(right[i], right[i + 1]);
  ctx.closePath();
  ctx.fill();
}

/** The glow as many faint lines of growing width, so no edge of it can be seen: width against the line's own, opacity. */
const GLOW = Array.from({ length: 9 }, (_, i): [number, number] => [3.7 - i * 0.3, 0.022 + i * 0.006]);

/** The bright middle, blended into the line: width, opacity on white paper. */
const CORE: [number, number][] = [[0.7, 0.1], [0.55, 0.16], [0.4, 0.24], [0.26, 0.34]];

/**
 * Draws one stroke. `zoom` is screen pixels per unit of the canvas. `since`: when the time starts to run for all of
 * it together (the line waits until you stop); without it every point counts from when it was drawn. `dark`: the page
 * is dark, so the bright middle can be white. On white paper that looks like a gap: there it lets the colour through.
 */
export function drawTrail(ctx: CanvasRenderingContext2D, pts: LaserPoint[], look: LaserLook, now: number, zoom = 1, since?: number, dark = false) {
  if (!pts.length) return;
  const life = (p: LaserPoint) => lifeLeft(now - (since ?? p.t), look.time);
  const s = pts.length > 1 ? smooth(pts, life, 0.75 / zoom) : [];
  const head = life(pts.at(-1)!), half = look.size / 2 / zoom;
  ctx.save();
  const layers: [number, number, string][] = [...GLOW.map(([w, a]): [number, number, string] => [w, a, look.color]), [1, 0.94, look.color], ...CORE.map(([w, a]): [number, number, string] => [w, dark ? Math.min(1, a * 2.6) : a, '#ffffff'])];
  for (const [width, alpha, color] of layers) {
    ctx.globalAlpha = alpha * Math.min(1, head * 1.15);
    ctx.fillStyle = color;
    if (s.length > 1) ribbon(ctx, s, half * width);
    else {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, half * width * head ** 0.72, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

const cursors = new Map<string, string>();
/** The glowing dot that is the pointer while the laser is on, with its middle as the point. */
export function laserCursor(color: string, size: number): string {
  const key = color + size;
  if (!cursors.has(key)) {
    // A picture as the pointer has no delay, which a dot drawn on the page would have.
    const d = Math.round(Math.max(26, Math.min(64, size * 3.6))), c = d / 2;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${d}" height="${d}" viewBox="0 0 ${d} ${d}"><defs><radialGradient id="g"><stop offset="0" stop-color="#fff"/><stop offset=".2" stop-color="${color}"/><stop offset=".45" stop-color="${color}" stop-opacity=".62"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient></defs><circle cx="${c}" cy="${c}" r="${c}" fill="url(#g)"/><circle cx="${c}" cy="${c}" r="${(d * 0.085).toFixed(2)}" fill="#fff"/></svg>`;
    cursors.set(key, `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${Math.round(c)} ${Math.round(c)}, crosshair`);
  }
  return cursors.get(key)!;
}

/** A small moving picture of the laser as it is set now. It stops by itself once it is off the screen. */
export function laserPreview(look: () => LaserLook & { wait: boolean }): HTMLCanvasElement {
  const el = document.createElement('canvas'), w = 220, h = 64, dpr = Math.max(1, window.devicePixelRatio || 1);
  el.width = w * dpr;
  el.height = h * dpr;
  el.className = 'laser-preview';
  el.setAttribute('aria-hidden', 'true');
  const ctx = el.getContext('2d')!, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const DRAW = 900, at = (u: number) => ({ x: 16 + u * (w - 32), y: h / 2 + Math.sin(u * Math.PI * 3) * 17 });
  const t0 = performance.now();
  let seen = false;
  const step = (now: number) => {
    if (el.isConnected) seen = true;
    else if (seen) return;
    const l = look(), round = DRAW + l.time * 1000 + 500, t = still ? DRAW : (now - t0) % round, pts: LaserPoint[] = [];
    for (let i = 0; i <= 60 && (i / 60) * DRAW <= t; i++) pts.push({ ...at(i / 60), t: (i / 60) * DRAW });
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawTrail(ctx, pts, l, t, 1, l.wait ? Math.min(t, DRAW) : undefined);
    if (!still) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  return el;
}
