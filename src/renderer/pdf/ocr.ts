// Text recognition (OCR) with Tesseract, offline: the engine, its worker and the English language
// data ship inside the app (dist/vendor/tesseract), so nothing is downloaded and no page leaves
// the computer. Used to make scanned pages searchable and to read handwriting for search.
import { createWorker, OEM, PSM, type Worker } from 'tesseract.js';
import {
  beginText, endText, popGraphicsState, pushGraphicsState, setCharacterSqueeze, setFontAndSize,
  setTextMatrix, setTextRenderingMode, showText, StandardFonts, TextRenderingMode, type PDFDocument, type PDFFont,
} from '@cantoo/pdf-lib';

const BASE = new URL('vendor/tesseract/', location.href).href;

/** A recognised word in image pixels. */
export interface OcrWord {
  text: string;
  conf: number;
  box: { x0: number; y0: number; x1: number; y1: number };
  /** Left and right ends of the baseline, when Tesseract gives one. */
  base?: { x0: number; y0: number; x1: number; y1: number };
}

let worker: Promise<Worker> | null = null;
let idle: number | undefined;
let queue: Promise<unknown> = Promise.resolve();

function getWorker(): Promise<Worker> {
  clearTimeout(idle);
  worker ??= createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: BASE + 'worker.min.js',
    corePath: BASE + 'core',
    langPath: BASE + 'lang',
    workerBlobURL: false,
    cacheMethod: 'none',
    gzip: true,
  }).catch(err => {
    worker = null;
    throw err;
  });
  return worker;
}

/** Frees the engine's memory (about 100 MB) a minute after the last job. */
function scheduleStop() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    const w = worker;
    worker = null;
    void w?.then(x => x.terminate()).catch(() => {});
  }, 60_000) as unknown as number;
}

/**
 * Reads the words on a picture. Jobs run one at a time.
 * `sparse`: the picture holds loose words (handwriting) rather than columns of text.
 */
export function recognize(image: HTMLCanvasElement, sparse = false, dpi = 300): Promise<OcrWord[]> {
  const job = queue.then(async () => {
    const w = await getWorker();
    try {
      // Telling it the resolution also stops its "Estimating resolution" console messages.
      await w.setParameters({ tessedit_pageseg_mode: sparse ? PSM.SPARSE_TEXT : PSM.AUTO, preserve_interword_spaces: '1', user_defined_dpi: String(Math.round(dpi)) });
      const { data } = await w.recognize(image, {}, { blocks: true, text: false });
      const words: OcrWord[] = [];
      for (const b of data.blocks ?? []) {
        for (const p of b.paragraphs) {
          for (const l of p.lines) {
            for (const wd of l.words) {
              const text = wd.text.trim();
              if (!text || wd.confidence < 35) continue;
              // The line's baseline, cut to this word.
              const lb = l.baseline;
              let base: OcrWord['base'];
              if (lb && lb.x1 !== lb.x0) {
                const at = (x: number) => lb.y0 + ((lb.y1 - lb.y0) * (x - lb.x0)) / (lb.x1 - lb.x0);
                base = { x0: wd.bbox.x0, y0: at(wd.bbox.x0), x1: wd.bbox.x1, y1: at(wd.bbox.x1) };
              }
              words.push({ text, conf: wd.confidence, box: wd.bbox, base });
            }
          }
        }
      }
      return words;
    } finally {
      scheduleStop();
    }
  });
  queue = job.catch(() => {});
  return job;
}

// ---------------------------------------------------------------- searchable scans

/** A word placed in PDF user space: baseline start, direction, size and width. */
export interface PlacedWord {
  text: string;
  x: number;
  y: number;
  /** Baseline direction (unit vector). */
  dx: number;
  dy: number;
  size: number;
  width: number;
}

/** Maps recognised words from picture pixels to the page's user space with `toPdf`. */
export function placeWords(words: OcrWord[], toPdf: (x: number, y: number) => number[]): PlacedWord[] {
  const out: PlacedWord[] = [];
  for (const w of words) {
    const b = w.box;
    const bl = w.base ?? { x0: b.x0, y0: b.y1, x1: b.x1, y1: b.y1 };
    const [x0, y0] = toPdf(bl.x0, bl.y0);
    const [x1, y1] = toPdf(bl.x1, bl.y1);
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len < 0.5) continue;
    const [tx, ty] = toPdf(b.x0, b.y0), [bx, by] = toPdf(b.x0, b.y1);
    const height = Math.hypot(tx - bx, ty - by);
    out.push({ text: w.text, x: x0, y: y0, dx: (x1 - x0) / len, dy: (y1 - y0) / len, size: Math.max(2, height * 0.9), width: len });
  }
  return out;
}

/** Helvetica can't show every character; keep the ones it can (others would turn into "?"). */
function encodable(font: PDFFont, text: string): string {
  let ok = '';
  for (const ch of text) {
    try {
      font.encodeText(ch);
      ok += ch;
    } catch {
      /* skip */
    }
  }
  return ok;
}

/**
 * Adds invisible text (render mode 3) over a page, as scanners' "searchable PDF" do: the scan looks
 * the same, but every reader can find, select and copy the words. The words stay in the file.
 */
export function addInvisibleText(doc: PDFDocument, pageIndex: number, words: PlacedWord[], font: PDFFont) {
  const page = doc.getPage(pageIndex);
  const name = page.node.newFontDictionary('InkOCR', font.ref);
  const ops = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible)];
  let n = 0;
  for (const w of words) {
    const text = encodable(font, w.text);
    if (!text) continue;
    const natural = font.widthOfTextAtSize(text, w.size);
    if (natural <= 0) continue;
    ops.push(
      setFontAndSize(name, round(w.size)),
      setCharacterSqueeze(round((100 * w.width) / natural)),
      setTextMatrix(round(w.dx, 1e4), round(w.dy, 1e4), round(-w.dy, 1e4), round(w.dx, 1e4), round(w.x), round(w.y)),
      // A trailing space keeps words apart when the text is copied or searched.
      showText(font.encodeText(text + ' ')),
    );
    n++;
  }
  ops.push(endText(), popGraphicsState());
  if (!n) return 0;
  // The page's own content runs inside q/Q, so a transform it leaves behind can't move the words.
  const ctx = doc.context;
  const start = ctx.register(ctx.contentStream([pushGraphicsState()]));
  const end = ctx.register(ctx.contentStream([popGraphicsState()]));
  page.node.wrapContentStreams(start, end);
  page.pushOperators(...ops);
  return n;
}

export async function ocrFont(doc: PDFDocument) {
  return doc.embedFont(StandardFonts.Helvetica);
}

function round(v: number, k = 100) {
  return Math.round(v * k) / k;
}

