// A page of a PDF, or a part of one, as a picture in a note: ![[paper.pdf#page=5&rect=16,132,940,516|p. 5]], as Obsidian
// and its plugin PDF++ write it. The PDF is read again each time, so what you wrote on it shows too.
import { pdfjsLib, PDF_DATA } from '../pdf/pdfjs';
import { pngOf } from '../pdf/png';
import { placeOf } from '../quote';
import { PT } from './pictures';

/** PDFs read a moment ago: a note often shows several parts of one. */
const docs = new Map<string, { doc: Promise<any>; timer: number }>();

function open(key: string, bytes: () => Promise<Uint8Array | null>): Promise<any> {
  const have = docs.get(key);
  const doc = have?.doc ?? bytes().then(b => {
    if (!b) throw new Error('missing');
    return pdfjsLib.getDocument({ data: b, ...PDF_DATA } as any).promise;
  });
  // One that failed is tried again next time.
  doc.catch(() => docs.delete(key));
  clearTimeout(have?.timer);
  const timer = setTimeout(() => {
    docs.delete(key);
    void doc.then(d => d.loadingTask.destroy()).catch(() => {});
  }, 30000) as unknown as number;
  docs.set(key, { doc, timer });
  return doc;
}

/** The picture, or null when the PDF can't be read or has no such page. `key` changes when the file does. */
export async function pdfPicture(key: string, bytes: () => Promise<Uint8Array | null>, sub: string): Promise<Blob | null> {
  try {
    const { page = 1, rect } = placeOf(sub), doc = await open(key, bytes);
    if (page < 1 || page > doc.numPages) return null;
    const p = await doc.getPage(page), one = p.getViewport({ scale: 1 });
    let [x0, y0, x1, y1] = [0, 0, one.width, one.height];
    if (rect) {
      const [ax, ay] = one.convertToViewportPoint(rect[0], rect[1]), [bx, by] = one.convertToViewportPoint(rect[2], rect[3]);
      [x0, y0, x1, y1] = [Math.max(0, Math.min(ax, bx)), Math.max(0, Math.min(ay, by)), Math.min(one.width, Math.max(ax, bx)), Math.min(one.height, Math.max(ay, by))];
    }
    const w = x1 - x0, h = y1 - y0;
    if (w < 1 || h < 1) return null;
    // Sharp on a high-resolution screen, but never a huge picture.
    const scale = Math.min(PT * Math.max(2, window.devicePixelRatio || 1), 2400 / w, 3200 / h), vp = p.getViewport({ scale, offsetX: -x0 * scale, offsetY: -y0 * scale });
    const cv = document.createElement('canvas');
    cv.width = Math.round(w * scale);
    cv.height = Math.round(h * scale);
    await p.render({ canvas: cv, canvasContext: cv.getContext('2d')!, viewport: vp, background: '#ffffff' } as any).promise;
    return await pngOf(cv);
  } catch {
    return null;
  }
}
