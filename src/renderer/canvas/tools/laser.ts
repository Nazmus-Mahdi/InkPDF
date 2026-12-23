// Laser pointer, for presenting and teaching: a glowing dot follows the pointer, and pressing draws a glowing line
// that fades away by itself. Nothing is added to the page, so there is nothing to undo or save.
import { drawTrail, laserCursor, lifeLeft, type LaserPoint } from '../laserTrail';
import type { Surface as Board } from '../surface';
import { toolSettings } from '../settings';
import type { Tool } from '../tool';

export class LaserTool implements Tool {
  readonly name = 'laser' as const;
  fabricInput = false;
  get cursor() {
    return laserCursor(toolSettings.laser.color, toolSettings.laser.size);
  }
  /** Strokes still showing; the last one grows while the pointer is down. */
  private strokes: LaserPoint[][] = [];
  private down_ = false;
  /** When the pointer was last lifted: with "Wait until I stop", everything fades together from here. */
  private lifted = 0;
  private frame = 0;

  constructor(private board: Board) {}

  activate() {}
  deactivate(b: Board) {
    this.strokes = [];
    this.down_ = false;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    b.clearGlow();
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
    const s = this.strokes[this.strokes.length - 1], now = performance.now();
    if (!s) return;
    // Points that came together were drawn one after another: spread them over the time since the last one.
    const from = Math.max(s.at(-1)!.t, now - 50);
    pts.forEach((p, i) => s.push({ x: p.x, y: p.y, t: from + ((now - from) * (i + 1)) / pts.length }));
    this.loop();
  }

  up() {
    this.down_ = false;
    this.lifted = performance.now();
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
    const now = performance.now(), look = toolSettings.laser;
    if (look.wait) {
      if (!this.down_ && !lifeLeft(now - this.lifted, look.time)) this.strokes = [];
    } else {
      this.strokes = this.strokes
        .map((s, i) => {
          const kept = s.filter(p => lifeLeft(now - p.t, look.time) > 0);
          // A pointer held still keeps its dot.
          return this.down_ && i === this.strokes.length - 1 && !kept.length ? [{ ...s[s.length - 1], t: now }] : kept;
        })
        .filter(s => s.length);
    }
    if (!this.strokes.length) {
      this.board.clearGlow();
      return false;
    }
    const ctx = this.board.glowContext(), dark = this.board.inverted;
    for (const s of this.strokes) drawTrail(ctx, s, look, now, this.board.zoom, look.wait ? (this.down_ ? now : this.lifted) : undefined, dark);
    ctx.restore();
    return true;
  }
}
