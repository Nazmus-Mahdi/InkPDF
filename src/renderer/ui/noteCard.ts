// The small card that opens when you click something on the page: a comment's text (with Edit and
// Delete), or the colours of a text highlight. One card at a time. It closes with Esc, a click
// anywhere else, or when the page moves under it.
import { clear, h, icon } from './dom';

export interface CardAt { left: number; top: number; right: number; bottom: number }

export class NoteCard {
  readonly el: HTMLDivElement;
  private forId = '';
  private closedId = '';
  private closedAt = 0;

  constructor(root: HTMLElement) {
    this.el = h('div', { class: 'note-card', hidden: true });
    root.append(this.el);
    const outside = (e: Event) => {
      if (this.el.hidden || this.el.contains(e.target as Node)) return;
      if (e.type === 'pointerdown') {
        this.closedId = this.forId;
        this.closedAt = performance.now();
      }
      this.hide();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('wheel', outside, { capture: true, passive: true });
    window.addEventListener('resize', () => this.hide());
    window.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || this.el.hidden) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.hide();
    }, true);
  }

  get open() {
    return !this.el.hidden;
  }

  hide() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    clear(this.el);
  }

  /** False when this very click has just closed the card of the same thing: a second click only closes it. */
  private begin(id: string, cls: string, label: string) {
    if (id && id === this.closedId && performance.now() - this.closedAt < 400) {
      this.closedId = '';
      return false;
    }
    clear(this.el);
    this.forId = id;
    this.el.className = 'note-card ' + cls;
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-label', label);
    return true;
  }

  /** Under the thing that was clicked, or above it when there is no room; always inside the window. */
  private place(at: CardAt) {
    this.el.hidden = false;
    const w = this.el.offsetWidth, hgt = this.el.offsetHeight;
    const y = at.bottom + 8 + hgt > innerHeight - 8 ? at.top - hgt - 8 : at.bottom + 8;
    this.el.style.left = Math.round(Math.max(8, Math.min(at.left - 6, innerWidth - w - 8))) + 'px';
    this.el.style.top = Math.round(Math.max(8, Math.min(y, innerHeight - hgt - 8))) + 'px';
  }

  /** A comment. Without `edit` it is only for reading (the second view of split view). */
  comment(o: { id: string; text: string; color: string; at: CardAt; edit?: () => void; remove?: () => void }) {
    if (!this.begin(o.id, 'comment', 'Comment')) return;
    const act = (name: string, label: string, run: () => void, cls = '') =>
      h('button', { type: 'button', class: 'nc-btn ' + cls, title: label, 'aria-label': label, onclick: () => { this.hide(); run(); } }, icon(name, 15));
    this.el.append(
      h('div', { class: 'nc-head', style: { '--c': o.color } },
        h('span', { class: 'nc-dot' }), h('span', { class: 'nc-title' }, 'Comment'),
        o.edit ? act('edit', 'Edit comment', o.edit) : null,
        o.remove ? act('trash', 'Delete comment', o.remove, 'danger') : null,
        act('close', 'Close (Esc)', () => {})),
      h('div', { class: 'nc-text' }, o.text || 'This comment is empty.'));
    this.place(o.at);
  }

  /** A text highlight, or an underline or strike-through (`name`): change its colour or take it away. */
  highlight(o: { id: string; name: string; colors: string[]; color: string; at: CardAt; recolor: (c: string) => void; remove: () => void; note?: () => void }) {
    if (!this.begin(o.id, 'hlmarks', o.name)) return;
    for (const c of o.colors) {
      this.el.append(h('button', {
        type: 'button', class: 'sb' + (c.toLowerCase() === o.color.toLowerCase() ? ' on' : ''), title: 'Change the colour', 'aria-label': `Colour ${c}`, 'data-color': c,
        onclick: () => { this.hide(); o.recolor(c); },
      }, h('span', { class: 'cdot', style: { '--c': c } })));
    }
    if (o.note) this.el.append(h('div', { class: 'vsep' }), h('button', { type: 'button', class: 'sb', title: 'Add to a note, with a link back', 'aria-label': 'Add to a note', onclick: () => { this.hide(); o.note!(); } }, icon('newNote', 16)));
    this.el.append(h('div', { class: 'vsep' }), h('button', { type: 'button', class: 'sb text danger', title: `Remove this ${o.name.toLowerCase()}`, onclick: () => { this.hide(); o.remove(); } }, icon('trash', 16), h('span', {}, 'Remove')));
    this.place(o.at);
  }
}
