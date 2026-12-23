// What a drawing tool needs from the page it draws on.
import type { Canvas } from 'fabric';

export interface Surface {
  readonly canvas: Canvas;
  /** Client (window) px to scene units. */
  clientToScene?(x: number, y: number): { x: number; y: number };
  /** CSS pixels per scene unit (PDF point). */
  readonly zoom: number;
  readonly note?: { paper: string } | null;
  /** Records an undo step after the tool changed objects. */
  commit(): void;
  /** Top canvas context transformed to scene coordinates; call ctx.restore() after drawing. */
  topContext(): CanvasRenderingContext2D;
  clearTop(): void;
  /** The same on a canvas of its own, which the filter of dark pages leaves alone: light looks like light there. */
  glowContext(): CanvasRenderingContext2D;
  clearGlow(): void;
  /** Are the page's colours turned round (dark pages)? */
  readonly inverted: boolean;
  /** Copies the scene rectangle as a picture (the snip tool). */
  capture?(rect: { x: number; y: number; w: number; h: number }): void;
  /** Opens the editor for an object just made (a new sticky note). */
  editNew?(obj: import('fabric').FabricObject): void;
  /** Circle to select: offers to select `objs`, which the just-drawn `loop` goes around (scene point `at`). */
  /** Voice note: asks the app to record one and pin it at this scene point. */
  recordVoice?(at: { x: number; y: number }): void;
  offerSelect?(objs: import('fabric').FabricObject[], loop: import('fabric').FabricObject, at: { x: number; y: number }): void;
}

export function isDark(color: string) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color);
  if (!m) return false;
  const [r, g, b] = [1, 2, 3].map(i => parseInt(m[i], 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.45;
}
