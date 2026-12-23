// Page backgrounds (blank, lined, grid, dotted) drawn as real PDF content, and the page
// operations built on them: new documents, inserted pages, deleted pages.
// Grid and dots use a PDF tiling pattern, so a page of any size costs a few hundred bytes.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFStream, type PDFPage, type PDFPageLeaf } from '@cantoo/pdf-lib';

export type Template = 'blank' | 'lined' | 'grid' | 'dotted';

export const TEMPLATES: { id: Template; label: string }[] = [
  { id: 'blank', label: 'Blank' },
  { id: 'lined', label: 'Lined' },
  { id: 'grid', label: 'Grid' },
  { id: 'dotted', label: 'Dotted' },
];

/** Page sizes in PDF points, portrait. */
export const PAGE_SIZES: Record<string, { label: string; w: number; h: number }> = {
  A4: { label: 'A4', w: 595.28, h: 841.89 },
  Letter: { label: 'Letter', w: 612, h: 792 },
  A5: { label: 'A5', w: 419.53, h: 595.28 },
  Legal: { label: 'Legal', w: 612, h: 1008 },
};

/** Spacing of grid squares and dots, in points (also used on screen for the canvas). */
export const CELL = 20;
const LINE_GAP = 24;
const LINE_RGB = '0.78 0.82 0.88';
const DOT_RGB = '0.62 0.67 0.74';

const n = (v: number) => (Math.round(v * 1000) / 1000).toString();

function addContent(doc: PDFDocument, page: PDFPage, content: string) {
  page.node.addContentStream(doc.context.register(doc.context.flateStream(content)));
}

function resources(doc: PDFDocument, page: PDFPage): PDFDict {
  let res = page.node.Resources();
  if (!res) {
    res = doc.context.obj({}) as PDFDict;
    page.node.set(PDFName.of('Resources'), res);
  }
  return res;
}

/** Circle path centred on (cx, cy), four Bézier arcs. */
function circle(cx: number, cy: number, r: number) {
  const k = 0.5523 * r;
  return `${n(cx + r)} ${n(cy)} m ${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)} c ` +
    `${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)} c ` +
    `${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)} c ` +
    `${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)} c f`;
}

export interface PatternOrigin {
  /** User-space point that sits on a cell corner. */
  ox: number;
  oy: number;
  /** Cell size in user units (CELL / UserUnit). */
  cell: number;
}

/**
 * Draws a background over the whole page. `origin` aligns grid and dots with another
 * coordinate system (the infinite canvas); pages use their own bottom-left corner.
 */
export function drawTemplate(doc: PDFDocument, page: PDFPage, t: Template, origin?: PatternOrigin) {
  if (t === 'blank') return;
  const { width: w, height: h } = page.getSize();
  if (t === 'lined') {
    const margin = 40;
    let ops = `q ${LINE_RGB} RG 0.6 w `;
    for (let y = h - 72; y > 36; y -= LINE_GAP) ops += `${n(margin)} ${n(y)} m ${n(w - margin)} ${n(y)} l `;
    addContent(doc, page, ops + 'S Q');
    return;
  }
  const s = origin?.cell ?? CELL;
  const cellOps = t === 'grid'
    ? `${LINE_RGB} rg 0 0 ${n(s)} ${n(0.6 * (s / CELL))} re 0 0 ${n(0.6 * (s / CELL))} ${n(s)} re f`
    : `${DOT_RGB} rg ${circle(s / 2, s / 2, 0.95 * (s / CELL))}`;
  // Centre the pattern on the page unless told where its corners go.
  const ox = origin?.ox ?? ((w % s) / 2);
  const oy = origin?.oy ?? ((h % s) / 2);
  const pattern = doc.context.register(doc.context.flateStream(cellOps, {
    Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1,
    BBox: [0, 0, s, s], XStep: s, YStep: s, Resources: {},
    Matrix: [1, 0, 0, 1, Number(n(ox)), Number(n(oy))],
  }));
  const res = resources(doc, page);
  res.set(PDFName.of('Pattern'), doc.context.obj({ InkBg: pattern }));
  addContent(doc, page, `q /Pattern cs /InkBg scn 0 0 ${n(w)} ${n(h)} re f Q`);
}

export interface NewPagesSpec {
  kind: 'pages';
  size: string;
  landscape: boolean;
  template: Template;
  count: number;
}

export interface NewCanvasSpec {
  kind: 'canvas';
  template: Exclude<Template, 'lined'>;
}

export type NewDocSpec = NewPagesSpec | NewCanvasSpec;

function sizeOf(spec: { size: string; landscape: boolean }): [number, number] {
  const s = PAGE_SIZES[spec.size] ?? PAGE_SIZES.A4;
  return spec.landscape ? [s.h, s.w] : [s.w, s.h];
}

/** A new document of blank (or ruled) pages. */
export async function makePagesPdf(spec: NewPagesSpec): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setCreator('Ink PDF');
  doc.setProducer('Ink PDF');
  const size = sizeOf(spec);
  for (let i = 0; i < Math.max(1, Math.min(500, spec.count)); i++) drawTemplate(doc, doc.addPage(size), spec.template);
  return doc.save({ useObjectStreams: false });
}

export interface InsertSpec {
  /** Index the new page will have (0 = first). */
  at: number;
  template: Template;
  /** Width and height in points, as displayed. */
  size: [number, number];
}

/** Inserts one page. The new page is upright; its size is the size as displayed. */
export function insertPage(doc: PDFDocument, spec: InsertSpec) {
  const page = doc.insertPage(Math.max(0, Math.min(spec.at, doc.getPageCount())), spec.size);
  drawTemplate(doc, page, spec.template);
}

/**
 * Moves page `from` so that it ends up at index `to` (both 0-based). The page object itself
 * moves, so links, bookmarks and form fields that point to it still find it.
 * (pdf-lib's removePage deletes the page object, so it can't be used for this.)
 */
export function movePage(doc: PDFDocument, from: number, to: number) {
  const n = doc.getPageCount();
  if (from < 0 || from >= n || to < 0 || to >= n || from === to) return;
  const page = doc.getPage(from);
  // Values the page inherits from its old branch of the page tree must travel with it.
  for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
    const name = PDFName.of(key);
    if (page.node.has(name)) continue;
    const v = (page.node as any).getInheritableAttribute(name);
    if (v) page.node.set(name, v);
  }
  doc.catalog.removeLeafNode(from);
  (doc as any).pageCount = n - 1;
  (doc as any).pageCache.invalidate();
  doc.insertPage(to, page);
}

/**
 * Adds a copy of page `from` (0-based) right after it. The copy shares the page's content and
 * resources, so the file barely grows. The page's own annotations (links, form fields and notes
 * from other apps) are not copied: each belongs to one page.
 */
export function duplicatePage(doc: PDFDocument, from: number) {
  const page = doc.getPage(from);
  const node = page.node.clone(doc.context) as PDFPageLeaf;
  for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
    const name = PDFName.of(key);
    if (node.has(name)) continue;
    const v = (page.node as any).getInheritableAttribute(name);
    if (v) node.set(name, v);
  }
  node.delete(PDFName.of('Annots'));
  node.delete(PDFName.of('StructParents')); // the tagged structure points to the original only
  const ref = doc.context.register(node);
  const parent = doc.catalog.insertLeafNode(ref, from + 1);
  node.setParent(parent);
  (doc as any).pageCount = undefined;
  (doc as any).pageCache.invalidate();
}

/** Whether a page is only a background (blank, lined, grid, dotted): no letters, no pictures, little to draw. */
export function isBackground(doc: PDFDocument, index: number): boolean {
  const page = doc.getPage(index), res = page.node.Resources();
  for (const key of ['Font', 'XObject']) {
    const d = res?.lookup(PDFName.of(key));
    if (d instanceof PDFDict && d.keys().length) return false;
  }
  const c = page.node.Contents();
  const parts = c instanceof PDFArray ? Array.from({ length: c.size() }, (_, i) => c.lookup(i)) : c ? [c] : [];
  return parts.reduce((n, s) => n + (s instanceof PDFStream ? s.getContentsSize() : 0), 0) < 20000;
}

/** Adds a page at the end: the last page's background again, or a blank page of its size. */
export function appendPage(doc: PDFDocument) {
  const last = doc.getPageCount() - 1;
  if (isBackground(doc, last)) duplicatePage(doc, last);
  else insertPage(doc, { at: last + 1, template: 'blank', size: displayedSize(doc, last) });
}

/** Size of a page as it is displayed (rotation applied, crop box). */
export function displayedSize(doc: PDFDocument, index: number): [number, number] {
  const p = doc.getPage(index);
  const { width, height } = p.getCropBox();
  const rot = ((p.getRotation().angle % 360) + 360) % 360;
  return rot === 90 || rot === 270 ? [height, width] : [width, height];
}

export function sizeFromChoice(choice: string, landscape: boolean, current: [number, number]): [number, number] {
  if (choice === 'same') return current;
  return sizeOf({ size: choice, landscape });
}

/** Sets /UserUnit so very large canvas pages stay within the 14,400-unit PDF limit. */
export function setUserUnit(page: PDFPage, k: number) {
  if (k > 1) page.node.set(PDFName.of('UserUnit'), PDFNumber.of(k));
}

/** Turns page `index` (0-based) by a quarter turn: 1 clockwise, -1 counterclockwise. Saved in the file. */
export function rotatePage(doc: PDFDocument, index: number, dir: 1 | -1) {
  const p = doc.getPage(index);
  const cur = ((p.getRotation().angle % 360) + 360) % 360;
  p.node.set(PDFName.of('Rotate'), PDFNumber.of((cur + dir * 90 + 360) % 360));
}
