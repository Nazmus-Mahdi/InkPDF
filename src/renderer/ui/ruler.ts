// Ruler, as in OneNote and Drawboard: a see-through straightedge over the page. Pen and
// highlighter strokes that start next to its top edge are drawn exactly along that edge.
// Drag the ruler to move it; drag the round handle (or use the wheel over it) to turn it.
// Shift while turning, and the wheel with Shift, snap to 15°.
import { rulerHook, type ClientLine } from '../canvas/rulerState';
import { h } from './dom';

const LEN = 720, HGT = 64;
/** How close (screen px) to the edge a stroke must start to follow it. */
const NEAR = 28;
const PX_PER_CM = 96 / 2.54;

export class Ruler {
  readonly el: HTMLDivElement;
  private label: HTMLDivElement;
  /** Centre (px, relative to the stage) and angle (degrees, clockwise). */
  private cx = 0;
  private cy = 0;
  angle = 0;
  private placed = false;

  constructor(private stage: HTMLElement) {
    const ticks = h('canvas', { class: 'ruler-ticks', width: String(LEN * 2), height: String(HGT * 2) }) as HTMLCanvasElement;
    this.label = h('div', { class: 'ruler-angle' }, '0°');
    const handle = h('div', { class: 'ruler-handle', title: 'Drag to turn the ruler (Shift: 15° steps)' });
    this.el = h('div', { class: 'ruler', role: 'img', 'aria-label': 'Ruler', hidden: true }, ticks, this.label, handle) as HTMLDivElement;
    this.el.style.width = LEN + 'px';
    this.el.style.height = HGT + 'px';
    drawTicks(ticks);
    stage.append(this.el);

    // Drag the body to move.
    this.el.addEventListener('pointerdown', e => {
      if (e.target === handle || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      this.el.setPointerCapture(e.pointerId);
      const sx = e.clientX, sy = e.clientY, ox = this.cx, oy = this.cy;
      const move = (ev: PointerEvent) => { this.cx = ox + ev.clientX - sx; this.cy = oy + ev.clientY - sy; this.apply(); };
      const up = () => { this.el.removeEventListener('pointermove', move); this.el.removeEventListener('pointerup', up); this.el.removeEventListener('pointercancel', up); };
      this.el.addEventListener('pointermove', move);
      this.el.addEventListener('pointerup', up);
      this.el.addEventListener('pointercancel', up);
    });
    // Drag the handle to turn around the centre.
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      handle.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const c = this.centerClient();
        let a = (Math.atan2(ev.clientY - c.y, ev.clientX - c.x) * 180) / Math.PI;
        if (ev.shiftKey) a = Math.round(a / 15) * 15;
        this.angle = norm(a);
        this.apply();
      };
      const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up); };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
    this.el.addEventListener('wheel', e => {
      e.preventDefault();
      e.stopPropagation();
      const step = e.shiftKey ? 15 : 1;
      const a = this.angle + (e.deltaY > 0 ? step : -step);
      this.angle = norm(e.shiftKey ? Math.round(a / 15) * 15 : a);
      this.apply();
    }, { passive: false });
  }

  get visible() {
    return !this.el.hidden;
  }

  toggle(on = !this.visible) {
    if (on && !this.placed) {
      const r = this.stage.getBoundingClientRect();
      this.cx = r.width / 2;
      this.cy = r.height * 0.45;
      this.placed = true;
    }
    this.el.hidden = !on;
    rulerHook.near = on ? (x, y) => this.near(x, y) : null;
    this.apply();
  }

  /** Sets the angle in degrees (clockwise). */
  setAngle(deg: number) {
    this.angle = norm(deg);
    this.apply();
  }

  private apply() {
    this.el.style.left = this.cx - LEN / 2 + 'px';
    this.el.style.top = this.cy - HGT / 2 + 'px';
    this.el.style.transform = `rotate(${this.angle}deg)`;
    const shown = Math.round(((this.angle % 180) + 180) % 180);
    this.label.textContent = `${shown > 90 ? 180 - shown : shown}°`;
    this.label.style.transform = `translate(-50%, -50%) rotate(${-this.angle}deg)`;
  }

  private centerClient() {
    const r = this.stage.getBoundingClientRect();
    return { x: r.left + this.cx, y: r.top + this.cy };
  }

  /** The top edge in client px, if (x, y) is beside it on the outside and within its length. */
  private near(x: number, y: number): ClientLine | null {
    // Only while the ruler is on screen (annotating hides it).
    if (this.el.hidden || !this.el.offsetParent) return null;
    const c = this.centerClient();
    const t = (this.angle * Math.PI) / 180;
    const ux = Math.cos(t), uy = Math.sin(t); // along the ruler
    const nx = -uy, ny = ux; // towards the ruler's bottom
    const dx = x - c.x, dy = y - c.y;
    const along = dx * ux + dy * uy;
    const across = dx * nx + dy * ny; // negative above the ruler
    if (Math.abs(along) > LEN / 2 + 16) return null;
    const fromEdge = -HGT / 2 - across; // distance outside the top edge
    if (fromEdge < -2 || fromEdge > NEAR) return null;
    const e = { x: c.x - (HGT / 2) * nx, y: c.y - (HGT / 2) * ny };
    return { a: { x: e.x - (LEN / 2) * ux, y: e.y - (LEN / 2) * uy }, b: { x: e.x + (LEN / 2) * ux, y: e.y + (LEN / 2) * uy } };
  }
}

function norm(a: number) {
  return ((a % 360) + 360) % 360;
}

function drawTicks(c: HTMLCanvasElement) {
  const ctx = c.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.strokeStyle = 'rgba(40,40,48,0.75)';
  ctx.fillStyle = 'rgba(40,40,48,0.8)';
  ctx.lineWidth = 1;
  ctx.font = '10px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  const mm = PX_PER_CM / 10;
  for (let i = 0, x = 12; x <= LEN - 12; i++, x = 12 + i * mm) {
    const len = i % 10 === 0 ? 16 : i % 5 === 0 ? 11 : 6;
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, len);
    ctx.stroke();
    if (i % 10 === 0 && i) ctx.fillText(String(i / 10), x, 28);
  }
}
