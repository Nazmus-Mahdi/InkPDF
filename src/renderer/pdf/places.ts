// A place in a PDF, exact to the letter: which words of a page a quote came from. Written like Obsidian does,
// `#page=3&selection=12,0,14,20`: first text item and letter in it, last item and the letter after the last one.
// Links to it are made when words go to a note (App.addToNote) and followed by App.openPdfAt.
import { mergeLines, type Box } from '../canvas/textHighlight';
import { h } from '../ui/dom';
import { LINE } from './textFit';
import type { DocViewer } from './viewer';

export interface Place { page: number; spot: string }

/** The lines of a page's text layer, by text item. */
const linesOf = (view: DocViewer, page: number): HTMLElement[] => view.pageView(page - 1)?._textHighlighter?.textDivs ?? [];

/** Where the selected words are. Over several pages: the part on the first one. */
export function selectedPlace(view: DocViewer, sel: Selection | null): Place | null {
  if (!sel?.rangeCount) return null;
  const range = sel.getRangeAt(0), root = range.commonAncestorContainer;
  const walk = document.createTreeWalker(root.nodeType === Node.TEXT_NODE ? root.parentNode! : root, NodeFilter.SHOW_TEXT);
  let page = 0, first: [number, number] | null = null, last: [number, number] | null = null, lines: HTMLElement[] = [];
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    if (!range.intersectsNode(n)) continue;
    const from = n === range.startContainer ? range.startOffset : 0, to = n === range.endContainer ? range.endOffset : n.length;
    const line = n.parentElement?.closest<HTMLElement>(LINE), pageEl = line?.closest<HTMLElement>('.page');
    if (to <= from || !line || !pageEl) continue;
    const p = Number(pageEl.dataset.pageNumber);
    if (!page) { page = p; lines = linesOf(view, p); }
    if (p !== page) break;
    const i = lines.indexOf(line);
    if (i < 0) continue;
    const before = document.createRange();
    before.setStart(line, 0);
    before.setEnd(n, 0);
    const at = before.toString().length;
    first ??= [i, at + from];
    last = [i, at + to];
  }
  return page && first && last ? { page, spot: [...first, ...last].join() } : null;
}

/** The lines of a page, for reading it aloud. */
export const pageLines = linesOf;

/** Waits until the words of a page can be found on it (at most six seconds). */
export async function textReady(view: DocViewer, page: number): Promise<void> {
  if (view.pageView(page - 1)?.textLayer?.div?.querySelector('.endOfContent')) return;
  await new Promise<void>(res => {
    const on = (e: any) => { if (e.pageNumber === page) end(); };
    const end = () => { view.eventBus.off('textlayerrendered', on); clearTimeout(t); res(); };
    const t = setTimeout(end, 6000);
    view.eventBus.on('textlayerrendered', on);
  });
}

/** The boxes of a place's words, one a line, from the page's corner in screen pixels. */
export function boxesAt(view: DocViewer, page: number, spot: string): Box[] {
  const pv = view.pageView(page - 1), [a, b, c, d] = spot.split(',').map(Number);
  if (!pv) return [];
  const lines = linesOf(view, page), from = pv.div.getBoundingClientRect(), boxes: Box[] = [];
  for (let i = a; i <= c && i < lines.length; i++) {
    const r = document.createRange(), texts = document.createTreeWalker(lines[i], NodeFilter.SHOW_TEXT), start = i === a ? b : 0, stop = i === c ? d : Infinity;
    let any = false;
    for (let n = texts.nextNode() as Text | null, at = 0; n; at += n.length, n = texts.nextNode() as Text | null) {
      if (at + n.length <= start || at >= stop) continue;
      if (!any) { r.setStart(n, Math.max(0, start - at)); any = true; }
      r.setEnd(n, Math.min(n.length, stop - at));
    }
    if (!any) continue;
    const q = r.getBoundingClientRect();
    if (q.width > 0.5) boxes.push({ x0: q.left - from.left, y0: q.top - from.top, x1: q.right - from.left, y1: q.bottom - from.top });
  }
  return mergeLines(boxes);
}

/** Marks boxes on a page and brings them into view. `near`: only scrolls when they are at an edge or outside. */
export function showBoxes(view: DocViewer, page: number, boxes: Box[], cls: string, near = false) {
  view.container.querySelectorAll('.' + cls).forEach(e => e.remove());
  const div = view.pageView(page - 1)?.div as HTMLElement | undefined;
  if (!div || !boxes.length) return;
  const border = parseFloat(getComputedStyle(div).borderLeftWidth) || 0;
  for (const m of boxes) {
    const el = h('div', { class: cls });
    Object.assign(el.style, { left: `${m.x0 - border - 2}px`, top: `${m.y0 - border - 1}px`, width: `${m.x1 - m.x0 + 4}px`, height: `${m.y1 - m.y0 + 2}px` });
    el.addEventListener('animationend', () => el.remove());
    div.append(el);
  }
  const box = view.container.getBoundingClientRect(), from = div.getBoundingClientRect().top, top = from + Math.min(...boxes.map(x => x.y0)), end = from + Math.max(...boxes.map(x => x.y1));
  if (!near || top < box.top + box.height * 0.08 || end > box.top + box.height * 0.8) view.container.scrollTop += top - box.top - box.height * (near ? 0.25 : 0.35);
}

/** Shows the words of a place for a moment, in the middle of the window. False when they aren't there (any more). */
export async function showPlace(view: DocViewer, page: number, spot: string): Promise<boolean> {
  await textReady(view, page);
  const boxes = boxesAt(view, page, spot);
  showBoxes(view, page, boxes, 'word-flash');
  return boxes.length > 0;
}

/** Shows a part of a page for a moment, given in the PDF's own units. */
export async function showRect(view: DocViewer, page: number, [x0, y0, x1, y1]: [number, number, number, number]) {
  // A page being drawn drops what was put on it before.
  await textReady(view, page);
  const pv = view.pageView(page - 1);
  if (!pv) return;
  const [ax, ay] = pv.viewport.convertToViewportPoint(x0, y0), [bx, by] = pv.viewport.convertToViewportPoint(x1, y1), border = parseFloat(getComputedStyle(pv.div).borderLeftWidth) || 0;
  showBoxes(view, page, [{ x0: Math.min(ax, bx) + border, y0: Math.min(ay, by) + border, x1: Math.max(ax, bx) + border, y1: Math.max(ay, by) + border }], 'word-flash');
}
