// Page numbers written onto the pages as real text (like Acrobat's Header & Footer, or Word's
// page numbers), so they print and show in every reader. Pages turned with /Rotate get their
// number upright, in the same place as on an unturned page.
import { degrees, rgb, StandardFonts, type PDFDocument } from '@cantoo/pdf-lib';

export type NumberStyle = 'n' | 'page-n' | 'page-n-of' | 'n-of';
export type NumberPlace = 'bottom-center' | 'bottom-right' | 'top-right';

export interface PageNumberSpec {
  style: NumberStyle;
  place: NumberPlace;
  /** First page (1-based) that gets a number; earlier pages (a cover) are left alone. */
  fromPage: number;
  /** The number shown on that first page. */
  startAt: number;
  size: number;
}

export const NUMBER_STYLES: [NumberStyle, string][] = [['n', '1'], ['page-n', 'Page 1'], ['page-n-of', 'Page 1 of 9'], ['n-of', '1 / 9']];
export const NUMBER_PLACES: [NumberPlace, string][] = [['bottom-center', 'Bottom centre'], ['bottom-right', 'Bottom right'], ['top-right', 'Top right']];

/** The text for one page: `n` is its number, `total` the last number. */
export function numberText(style: NumberStyle, n: number, total: number) {
  switch (style) {
    case 'page-n': return `Page ${n}`;
    case 'page-n-of': return `Page ${n} of ${total}`;
    case 'n-of': return `${n} / ${total}`;
    default: return String(n);
  }
}

export async function addPageNumbers(doc: PDFDocument, spec: PageNumberSpec) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const first = Math.max(1, Math.min(spec.fromPage, pages.length));
  const total = spec.startAt + (pages.length - first);
  const margin = 28;
  for (let i = first - 1; i < pages.length; i++) {
    const p = pages[i];
    const text = numberText(spec.style, spec.startAt + (i - (first - 1)), total);
    const tw = font.widthOfTextAtSize(text, spec.size);
    const box = p.getCropBox();
    const rot = ((p.getRotation().angle % 360) + 360) % 360;
    // Size as shown on screen (turned pages swap width and height).
    const [W, H] = rot % 180 ? [box.height, box.width] : [box.width, box.height];
    const dx = spec.place === 'bottom-center' ? W / 2 - tw / 2 : W - margin - tw;
    const dy = spec.place === 'top-right' ? H - margin - spec.size * 0.75 : margin;
    // Shown position → the page's own (unturned) coordinates.
    let x: number, y: number;
    if (rot === 90) [x, y] = [box.width - dy, dx];
    else if (rot === 180) [x, y] = [box.width - dx, box.height - dy];
    else if (rot === 270) [x, y] = [dy, box.height - dx];
    else [x, y] = [dx, dy];
    p.drawText(text, { x: box.x + x, y: box.y + y, size: spec.size, font, color: rgb(0.2, 0.2, 0.2), rotate: degrees(rot) });
  }
}
