// Scrolls the pages slowly by itself, to read (or play music) without touching anything.
import { clear, h, icon } from './dom';
import type { MiniBar } from './miniBar';

const KEY = 'ink.autoscroll';

export class AutoScroll {
  private timer = 0;
  private box: HTMLElement | null = null;
  private paused = false;
  /** Screen pixels a second. */
  private speed = Math.min(400, Math.max(8, Number(localStorage.getItem(KEY)) || 32));
  private btn: HTMLButtonElement | null = null;
  private label: HTMLElement | null = null;

  constructor(private bar: MiniBar) {}

  get on() { return !!this.box; }

  toggle(box: HTMLElement) {
    if (this.on) return this.bar.close();
    this.label = h('span', { class: 'mb-label' });
    this.btn = this.bar.button('pause', 'Pause (Space)', () => this.pause());
    this.bar.open('Auto-scroll', [this.bar.button('minus', 'Slower', () => this.faster(1 / 1.3)), this.label, this.bar.button('plus', 'Faster', () => this.faster(1.3)), h('div', { class: 'vsep' }), this.btn],
      () => { cancelAnimationFrame(this.timer); this.box = null; });
    this.box = box;
    this.paused = false;
    this.faster(1);
    let last = performance.now(), rest = 0;
    const step = (now: number) => {
      if (this.box !== box) return;
      this.timer = requestAnimationFrame(step);
      const dt = Math.min(100, now - last);
      last = now;
      if (this.paused) return;
      rest += (this.speed * dt) / 1000;
      const px = Math.floor(rest);
      if (px) { box.scrollTop += px; rest -= px; }
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 1) this.bar.close();
    };
    this.timer = requestAnimationFrame(step);
  }

  pause() {
    this.paused = !this.paused;
    if (!this.btn) return;
    clear(this.btn);
    this.btn.append(icon(this.paused ? 'play' : 'pause', 16));
    this.btn.title = this.paused ? 'Go on (Space)' : 'Pause (Space)';
  }

  private faster(k: number) {
    this.speed = Math.min(400, Math.max(8, this.speed * k));
    localStorage.setItem(KEY, String(Math.round(this.speed)));
    if (this.label) this.label.textContent = `Scrolling, speed ${Math.round(1 + Math.log(this.speed / 8) / Math.log(1.3))}`;
  }
}
