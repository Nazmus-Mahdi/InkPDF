// A small bar over selected text while reading: Highlight in the current colour, or pick another.
import { HIGHLIGHT_COLORS, lineColor, saveToolSettings, toolSettings } from '../canvas/settings';
import { COVER_COLOR, selectedTextRects, type MarkStyle } from '../canvas/textHighlight';
import { cleanText, quoteText } from './cleanCopy';
import { clear, h, icon } from './dom';
import { selectToLineEnds } from './lineEnds';
import { toast } from './overlay';

export class TextBar {
  readonly el: HTMLDivElement;
  private queued = false;
  private dragging = false;

  /** `container` gives the scrolling area of the document shown now (the active tab). */
  constructor(private stage: HTMLElement, private getContainer: () => HTMLElement, private enabled: () => boolean, private onHighlight: (color: string, style?: MarkStyle) => void, private onNote: () => void) {
    this.el = h('div', { class: 'textbar', role: 'toolbar', 'aria-label': 'Selected text' });
    this.el.hidden = true;
    stage.append(this.el);
    // Clicking the bar must not clear the text selection.
    this.el.addEventListener('mousedown', e => e.preventDefault());
    document.addEventListener('selectionchange', () => this.queue());
    window.addEventListener('resize', () => this.queue());
    // Ctrl+Shift+C: copy the selected text as running text.
    window.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c' && !this.el.hidden) {
        e.preventDefault();
        e.stopPropagation();
        void this.copy(false);
      }
    }, true);
    window.addEventListener('pointerup', () => {
      if (!this.dragging) return;
      this.dragging = false;
      this.queue();
    });
  }

  /** Follows a document's scrolling area (call once for each tab). */
  watch(container: HTMLElement) {
    selectToLineEnds(container);
    container.addEventListener('scroll', () => this.queue(), { passive: true });
    // While the button is held the user is still selecting: show the bar on release.
    container.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      this.dragging = true;
      this.hide();
      // A click on an empty part of the page lets go of the selected text, as everywhere else. (Only the
      // page's words can be selected here, so the browser doesn't do it by itself.)
      if (!e.shiftKey && !(e.target as HTMLElement).closest('.textLayer span, .textLayer br, a, input, textarea, select')) window.getSelection()?.removeAllRanges();
    });
  }

  private queue() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      this.update();
    });
  }

  hide() {
    this.el.hidden = true;
  }

  /** Shows the bar over the selected text, or hides it when there is none. */
  update() {
    const sel = window.getSelection();
    if (this.dragging || !this.enabled() || !sel || sel.isCollapsed) return this.hide();
    const rects = [...selectedTextRects(sel).values()].flat();
    const view = this.getContainer().getBoundingClientRect();
    const seen = rects.filter(r => r.bottom > view.top && r.top < view.bottom);
    if (!seen.length) return this.hide();
    if (this.el.hidden) this.render();
    this.el.hidden = false;
    const top = Math.min(...seen.map(r => r.top)), bottom = Math.max(...seen.map(r => r.bottom));
    const first = seen.filter(r => r.top - top < 2);
    const cx = (Math.min(...first.map(r => r.left)) + Math.max(...first.map(r => r.right))) / 2;
    const sr = this.stage.getBoundingClientRect();
    const bw = this.el.offsetWidth, bh = this.el.offsetHeight;
    let x = cx - bw / 2 - sr.left;
    let y = top - sr.top - bh - 10;
    if (top - bh - 10 < view.top) y = bottom - sr.top + 10;
    x = Math.max(8, Math.min(x, sr.width - bw - 8));
    y = Math.max(8, Math.min(y, sr.height - bh - 8));
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  private render() {
    clear(this.el);
    const cur = toolSettings.highlighter.color;
    this.el.append(
      // A cover hides the words, to test yourself: click it while reading to peek.
      h('button', { type: 'button', class: 'sb', title: 'Cover the words, to test yourself (click a cover to peek)', 'aria-label': 'Cover', onclick: () => this.onHighlight(COVER_COLOR) }, icon('cover', 16)),
      h('button', { type: 'button', class: 'sb text hl-main', title: 'Highlight (H)', onclick: () => this.onHighlight(toolSettings.highlighter.color) },
        icon('highlighter', 16), h('span', {}, 'Highlight'), h('span', { class: 'cdot small', style: { '--c': cur } as any })),
      h('button', { type: 'button', class: 'sb', title: 'Underline (U)', 'aria-label': 'Underline', onclick: () => this.onHighlight(lineColor(toolSettings.highlighter.color), 'underline') }, icon('underline', 16)),
      h('button', { type: 'button', class: 'sb', title: 'Strike through (X)', 'aria-label': 'Strike through', onclick: () => this.onHighlight(lineColor(toolSettings.highlighter.color), 'strike') }, icon('strike', 16)),
      h('div', { class: 'vsep' }),
    );
    for (const c of HIGHLIGHT_COLORS) {
      this.el.append(h('button', {
        type: 'button',
        class: 'sb hl-color' + (c.toLowerCase() === cur.toLowerCase() ? ' on' : ''),
        title: 'Highlight in this colour',
        'aria-label': `Highlight in ${c}`,
        'data-color': c,
        onclick: () => {
          toolSettings.highlighter.color = c;
          saveToolSettings();
          this.onHighlight(c);
        },
      }, h('span', { class: 'cdot', style: { '--c': c } as any })));
    }
    this.el.append(
      h('div', { class: 'vsep' }),
      h('button', { type: 'button', class: 'sb', title: 'Add to a note, with a link back to these words (Q)', 'aria-label': 'Add to a note', onclick: () => this.onNote() }, icon('newNote', 16)),
      h('button', { type: 'button', class: 'sb', title: 'Copy as running text, without the line breaks (Ctrl+Shift+C)', 'aria-label': 'Copy as running text', onclick: () => void this.copy(false) }, icon('copy', 16)),
      h('button', { type: 'button', class: 'sb', title: 'Copy as a quote with its page number', 'aria-label': 'Copy as a quote', onclick: () => void this.copy(true) }, icon('quote', 16)),
    );
  }

  /** Copies the selection joined into running text, or as “quote” (p. 12). */
  async copy(quote: boolean) {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const raw = sel.toString();
    const pages = [...selectedTextRects(sel).keys()].map(i => i + 1);
    const text = quote ? quoteText(raw, pages) : cleanText(raw);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast(quote ? 'Copied as a quote with its page number.' : 'Copied as running text.');
    } catch {
      toast('Couldn’t copy the text.');
    }
  }
}
