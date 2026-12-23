// Reading and writing annotations in the PDF file itself.
//
// Saving adds standard PDF annotations, so any PDF reader shows them and can move or delete them:
//   pen / highlighter    -> Ink annotation, vector appearance (highlighter uses a Multiply blend)
//   highlight on text    -> Highlight annotation (QuadPoints per line), Multiply blend; underlined and
//                           struck-through words -> Underline / StrikeOut
//   rectangle / ellipse  -> Square / Circle (Polygon or Ink when rotated), vector appearance
//   line / arrow         -> Line annotation (arrow head as line ending), vector appearance
//   triangle             -> Polygon annotation, vector appearance
//   text box             -> FreeText annotation with real text (Helvetica); other readers can select,
//                           copy and edit it. Text Helvetica can't show uses a 600 dpi image appearance.
//   equation, graph, image -> Stamp annotation with a 600 dpi image appearance (stamps keep their /Name)
// Every annotation written by this app carries a private /InkPDF key, and the catalog holds
// /InkPDFData: the full editable objects. On open, those annotations are removed again and
// the objects are restored as editable items. Annotations from other apps are never touched.
import { pngOf } from './png';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream, PDFString, type PDFObject, type PDFPage } from '@cantoo/pdf-lib';
import { stripInkOutline, writeInkOutline, type Bookmark } from './bookmarks';
import { Ellipse, FabricImage, Path, Rect, Textbox, Triangle, util, type FabricObject } from 'fabric';
import { PDFHexString, StandardFonts, type PDFFont } from '@cantoo/pdf-lib';
import { apply, invert, mul, type Mat } from '../canvas/layer';
import { highlightQuads, markQuads } from '../canvas/textHighlight';
import { stampName } from '../canvas/stamps';
import { lineEnds } from '../canvas/tools/shapes';

const MARK = 'InkPDF';
const DATA = 'InkPDFData';
/** Catalog dictionary of recordings (audio notes, voice notes): id -> audio stream. */
const AUDIO = 'InkPDFAudio';

/** A recording kept in the file. */
export interface StoredAudio {
  id: string;
  kind: 'lecture' | 'voice';
  mime: string;
  dur: number;
  at: number;
  bytes: Uint8Array;
}
const RASTER = 600 / 72; // 600 dpi
// Enough for a full A4 or Letter page at 600 dpi (about 35 MP); larger items scale down to fit.
const MAX_RASTER_PX = 36e6;

export interface InkContent {
  /** The document without this app's annotations: what the reader shows underneath. */
  base: Uint8Array;
  pages: Record<number, string[]>;
  found: number;
  /** Present when the file is an Ink PDF infinite canvas (its page is only an export). */
  canvas?: CanvasMeta;
  /** Your own bookmarks, unchecked (see cleanBookmarks). */
  bookmarks?: unknown;
  /** Recordings for audio notes and voice notes. */
  audio?: StoredAudio[];
}

export interface CanvasMeta {
  bg: 'blank' | 'grid' | 'dotted';
  view?: { x: number; y: number; z: number };
}

function indexOfBytes(hay: Uint8Array, needle: string): number {
  const n = [...needle].map(c => c.charCodeAt(0));
  const first = n[0];
  outer: for (let i = hay.indexOf(first); i !== -1 && i <= hay.length - n.length; i = hay.indexOf(first, i + 1)) {
    for (let j = 1; j < n.length; j++) if (hay[i + j] !== n[j]) continue outer;
    return i;
  }
  return -1;
}

/** Splits a file into its base document and this app's editable annotations. */
export async function readInk(bytes: Uint8Array, password?: string): Promise<InkContent> {
  // Files written by this app keep their catalog uncompressed, so a byte search finds the marker.
  if (indexOfBytes(bytes, '/' + DATA) < 0) return { base: bytes, pages: {}, found: 0 };
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true, password } as any);
  const raw = doc.catalog.lookup(PDFName.of(DATA));
  let pages: Record<number, string[]> = {};
  let canvas: CanvasMeta | undefined;
  let bookmarks: unknown;
  let audioList: unknown;
  if (raw instanceof PDFRawStream) {
    try {
      const json = JSON.parse(decodeData(decodePDFRawStream(raw).decode()));
      if (json && typeof json.pages === 'object') pages = json.pages;
      if (json?.canvas && typeof json.canvas === 'object') canvas = json.canvas;
      if (Array.isArray(json?.bookmarks)) bookmarks = json.bookmarks;
      if (Array.isArray(json?.audio)) audioList = json.audio;
    } catch {
      pages = {};
    }
  }
  let found = 0;
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    const keep = doc.context.obj([]) as PDFArray;
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      const dict = annots.lookup(i);
      if (dict instanceof PDFDict && dict.has(PDFName.of(MARK))) {
        found++;
        if (ref instanceof PDFRef) doc.context.delete(ref);
      } else keep.push(ref);
    }
    if (keep.size()) page.node.set(PDFName.of('Annots'), keep);
    else page.node.delete(PDFName.of('Annots'));
  }
  const audio = readAudio(doc, audioList);
  doc.catalog.delete(PDFName.of(AUDIO));
  const dataRef = doc.catalog.get(PDFName.of(DATA));
  if (dataRef instanceof PDFRef) doc.context.delete(dataRef);
  doc.catalog.delete(PDFName.of(DATA));
  // Bookmarks come back from the data; their outline copies would show twice.
  stripInkOutline(doc);
  // The removed annotations' appearances and pictures would otherwise stay in the file.
  dropUnreachable(doc);
  const base = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
  return { base, pages, found, canvas, bookmarks, audio };
}

/** The recordings listed in the editable data, with their bytes from /InkPDFAudio. */
function readAudio(doc: PDFDocument, list: unknown): StoredAudio[] {
  const dict = doc.catalog.lookup(PDFName.of(AUDIO));
  if (!(dict instanceof PDFDict) || !Array.isArray(list)) return [];
  const out: StoredAudio[] = [];
  for (const m of list) {
    if (!m || typeof m.id !== 'string' || !/^[\w-]{1,64}$/.test(m.id)) continue;
    const s = dict.lookup(PDFName.of(m.id));
    if (!(s instanceof PDFRawStream)) continue;
    let bytes: Uint8Array;
    try {
      bytes = decodePDFRawStream(s).decode();
    } catch {
      continue;
    }
    out.push({
      id: m.id,
      kind: m.kind === 'voice' ? 'voice' : 'lecture',
      mime: typeof m.mime === 'string' && /^audio\/[\w.+-]+$/.test(m.mime) ? m.mime : 'audio/webm',
      dur: Number(m.dur) || 0,
      at: Number(m.at) || 0,
      bytes,
    });
  }
  return out;
}

/**
 * Writes the recordings the document still uses: every audio-notes recording, and voice-note
 * recordings whose note is still there. Returns id -> stream.
 */
function writeAudio(doc: PDFDocument, audio: StoredAudio[], used: Set<string>): Map<string, PDFRef> {
  const refs = new Map<string, PDFRef>();
  const ctx = doc.context;
  const dict = ctx.obj({}) as PDFDict;
  for (const a of audio) {
    if (a.kind === 'voice' && !used.has(a.id)) continue;
    // Opus is already compressed: stored as it is.
    const ref = ctx.register(ctx.stream(a.bytes, { Type: 'EmbeddedFile', Subtype: a.mime, Params: { Size: a.bytes.length } }));
    refs.set(a.id, ref);
    dict.set(PDFName.of(a.id), ref);
  }
  if (refs.size) doc.catalog.set(PDFName.of(AUDIO), ctx.register(dict));
  return refs;
}

/**
 * The editable data is UTF-8. Older versions stored one byte per character (é became byte E9, and
 * characters past U+00FF lost their high byte), so data that isn't valid UTF-8 is read as Latin-1.
 */
function decodeData(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('latin1').decode(bytes);
  }
}

export interface WriteInput {
  base: Uint8Array;
  pages: Map<number, string[]>;
  /** PDF user space -> scene transform for each page index. */
  transforms: Map<number, Mat>;
  password?: string;
  onProgress?: (done: number, total: number) => void;
  /** Extra fields stored with the editable data (an infinite canvas stores its background and view). */
  meta?: Record<string, unknown>;
  /** Recordings (audio notes, voice notes). */
  audio?: StoredAudio[];
}

/** Returns the base document with the annotations added. */
export async function writeInk({ base, pages, transforms, password, onProgress, meta, audio = [] }: WriteInput): Promise<Uint8Array> {
  const doc = await PDFDocument.load(base, { updateMetadata: false, ignoreEncryption: true, password } as any);
  dropUnreachable(doc);
  const pdfPages = doc.getPages();
  const total = [...pages.values()].reduce((s, l) => s + l.length, 0);
  let done = 0;
  const now = pdfDate(new Date());
  const stored: Record<number, string[]> = {};
  // Recordings still in use: voice notes on the pages.
  const used = new Set<string>();
  for (const list of pages.values()) for (const s of list) {
    const m = /"kind":"voice"/.test(s) && /"audio":\{"clip":"([\w-]+)"/.exec(s);
    if (m) used.add(m[1]);
  }
  const audioRefs = writeAudio(doc, audio, used);
  const audioMeta = audio.filter(a => audioRefs.has(a.id)).map(({ id, kind, mime, dur, at }) => ({ id, kind, mime, dur, at }));
  if (audioMeta.length) meta = { ...meta, audio: audioMeta };
  for (const [i, list] of [...pages].sort((a, b) => a[0] - b[0])) {
    const page = pdfPages[i];
    const t = transforms.get(i);
    if (!page || !t || !list.length) continue;
    stored[i] = list;
    const toUser = invert(t);
    const objs = await util.enlivenObjects<FabricObject>(list.map(s => JSON.parse(s)));
    for (const o of objs) {
      const dict = await buildAnnotation(doc, page, o, toUser, now, audioRefs);
      if (dict) page.node.addAnnot(doc.context.register(dict));
      onProgress?.(++done, total);
    }
  }
  if (Array.isArray(meta?.bookmarks)) writeInkOutline(doc, meta.bookmarks as Bookmark[]);
  if (Object.keys(stored).length || meta) {
    const payload = JSON.stringify({ v: 1, app: 'Ink PDF', pages: stored, ...meta });
    // As UTF-8 bytes: given a string, pdf-lib keeps only the low byte of each character.
    doc.catalog.set(PDFName.of(DATA), doc.context.register(doc.context.flateStream(new TextEncoder().encode(payload))));
  }
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}

/**
 * Deletes objects that nothing in the document points to, and returns how many.
 * pdf-lib writes every object it holds, so without this, removed annotations (with their
 * appearance streams and 600 dpi pictures) and removed pages stay in the file as hidden data,
 * and the file grows with every open and save.
 */
export function dropUnreachable(doc: PDFDocument): number {
  const ctx = doc.context;
  const seen = new Set<string>();
  const stack: PDFObject[] = [];
  const t = ctx.trailerInfo;
  for (const root of [t.Root, t.Info, t.Encrypt]) if (root) stack.push(root);
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof PDFRef) {
      if (seen.has(o.tag)) continue;
      seen.add(o.tag);
      const target = ctx.lookup(o);
      if (target) stack.push(target);
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) stack.push(v);
    } else if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) stack.push(o.get(i));
    } else if (o instanceof PDFStream) {
      stack.push(o.dict);
    }
  }
  let dropped = 0;
  for (const [ref] of ctx.enumerateIndirectObjects()) {
    if (!seen.has(ref.tag)) {
      ctx.delete(ref);
      dropped++;
    }
  }
  return dropped;
}

// ---------------------------------------------------------------- annotation builders

type Pt = [number, number];

async function buildAnnotation(doc: PDFDocument, page: PDFPage, o: FabricObject, toUser: Mat, now: string, audioRefs: Map<string, PDFRef> = new Map()): Promise<PDFDict | null> {
  const ctx = doc.context;
  const objM = mul(toUser, o.calcTransformMatrix() as unknown as Mat); // object local -> user space
  const common: Record<string, any> = {
    Type: 'Annot',
    F: 4,
    NM: PDFString.of(o.id ?? ''),
    M: PDFString.of(now),
    P: page.ref,
    [MARK]: true,
  };
  const opacity = o.opacity ?? 1;

  // ---- sticky-note comment: a standard Text annotation with our icon as its appearance
  if (o.kind === 'comment' && o instanceof Path) {
    const off = o.pathOffset;
    const p = pathOps(o.path as any[], (x, y) => apply(objM, x - off.x, y - off.y));
    const fill = parseColor(o.fill as string) ?? parseColor('#ffd335')!;
    const box = pad(p.box, 1);
    const content = `0.9 w 1 j 1 J ${rgbOp(fill, 'rg')} 0.23 0.23 0.23 RG ${p.ops} B`;
    return ctx.obj({
      ...common,
      // Print, and keep the icon's size and direction when zooming or turning (like other readers' notes).
      F: 4 | 8 | 16,
      Subtype: 'Text',
      Rect: box.map(r3),
      Contents: PDFHexString.fromText(o.note ?? ''),
      Name: 'Comment',
      Open: false,
      C: fill.rgb.map(r3),
      AP: { N: formXObject(doc, box, content, {}) },
    });
  }

  // ---- voice note: a file attachment holding the recording, with our icon as its appearance
  if (o.kind === 'voice' && o instanceof Path) {
    const ref = o.audio ? audioRefs.get(o.audio.clip) : undefined;
    if (!ref) return null;
    const off = o.pathOffset;
    const p = pathOps(o.path as any[], (x, y) => apply(objM, x - off.x, y - off.y));
    const fill = parseColor(o.fill as string) ?? parseColor('#8fd3ff')!;
    const box = pad(p.box, 1);
    const content = `0.9 w 1 j 1 J ${rgbOp(fill, 'rg')} 0.17 0.17 0.17 RG ${p.ops} B`;
    const name = `Voice note${o.note ? ' ' + o.note.replace(/:/g, '.') : ''}.webm`;
    return ctx.obj({
      ...common,
      F: 4 | 8 | 16,
      Subtype: 'FileAttachment',
      Rect: box.map(r3),
      Contents: PDFHexString.fromText(`Voice note${o.note ? ` (${o.note})` : ''}`),
      Name: 'PushPin',
      C: fill.rgb.map(r3),
      FS: { Type: 'Filespec', F: PDFString.of(name), UF: PDFHexString.fromText(name), Desc: PDFHexString.fromText('Voice note recorded in Ink PDF'), EF: { F: ref } },
      AP: { N: formXObject(doc, box, content, {}) },
    });
  }

  // ---- highlight over selected text
  if (o.kind === 'texthl' && o instanceof Path) {
    const off = o.pathOffset;
    // Corners TL, TR, BR, BL as the user sees the page, in user space.
    const user = (list: [number, number][][]) => list.map(q => q.map(([x, y]) => apply(objM, x - off.x, y - off.y)));
    const quads = user(markQuads(o)), drawn = o.mark ? user(highlightQuads(o.path as any[])) : quads;
    const fill = parseColor(o.fill as string);
    if (!quads.length || !fill) return null;
    const box = pad(bounds([...quads, ...drawn].flat()), 0.5);
    const multiply = o.globalCompositeOperation === 'multiply';
    const gs = ctx.obj({ Type: 'ExtGState', ca: opacity, CA: opacity, BM: multiply ? 'Multiply' : 'Normal' });
    const content = `/GS0 gs ${rgbOp(fill, 'rg')} ${drawn.map(q => polyOps(q, true).ops).join(' ')} f`;
    return ctx.obj({
      ...common,
      Subtype: o.mark === 'underline' ? 'Underline' : o.mark === 'strike' ? 'StrikeOut' : 'Highlight',
      Rect: box.map(r3),
      // Readers expect each box as top-left, top-right, bottom-left, bottom-right.
      QuadPoints: quads.flatMap(([tl, tr, br, bl]) => [...tl, ...tr, ...bl, ...br]).map(r3),
      C: fill.rgb.map(r3),
      CA: opacity,
      AP: { N: formXObject(doc, box, content, { ExtGState: { GS0: gs } }) },
    });
  }

  // ---- pen and highlighter
  if ((o.kind === 'ink' || o.kind === 'highlight') && o instanceof Path) {
    const off = o.pathOffset;
    const sub = pathOps(o.path as any[], (x, y) => apply(objM, x - off.x, y - off.y));
    const fill = parseColor(o.fill as string);
    if (!sub.ops || !fill) return null;
    const box = pad(sub.box, 1);
    const multiply = o.globalCompositeOperation === 'multiply';
    const gs = ctx.obj({ Type: 'ExtGState', ca: opacity, CA: opacity, BM: multiply ? 'Multiply' : 'Normal' });
    const content = `/GS0 gs ${rgbOp(fill, 'rg')} ${sub.ops} f`;
    const ink = o.ink;
    const inkList: number[] = [];
    if (ink) {
      for (let k = 0; k < ink.pts.length; k += 3) inkList.push(...apply(objM, ink.pts[k] - off.x, ink.pts[k + 1] - off.y).map(r3));
    }
    const scale = Math.sqrt(Math.abs(objM[0] * objM[3] - objM[1] * objM[2]));
    return ctx.obj({
      ...common,
      Subtype: 'Ink',
      Rect: box.map(r3),
      InkList: [inkList.length ? inkList : [box[0], box[1], box[2], box[3]].map(r3)],
      C: fill.rgb.map(r3),
      CA: opacity,
      BS: { Type: 'Border', W: r3((ink?.size ?? 2) * (o.kind === 'highlight' ? 1 : 0.6) * scale), S: 'S' },
      AP: { N: formXObject(doc, box, content, { ExtGState: { GS0: gs } }) },
    });
  }

  // ---- shapes
  if (o.kind === 'shape') {
    const stroke = parseColor(o.stroke as string);
    const fill = parseColor(o.fill as string);
    const sw = o.strokeWidth ?? 1;
    let sub: { ops: string; box: number[]; pts: Pt[] } | null = null;
    let subtype = 'Ink';
    let extra: Record<string, any> = {};
    const tr = (x: number, y: number) => apply(objM, x, y);
    // Axis-aligned in user space (also true on pages turned by 90°).
    const aligned = (Math.abs(objM[1]) < 1e-6 && Math.abs(objM[2]) < 1e-6) || (Math.abs(objM[0]) < 1e-6 && Math.abs(objM[3]) < 1e-6);

    if (o instanceof Rect) {
      const w = o.width / 2, h = o.height / 2;
      const pts: Pt[] = [tr(-w, -h), tr(w, -h), tr(w, h), tr(-w, h)];
      sub = polyOps(pts, true);
      if (aligned) subtype = 'Square';
      else {
        subtype = 'Polygon';
        extra.Vertices = pts.flat().map(r3);
      }
    } else if (o instanceof Ellipse) {
      const k = 0.5522847498;
      const rx = o.rx, ry = o.ry;
      const seg = [
        [rx, 0], [rx, ry * k], [rx * k, ry], [0, ry], [-rx * k, ry], [-rx, ry * k], [-rx, 0],
        [-rx, -ry * k], [-rx * k, -ry], [0, -ry], [rx * k, -ry], [rx, -ry * k], [rx, 0],
      ].map(([x, y]) => tr(x, y));
      let ops = `${fmt(seg[0])} m`;
      for (let s = 1; s < seg.length; s += 3) ops += ` ${fmt(seg[s])} ${fmt(seg[s + 1])} ${fmt(seg[s + 2])} c`;
      ops += ' h';
      sub = { ops, box: bounds(seg), pts: seg };
      if (aligned) subtype = 'Circle';
      else {
        subtype = 'Ink';
        const samples: number[] = [];
        for (let a = 0; a <= 64; a++) samples.push(...tr(rx * Math.cos((a / 64) * 2 * Math.PI), ry * Math.sin((a / 64) * 2 * Math.PI)).map(r3));
        extra.InkList = [samples];
      }
    } else if (o instanceof Triangle) {
      const w = o.width / 2, h = o.height / 2;
      const pts: Pt[] = [tr(-w, h), tr(0, -h), tr(w, h)];
      sub = polyOps(pts, true);
      subtype = 'Polygon';
      extra.Vertices = pts.flat().map(r3);
    } else if (o instanceof Path) {
      const off = o.pathOffset;
      const p = pathOps(o.path as any[], (x, y) => apply(objM, x - off.x, y - off.y));
      sub = { ops: p.ops, box: p.box, pts: p.pts };
      if (p.closed && p.subpaths === 1) {
        // A held pen stroke turned into a polygon.
        subtype = 'Polygon';
        extra.Vertices = p.pts.flat().map(r3);
      } else {
        subtype = 'Line';
        const cmds = o.path as any[], [a, b] = lineEnds(cmds).map(([x, y]) => apply(objM, x - off.x, y - off.y));
        extra.L = [...a, ...b].map(r3);
        // The head at the start is drawn before the one at the end: M, L to the first point, L.
        const first = cmds.slice(0, -3).at(-2);
        if (p.subpaths > 1) extra.LE = [first && cmds.slice(0, -3).at(-1)?.[0] === 'L' && cmds.slice(0, -3).at(-3)?.[0] === 'M' ? 'OpenArrow' : 'None', 'OpenArrow'];
      }
    }
    if (!sub || !sub.ops || (!stroke && !fill)) return null;
    const box = pad(sub.box, sw / 2 + 1);
    const closed = subtype !== 'Line';
    const fillAlpha = fill?.a ?? 1;
    const gs = ctx.obj({ Type: 'ExtGState', CA: opacity, ca: opacity * fillAlpha });
    const dash = (o.strokeDashArray ?? []).map(r3);
    let content = `/GS0 gs 1 J 1 j ${r3(sw)} w${dash.length ? ` [${dash.join(' ')}] 0 d` : ''}`;
    if (stroke) content += ` ${rgbOp(stroke, 'RG')}`;
    if (fill && closed) content += ` ${rgbOp(fill, 'rg')}`;
    content += ` ${sub.ops} ${fill && closed ? (stroke ? 'B' : 'f') : 'S'}`;
    if (subtype === 'Square' || subtype === 'Circle') extra.RD = [sw / 2 + 1, sw / 2 + 1, sw / 2 + 1, sw / 2 + 1].map(r3);
    if (subtype === 'Ink' && !extra.InkList) extra.InkList = [sub.pts.flat().map(r3)];
    return ctx.obj({
      ...common,
      Subtype: subtype,
      Rect: box.map(r3),
      C: (stroke ?? fill)!.rgb.map(r3),
      ...(fill && closed && subtype !== 'Ink' ? { IC: fill.rgb.map(r3) } : {}),
      CA: opacity,
      BS: dash.length ? { Type: 'Border', W: r3(sw), S: 'D', D: dash } : { Type: 'Border', W: r3(sw), S: 'S' },
      ...extra,
      AP: { N: formXObject(doc, box, content, { ExtGState: { GS0: gs } }) },
    });
  }

  // ---- text boxes: real text
  if (o instanceof Textbox) {
    if (!o.text?.trim()) return null;
    return buildFreeText(doc, o, objM, common, opacity, () => imageAppearance(doc, o, toUser, opacity));
  }

  // ---- measurements: a picture of the line or area with its value; the value is also the comment text
  if (o.kind === 'measure') {
    const ap = await imageAppearance(doc, o, toUser, opacity);
    if (!ap) return null;
    return ctx.obj({
      ...common,
      Subtype: 'Stamp',
      Name: 'Measurement',
      Rect: ap.box.map(r3),
      Contents: PDFHexString.fromText(o.measure?.label ?? ''),
      CA: opacity,
      AP: { N: ap.ref },
    });
  }

  // ---- equations, graphs, images: image appearance
  if (o instanceof FabricImage) {
    const ap = await imageAppearance(doc, o, toUser, opacity);
    if (!ap) return null;
    return ctx.obj({
      ...common,
      Subtype: 'Stamp',
      // Stamps keep their standard name (Approved, Draft, …), which readers show in their comment lists.
      Name: stampName(o) ?? 'Image',
      Rect: ap.box.map(r3),
      // No /Contents: readers would show a comment icon. The editable object lives in /InkPDFData.
      CA: opacity,
      AP: { N: ap.ref },
    });
  }
  return null;
}

/** The object drawn as a 600 dpi picture (or its own resolution, if lower), as an appearance stream. */
async function imageAppearance(doc: PDFDocument, o: FabricObject, toUser: Mat, opacity: number): Promise<{ ref: PDFRef; box: number[] } | null> {
  const r = o.getBoundingRect();
  // Bitmap pictures are not upsampled past their own pixels: that only makes the file bigger.
  // Equations and graphs are SVG, so they redraw sharp at any size.
  const vector = o.kind === 'equation' || o.kind === 'graph';
  const native = o instanceof FabricImage && !vector ? Math.max(1, 1 / Math.min(Math.abs(o.scaleX || 1), Math.abs(o.scaleY || 1))) : Infinity;
  const k = Math.min(RASTER, native, Math.sqrt(MAX_RASTER_PX / Math.max(1, r.width * r.height)));
  const el = o.toCanvasElement({ multiplier: k, enableRetinaScaling: false } as any);
  const blob = await pngOf(el);
  if (!blob) return null;
  const img = await doc.embedPng(new Uint8Array(await blob.arrayBuffer()));
  const w = el.width / k, h = el.height / k;
  const c = o.getCenterPoint();
  // Unit square (image space, y up) -> scene rectangle -> user space
  const m = mul(toUser, [w, 0, 0, -h, c.x - w / 2, c.y + h / 2]);
  const corners: Pt[] = [apply(m, 0, 0), apply(m, 1, 0), apply(m, 0, 1), apply(m, 1, 1)];
  const box = pad(bounds(corners), 0.5);
  const gs = doc.context.obj({ Type: 'ExtGState', ca: opacity, CA: opacity });
  const content = `q /GS0 gs ${m.map(r4).join(' ')} cm /Im0 Do Q`;
  return { ref: formXObject(doc, box, content, { XObject: { Im0: img.ref }, ExtGState: { GS0: gs } }), box };
}

const helvetica = new WeakMap<PDFDocument, Promise<PDFFont>>();
const helvChars = new WeakMap<PDFDocument, Set<number>>();

/**
 * A text box as a FreeText annotation: other readers show it as text, and can select, copy and edit it.
 * The appearance draws the same lines as the app (its own line breaks and positions) in Helvetica, the
 * built-in PDF font closest to the app's font. A line that comes out wider than in the app is narrowed
 * to fit. Text Helvetica can't show (for example Bangla or emoji) keeps the picture appearance.
 */
async function buildFreeText(
  doc: PDFDocument,
  o: Textbox,
  objM: Mat,
  common: Record<string, any>,
  opacity: number,
  picture: () => Promise<{ ref: PDFRef; box: number[] } | null>,
): Promise<PDFDict | null> {
  const ctx = doc.context;
  const color = parseColor(o.fill as string) ?? { rgb: [0, 0, 0] as [number, number, number], a: 1 };
  const size = o.fontSize ?? 16;
  const text = o.text ?? '';
  if (!helvetica.has(doc)) helvetica.set(doc, doc.embedFont(StandardFonts.Helvetica));
  const font = await helvetica.get(doc)!;
  const t = o as any;
  const lines: string[] = (o.textLines ?? []).map(l => String(l));
  // pdf-lib turns characters outside Helvetica's set into '?', so check them first.
  if (!helvChars.has(doc)) helvChars.set(doc, new Set(font.getCharacterSet()));
  const known = helvChars.get(doc)!;
  const fits = [...lines.join('')].every(ch => known.has(ch.codePointAt(0)!));
  const encoded = fits ? lines.map(line => font.encodeText(line)) : null;

  let ap: { ref: PDFRef; box: number[] } | null = null;
  if (!encoded) ap = await picture();
  else {
    // Same layout as fabric's own drawing (Text._renderTextCommon / _renderChars), in object space (y down).
    const w = o.width ?? 0, h = o.height ?? 0;
    const corners: Pt[] = [apply(objM, -w / 2, -h / 2), apply(objM, w / 2, -h / 2), apply(objM, w / 2, h / 2), apply(objM, -w / 2, h / 2)];
    const box = pad(bounds(corners), 1);
    const left = t._getLeftOffset() as number;
    let y = t._getTopOffset() as number;
    let body = '';
    for (let i = 0; i < lines.length; i++) {
      const impl = t.getHeightOfLineImpl(i) as number;
      const base = y + impl - impl * (t._fontSizeFraction ?? 0.222);
      y += o.getHeightOfLine(i);
      if (!lines[i].trim()) continue;
      const x = left + (t._getLineLeftOffset(i) as number);
      const want = o.getLineWidth(i);
      const got = font.widthOfTextAtSize(lines[i], size);
      const tz = got > want && want > 0 ? r3((100 * want) / got) : 100;
      body += ` ${tz} Tz 1 0 0 -1 ${r3(x)} ${r3(base)} Tm ${encoded[i].toString()} Tj`;
    }
    const gs = ctx.obj({ Type: 'ExtGState', ca: opacity, CA: opacity });
    const content = `q /GS0 gs ${objM.map(r4).join(' ')} cm BT /Helv ${r3(size)} Tf ${rgbOp(color, 'rg')}${body} ET Q`;
    ap = { ref: formXObject(doc, box, content, { Font: { Helv: font.ref }, ExtGState: { GS0: gs } }), box };
  }
  if (!ap) return null;

  // What a reader uses if it redraws the box itself (after you edit it there).
  const scale = Math.sqrt(Math.abs(objM[0] * objM[3] - objM[1] * objM[2]));
  const pt = r3(size * scale);
  const hex = '#' + color.rgb.map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rich =
    `<?xml version="1.0"?><body xmlns="http://www.w3.org/1999/xhtml" xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/" ` +
    `xfa:APIVersion="Acrobat:11.0.0" xfa:spec="2.0.2" style="font-size:${pt}pt;text-align:left;color:${hex};font-family:Helvetica">` +
    text.split('\n').map(p => `<p dir="ltr">${esc(p) || '<br/>'}</p>`).join('') +
    '</body>';
  return ctx.obj({
    ...common,
    Subtype: 'FreeText',
    Rect: ap.box.map(r3),
    Contents: PDFHexString.fromText(text),
    DA: PDFString.of(`/Helv ${pt} Tf ${color.rgb.map(r3).join(' ')} rg`),
    DS: PDFString.of(`font: Helvetica ${pt}pt; text-align:left; color:${hex}`),
    RC: PDFHexString.fromText(rich),
    Q: 0,
    CA: opacity,
    BS: { Type: 'Border', W: 0 },
    AP: { N: ap.ref },
  });
}

function formXObject(doc: PDFDocument, box: number[], content: string, resources: Record<string, any>): PDFRef {
  const ctx = doc.context;
  const stream = ctx.flateStream(content, {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: box.map(r3),
    Matrix: [1, 0, 0, 1, 0, 0],
    Resources: resources,
  });
  return ctx.register(stream);
}

// ---------------------------------------------------------------- geometry helpers

function pathOps(path: any[][], tr: (x: number, y: number) => Pt) {
  let ops = '';
  const pts: Pt[] = [];
  let cur: Pt = [0, 0];
  let curScene: Pt = [0, 0];
  let subpaths = 0;
  let closed = false;
  for (const seg of path) {
    const c = seg[0];
    if (c === 'M') {
      curScene = [seg[1], seg[2]];
      cur = tr(seg[1], seg[2]);
      ops += ` ${fmt(cur)} m`;
      pts.push(cur);
      subpaths++;
    } else if (c === 'L') {
      curScene = [seg[1], seg[2]];
      cur = tr(seg[1], seg[2]);
      ops += ` ${fmt(cur)} l`;
      pts.push(cur);
    } else if (c === 'C') {
      const p1 = tr(seg[1], seg[2]), p2 = tr(seg[3], seg[4]), p3 = tr(seg[5], seg[6]);
      ops += ` ${fmt(p1)} ${fmt(p2)} ${fmt(p3)} c`;
      curScene = [seg[5], seg[6]];
      cur = p3;
      pts.push(p1, p2, p3);
    } else if (c === 'Q') {
      // Quadratic -> cubic, computed in scene space then transformed (affine-safe).
      const [x0, y0] = curScene;
      const [qx, qy, x, y] = [seg[1], seg[2], seg[3], seg[4]];
      const p1 = tr(x0 + (2 / 3) * (qx - x0), y0 + (2 / 3) * (qy - y0));
      const p2 = tr(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y));
      const p3 = tr(x, y);
      ops += ` ${fmt(p1)} ${fmt(p2)} ${fmt(p3)} c`;
      curScene = [x, y];
      cur = p3;
      pts.push(p1, p2, p3);
    } else if (c === 'Z' || c === 'z') {
      ops += ' h';
      closed = true;
    }
  }
  void cur;
  return { ops: ops.trim(), box: pts.length ? bounds(pts) : [0, 0, 0, 0], pts, subpaths, closed };
}

function polyOps(pts: Pt[], close: boolean) {
  let ops = `${fmt(pts[0])} m`;
  for (const p of pts.slice(1)) ops += ` ${fmt(p)} l`;
  if (close) ops += ' h';
  return { ops, box: bounds(pts), pts };
}

function bounds(pts: Pt[]): number[] {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function pad(b: number[], d: number) {
  return [b[0] - d, b[1] - d, b[2] + d, b[3] + d];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r4 = (v: number) => Math.round(v * 10000) / 10000;
const fmt = (p: Pt) => `${r3(p[0])} ${r3(p[1])}`;

interface Color {
  rgb: [number, number, number];
  a: number;
}

export function parseColor(c: string | null | undefined): Color | null {
  if (!c || c === 'transparent' || c === 'none') return null;
  let m = /^#([0-9a-f]{3,8})$/i.exec(c.trim());
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map(x => x + x).join('');
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16) / 255;
    return { rgb: [n(0), n(2), n(4)], a: h.length === 8 ? n(6) : 1 };
  }
  m = /^rgba?\(([^)]+)\)$/i.exec(c.trim());
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { rgb: [p[0] / 255, p[1] / 255, p[2] / 255], a: p[3] ?? 1 };
  }
  return null;
}

function rgbOp(c: Color, op: 'rg' | 'RG') {
  return `${c.rgb.map(r3).join(' ')} ${op}`;
}

function pdfDate(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
