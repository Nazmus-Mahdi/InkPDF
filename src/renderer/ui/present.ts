// Presenting, like the slide show in Acrobat and Edge: full screen, one whole page at a time on
// black, nothing else on screen. Arrow keys, Page Up/Down, Space, the mouse wheel or a click move
// between pages; B or W blanks the screen to black or white; Esc stops and puts everything back.
// You can still draw on a page (P, H, E): Esc then first stops drawing, a second Esc stops presenting.
import type { Annotations } from '../canvas/annotations';
import type { DocViewer } from '../pdf/viewer';
import { h } from './dom';
import { toast } from './overlay';

const PAGE_MODE = 3; // pdf.js ScrollMode.PAGE: only the current page is shown
const WHEEL_GAP_MS = 350;

export interface PresentHost {
  view(): DocViewer;
  ann(): Annotations;
  root: HTMLElement;
  stage: HTMLElement;
  toggleFullScreen(): Promise<boolean>;
  /** Leaves annotate mode (so Esc stops drawing first). */
  stopAnnotating(): void;
}

interface Saved {
  view: DocViewer;
  scrollMode: number;
  spreadMode: number;
  scale: string | number;
  page: number;
  /** We turned full screen on, so we turn it off again. */
  fullScreen: boolean;
}

export class Presenter {
  private saved: Saved | null = null;
  private counter: HTMLDivElement;
  private blank: HTMLDivElement;
  private counterTimer = 0;
  private lastWheel = 0;
  private down: { x: number; y: number } | null = null;

  constructor(private host: PresentHost) {
    this.counter = h('div', { class: 'present-count', 'aria-live': 'polite' }) as HTMLDivElement;
    this.blank = h('div', { class: 'present-blank', hidden: true }) as HTMLDivElement;
    host.stage.append(this.counter, this.blank);
    window.addEventListener('keydown', e => this.onKey(e), true);
    window.addEventListener('resize', () => this.fit());
    host.stage.addEventListener('wheel', e => this.onWheel(e), { passive: false, capture: true });
    host.stage.addEventListener('pointerdown', e => { this.down = { x: e.clientX, y: e.clientY }; }, true);
    host.stage.addEventListener('click', e => this.onClick(e), true);
  }

  get on() {
    return !!this.saved;
  }

  async start() {
    if (this.saved) return;
    const view = this.host.view();
    if (!view.doc) return;
    const v = view.viewer;
    this.saved = { view, scrollMode: v.scrollMode, spreadMode: v.spreadMode, scale: view.scaleValue, page: view.page, fullScreen: false };
    this.host.root.classList.add('presenting');
    v.spreadMode = 0;
    v.scrollMode = PAGE_MODE;
    view.page = this.saved.page;
    this.saved.fullScreen = await this.host.toggleFullScreen();
    if (!this.saved.fullScreen) await this.host.toggleFullScreen(); // it was already full screen: put it back
    this.fit();
    setTimeout(() => this.fit(), 300); // after the window has grown
    toast('Presenting. Arrow keys or a click move between pages; Esc stops.');
    this.showCount();
  }

  async stop() {
    const s = this.saved;
    if (!s) return;
    this.saved = null;
    this.blank.hidden = true;
    this.counter.classList.remove('show');
    this.host.root.classList.remove('presenting');
    const v = s.view.viewer;
    const page = s.view.page;
    v.scrollMode = s.scrollMode;
    v.spreadMode = s.spreadMode;
    if (s.fullScreen) await this.host.toggleFullScreen();
    s.view.setScale(s.scale as any);
    s.view.page = page;
  }

  /** Moves by n pages. */
  go(n: number) {
    const s = this.saved;
    if (!s) return;
    this.blank.hidden = true;
    s.view.page = s.view.page + n;
    this.showCount();
  }

  private fit() {
    if (this.saved) this.saved.view.setScale('page-fit');
  }

  private showCount() {
    const v = this.saved?.view;
    if (!v) return;
    this.counter.textContent = `${v.page} / ${v.pageCount}`;
    this.counter.classList.add('show');
    clearTimeout(this.counterTimer);
    this.counterTimer = setTimeout(() => this.counter.classList.remove('show'), 1600) as unknown as number;
  }

  /** Another tab, or the document closed, ends the show. */
  private stillHere() {
    if (this.saved && (this.host.view() !== this.saved.view || !this.saved.view.doc)) void this.stop();
    return !!this.saved;
  }

  private onKey(e: KeyboardEvent) {
    if (!this.stillHere() || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.target as HTMLElement)?.closest?.('input, textarea, dialog, .menu, [contenteditable="true"]')) return;
    const take = (fn: () => void) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      fn();
    };
    const drawing = this.host.ann().annotating;
    switch (e.key) {
      case 'ArrowRight': case 'ArrowDown': case 'PageDown': case 'Enter':
        return take(() => this.go(1));
      case ' ':
        if (!drawing) return take(() => this.go(e.shiftKey ? -1 : 1));
        return; // Space pans while drawing
      case 'ArrowLeft': case 'ArrowUp': case 'PageUp': case 'Backspace':
        return take(() => this.go(-1));
      case 'Home':
        return take(() => this.go(-1e6));
      case 'End':
        return take(() => this.go(1e6));
      case 'b': case 'B': case 'w': case 'W': case '.':
        return take(() => this.toggleBlank(e.key === 'w' || e.key === 'W' ? 'white' : 'black'));
      case 'Escape':
        if (!this.blank.hidden) return take(() => { this.blank.hidden = true; });
        if (drawing) return take(() => this.host.stopAnnotating());
        return take(() => void this.stop());
      case 'F5':
        return take(() => void this.stop());
    }
  }

  private toggleBlank(color: 'black' | 'white') {
    const same = !this.blank.hidden && this.blank.dataset.color === color;
    this.blank.dataset.color = color;
    this.blank.hidden = same;
  }

  private onWheel(e: WheelEvent) {
    if (!this.stillHere() || e.ctrlKey) return;
    e.preventDefault();
    e.stopPropagation();
    const now = performance.now();
    if (now - this.lastWheel < WHEEL_GAP_MS || Math.abs(e.deltaY) < 4) return;
    this.lastWheel = now;
    this.go(e.deltaY > 0 ? 1 : -1);
  }

  /** A plain click on the page goes on; links, drawing and text selection keep working. */
  private onClick(e: MouseEvent) {
    if (!this.stillHere() || e.button !== 0 || this.host.ann().annotating) return;
    if (!this.blank.hidden) {
      this.blank.hidden = true;
      return;
    }
    const t = e.target as HTMLElement;
    if (t.closest('.over-icon')) return; // a comment or voice note opens instead
    if (t.closest('a, button, input, select, textarea, .annotationLayer section, .menu, dialog')) return;
    const d = this.down;
    if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return; // a drag, e.g. selecting text
    if (window.getSelection()?.toString()) return;
    this.go(1);
  }
}
