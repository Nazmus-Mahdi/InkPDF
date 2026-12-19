// Signature stamp: draw your signature once, then place it on any page with one click.
// The drawing is kept on this computer only (localStorage), as a transparent PNG.
import { getStroke } from 'perfect-freehand';
import { outlineToSvg } from '../canvas/tools/ink';
import { h } from './dom';
import { showDialog } from './overlay';

const KEY = 'ink.signature';
/** Drawing area in CSS px, and how much sharper the saved picture is. */
const W = 480, H = 180, SCALE = 4;
const COLORS = [
  { c: '#1f1f1f', name: 'Black' },
  { c: '#0f3c96', name: 'Blue' },
];

export function savedSignature(): string | null {
  const v = localStorage.getItem(KEY);
  return v && v.startsWith('data:image/png') ? v : null;
}

export function forgetSignature() {
  localStorage.removeItem(KEY);
}

/** Opens the drawing pad. Resolves to the saved PNG (data URL), or null when cancelled. */
export async function signatureDialog(): Promise<string | null> {
  const strokes: number[][][] = [];
  let color = COLORS[0].c;
  let cur: number[][] | null = null;
  const canvas = h('canvas', { class: 'sig-pad', width: String(W * devicePixelRatio), height: String(H * devicePixelRatio), style: { width: W + 'px', height: H + 'px' } }) as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  const outline = (pts: number[][], last: boolean) =>
    outlineToSvg(getStroke(pts, { size: 3.2, thinning: 0.6, smoothing: 0.55, streamline: 0.5, simulatePressure: pts.every(p => p[2] === 0.5), last }));
  const paint = (target: CanvasRenderingContext2D, k: number) => {
    target.save();
    target.scale(k, k);
    target.fillStyle = color;
    for (const s of strokes) {
      const d = outline(s, s !== cur);
      if (d) target.fill(new Path2D(d));
    }
    target.restore();
  };
  const redraw = () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    paint(ctx, devicePixelRatio);
    hint.hidden = strokes.length > 0;
    saveBtn().disabled = !strokes.length;
  };
  const at = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top, e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5];
  };
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    cur = [at(e)];
    strokes.push(cur);
    redraw();
  });
  canvas.addEventListener('pointermove', e => {
    if (!cur) return;
    for (const ev of e.getCoalescedEvents?.() ?? [e]) cur.push(at(ev));
    redraw();
  });
  const end = () => {
    cur = null;
    redraw();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  const hint = h('div', { class: 'sig-hint' }, 'Sign here with your pen, finger or mouse');
  const swatches = COLORS.map(({ c, name }) => {
    const b = h('button', { type: 'button', class: 'swatch' + (c === color ? ' on' : ''), title: name, 'aria-label': name, style: { '--c': c } as any, onclick: () => {
      color = c;
      swatches.forEach(s => s.classList.toggle('on', s === b));
      redraw();
    } });
    return b;
  });
  const clearBtn = h('button', { type: 'button', class: 'btn small', onclick: () => { strokes.length = 0; redraw(); } }, 'Clear');
  const body = h('div', { class: 'sig-body' },
    h('div', { class: 'sig-wrap' }, canvas, hint, h('div', { class: 'sig-line' })),
    h('div', { class: 'sig-tools' }, h('div', { class: 'swatches' }, ...swatches), clearBtn),
    h('p', { class: 'msg small' }, 'Your signature is kept on this computer only. It is not sent anywhere.'));
  const saveBtn = () => body.closest('dialog')?.querySelector('.btn.primary') as HTMLButtonElement;
  setTimeout(redraw, 0);
  const id = await showDialog({
    title: 'Draw your signature',
    body,
    wide: true,
    actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'save', label: 'Save and place', primary: true }],
  });
  if (id !== 'save' || !strokes.length) return null;
  const url = exportPng(strokes, paint);
  localStorage.setItem(KEY, url);
  return url;
}

/** The strokes as a transparent PNG cropped to the ink, SCALE times sharper than the pad. */
function exportPng(strokes: number[][][], paint: (c: CanvasRenderingContext2D, k: number) => void): string {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) for (const [x, y] of s) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  const pad = 6;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W, x1 + pad); y1 = Math.min(H, y1 + pad);
  const full = document.createElement('canvas');
  full.width = W * SCALE;
  full.height = H * SCALE;
  paint(full.getContext('2d')!, SCALE);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round((x1 - x0) * SCALE));
  out.height = Math.max(1, Math.round((y1 - y0) * SCALE));
  out.getContext('2d')!.drawImage(full, x0 * SCALE, y0 * SCALE, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}
