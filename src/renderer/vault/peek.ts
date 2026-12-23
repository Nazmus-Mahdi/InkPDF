// Hold the pointer on a link to a note and the note shows in a small window, without leaving where you are.
import { h } from '../ui/dom';

const WAIT = 450;

export class Peek {
  private el = h('div', { class: 'nv-peek markdown', hidden: true });
  private timer = 0;
  private on: HTMLElement | null = null;

  /** `load` gives the note's content, or null when there is nothing to show (a missing note, a PDF). */
  constructor(root: HTMLElement, private load: (target: string, sub: string) => Promise<HTMLElement | null>) {
    document.body.append(this.el);
    root.addEventListener('mouseover', e => {
      const link = (e.target as HTMLElement).closest<HTMLElement>('.md-wikilink');
      if (link === this.on) return;
      this.wait(link);
    });
    root.addEventListener('mouseleave', () => this.wait(null));
    this.el.addEventListener('mouseenter', () => clearTimeout(this.timer));
    this.el.addEventListener('mouseleave', () => this.wait(null));
    for (const ev of ['mousedown', 'keydown', 'wheel'] as const) window.addEventListener(ev, e => { if (!this.el.contains(e.target as Node)) this.hide(); }, { capture: true, passive: true });
  }

  hide() {
    clearTimeout(this.timer);
    this.on = null;
    this.el.hidden = true;
  }

  private wait(link: HTMLElement | null) {
    clearTimeout(this.timer);
    this.on = link;
    this.timer = window.setTimeout(() => void this.show(link), link ? WAIT : 180);
  }

  private async show(link: HTMLElement | null) {
    if (!link) return this.hide();
    const content = await this.load(link.dataset.target ?? '', link.dataset.sub ?? '');
    if (this.on !== link) return;
    if (!link.isConnected || !content) return void (this.el.hidden = true);
    this.el.replaceChildren(content);
    this.el.hidden = false;
    this.el.scrollTop = 0;
    const r = link.getBoundingClientRect(), w = this.el.offsetWidth, hh = this.el.offsetHeight;
    this.el.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
    this.el.style.top = (r.bottom + 6 + hh > innerHeight - 8 ? Math.max(8, r.top - hh - 6) : r.bottom + 6) + 'px';
  }
}
