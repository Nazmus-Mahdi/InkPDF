// Highlights over selected PDF text. The user selects text in reading mode (pdf.js text layer);
// each selected line becomes one rectangle. All rectangles on a page form one Fabric path of
// kind 'texthl', which is saved as a standard PDF Highlight annotation (see pdfio.ts).
import { Path, Point, util, type Canvas, type FabricObject } from 'fabric';

/** A rectangle in scene units (y down): left, top, right, bottom. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Screen rectangles of the selected text, grouped by page index (0-based). */
export function selectedTextRects(sel: Selection | null): Map<number, DOMRect[]> {
  const out = new Map<number, DOMRect[]>();
  if (!sel) return out;
  for (let r = 0; r < sel.rangeCount; r++) {
    const range = sel.getRangeAt(r);
    if (range.collapsed) continue;
    for (const node of textNodesIn(range)) {
      const span = node.parentElement;
      if (!span?.closest('.textLayer')) continue;
      const page = Number((span.closest('.page') as HTMLElement | null)?.dataset.pageNumber) - 1;
      if (!(page >= 0)) continue;
      const part = document.createRange();
      part.selectNodeContents(node);
      if (node === range.startContainer) part.setStart(node, range.startOffset);
      if (node === range.endContainer) part.setEnd(node, range.endOffset);
      if (part.collapsed || !part.toString().trim()) continue;
      const list = out.get(page) ?? [];
      for (const rect of part.getClientRects()) if (rect.width > 0.5 && rect.height > 0.5) list.push(rect);
      if (list.length) out.set(page, list);
    }
  }
  return out;
}

function textNodesIn(range: Range): Text[] {
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) return [root as Text];
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (range.intersectsNode(n)) nodes.push(n as Text);
  return nodes;
}

/**
 * Joins the boxes of one line into one box. Boxes are on the same line when they overlap
 * vertically by at least half the smaller height; they join when the gap between them is
 * smaller than the line height (so words and their spaces become one bar).
 */
export function mergeLines(boxes: Box[]): Box[] {
  const sorted = boxes
    .filter(b => b.x1 - b.x0 > 0 && b.y1 - b.y0 > 0)
    .sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2 || a.x0 - b.x0);
  const lines: Box[][] = [];
  for (const b of sorted) {
    const line = lines.find(l => l.some(o => overlapY(o, b) >= 0.5 * Math.min(o.y1 - o.y0, b.y1 - b.y0)));
    if (line) line.push(b);
    else lines.push([b]);
  }
  const out: Box[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.x0 - b.x0);
    let cur = { ...line[0] };
    for (const b of line.slice(1)) {
      const gap = b.x0 - cur.x1;
      if (gap <= Math.max(cur.y1 - cur.y0, b.y1 - b.y0)) {
        cur = { x0: Math.min(cur.x0, b.x0), y0: Math.min(cur.y0, b.y0), x1: Math.max(cur.x1, b.x1), y1: Math.max(cur.y1, b.y1) };
      } else {
        out.push(cur);
        cur = { ...b };
      }
    }
    out.push(cur);
  }
  return out;
}

function overlapY(a: Box, b: Box) {
  return Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
}

/** One path with a closed rectangle per line. */
export function makeTextHighlight(boxes: Box[], color: string, opacity: number): Path | null {
  if (!boxes.length) return null;
  const cover = color === COVER_COLOR;
  const f = (v: number) => (Math.round(v * 100) / 100).toString();
  const d = boxes.map(b => `M ${f(b.x0)} ${f(b.y0)} L ${f(b.x1)} ${f(b.y0)} L ${f(b.x1)} ${f(b.y1)} L ${f(b.x0)} ${f(b.y1)} Z`).join(' ');
  return new Path(d, {
    fill: color,
    stroke: null,
    strokeWidth: 0,
    opacity: cover ? 1 : opacity,
    // A cover hides the text (solid); a highlight lets it show through (Multiply).
    globalCompositeOperation: cover ? 'source-over' : 'multiply',
    kind: 'texthl',
  } as any);
}

// ---------------------------------------------------------------- covers, for testing yourself
// A cover is a text highlight drawn solid, like the tape in GoodNotes: it hides the words under it.
// While reading, a click on a cover lets you peek through it; another click covers the words again.
// Peeking is screen only: it never changes the object, so saving always keeps the words covered.

/** Highlighting in this colour makes a cover. */
export const COVER_COLOR = '#c9b27c';
/** How much of a cover still shows while you peek. */
const PEEK_OPACITY = 0.18;

export function isCover(o: FabricObject): boolean {
  return o.kind === 'texthl' && o.globalCompositeOperation !== 'multiply';
}

const peeking = new WeakSet<FabricObject>();
const hooked = new WeakSet<Canvas>();

export function isPeeking(o: FabricObject) {
  return peeking.has(o);
}

/** Peeks through a cover, or covers it again. */
export function togglePeek(canvas: Canvas, o: FabricObject) {
  if (peeking.has(o)) peeking.delete(o);
  else peeking.add(o);
  if (!hooked.has(canvas)) {
    hooked.add(canvas);
    // Lower the opacity only while drawing, so the object (and what is saved) never changes.
    const saved = new Map<FabricObject, number>();
    canvas.on('before:render', () => {
      for (const c of canvas.getObjects()) if (peeking.has(c)) { saved.set(c, c.opacity); c.opacity = PEEK_OPACITY; }
    });
    canvas.on('after:render', () => {
      for (const [c, op] of saved) c.opacity = op;
      saved.clear();
    });
  }
  canvas.requestRenderAll();
}

/** Whether a scene point is on one of the lines of a text highlight. */
export function onHighlight(o: Path, p: { x: number; y: number }): boolean {
  const q = util.transformPoint(new Point(p.x, p.y), util.invertTransform(o.calcTransformMatrix()));
  const x = q.x + o.pathOffset.x, y = q.y + o.pathOffset.y;
  return highlightQuads(o.path as any[][]).some(c => {
    const xs = c.map(k => k[0]), ys = c.map(k => k[1]);
    return x >= Math.min(...xs) && x <= Math.max(...xs) && y >= Math.min(...ys) && y <= Math.max(...ys);
  });
}

/** The rectangles of a text highlight path, as [x, y] corners in the order TL, TR, BR, BL (path space). */
export function highlightQuads(path: any[][]): [number, number][][] {
  const quads: [number, number][][] = [];
  let cur: [number, number][] = [];
  for (const seg of path) {
    if (seg[0] === 'M') {
      if (cur.length === 4) quads.push(cur);
      cur = [[seg[1], seg[2]]];
    } else if (seg[0] === 'L') cur.push([seg[1], seg[2]]);
  }
  if (cur.length === 4) quads.push(cur);
  return quads;
}
