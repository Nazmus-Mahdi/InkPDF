// "Copy area as picture": drag a box over a page; the page and its annotations inside the
// box go to the clipboard as a sharp PNG (like Zotero's image annotations or a screen snip,
// but at print resolution). The tool stays on, so several areas can be copied in a row.
import type { Surface as Board } from '../surface';
import type { Tool } from '../tool';

type P = { x: number; y: number };

export class SnipTool implements Tool {
  readonly name = 'snip' as const;
  fabricInput = false;
  cursor = 'crosshair';
  private start: P | null = null;
  private end: P | null = null;

  constructor(private board: Board) {}

  activate() {}
  deactivate(b: Board) {
    this.start = null;
    b.clearTop();
  }

  down(_e: PointerEvent, p: P) {
    this.start = { x: p.x, y: p.y };
    this.end = { ...this.start };
  }

  move(_e: PointerEvent, pts: P[]) {
    if (!this.start || !pts.length) return;
    this.end = { ...pts[pts.length - 1] };
    const z = this.board.zoom;
    const { x, y, w, h } = box(this.start, this.end);
    const ctx = this.board.topContext();
    ctx.fillStyle = 'rgba(15,108,189,0.10)';
    ctx.fillRect(x, y, w, h);
    ctx.setLineDash([5 / z, 4 / z]);
    ctx.lineWidth = 1.5 / z;
    ctx.strokeStyle = '#0f6cbd';
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }

  up() {
    const { start, end } = this;
    this.start = null;
    this.board.clearTop();
    if (!start || !end) return;
    const r = box(start, end);
    // A click or a tiny drag copies nothing.
    if (r.w * this.board.zoom < 6 || r.h * this.board.zoom < 6) return;
    this.board.capture?.(r);
  }
}

function box(a: P, b: P) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}
