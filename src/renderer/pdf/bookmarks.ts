// Your own bookmarks: pages you marked (Ctrl+D), each with a name. They are saved twice:
// in the editable data (/InkPDFData) and as real PDF outline entries at the end of the
// document outline, so Edge, Acrobat and other readers list them too. The outline entries
// carry /InkPDF true; on open they are taken out again, so they are never shown twice.
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRef, type PDFDocument } from '@cantoo/pdf-lib';

export interface Bookmark {
  /** 0-based page index. */
  page: number;
  title: string;
}

const MARK = 'InkPDF';

/** Keeps only well-formed bookmarks on existing pages, one per page, in page order. */
export function cleanBookmarks(list: unknown, pageCount: number): Bookmark[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<number>();
  const out: Bookmark[] = [];
  for (const b of list) {
    const page = Number((b as Bookmark)?.page);
    if (!Number.isInteger(page) || page < 0 || page >= pageCount || seen.has(page)) continue;
    seen.add(page);
    const title = String((b as Bookmark).title ?? '').trim().slice(0, 200) || `Page ${page + 1}`;
    out.push({ page, title });
  }
  return out.sort((a, b) => a.page - b.page);
}

/** Moves bookmarks with their pages after pages were inserted, deleted or moved. */
export function remapBookmarks(list: Bookmark[], remap: (i: number) => number | null): Bookmark[] {
  const out: Bookmark[] = [];
  for (const b of list) {
    const page = remap(b.page);
    if (page !== null) out.push({ ...b, page });
  }
  return out.sort((a, b) => a.page - b.page);
}

const isOurs = (d: unknown) => d instanceof PDFDict && d.has(PDFName.of(MARK));

/** Removes the outline entries this app added (and the outline itself if this app created it). */
export function stripInkOutline(doc: PDFDocument) {
  const ctx = doc.context;
  const rootRef = doc.catalog.get(PDFName.of('Outlines'));
  const root = doc.catalog.lookup(PDFName.of('Outlines'));
  if (!(root instanceof PDFDict)) return;
  const kept: PDFRef[] = [];
  let removed = 0;
  let ref = root.get(PDFName.of('First'));
  const visited = new Set<string>();
  while (ref instanceof PDFRef && !visited.has(ref.toString())) {
    visited.add(ref.toString());
    const item = ctx.lookup(ref);
    if (!(item instanceof PDFDict)) break;
    const next = item.get(PDFName.of('Next'));
    if (isOurs(item)) {
      ctx.delete(ref);
      removed++;
    } else kept.push(ref);
    ref = next;
  }
  if (!removed) return;
  if (!kept.length && isOurs(root)) {
    doc.catalog.delete(PDFName.of('Outlines'));
    if (rootRef instanceof PDFRef) ctx.delete(rootRef);
    return;
  }
  relink(doc, root, kept);
  const count = root.lookup(PDFName.of('Count'));
  if (count instanceof PDFNumber) root.set(PDFName.of('Count'), PDFNumber.of(Math.max(0, count.asNumber() - removed)));
}

function relink(doc: PDFDocument, root: PDFDict, items: PDFRef[]) {
  items.forEach((r, i) => {
    const d = doc.context.lookup(r) as PDFDict;
    if (i > 0) d.set(PDFName.of('Prev'), items[i - 1]);
    else d.delete(PDFName.of('Prev'));
    if (i < items.length - 1) d.set(PDFName.of('Next'), items[i + 1]);
    else d.delete(PDFName.of('Next'));
  });
  if (items.length) {
    root.set(PDFName.of('First'), items[0]);
    root.set(PDFName.of('Last'), items[items.length - 1]);
  } else {
    root.delete(PDFName.of('First'));
    root.delete(PDFName.of('Last'));
  }
}

/** Adds the bookmarks as outline entries at the end of the outline's top level. */
export function writeInkOutline(doc: PDFDocument, list: Bookmark[]) {
  const ctx = doc.context;
  const pages = doc.getPages();
  const marks = list.filter(b => b.page >= 0 && b.page < pages.length);
  if (!marks.length) return;
  let root = doc.catalog.lookup(PDFName.of('Outlines'));
  let rootRef = doc.catalog.get(PDFName.of('Outlines'));
  if (!(root instanceof PDFDict) || !(rootRef instanceof PDFRef)) {
    root = ctx.obj({ Type: 'Outlines', [MARK]: true }) as PDFDict;
    rootRef = ctx.register(root);
    doc.catalog.set(PDFName.of('Outlines'), rootRef);
  }
  const top = root as PDFDict;
  // Existing top-level entries, in order.
  const items: PDFRef[] = [];
  let ref = top.get(PDFName.of('First'));
  const visited = new Set<string>();
  while (ref instanceof PDFRef && !visited.has(ref.toString())) {
    visited.add(ref.toString());
    items.push(ref);
    const d = ctx.lookup(ref);
    ref = d instanceof PDFDict ? d.get(PDFName.of('Next')) : undefined;
  }
  for (const b of marks) {
    const dest = ctx.obj([pages[b.page].ref, PDFName.of('XYZ'), null, null, null]) as PDFArray;
    const item = ctx.obj({ Title: PDFHexString.fromText(b.title), Parent: rootRef, Dest: dest, [MARK]: true });
    items.push(ctx.register(item));
  }
  relink(doc, top, items);
  const count = top.lookup(PDFName.of('Count'));
  const before = count instanceof PDFNumber ? count.asNumber() : items.length - marks.length;
  top.set(PDFName.of('Count'), PDFNumber.of(Math.max(0, before) + marks.length));
}
