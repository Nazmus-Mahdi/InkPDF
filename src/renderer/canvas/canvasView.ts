// The infinite canvas: a camera (pan and zoom) over an unbounded drawing surface.
// Scene units are points, like PDF pages, so tools and saving work the same way.
// The camera maps scene (x, y) to host pixels: screen = (scene - origin) * zoom.
import { h } from '../ui/dom';
import { CELL } from '../pdf/templates';
import type { Mat } from './layer';

export type CanvasBg = 'blank' | 'dotted' | 'grid';

const MIN_Z = 0.1;
const MAX_Z = 8;

export class CanvasView {
  readonly host: HTMLDivElement;
  /** Scene point at the host's top-left corner. */
  x = -48;
  y = -48;
  z = 1;
  bg: CanvasBg = 'dotted';
  private subs: (() => void)[] = [];
  private ro: ResizeObserver;

  constructor() {
    this.host = h('div', { class: 'canvas-host', tabindex: '0', 'aria-label': 'Infinite canvas' });
    this.host.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    // Reading mode: drag the empty canvas to move around. (While drawing, the tools get the pointer.)
    this.host.addEventListener('pointerdown', e => {
      if (e.target !== this.host || e.button !== 0) return;
      let lx = e.clientX, ly = e.clientY;
      this.host.setPointerCapture(e.pointerId);
      this.host.classList.add('panning');
      const move = (m: PointerEvent) => {
        this.pan(lx - m.clientX, ly - m.clientY);
        lx = m.clientX;
        ly = m.clientY;
      };
      const up = () => {
        this.host.removeEventListener('pointermove', move);
        this.host.classList.remove('panning');
      };
      this.host.addEventListener('pointermove', move);
      this.host.addEventListener('pointerup', up, { once: true });
      this.host.addEventListener('pointercancel', up, { once: true });
    });
    this.ro = new ResizeObserver(() => this.changed());
    this.ro.observe(this.host);
  }

  get matrix(): Mat {
    const z = this.z;
    return [z, 0, 0, z, -this.x * z, -this.y * z];
  }

  get width() {
    return this.host.clientWidth;
  }

  get height() {
    return this.host.clientHeight;
  }

  /** Moves the view by screen pixels (like scrolling). */
  pan(dx: number, dy: number) {
    this.x += dx / this.z;
    this.y += dy / this.z;
    this.changed();
  }

  /** Zooms by a factor, keeping the scene point under (clientX, clientY) still. */
  zoomAt(factor: number, clientX?: number, clientY?: number) {
    const r = this.host.getBoundingClientRect();
    const px = (clientX ?? r.left + r.width / 2) - r.left;
    const py = (clientY ?? r.top + r.height / 2) - r.top;
    const sx = this.x + px / this.z, sy = this.y + py / this.z;
    this.z = Math.min(MAX_Z, Math.max(MIN_Z, this.z * factor));
    this.x = sx - px / this.z;
    this.y = sy - py / this.z;
    this.changed();
  }

  setZoom(z: number) {
    this.zoomAt(z / this.z);
  }

  zoomIn() {
    this.zoomAt(1.2);
  }

  zoomOut() {
    this.zoomAt(1 / 1.2);
  }

  /** Shows a scene rectangle (or the area near the origin when there is nothing). */
  fit(b: { x: number; y: number; w: number; h: number } | null) {
    const W = Math.max(1, this.width), H = Math.max(1, this.height);
    if (!b || b.w <= 0 || b.h <= 0) {
      this.z = 1;
      this.x = -48;
      this.y = -48;
    } else {
      const pad = 48;
      this.z = Math.min(MAX_Z, Math.max(MIN_Z, Math.min((W - 2 * pad) / b.w, (H - 2 * pad) / b.h, 2)));
      this.x = b.x + b.w / 2 - W / 2 / this.z;
      this.y = b.y + b.h / 2 - H / 2 / this.z;
    }
    this.changed();
  }

  setBackground(bg: CanvasBg) {
    this.bg = bg;
    this.paint();
  }

  /** Calls fn after every pan, zoom or resize. */
  onChange(fn: () => void) {
    this.subs.push(fn);
  }

  private changed() {
    this.paint();
    for (const f of this.subs) f();
  }

  /** CSS background that lines up with the saved PDF: dots at cell centres, grid lines on cell edges. */
  private paint() {
    const s = CELL * this.z;
    const st = this.host.style;
    if (this.bg === 'blank' || s < 7) {
      st.backgroundImage = 'none';
      return;
    }
    const mod = (v: number) => ((v % s) + s) % s;
    st.backgroundSize = `${s}px ${s}px`;
    st.backgroundPosition = `${mod(-this.x * this.z)}px ${mod(-this.y * this.z)}px`;
    const r = Math.max(0.8, 0.95 * this.z);
    st.backgroundImage = this.bg === 'dotted'
      ? `radial-gradient(circle at center, var(--canvas-dot) ${r}px, transparent ${r + 0.6}px)`
      : 'linear-gradient(to right, var(--canvas-line) 1px, transparent 1px), linear-gradient(to bottom, var(--canvas-line) 1px, transparent 1px)';
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.height : 1;
    if (e.ctrlKey || e.metaKey) {
      this.zoomAt(Math.exp(-e.deltaY * unit * 0.0025), e.clientX, e.clientY);
    } else if (e.shiftKey && !e.deltaX) {
      this.pan(e.deltaY * unit, 0);
    } else {
      this.pan(e.deltaX * unit, e.deltaY * unit);
    }
  }

  dispose() {
    this.ro.disconnect();
    this.subs = [];
    this.host.remove();
  }
}
