// The small bar at the bottom of the page for something that goes on for a while: reading aloud, scrolling by
// itself, testing yourself. One at a time: opening another ends the first.
import { clear, h, icon } from './dom';

export class MiniBar {
  readonly el: HTMLDivElement;
  private ended: (() => void) | null = null;

  constructor(stage: HTMLElement) {
    this.el = h('div', { class: 'mini-bar', role: 'toolbar' });
    this.el.hidden = true;
    stage.append(this.el);
  }

  get on() { return !this.el.hidden; }

  open(label: string, content: Node[], ended: () => void) {
    this.close();
    this.ended = ended;
    this.el.setAttribute('aria-label', label);
    this.el.append(...content, h('div', { class: 'vsep' }), this.button('close', 'Close (Esc)', () => this.close()));
    this.el.hidden = false;
    // Messages show above it.
    document.documentElement.classList.add('has-mini-bar');
  }

  close() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    document.documentElement.classList.remove('has-mini-bar');
    clear(this.el);
    const f = this.ended;
    this.ended = null;
    f?.();
  }

  button(name: string, title: string, run: () => void) {
    return h('button', { type: 'button', class: 'mb-btn', title, 'aria-label': title, onclick: run }, icon(name, 16));
  }
}
