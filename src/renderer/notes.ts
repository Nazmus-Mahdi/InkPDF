// The notes list: every annotation in the document as one line (page, type, colour, text),
// in reading order, plus a Markdown export. Highlights also show the text they cover.
import { Rect } from 'fabric';
import { HIGHLIGHT_COLORS, INK_COLORS, LINE_COLORS } from './canvas/settings';
import { stampName } from './canvas/stamps';

/** A rectangle in scene units (PDF points at scale 1, y down). */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Note {
  /** 0-based page index. */
  page: number;
  id: string;
  kind: string;
  /** What it is, in words: Highlight, Pen, Rectangle, Text box… */
  label: string;
  color: string | null;
  /** Its text: the text box's words, the highlighted words, the equation's LaTeX, the graph's functions. */
  text: string;
  box: Box;
  /** Which words a highlight covers, for a link to them (pdf/places.ts). */
  spot?: string;
}

/** One pdf.js text item in user space, with the page's user -> scene transform. */
export interface PageText {
  items: { str: string; transform: number[]; width: number; height: number; starts?: ArrayLike<number> }[];
  /** PDF user space -> scene (pdf.js viewport at scale 1). */
  toScene: (x: number, y: number) => [number, number];
}

const NAMES: Record<string, string> = {
  [INK_COLORS[0]]: 'black',
  [INK_COLORS[1]]: 'blue',
  [INK_COLORS[2]]: 'red',
  [INK_COLORS[3]]: 'green',
  [INK_COLORS[4]]: 'purple',
  [INK_COLORS[5]]: 'orange',
  [HIGHLIGHT_COLORS[0]]: 'yellow',
  [HIGHLIGHT_COLORS[1]]: 'green',
  [HIGHLIGHT_COLORS[2]]: 'blue',
  [HIGHLIGHT_COLORS[3]]: 'pink',
  [HIGHLIGHT_COLORS[4]]: 'orange',
  [LINE_COLORS[0]]: 'yellow',
  [LINE_COLORS[1]]: 'green',
  [LINE_COLORS[3]]: 'pink',
};

/** A colour as a word when it is one of the app's own swatches, else its hex code. */
export function colorName(c: string | null): string {
  if (!c) return '';
  const hex = c.slice(0, 7).toLowerCase();
  return NAMES[hex] ?? hex;
}

const isHighlight = (kind: string) => kind === 'highlight' || kind === 'texthl';

/** Builds the list from the stored objects (as JSON strings) of each page. */
export async function collectNotes(pages: Map<number, string[]>, pageText: (page: number) => Promise<PageText | null>): Promise<Note[]> {
  const out: Note[] = [];
  for (const [page, list] of [...pages].sort((a, b) => a[0] - b[0])) {
    const notes: Note[] = [];
    for (const s of list) {
      let o: any;
      try {
        o = JSON.parse(s);
      } catch {
        continue;
      }
      const box = boundsOf(o);
      if (!box) continue;
      const kind = String(o.kind ?? o.type ?? '');
      let text = '', spot: string | undefined;
      if (kind === 'text') text = String(o.text ?? '');
      else if (kind === 'comment') text = String(o.note ?? '');
      else if (kind === 'voice') text = o.note ? `Recording, ${o.note}` : 'Recording';
      else if (kind === 'measure') text = String(o.measure?.label ?? '');
      else if (kind === 'equation') text = String(o.eq?.latex ?? '');
      else if (kind === 'graph') text = (o.graph?.fns ?? []).map((f: any) => 'y = ' + f.expr).join('; ');
      else if (isHighlight(kind)) {
        const pt = await pageText(page);
        if (pt) ({ text, spot } = wordsUnder(pt, kind === 'texthl' ? wordBoxes(o) : [box]));
      }
      notes.push({ page, id: String(o.id ?? ''), kind, label: labelOf(kind, o), color: colorOf(kind, o), text: text.replace(/\s+/g, ' ').trim(), box, spot });
    }
    // Reading order: top to bottom, then left to right.
    notes.sort((a, b) => (Math.abs(a.box.y0 - b.box.y0) > 4 ? a.box.y0 - b.box.y0 : a.box.x0 - b.box.x0));
    out.push(...notes);
  }
  return out;
}

function labelOf(kind: string, o: any): string {
  switch (kind) {
    case 'ink': return 'Pen';
    case 'highlight': return 'Highlighter';
    case 'texthl': return o.mark === 'underline' ? 'Underline' : o.mark === 'strike' ? 'Strike-through' : 'Highlight';
    case 'text': return 'Text box';
    case 'comment': return 'Comment';
    case 'voice': return 'Voice note';
    case 'measure': return o.measure?.closed ? 'Area' : 'Distance';
    case 'equation': return 'Equation';
    case 'graph': return 'Graph';
    case 'image': return stampName(o) ? 'Stamp' : 'Image';
    case 'shape': {
      const t = String(o.type ?? '').toLowerCase();
      if (t === 'rect') return 'Rectangle';
      if (t === 'ellipse') return 'Ellipse';
      if (t === 'triangle') return 'Triangle';
      const moves = Array.isArray(o.path) ? o.path.filter((c: any[]) => c[0] === 'M').length : 1;
      return moves > 1 ? 'Arrow' : 'Line';
    }
    default: return 'Annotation';
  }
}

function colorOf(kind: string, o: any): string | null {
  const c = kind === 'shape' ? o.stroke : kind === 'image' || kind === 'graph' ? null : kind === 'equation' ? o.eq?.color : o.fill;
  return typeof c === 'string' && c.startsWith('#') ? c : null;
}

/** The object's box on the page, from its stored geometry (no need to rebuild the object). */
function boundsOf(o: any): Box | null {
  const w = Number(o.width), h = Number(o.height);
  if (!Number.isFinite(w) || !Number.isFinite(h)) return null;
  const r = new Rect({
    left: o.left ?? 0, top: o.top ?? 0, width: w, height: h,
    scaleX: o.scaleX ?? 1, scaleY: o.scaleY ?? 1, angle: o.angle ?? 0, skewX: o.skewX ?? 0, skewY: o.skewY ?? 0,
    flipX: !!o.flipX, flipY: !!o.flipY, originX: o.originX ?? 'left', originY: o.originY ?? 'top', strokeWidth: 0,
  }).getBoundingRect();
  return { x0: r.left, y0: r.top, x1: r.left + r.width, y1: r.top + r.height };
}

/**
 * The boxes of a highlight's words, one a line, on the page as it is now. The path keeps the numbers it was made
 * with; after the page was turned, the object's angle and place say where that is.
 */
function wordBoxes(o: any): Box[] {
  const rects: number[][][] = [];
  let pts: number[][] = [];
  const flush = () => { if (pts.length >= 3) rects.push(pts); pts = []; };
  for (const c of o.path ?? []) {
    if (c[0] === 'M') flush();
    if (c[0] === 'M' || c[0] === 'L') pts.push([c[1], c[2]]);
  }
  flush();
  const all = rects.flat(), whole = boundsOf(o);
  if (!all.length || !whole) return whole ? [whole] : [];
  const xs = all.map(p => p[0]), ys = all.map(p => p[1]), off = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  // A turned box keeps its middle.
  const mid = [(whole.x0 + whole.x1) / 2, (whole.y0 + whole.y1) / 2], a = ((o.angle ?? 0) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a), sx = o.scaleX ?? 1, sy = o.scaleY ?? 1;
  const words: number[][][] = o.lines ? o.lines.map(([x0, y0, x1, y1]: number[]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) : rects;
  return words.map(r => {
    const q = r.map(([x, y]) => { const dx = (x - off[0]) * sx, dy = (y - off[1]) * sy; return [mid[0] + dx * cos - dy * sin, mid[1] + dx * sin + dy * cos]; });
    const qx = q.map(p => p[0]), qy = q.map(p => p[1]);
    return { x0: Math.min(...qx), y0: Math.min(...qy), x1: Math.max(...qx), y1: Math.max(...qy) };
  });
}

/**
 * The page text under some boxes. The PDF reader says where each letter of an item starts; without that
 * (joined scripts written right to left) the item is split evenly. A letter counts when its middle is inside a box.
 */
export function textUnder(pt: PageText, boxes: Box[]): string {
  return wordsUnder(pt, boxes).text;
}

/** The same, with the place of the words: first item and letter, last item and the letter after. */
function wordsUnder(pt: PageText, boxes: Box[]): { text: string; spot?: string } {
  const inside = (x: number, y: number) => boxes.some(b => x >= b.x0 - 0.5 && x <= b.x1 + 0.5 && y >= b.y0 - 0.5 && y <= b.y1 + 0.5);
  const parts: string[] = [];
  let first = '', last = '';
  for (const [i, it] of pt.items.entries()) {
    const chars = [...it.str];
    if (!chars.length) continue;
    const [a, b, c, d, e, f] = it.transform;
    const la = Math.hypot(a, b) || 1, lc = Math.hypot(c, d) || 1;
    const size = it.height || lc;
    let got = '', at = 0;
    chars.forEach((ch, k) => {
      const t = it.starts ? (it.starts[at] + it.starts[at + ch.length]) / 2 : (it.width * (k + 0.5)) / chars.length;
      at += ch.length;
      const x = e + (a / la) * t + (c / lc) * size * 0.35;
      const y = f + (b / la) * t + (d / lc) * size * 0.35;
      const [sx, sy] = pt.toScene(x, y);
      if (!inside(sx, sy)) return;
      got += ch;
      first ||= `${i},${at - ch.length}`;
      last = `${i},${at}`;
    });
    if (got) parts.push(got);
  }
  return { text: parts.join(' '), spot: first ? `${first},${last}` : undefined };
}

/** The list as Markdown, grouped by page. */
export function notesToMarkdown(title: string, notes: Note[]): string {
  const lines = [`# Notes: ${title}`, ''];
  if (!notes.length) lines.push('No notes.', '');
  let page = -1;
  notes.forEach((n, i) => {
    if (n.page !== page) {
      page = n.page;
      lines.push(`## Page ${page + 1}`, '');
    }
    const color = colorName(n.color);
    let line = `- **${n.label}**${color ? ` (${color})` : ''}`;
    if (n.text) line += n.kind === 'equation' ? `: \`${n.text}\`` : isHighlight(n.kind) ? `: “${n.text}”` : `: ${n.text}`;
    lines.push(line);
    if (notes[i + 1]?.page !== page) lines.push('');
  });
  return lines.join('\n');
}
