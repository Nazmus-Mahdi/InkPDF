// Laser pointer, for presenting and teaching: a glowing dot follows the pointer, and
// pressing draws a trail that fades away by itself. Nothing is added to the page, so
// there is nothing to undo or save.
import type { Surface as Board } from '../surface';
import { toolSettings } from '../settings';
import type { Tool } from '../tool';

/** How long a point of the trail stays visible (ms). */
export const LASER_FADE_MS = 900;

type T = { x: number; y: number; t: number };

const cursors = new Map<string, string>();
/** A small glowing dot in the laser colour, with the hotspot in its middle. */
export function laserCursor(color: string) {
  if (!cursors.has(color)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="${color}" fill-opacity="0.25"/><circle cx="12" cy="12" r="5" fill="${color}" stroke="#fff" stroke-width="1.5"/></svg>`;
    cursors.set(color, `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, crosshair`);
  }
  return cursors.get(color)!;
}

export class LaserTool implements Tool {
  readonly name = 'laser' as const;
  fabricInput = false;
  get cursor() {
    return laserCursor(toolSettings.laser.color);
  }
  /** Strokes of the trail; the last one grows while the pointer is down. */
  private strokes: T[][] = [];
  private down_ = false;
  private frame = 0;

  constructor(private board: Board) {}

  activate() {}
  deactivate(b: Board) {
    this.strokes = [];
    this.down_ = false;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    b.clearTop();
  }

  /** Points of the trail still visible (for tests). */
  get visiblePoints() {
    return this.strokes.reduce((n, s) => n + s.length, 0);
  }

  down(_e: PointerEvent, p: { x: number; y: number }) {
    this.down_ = true;
    this.strokes.push([{ x: p.x, y: p.y, t: performance.now() }]);
    this.loop();
  }

  move(_e: PointerEvent, pts: { x: number; y: number }[]) {
    if (!this.down_) return;
    const s = this.strokes[this.strokes.length - 1];
    const now = performance.now();
    for (const p of pts) s.push({ x: p.x, y: p.y, t: now });
    this.loop();
  }

  up() {
    this.down_ = false;
  }

  private loop() {
    if (this.frame) return;
    const tick = () => {
      this.frame = 0;
      if (this.draw()) this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  /** Draws the trail; returns false once it has faded completely. */
  private draw(): boolean {
    const now = performance.now();
    // Keep the newest point of a held, unmoving pointer so the dot does not vanish.
    this.strokes = this.strokes
      .map((s, i) => {
        const live = this.down_ && i === this.strokes.length - 1;
        const kept = s.filter(p => now - p.t < LASER_FADE_MS);
        return live && !kept.length && s.length ? [{ ...s[s.length - 1], t: now }] : kept;
      })
      .filter(s => s.length);
    if (!this.strokes.length) {
      this.board.clearTop();
      return false;
    }
    const ctx = this.board.topContext();
    const z = this.board.zoom;
    const color = toolSettings.laser.color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    for (const s of this.strokes) {
      for (let i = 1; i < s.length; i++) {
        const a = s[i - 1], b = s[i];
        const left = 1 - (now - b.t) / LASER_FADE_MS;
        ctx.globalAlpha = Math.max(0, left);
        ctx.lineWidth = (2 + 3 * left) / z;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      const tip = s[s.length - 1];
      ctx.globalAlpha = Math.max(0, 1 - (now - tip.t) / LASER_FADE_MS);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 4 / z, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return true;
  }
}
