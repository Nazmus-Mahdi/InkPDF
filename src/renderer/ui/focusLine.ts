// Reading focus, like Line focus in Edge's Immersive Reader: the page is dimmed except a band
// that follows the pointer, so the eye stays on the lines being read. Screen only; nothing is
// added to the file. F turns it on and off; More → Reading focus picks how many lines it shows.
import { h } from './dom';

export type FocusSize = 1 | 3 | 5;
const KEY = 'ink.focusLine';
/** Band height in CSS px for each size (about one line of 12 pt text at 125% per line). */
const BAND: Record<FocusSize, number> = { 1: 34, 3: 78, 5: 122 };

export class FocusLine {
  private top: HTMLDivElement;
  private bottom: HTMLDivElement;
  private y = 0;
  size: FocusSize;
  on = false;

  constructor(private stage: HTMLElement) {
    const saved = Number(localStorage.getItem(KEY));
    this.size = saved === 1 || saved === 5 ? saved : 3;
    this.top = h('div', { class: 'focus-shade top', 'aria-hidden': 'true', hidden: true }) as HTMLDivElement;
    this.bottom = h('div', { class: 'focus-shade bottom', 'aria-hidden': 'true', hidden: true }) as HTMLDivElement;
    stage.append(this.top, this.bottom);
    stage.addEventListener('pointermove', e => {
      if (!this.on) return;
      this.y = e.clientY - stage.getBoundingClientRect().top;
      this.apply();
    });
  }

  /** Turns it on or off; a size turns it on with that size. */
  set(on: boolean, size?: FocusSize) {
    if (size) {
      this.size = size;
      localStorage.setItem(KEY, String(size));
    }
    if (on && !this.on) this.y = this.stage.getBoundingClientRect().height * 0.4;
    this.on = on;
    this.top.hidden = this.bottom.hidden = !on;
    this.apply();
  }

  /** The clear band, in px from the top of the stage (for tests). */
  get band() {
    const half = BAND[this.size] / 2;
    return { top: this.y - half, bottom: this.y + half };
  }

  private apply() {
    if (!this.on) return;
    const { top, bottom } = this.band;
    this.top.style.height = Math.max(0, top) + 'px';
    this.bottom.style.top = Math.max(0, bottom) + 'px';
  }
}
