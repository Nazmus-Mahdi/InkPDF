// Search your handwriting: Find also looks through what you wrote with the pen.
// Each page's ink is drawn black on white and read with Tesseract (offline, see pdf/ocr.ts), the
// same engine that makes scans searchable. Results are kept per page until that page's ink
// changes, so only new writing is read again. Neat print reads well; joined-up cursive less so.
import { StaticCanvas, util, type FabricObject } from 'fabric';
import type { Annotations } from '../canvas/annotations';
import { recognize } from '../pdf/ocr';

export interface HwWord {
  text: string;
  /** Box in scene units (PDF points) on its page. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HwHit extends HwWord {
  page: number;
}

/** Pixels per scene unit when the ink is drawn for reading: about 216 dpi. */
const K = 3;
const MAX_PX = 24e6;

/** Lower case, letters and digits only. */
export function normalizeWord(s: string) {
  return s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Edit distance, stopping early once it is past `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Whether a recognised word matches what was typed. Handwriting is read with small mistakes, so a
 * word of five letters or more may differ by one letter.
 */
export function wordMatches(word: string, query: string): boolean {
  const w = normalizeWord(word), q = normalizeWord(query);
  if (!w || !q) return false;
  if (w.includes(q)) return true;
  return q.length >= 5 && distance(w, q, 1) <= 1;
}

export class HandwritingIndex {
  private cache = new Map<number, { sig: string; words: HwWord[] }>();

  constructor(private ann: Annotations) {}

  clear() {
    this.cache.clear();
  }

  /** Pen strokes of each page, as saved JSON. */
  private inkPages(): Map<number, string[]> {
    const out = new Map<number, string[]>();
    for (const [i, list] of this.ann.snapshot()) {
      const ink = list.filter(s => s.includes('"kind":"ink"'));
      if (ink.length) out.set(i, ink);
    }
    return out;
  }

  /** Pages whose writing hasn't been read yet (or changed since). */
  pending(): number {
    let n = 0;
    for (const [i, list] of this.inkPages()) if (this.cache.get(i)?.sig !== signature(list)) n++;
    return n;
  }

  /** Reads any page whose writing changed, then returns the matches of a phrase, page by page. */
  async search(query: string, progress?: (done: number, total: number) => void, cancelled = () => false): Promise<HwHit[]> {
    const pages = this.inkPages();
    for (const i of [...this.cache.keys()]) if (!pages.has(i)) this.cache.delete(i);
    const todo = [...pages].filter(([i, list]) => this.cache.get(i)?.sig !== signature(list));
    let done = 0;
    for (const [i, list] of todo) {
      if (cancelled()) break;
      progress?.(done, todo.length);
      this.cache.set(i, { sig: signature(list), words: await readInk(list) });
      done++;
    }
    const words = query.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const hits: HwHit[] = [];
    for (const [page, { words: found }] of [...this.cache].sort((a, b) => a[0] - b[0])) {
      // A phrase matches the same number of written words in a row.
      for (let k = 0; k + words.length <= found.length; k++) {
        const run = found.slice(k, k + words.length);
        if (!run.every((w, j) => wordMatches(w.text, words[j]))) continue;
        const x0 = Math.min(...run.map(w => w.x)), y0 = Math.min(...run.map(w => w.y));
        const x1 = Math.max(...run.map(w => w.x + w.w)), y1 = Math.max(...run.map(w => w.y + w.h));
        hits.push({ page, text: run.map(w => w.text).join(' '), x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      }
    }
    return hits;
  }
}

function signature(list: string[]) {
  let h = 0;
  for (const s of list) for (let i = 0; i < s.length; i += 7) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `${list.length}:${h}`;
}

/** Draws a page's strokes in black on white and reads the words. */
async function readInk(list: string[]): Promise<HwWord[]> {
  const objs = await util.enlivenObjects<FabricObject>(list.map(s => JSON.parse(s)));
  if (!objs.length) return [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const o of objs) {
    const r = o.getBoundingRect();
    x0 = Math.min(x0, r.left);
    y0 = Math.min(y0, r.top);
    x1 = Math.max(x1, r.left + r.width);
    y1 = Math.max(y1, r.top + r.height);
  }
  const pad = 12;
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  const k = Math.min(K, Math.sqrt(MAX_PX / ((x1 - x0) * (y1 - y0))));
  const w = Math.ceil((x1 - x0) * k), h = Math.ceil((y1 - y0) * k);
  const el = document.createElement('canvas');
  const sc = new StaticCanvas(el, { width: w, height: h, backgroundColor: '#ffffff', enableRetinaScaling: false, renderOnAddRemove: false });
  try {
    sc.viewportTransform = [k, 0, 0, k, -x0 * k, -y0 * k];
    for (const o of objs) {
      // Every colour reads as black: Tesseract wants dark writing on white.
      o.set({ fill: '#000000', opacity: 1, globalCompositeOperation: 'source-over' });
      sc.add(o);
    }
    sc.renderAll();
    const words = await recognize(sc.getElement(), true, k * 72);
    return words.map(wd => ({
      text: wd.text,
      x: x0 + wd.box.x0 / k,
      y: y0 + wd.box.y0 / k,
      w: (wd.box.x1 - wd.box.x0) / k,
      h: (wd.box.y1 - wd.box.y0) / k,
    }));
  } finally {
    void sc.dispose();
  }
}
