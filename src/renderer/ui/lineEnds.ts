// Selecting text past the end of a line. Only the words of a page can be selected, so with the pointer in
// the margin Chromium leaves the selection at the last letter the pointer touched, and a quick drag lost the
// last letters of the line. Here the line beside the pointer is taken up to its end (or its start), as in Word.
import { LINE } from '../pdf/textFit';

/** The end of the line beside a point, or null when the point is on a word or beside no line. */
export function lineEndAt(layer: Element, x: number, y: number): { node: Text; offset: number } | null {
  let best: { node: Text; offset: number } | null = null, near = Infinity;
  for (const span of layer.querySelectorAll(LINE)) {
    if (!span.textContent?.trim()) continue;
    const r = span.getBoundingClientRect();
    if (y < r.top || y > r.bottom || !r.width) continue;
    if (x >= r.left && x <= r.right) return null;
    const right = x > r.right, gap = right ? x - r.right : r.left - x;
    if (gap < near) {
      near = gap;
      const texts = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
      let node = texts.nextNode() as Text;
      if (right) for (let n = texts.nextNode(); n; n = texts.nextNode()) node = n as Text;
      best = { node, offset: right ? node.length : 0 };
    }
  }
  return best;
}

/** Follows the mouse while text is selected in `container` (one document's scrolling area). */
export function selectToLineEnds(container: HTMLElement) {
  container.addEventListener('mousedown', e => {
    // One click: by letters. A double or triple click selects by words and lines, which already works.
    if (e.button !== 0 || e.detail > 1 || !(e.target as Element).closest('.textLayer')) return;
    const move = (m: MouseEvent) => {
      if (!(m.buttons & 1)) return stop();
      if ((m.target as Element | null)?.closest?.('.textLayer span')) return;
      const sel = window.getSelection();
      if (!sel?.anchorNode?.parentElement?.closest('.textLayer') || !container.contains(sel.anchorNode)) return;
      const page = [...container.querySelectorAll('.page')].find(p => {
        const r = p.getBoundingClientRect();
        return m.clientY >= r.top && m.clientY <= r.bottom;
      });
      const layer = page?.querySelector('.textLayer'), at = layer && lineEndAt(layer, m.clientX, m.clientY);
      if (at) sel.extend(at.node, at.offset);
    };
    const stop = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', stop);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', stop);
  });
}
