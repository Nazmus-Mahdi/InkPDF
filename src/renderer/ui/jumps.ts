// Back and forward after following a link, like a web browser and Acrobat's Previous View.
// Click a citation like [12] in a paper, read the reference, then press Alt+← (or the
// "Back to page N" button, or the mouse's back button) to return to where you were reading.
// It plugs into pdf.js as the link service's history: links and contents entries call
// pushCurrentPosition() and push() before they jump, and the GoBack / GoForward named
// actions in a PDF call back() and forward().
import type { DocViewer } from '../pdf/viewer';
import { h, icon } from './dom';

interface Spot {
  pageNumber: number;
  left: number;
  top: number;
}

const MAX = 50;

export class Jumps {
  private backList: Spot[] = [];
  private fwdList: Spot[] = [];
  private pending: Spot | null = null;
  private chip: HTMLDivElement;
  private label: HTMLSpanElement;
  private dismissed = false;

  constructor(private view: DocViewer) {
    this.label = h('span', {});
    const backBtn = h('button', { type: 'button', class: 'jump-back', title: 'Back (Alt+←)', onclick: () => this.back() }, icon('backArrow', 16), this.label);
    const close = h('button', { type: 'button', class: 'icon jump-close', title: 'Hide', 'aria-label': 'Hide', onclick: () => { this.dismissed = true; this.update(); } }, icon('close', 14));
    this.chip = h('div', { class: 'jump-chip', hidden: true }, backBtn, close) as HTMLDivElement;
    queueMicrotask(() => view.container.parentElement?.append(this.chip));
    window.addEventListener('keydown', e => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !this.visible) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'ArrowLeft') this.back();
        else this.forward();
      }
    });
    // The mouse's own back and forward buttons.
    view.container.addEventListener('mouseup', e => {
      if (e.button === 3) { e.preventDefault(); this.back(); }
      if (e.button === 4) { e.preventDefault(); this.forward(); }
    });
  }

  /** Whether this document is the one on screen (other tabs keep their own history). */
  private get visible() {
    return !!this.view.doc && !!this.view.container.offsetParent;
  }

  get canBack() {
    return this.backList.length > 0;
  }
  get canForward() {
    return this.fwdList.length > 0;
  }
  /** Page numbers to go back to, newest last (for tests). */
  get backPages() {
    return this.backList.map(s => s.pageNumber);
  }

  reset() {
    this.backList = [];
    this.fwdList = [];
    this.pending = null;
    this.dismissed = false;
    this.update();
  }

  // ---------------------------------------------------------------- pdf.js history interface

  pushCurrentPosition() {
    this.pending = this.here();
  }

  push(_dest: { pageNumber: number }) {
    this.record();
  }

  pushPage(_page: number) {
    this.record();
  }

  back() {
    const to = this.backList.pop();
    if (!to) return;
    const here = this.here();
    if (here) this.fwdList.push(here);
    this.go(to);
  }

  forward() {
    const to = this.fwdList.pop();
    if (!to) return;
    const here = this.here();
    if (here) this.backList.push(here);
    this.go(to);
  }

  // ---------------------------------------------------------------- inside

  private record() {
    const from = this.pending;
    this.pending = null;
    if (!from) return;
    this.backList.push(from);
    if (this.backList.length > MAX) this.backList.shift();
    this.fwdList = [];
    this.dismissed = false;
    this.update();
  }

  private here(): Spot | null {
    const loc = (this.view.viewer as any)._location as { pageNumber: number; left: number; top: number } | null;
    if (loc && Number.isFinite(loc.pageNumber)) return { pageNumber: loc.pageNumber, left: loc.left, top: loc.top };
    return this.view.doc ? { pageNumber: this.view.page, left: 0, top: NaN } : null;
  }

  private go(s: Spot) {
    if (!this.view.doc) return;
    if (Number.isFinite(s.top)) {
      this.view.viewer.scrollPageIntoView({ pageNumber: s.pageNumber, destArray: [null, { name: 'XYZ' }, s.left, s.top, null], allowNegativeOffset: true } as any);
    } else this.view.page = s.pageNumber;
    this.update();
  }

  private update() {
    const last = this.backList[this.backList.length - 1];
    this.chip.hidden = !last || this.dismissed;
    if (last) this.label.textContent = `Back to page ${last.pageNumber}`;
  }
}
