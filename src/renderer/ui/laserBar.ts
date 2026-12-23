// The laser's own small bar: colour and time at hand while you explain something, without the side rail. It is there
// only while the laser is on; while presenting it is hidden (styles.css), as the audience would see it.
import type { Annotations } from '../canvas/annotations';
import { LASER_TIME } from '../canvas/laserTrail';
import { LASER_COLORS, saveToolSettings, toolSettings } from '../canvas/settings';
import { h } from './dom';
import type { MiniBar } from './miniBar';

export class LaserBar {
  private open = false;

  constructor(private bar: MiniBar, private host: { ann: () => Annotations; off: () => void; options: () => void }) {}

  /** Shows or hides the bar, whatever just changed. */
  sync() {
    const a = this.host.ann(), on = a.annotating && a.toolName === 'laser';
    if (on === this.open) return;
    if (on) this.show();
    else this.hide();
  }

  private hide() {
    this.open = false;
    this.bar.close();
  }

  private show() {
    const s = toolSettings.laser, time = h('span', { class: 'mb-label lb-time' }), dots = h('span', { class: 'lb-colors', role: 'radiogroup', 'aria-label': 'Colour' });
    const paint = () => {
      time.textContent = `${s.time} s`;
      time.title = s.wait ? 'Everything fades this long after you stop' : 'The line fades after this time';
      for (const b of dots.querySelectorAll<HTMLElement>('.swatch')) {
        const is = b.dataset.c === s.color.toLowerCase();
        b.classList.toggle('on', is);
        b.setAttribute('aria-checked', String(is));
      }
    };
    const changed = () => { saveToolSettings(); paint(); };
    for (const c of LASER_COLORS) {
      dots.append(h('button', { type: 'button', class: 'swatch', 'data-c': c, role: 'radio', title: 'Laser colour', 'aria-label': 'Colour ' + c, style: { '--c': c } as any, onclick: () => { s.color = c; this.host.ann().setTool('laser'); changed(); } }));
    }
    const step = (d: number) => { s.time = Math.max(LASER_TIME.min, Math.min(LASER_TIME.max, s.time + d)); changed(); };
    this.bar.open('Laser pointer', [
      dots, h('div', { class: 'vsep' }),
      this.bar.button('minus', 'Fade sooner', () => step(-LASER_TIME.step)), time, this.bar.button('plus', 'Fade later', () => step(LASER_TIME.step)),
      h('div', { class: 'vsep' }), this.bar.button('options', 'Laser options', () => this.host.options()),
    ], () => {
      // Its close button turns the laser off.
      if (!this.open) return;
      this.open = false;
      this.host.off();
    });
    this.open = true;
    this.repaint = paint;
    paint();
  }

  /** The options changed somewhere else. */
  repaint: () => void = () => {};
}
