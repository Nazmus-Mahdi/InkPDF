// Page backgrounds (blank, lined, grid, dotted) drawn as real PDF content, and the page
// operations built on them: new documents, inserted pages, deleted pages.
// Grid and dots use a PDF tiling pattern, so a page of any size costs a few hundred bytes.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFStream, type PDFPage, type PDFPageLeaf } from '@cantoo/pdf-lib';

export type Template = 'blank' | 'lined' | 'grid' | 'dotted' | 'cornell' | 'graph' | 'music' | 'iso';
/** What an infinite canvas can have: patterns that go on in every direction. */
export const CANVAS_TEMPLATES: Template[] = ['blank', 'grid', 'dotted'];

export const TEMPLATES: { id: Template; label: string }[] = [
  { id: 'blank', label: 'Blank' },
  { id: 'lined', label: 'Lined' },
  { id: 'grid', label: 'Grid' },
  { id: 'dotted', label: 'Dotted' },
  { id: 'cornell', label: 'Cornell notes' },
  { id: 'graph', label: 'Millimetre' },
  { id: 'music', label: 'Music' },
  { id: 'iso', label: 'Isometric' },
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

type M6 = [number, number, number, number, number, number];
const MM = 72 / 25.4;

/** The drawing of a background that fills w × h from the bottom left. `base` is where that is on the page, for patterns. */
function backgroundOps(doc: PDFDocument, page: PDFPage, t: Template, w: number, h: number, base: M6 = [1, 0, 0, 1, 0, 0], origin?: PatternOrigin): string {
  if (t === 'blank') return '';
  const line = (x0: number, y0: number, x1: number, y1: number) => `${n(x0)} ${n(y0)} m ${n(x1)} ${n(y1)} l `;
  const margin = Math.min(40, w * 0.08), top = h - Math.min(72, h * 0.12);
  if (t === 'lined') {
    let ops = `q ${LINE_RGB} RG 0.6 w `;
    for (let y = top; y > 36; y -= LINE_GAP) ops += line(margin, y, w - margin, y);
    return ops + 'S Q';
  }
  if (t === 'cornell') {
    // Key words on the left, notes on the right, a summary at the bottom.
    const sum = h * 0.2, cue = margin + (w - 2 * margin) * 0.28;
    let ops = `q ${LINE_RGB} RG 0.6 w `;
    for (let y = top; y > 36; y -= LINE_GAP) if (Math.abs(y - sum) > LINE_GAP / 2) ops += line(y > sum ? cue + 8 : margin, y, w - margin, y);
    return ops + `S 0.45 0.55 0.72 RG 1.1 w ${line(cue, top + LINE_GAP, cue, sum)}${line(margin, sum, w - margin, sum)}S Q`;
  }
  if (t === 'music') {
    let ops = 'q 0.35 0.38 0.44 RG 0.5 w ';
    for (let y = top; y - 28 > 40; y -= 66) for (let k = 0; k < 5; k++) ops += line(margin, y - k * 7, w - margin, y - k * 7);
    return ops + 'S Q';
  }
  let cell: [number, number], ops: string;
  if (t === 'graph') {
    const s = 10 * MM;
    ops = `0.86 0.89 0.94 RG 0.25 w ${Array.from({ length: 9 }, (_, k) => line((k + 1) * MM, 0, (k + 1) * MM, s) + line(0, (k + 1) * MM, s, (k + 1) * MM)).join('')}S 0.66 0.73 0.84 RG 0.7 w ${line(0, 0, 0, s)}${line(0, 0, s, 0)}${line(s, 0, s, s)}${line(0, s, s, s)}S`;
    cell = [s, s];
  } else if (t === 'iso') {
    const s = 20, wide = s * Math.sqrt(3);
    ops = `${LINE_RGB} RG 0.5 w ${line(0, 0, wide, s)}${line(0, s, wide, 0)}${line(0, 0, 0, s)}${line(wide / 2, 0, wide / 2, s)}${line(wide, 0, wide, s)}S`;
    cell = [wide, s];
  } else {
    const s = origin?.cell ?? CELL, k = s / CELL;
    ops = t === 'grid' ? `${LINE_RGB} rg 0 0 ${n(s)} ${n(0.6 * k)} re 0 0 ${n(0.6 * k)} ${n(s)} re f` : `${DOT_RGB} rg ${circle(s / 2, s / 2, 0.95 * k)}`;
    cell = [s, s];
  }
  // Centre the pattern unless told where its corners go. A pattern lies on the page, not in what is drawn now.
  const ox = origin?.ox ?? (w % cell[0]) / 2, oy = origin?.oy ?? (h % cell[1]) / 2;
  const pattern = doc.context.register(doc.context.flateStream(ops, {
    Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1,
    BBox: [0, 0, Number(n(cell[0])), Number(n(cell[1]))], XStep: Number(n(cell[0])), YStep: Number(n(cell[1])), Resources: {},
    Matrix: [base[0], base[1], base[2], base[3], base[4] + ox * base[0] + oy * base[2], base[5] + ox * base[1] + oy * base[3]].map(v => Number(n(v))),
  }));
  const res = resources(doc, page), had = res.lookup(PDFName.of('Pattern')), dict = had instanceof PDFDict ? had : (doc.context.obj({}) as PDFDict);
  let name = 'InkBg';
  for (let i = 2; dict.has(PDFName.of(name)); i++) name = 'InkBg' + i;
  dict.set(PDFName.of(name), pattern);
  res.set(PDFName.of('Pattern'), dict);
  return `q /Pattern cs /${name} scn 0 0 ${n(w)} ${n(h)} re f Q`;
}

/**
 * Draws a background over the whole page. `origin` aligns grid and dots with another
 * coordinate system (the infinite canvas); pages use their own bottom-left corner.
 */
export function drawTemplate(doc: PDFDocument, page: PDFPage, t: Template, origin?: PatternOrigin) {
  const { width: w, height: h } = page.getSize(), ops = backgroundOps(doc, page, t, w, h, undefined, origin);
  if (ops) addContent(doc, page, ops);
}

export interface SpaceSpec {
  side: 'right' | 'below';
  /** How wide (or high) the new part is, as a share of the page. */
  share: number;
  template: Template;
}

/**
 * Makes a page larger on the right or below, as it is seen, for writing beside the text. Those two sides leave
 * every point of the page where it was, so annotations stay in place (scene units count from the top left).
 */
export function addSpace(doc: PDFDocument, index: number, s: SpaceSpec) {
  const page = doc.getPage(index), c = page.getCropBox(), rot = ((page.getRotation().angle % 360) + 360) % 360, right = s.side === 'right';
  const [w, h] = rot % 180 ? [c.height, c.width] : [c.width, c.height], add = Math.round((right ? w : h) * s.share);
  // The side of the page itself that is seen on the right (or below) when it is shown turned.
  const side = (right ? ['x1', 'y1', 'x0', 'y0'] : ['y0', 'x1', 'y1', 'x0'])[rot / 90];
  const old = { x0: c.x, y0: c.y, x1: c.x + c.width, y1: c.y + c.height }, box = { ...old }, part = { ...old };
  if (side === 'x1') { box.x1 += add; part.x0 = old.x1; part.x1 = box.x1; }
  else if (side === 'x0') { box.x0 -= add; part.x1 = old.x0; part.x0 = box.x0; }
  else if (side === 'y1') { box.y1 += add; part.y0 = old.y1; part.y1 = box.y1; }
  else { box.y0 -= add; part.y1 = old.y0; part.y0 = box.y0; }
  const m = page.getMediaBox(), x0 = Math.min(m.x, box.x0), y0 = Math.min(m.y, box.y0);
  page.setMediaBox(x0, y0, Math.max(m.x + m.width, box.x1) - x0, Math.max(m.y + m.height, box.y1) - y0);
  page.setCropBox(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
  // Drawn upright as seen: from the new part's bottom left corner on the screen.
  const [pw, ph] = [part.x1 - part.x0, part.y1 - part.y0], [sw, sh] = rot % 180 ? [ph, pw] : [pw, ph];
  const at = ([[1, 0, 0, 1, part.x0, part.y0], [0, 1, -1, 0, part.x1, part.y0], [-1, 0, 0, -1, part.x1, part.y1], [0, -1, 1, 0, part.x0, part.y1]] as M6[])[rot / 90];
  const start = doc.context.register(doc.context.flateStream('q\n')), end = doc.context.register(doc.context.flateStream('\nQ\n'));
  if (page.node.Contents()) page.node.wrapContentStreams(start, end);
  // White first: what lay outside the page (printers' marks) must not show.
  addContent(doc, page, `q 1 1 1 rg ${n(part.x0)} ${n(part.y0)} ${n(pw)} ${n(ph)} re f ${at.map(n).join(' ')} cm ${backgroundOps(doc, page, s.template, sw, sh, at)} Q`);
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
  template: 'blank' | 'grid' | 'dotted';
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

/** Whether a page is only a background (blank, lined, grid, music…): no letters, no pictures, little to draw. */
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
