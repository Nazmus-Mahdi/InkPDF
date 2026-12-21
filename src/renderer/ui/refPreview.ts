// Reference preview on hover: point at a link inside the PDF (a citation like [12], "Fig. 3",
// an equation or section number) and a popup shows the place it points to, so you can read it
// without leaving your page. Works for every internal link the PDF has (LaTeX/hyperref papers,
// Word exports with cross-references). Screen only; nothing is saved.
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { DocViewer } from '../pdf/viewer';
import { h } from './dom';

/** Wait this long (ms) on a link before the preview opens, so passing over a link doesn't flash it. */
const OPEN_MS = 350;
/** Size of the preview window in CSS px. */
const WIDTH = 520;
const HEIGHT = 300;
/** How much of the window is above the target line (the line a link points to is often a caption or a heading). */
const ABOVE = 64;
/** Share of the page width cut off at each side (page margins), so the text shows larger. */
const MARGIN = 0.08;

export interface Target {
  page: number; // 0-based
  /** Top of the target in PDF user space, or null for "top of the page". */
  top: number | null;
  left: number | null;
}

/** Turns the href pdf.js gives an internal link back into its destination. */
export async function resolveHref(doc: PDFDocumentProxy, href: string): Promise<Target | null> {
  const i = href.indexOf('#');
  if (i < 0) return null;
  const hash = unescape(href.slice(i + 1));
  if (!hash) return null;
  const pageArg = /(?:^|&)page=(\d+)/.exec(hash);
  if (pageArg) {
    const n = +pageArg[1] - 1;
    return n >= 0 && n < doc.numPages ? { page: n, top: null, left: null } : null;
  }
  let dest: any;
  if (hash.startsWith('[')) {
    try {
      dest = JSON.parse(hash);
    } catch {
      return null;
    }
  } else dest = await doc.getDestination(hash);
  if (!Array.isArray(dest) || !dest.length) return null;
  let page: number;
  const ref = dest[0];
  if (typeof ref === 'number') page = ref;
  else if (ref && typeof ref === 'object') {
    try {
      page = await doc.getPageIndex(ref);
    } catch {
      return null;
    }
  } else return null;
  if (page < 0 || page >= doc.numPages) return null;
  const kind = dest[1]?.name;
  let top: number | null = null, left: number | null = null;
  if (kind === 'XYZ') {
    left = typeof dest[2] === 'number' ? dest[2] : null;
    top = typeof dest[3] === 'number' ? dest[3] : null;
  } else if (kind === 'FitH' || kind === 'FitBH') top = typeof dest[2] === 'number' ? dest[2] : null;
  else if (kind === 'FitR') top = typeof dest[5] === 'number' ? dest[5] : null;
  return { page, top, left };
}

export class RefPreview {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private cap: HTMLDivElement;
  private timer: number | undefined;
  private link: HTMLAnchorElement | null = null;
  private seq = 0;
  private task: { cancel(): void } | null = null;
  /** Off when the user turned previews off in the View menu. */
  on = localStorage.getItem('ink.refPreview') !== 'off';

  constructor(private getView: () => DocViewer | null, private enabled: () => boolean) {
    this.canvas = h('canvas', { class: 'ref-preview-page' });
    this.cap = h('div', { class: 'ref-preview-cap' });
    this.el = h('div', { class: 'ref-preview', role: 'tooltip' }, this.canvas, this.cap);
    this.el.hidden = true;
    document.body.append(this.el);
    document.addEventListener('mouseover', e => this.over(e), true);
    document.addEventListener('mouseout', e => this.out(e), true);
    // Following the link, scrolling or a key closes it.
    document.addEventListener('pointerdown', () => this.hide(), true);
    document.addEventListener('keydown', () => this.hide(), true);
    document.addEventListener('wheel', () => this.hide(), { capture: true, passive: true });
  }

  set(on: boolean) {
    this.on = on;
    localStorage.setItem('ink.refPreview', on ? 'on' : 'off');
    if (!on) this.hide();
  }

  private linkAt(t: EventTarget | null): HTMLAnchorElement | null {
    if (!(t instanceof Element)) return null;
    const a = t.closest('section[data-internal-link] a') as HTMLAnchorElement | null;
    const view = this.getView();
    if (!a || !view || !view.container.contains(a)) return null;
    return a;
  }

  private over(e: MouseEvent) {
    if (!this.on || !this.enabled()) return;
    const a = this.linkAt(e.target);
    if (!a || a === this.link) return;
    this.hide();
    this.link = a;
    this.timer = setTimeout(() => void this.show(a), OPEN_MS) as unknown as number;
  }

  private out(e: MouseEvent) {
    if (!this.link) return;
    const to = e.relatedTarget as Node | null;
    if (to && this.link.contains(to)) return;
    this.hide();
  }

  hide() {
    clearTimeout(this.timer);
    this.seq++;
    this.link = null;
    this.task?.cancel();
    this.task = null;
    this.el.hidden = true;
  }

  private async show(a: HTMLAnchorElement) {
    const seq = ++this.seq;
    const view = this.getView();
    const doc = view?.doc;
    if (!doc) return;
    const target = await resolveHref(doc, a.getAttribute('href') ?? '').catch(() => null);
    if (!target || seq !== this.seq) return;
    const page = await doc.getPage(target.page + 1);
    if (seq !== this.seq) return;
    const rotation = view.viewer.pagesRotation ?? 0;
    const base = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
    const scale = WIDTH / (base.width * (1 - 2 * MARGIN));
    const dpr = window.devicePixelRatio || 1;
    const vp = page.getViewport({ scale: scale * dpr, rotation: (page.rotate + rotation) % 360 });
    // Where the target is, in canvas pixels of the full page.
    let y = 0;
    if (target.top !== null) {
      const [, py] = vp.convertToViewportPoint(target.left ?? 0, target.top);
      y = Math.max(0, py - ABOVE * dpr);
    }
    const hPx = Math.round(Math.min(HEIGHT * dpr, vp.height));
    y = Math.min(y, Math.max(0, vp.height - hPx));
    const x0 = Math.round(vp.width * MARGIN);
    this.canvas.width = Math.round(WIDTH * dpr);
    this.canvas.height = hPx;
    this.canvas.style.width = `${WIDTH}px`;
    this.canvas.style.height = `${hPx / dpr}px`;
    const ctx = this.canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.cap.textContent = `Page ${target.page + 1}`;
    this.place(a, hPx / dpr);
    this.el.hidden = false;
    const task = page.render({ canvas: this.canvas, canvasContext: ctx, viewport: vp, transform: [1, 0, 0, 1, -x0, -y], background: '#ffffff' } as any);
    this.task = task;
    try {
      await task.promise;
    } catch {
      return; // cancelled
    }
    if (seq !== this.seq) return;
    this.task = null;
    // A small mark at the left edge points at the line the link goes to.
    if (target.top !== null) {
      const [, py] = vp.convertToViewportPoint(0, target.top);
      ctx.fillStyle = '#0f6cbd';
      ctx.fillRect(0, py - y - 2 * dpr, 4 * dpr, 20 * dpr);
    }
    this.el.dataset.page = String(target.page + 1);
  }

  /** Puts the popup under the link, or above it when there's no room below. */
  private place(a: HTMLElement, height: number) {
    const r = a.getBoundingClientRect();
    const total = height + 26;
    const vw = window.innerWidth, vh = window.innerHeight;
    let left = Math.min(Math.max(8, r.left + r.width / 2 - WIDTH / 2), vw - WIDTH - 12);
    let top = r.bottom + 8;
    if (top + total > vh - 8) top = Math.max(8, r.top - total - 8);
    this.el.style.left = `${Math.max(8, left)}px`;
    this.el.style.top = `${top}px`;
  }
}
