// The page's words as you can select them lie in an invisible layer over the picture of the page. pdf.js
// writes each line there in a stand-in font and stretches it to the right length, so both ends of a line fit
// but the letters in between drift, by a whole letter or more. A selection, a highlight and a Find mark then
// stop beside the word. The worker sends where every letter really starts (tools/lib/pdfWorker.mjs), and here
// each word of a line gets the letter and word spacing that puts it there. The line stays one element, so
// selecting, copying and triple-clicking work as before.
import { TextLayer } from 'pdfjs-dist';

/** Where each letter starts, and the end of the last one, in points along the line. */
type Starts = ArrayLike<number>;

/** A line in the text layer. (Not by its role: a line with a link in it loses that.) */
export const LINE = 'span[style*="--font-height"]';

const lines = new WeakMap<HTMLElement, { text: string; xs: Starts }>();
/** A word, or the signs beside one, and the spaces after it. Only these two spaces: CSS widens no others. */
const WORDS = /(?:[\p{L}\p{N}\p{M}\u200b-\u200f]+|[^\p{L}\p{N}\p{M}\u200b-\u200f \u00a0]+)[ \u00a0]*|^[ \u00a0]+/gu;
/** Scripts whose letters join, stack or change shape: their width has to be measured word by word. */
const JOINED = /[\u0300-\u036f\u0590-\u109f\u1100-\u11ff\u1700-\u18af\u1a00-\u1cff\u200b-\u200f\ua800-\uabff\ud800-\udfff\ufb00-\ufdff\ufe00-\ufe0f\ufe70-\ufeff]/;
/** Left as it is when no word is further off than this share of the font size: about a third of a pixel. */
const CLOSE = 0.02;
const SIZE = 100;

let ctx: CanvasRenderingContext2D | null = null, family = '';
const widths = new Map<string, Map<string, number>>();

/** Width of a word in the stand-in font, and how many times letter spacing counts in it, both for 1 px text. */
function measure(word: string, font: string): { w: number; n: number } {
  ctx ??= document.createElement('canvas').getContext('2d')!;
  if (family !== font) {
    ctx.font = `${SIZE}px ${font}`;
    ctx.fontKerning = 'none';
    family = font;
  }
  if (JOINED.test(word)) {
    ctx.letterSpacing = '10px';
    const a = ctx.measureText(word).width;
    ctx.letterSpacing = '20px';
    const b = ctx.measureText(word).width;
    ctx.letterSpacing = '0px';
    return { w: (2 * a - b) / SIZE, n: Math.max(1, Math.round((b - a) / 10)) };
  }
  let of = widths.get(font), w = 0;
  if (!of) widths.set(font, (of = new Map()));
  for (const c of word) {
    let k = of.get(c);
    if (k === undefined) of.set(c, (k = ctx.measureText(c).width / SIZE));
    w += k;
  }
  return { w, n: word.length };
}

/** Puts the words of one line where they are on the page. */
function fit(div: HTMLElement) {
  const line = lines.get(div);
  if (!line || div.textContent !== line.text) return;
  const style = div.style, font = style.fontFamily, xs = line.xs;
  // Points to em of the text before it is stretched.
  const k = 1 / (parseFloat(style.getPropertyValue('--scale-x') || '1') * parseFloat(style.getPropertyValue('--font-height')));
  if (!Number.isFinite(k) || k <= 0) return;
  const texts: Text[] = [], walk = document.createTreeWalker(div, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if ((n.parentElement as HTMLElement).localName !== 'ink-w') texts.push(n as Text);
  let at = 0, natural = 0, off = 0;
  const done: [Text, HTMLElement[]][] = [];
  for (const node of texts) {
    const words: HTMLElement[] = [];
    for (const [part] of node.data.matchAll(WORDS)) {
      const letters = part.replace(/[ \u00a0]+$/, ''), spaces = part.length - letters.length;
      const a = xs[at] * k, b = xs[at + letters.length] * k, c = xs[at + part.length] * k;
      const m = letters ? measure(letters, font) : { w: 0, n: 1 }, gap = spaces ? measure(' ', font).w * spaces : 0;
      off = Math.max(off, Math.abs(natural - a), Math.abs(natural + m.w - b));
      natural += m.w + gap;
      const el = document.createElement('ink-w'), letter = letters ? (b - a - m.w) / m.n : 0;
      el.textContent = part;
      el.style.letterSpacing = `${letter.toFixed(4)}em`;
      if (spaces) el.style.wordSpacing = `${((c - b - gap) / spaces - letter).toFixed(4)}em`;
      words.push(el);
      at += part.length;
    }
    done.push([node, words]);
  }
  if (off > CLOSE) for (const [node, words] of done) node.replaceWith(...words);
}

(TextLayer as any).onLine = (div: HTMLElement, item: { str: string; starts?: Starts }) => {
  if (!item.starts) return;
  lines.set(div, { text: item.str, xs: item.starts });
  fit(div);
};

/** Find rewrites the lines it marks (and clears), which drops the fit: puts it back on the pages in `root`. */
export function fitAgain(root: ParentNode) {
  for (const div of root.querySelectorAll<HTMLElement>(`.textLayer ${LINE}`)) {
    if (div.querySelector(':scope > ink-w') && !div.querySelector('.highlight')) continue;
    fit(div);
  }
}
