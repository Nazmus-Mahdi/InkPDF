// The graph of the notes folder: every note is a dot, every link a line, and notes that belong together end up
// close to each other. Drag to move, scroll to zoom, point at a dot to see its neighbours, click to open the note.
import { h } from '../ui/dom';
import { showDialog } from '../ui/overlay';

export interface GraphNote { rel: string; name: string; links: string[]; color?: string }

interface Dot { rel: string; name: string; color?: string; x: number; y: number; vx: number; vy: number; r: number; near: Set<number> }

/** Dots and lines, with every link once. `around` keeps only that note and what is at most two links away. */
export function graphOf(notes: GraphNote[], around = ''): { dots: Dot[]; lines: [number, number][] } {
  const at = new Map(notes.map((n, i) => [n.rel, i])), near = notes.map(() => new Set<number>());
  notes.forEach((n, i) => n.links.forEach(l => { const j = at.get(l); if (j !== undefined && j !== i) { near[i].add(j); near[j].add(i); } }));
  let keep = new Set(notes.keys());
  if (around && at.has(around)) {
    const first = at.get(around)!;
    keep = new Set([first, ...near[first]]);
    for (const j of near[first]) for (const k of near[j]) keep.add(k);
  }
  const list = [...keep], now = new Map(list.map((i, k) => [i, k]));
  const dots = list.map((i, k): Dot => {
    // Starts on a spiral: no two at the same place, and the same picture every time.
    const a = k * 2.4, d = 14 * Math.sqrt(k + 1), links = [...near[i]].filter(j => keep.has(j));
    return { rel: notes[i].rel, name: notes[i].name, color: notes[i].color, x: Math.cos(a) * d, y: Math.sin(a) * d, vx: 0, vy: 0, r: 4 + Math.min(9, Math.sqrt(links.length) * 2), near: new Set(links.map(j => now.get(j)!)) };
  });
  return { dots, lines: dots.flatMap((d, i) => [...d.near].filter(j => j > i).map(j => [i, j] as [number, number])) };
}

/** One step of the layout: dots push each other away, lines pull, and everything leans to the middle. */
export function settle(dots: Dot[], lines: [number, number][], heat: number) {
  const n = dots.length;
  for (let i = 0; i < n; i++) {
    const a = dots[i];
    for (let j = i + 1; j < n; j++) {
      const b = dots[j], dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy + 0.01;
      if (d2 > 160000) continue;
      const f = (900 * heat) / d2, fx = dx * f, fy = dy * f;
      a.vx -= fx; a.vy -= fy; b.vx += fx; b.vy += fy;
    }
    a.vx -= a.x * 0.012 * heat;
    a.vy -= a.y * 0.012 * heat;
  }
  for (const [i, j] of lines) {
    const a = dots[i], b = dots[j], dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = ((d - 70) / d) * 0.06 * heat;
    a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
  }
  for (const a of dots) {
    const v = Math.hypot(a.vx, a.vy), k = v > 24 ? 24 / v : 1;
    a.x += a.vx * k; a.y += a.vy * k;
    a.vx *= 0.6; a.vy *= 0.6;
  }
}

export async function showGraph(notes: GraphNote[], current: string, open: (rel: string) => void): Promise<void> {
  const canvas = h('canvas', { class: 'graph', 'aria-label': 'Graph of notes' }), ctx = canvas.getContext('2d')!;
  const find = h('input', { type: 'search', class: 'field small', placeholder: 'Find in the graph', 'aria-label': 'Find in the graph', spellcheck: false });
  const only = h('input', { type: 'checkbox', disabled: !current });
  const count = h('span', { class: 'dim' });
  const body = h('div', { class: 'graph-body' }, h('div', { class: 'graph-bar' }, find, h('label', { class: 'graph-only' }, only, ' Only around this note'), h('span', { class: 'grow' }), count), canvas);
  let g = graphOf(notes), heat = 1, zoom = 1, px = 0, py = 0, hot = -1, frame = 0, picked = '', touched = false;
  const style = getComputedStyle(document.documentElement), v = (n: string) => style.getPropertyValue(n).trim();
  const size = () => { const r = canvas.getBoundingClientRect(); return { w: r.width, h: r.height, k: devicePixelRatio }; };
  const fit = () => {
    const { w, h: hh } = size(), xs = g.dots.map(d => d.x), ys = g.dots.map(d => d.y);
    if (!xs.length || !w) return;
    const x0 = Math.min(...xs) - 40, x1 = Math.max(...xs) + 40, y0 = Math.min(...ys) - 30, y1 = Math.max(...ys) + 58;
    zoom = Math.min(1.6, w / (x1 - x0), hh / (y1 - y0));
    px = w / 2 - ((x0 + x1) / 2) * zoom;
    py = hh / 2 - ((y0 + y1) / 2) * zoom;
  };
  const draw = () => {
    const { w, h: hh, k } = size();
    if (canvas.width !== Math.round(w * k)) { canvas.width = Math.round(w * k); canvas.height = Math.round(hh * k); }
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, w, hh);
    const q = find.value.trim().toLowerCase(), lit = (i: number) => (hot >= 0 ? i === hot || g.dots[hot].near.has(i) : !q || g.dots[i].name.toLowerCase().includes(q));
    const X = (d: Dot) => d.x * zoom + px, Y = (d: Dot) => d.y * zoom + py;
    ctx.lineWidth = 1;
    for (const [i, j] of g.lines) {
      const on = hot >= 0 && (i === hot || j === hot);
      ctx.strokeStyle = on ? v('--accent') : v('--stroke-2');
      ctx.globalAlpha = on ? 1 : hot >= 0 || q ? 0.35 : 0.9;
      ctx.beginPath(); ctx.moveTo(X(g.dots[i]), Y(g.dots[i])); ctx.lineTo(X(g.dots[j]), Y(g.dots[j])); ctx.stroke();
    }
    ctx.textAlign = 'center';
    ctx.font = `12px ${getComputedStyle(document.body).fontFamily}`;
    g.dots.forEach((d, i) => {
      const on = lit(i), r = d.r * Math.max(0.6, Math.min(1.5, zoom));
      ctx.globalAlpha = on ? 1 : 0.22;
      ctx.fillStyle = d.rel === current ? v('--accent') : d.color ?? v('--text-3');
      ctx.beginPath(); ctx.arc(X(d), Y(d), r, 0, Math.PI * 2); ctx.fill();
      if (d.rel === current) { ctx.strokeStyle = v('--accent'); ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(d), Y(d), r + 3, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1; }
      // Names when there is room for them, and always for what is pointed at or found.
      if (on && (zoom > 0.75 || hot >= 0 || q || d.r > 9 || g.dots.length < 40)) { ctx.fillStyle = v('--text'); ctx.fillText(d.name.length > 34 ? d.name.slice(0, 33) + '…' : d.name, X(d), Y(d) + r + 14); }
    });
    ctx.globalAlpha = 1;
  };
  const tick = () => {
    if (!canvas.isConnected) return;
    if (heat > 0.02) {
      // Large folders settle in fewer, longer steps, so the window stays quick.
      for (let i = 0; i < (g.dots.length > 400 ? 1 : 3); i++) settle(g.dots, g.lines, heat);
      heat *= g.dots.length > 400 ? 0.95 : 0.975;
      if (!touched) fit();
      draw();
    }
    frame = requestAnimationFrame(tick);
  };
  const say = () => { count.textContent = `${g.dots.length} notes, ${g.lines.length} links`; };
  const at = (e: MouseEvent) => {
    const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left - px) / zoom, y = (e.clientY - r.top - py) / zoom;
    let best = -1, near = 14 / zoom;
    g.dots.forEach((d, i) => { const q = Math.hypot(d.x - x, d.y - y) - d.r; if (q < near) { near = q; best = i; } });
    return best;
  };
  let drag: { x: number; y: number; dot: number; moved: boolean } | null = null;
  canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, dot: at(e), moved: false }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = touched = true;
      if (drag.dot >= 0) { const d = g.dots[drag.dot]; d.x += dx / zoom; d.y += dy / zoom; heat = Math.max(heat, 0.25); } else { px += dx; py += dy; }
      drag.x = e.clientX; drag.y = e.clientY;
      return draw();
    }
    const i = at(e);
    if (i !== hot) { hot = i; canvas.style.cursor = i >= 0 ? 'pointer' : 'grab'; draw(); }
  });
  canvas.addEventListener('pointerup', () => {
    const d = drag;
    drag = null;
    if (d && !d.moved && d.dot >= 0) { picked = g.dots[d.dot].rel; close(); }
  });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect(), k = Math.exp(-e.deltaY / 500), z = Math.max(0.1, Math.min(4, zoom * k)), x = e.clientX - r.left, y = e.clientY - r.top;
    px = x - ((x - px) * z) / zoom; py = y - ((y - py) * z) / zoom; zoom = z; touched = true;
    draw();
  }, { passive: false });
  find.addEventListener('input', draw);
  only.addEventListener('change', () => { g = graphOf(notes, only.checked ? current : ''); heat = 1; touched = false; hot = -1; say(); });
  const shown = showDialog({ title: 'Graph of notes', body, wide: true, actions: [] }), dlg = canvas.closest('dialog') as HTMLDialogElement;
  dlg.classList.add('graph-dialog');
  const close = () => (dlg.querySelector('header button.icon') as HTMLButtonElement | null)?.click();
  say();
  frame = requestAnimationFrame(tick);
  await shown;
  cancelAnimationFrame(frame);
  if (picked) open(picked);
}
