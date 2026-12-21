// Circle to select: draw a closed loop around your notes with the pen, and a small "Select"
// button appears at the end of the loop. Tap it and the loop is removed and the notes inside are
// selected (move, recolour, delete, copy), without changing tools first. Ignore it and the loop
// stays as ink, so circling a word to mark it still works.
import type { FabricObject } from 'fabric';
import { inPolygon } from './tools/select';

type P = { x: number; y: number };

/** True when a stroke closes on itself: its ends meet and it encloses a real area. */
export function isLoop(pts: P[], zoom: number): boolean {
  if (pts.length < 8) return false;
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  // At least 80 screen px around.
  if (len * zoom < 80) return false;
  const a = pts[0], b = pts[pts.length - 1];
  const gap = Math.hypot(b.x - a.x, b.y - a.y);
  if (gap > Math.max(24 / zoom, len * 0.15)) return false;
  // Shoelace area against the area of a circle with the same length: a scribble or a zig-zag
  // encloses almost nothing.
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    area += p.x * q.y - q.x * p.y;
  }
  area = Math.abs(area) / 2;
  return area >= 0.25 * ((len * len) / (4 * Math.PI));
}

/** Objects the loop goes around (strokes mostly inside it, other items by their centre or corners). */
export function insideLoop(objs: FabricObject[], pts: P[]): FabricObject[] {
  return objs.filter(o => o.selectable !== false && o.visible !== false && inPolygon(o, pts));
}

let chip: { el: HTMLButtonElement; close: () => void } | null = null;

/** Shows the "Select" button at a window point. It goes away after a few seconds, or on any other press. */
export function showSelectChip(at: P, onPick: () => void) {
  chip?.close();
  const el = document.createElement('button');
  el.className = 'circle-select-chip';
  el.type = 'button';
  el.textContent = 'Select';
  el.title = 'Select what you circled';
  el.style.left = `${Math.min(window.innerWidth - 90, Math.max(8, at.x + 10))}px`;
  el.style.top = `${Math.min(window.innerHeight - 44, Math.max(8, at.y + 10))}px`;
  const timer = setTimeout(() => close(), 4000);
  const away = (e: Event) => {
    if (e.target !== el) close();
  };
  const close = () => {
    clearTimeout(timer);
    window.removeEventListener('pointerdown', away, true);
    window.removeEventListener('wheel', away, true);
    window.removeEventListener('keydown', away, true);
    el.remove();
    if (chip?.el === el) chip = null;
  };
  el.addEventListener('pointerdown', e => {
    e.preventDefault();
    e.stopPropagation();
  });
  el.addEventListener('click', e => {
    e.stopPropagation();
    close();
    onPick();
  });
  window.addEventListener('pointerdown', away, true);
  window.addEventListener('wheel', away, true);
  window.addEventListener('keydown', away, true);
  document.body.append(el);
  chip = { el, close };
}
