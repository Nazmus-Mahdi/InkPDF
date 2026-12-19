// "Save a smaller copy": large pictures inside the PDF are scaled down and stored as JPEG.
// Text, vector drawings and fonts are not touched, so they stay sharp. Pictures that would not
// get clearly smaller, or that use colour setups a browser cannot redraw faithfully (CMYK,
// palettes, masks, 16-bit), are kept as they are.
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, type PDFObject } from '@cantoo/pdf-lib';
import { dropUnreachable } from './pdfio';

export type CompressLevel = 'balanced' | 'smallest';

const LEVELS: Record<CompressLevel, { maxSide: number; quality: number }> = {
  // About 200 dpi on a full A4 page: fine on screen and in print.
  balanced: { maxSide: 2200, quality: 0.8 },
  // About 130 dpi: good for email and phones.
  smallest: { maxSide: 1400, quality: 0.62 },
};

/** Pictures smaller than this (bytes) are left alone: not worth the quality loss. */
const MIN_BYTES = 60_000;

export interface CompressResult {
  bytes: Uint8Array;
  /** Pictures that were made smaller. */
  images: number;
}

function name(o: PDFObject | undefined): string | null {
  return o instanceof PDFName ? o.decodeText() : null;
}

/** The filter of a stream, if it has exactly one. */
function singleFilter(dict: PDFDict): string | null | 'many' {
  const f = dict.lookup(PDFName.of('Filter'));
  if (f === undefined) return null;
  if (f instanceof PDFName) return f.decodeText();
  if (f instanceof PDFArray) return f.size() === 1 ? name(f.lookup(0)) : 'many';
  return 'many';
}

/** Number of colour channels for colour spaces a canvas can redraw as is: 1 (gray) or 3 (RGB). */
function channels(dict: PDFDict): 1 | 3 | null {
  const cs = dict.lookup(PDFName.of('ColorSpace'));
  const n = name(cs);
  if (n === 'DeviceRGB') return 3;
  if (n === 'DeviceGray') return 1;
  if (cs instanceof PDFArray && name(cs.lookup(0)) === 'ICCBased') {
    const profile = cs.lookup(1);
    const comps = profile instanceof PDFRawStream ? profile.dict.lookup(PDFName.of('N')) : undefined;
    const k = comps instanceof PDFNumber ? comps.asNumber() : 0;
    return k === 3 ? 3 : k === 1 ? 1 : null;
  }
  return null;
}

async function toBitmap(stream: PDFRawStream, w: number, h: number, ch: 1 | 3, filter: string | null): Promise<ImageBitmap | null> {
  if (filter === 'DCTDecode') {
    // Copy into a plain buffer: the stream's bytes may be a view into a larger one.
    return createImageBitmap(new Blob([new Uint8Array(stream.contents)], { type: 'image/jpeg' }));
  }
  if (filter !== 'FlateDecode' && filter !== null) return null;
  const raw = decodePDFRawStream(stream).decode();
  if (raw.length < w * h * ch) return null;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, j = 0; i < w * h; i++, j += ch) {
    const r = raw[j], g = ch === 3 ? raw[j + 1] : r, b = ch === 3 ? raw[j + 2] : r;
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = 255;
  }
  return createImageBitmap(new ImageData(rgba, w, h));
}

/** Objects that Ink PDF's own annotations use (their appearances): these stay sharp. */
function inkObjects(doc: PDFDocument): Set<string> {
  const keep = new Set<string>();
  const stack: PDFObject[] = [];
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const a = annots!.lookup(i);
      if (a instanceof PDFDict && a.has(PDFName.of('InkPDF'))) {
        const ap = a.get(PDFName.of('AP'));
        if (ap) stack.push(ap);
      }
    }
  }
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof PDFRef) {
      if (keep.has(o.toString())) continue;
      keep.add(o.toString());
      const t = doc.context.lookup(o);
      if (t) stack.push(t);
    } else if (o instanceof PDFDict) for (const [, v] of o.entries()) stack.push(v);
    else if (o instanceof PDFArray) for (let i = 0; i < o.size(); i++) stack.push(o.get(i));
    else if (o instanceof PDFRawStream) stack.push(o.dict);
  }
  return keep;
}

/**
 * Returns a copy of the PDF with large pictures scaled down and stored as JPEG.
 * Ink PDF's own annotations (and their editable data) are left exactly as they are.
 */
export async function compressPdf(bytes: Uint8Array, level: CompressLevel, onProgress?: (done: number, total: number) => void): Promise<CompressResult> {
  const { maxSide, quality } = LEVELS[level];
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true } as any);
  dropUnreachable(doc);
  const ctx = doc.context;
  const ours = inkObjects(doc);
  const candidates = ctx.enumerateIndirectObjects().filter(([r, o]) => !ours.has(r.toString()) &&
    o instanceof PDFRawStream && name(o.dict.lookup(PDFName.of('Subtype'))) === 'Image' && o.contents.length >= MIN_BYTES);
  let images = 0;
  let done = 0;
  for (const [ref, o] of candidates) {
    onProgress?.(done++, candidates.length);
    const stream = o as PDFRawStream;
    const d = stream.dict;
    const w = (d.lookup(PDFName.of('Width')) as PDFNumber | undefined)?.asNumber?.() ?? 0;
    const h = (d.lookup(PDFName.of('Height')) as PDFNumber | undefined)?.asNumber?.() ?? 0;
    const bpc = (d.lookup(PDFName.of('BitsPerComponent')) as PDFNumber | undefined)?.asNumber?.() ?? 8;
    const filter = singleFilter(d);
    const ch = channels(d);
    if (!w || !h || bpc !== 8 || !ch || filter === 'many') continue;
    // Masks, colour keys, custom decode ranges and PNG predictors are kept as they are.
    if (d.has(PDFName.of('ImageMask')) || d.has(PDFName.of('Mask')) || d.has(PDFName.of('Decode'))) continue;
    if (filter !== 'DCTDecode' && d.has(PDFName.of('DecodeParms'))) continue;
    let bmp: ImageBitmap | null = null;
    try {
      bmp = await toBitmap(stream, w, h, ch, filter);
    } catch {
      bmp = null;
    }
    if (!bmp) continue;
    const k = Math.min(1, maxSide / Math.max(w, h));
    const nw = Math.max(1, Math.round(w * k)), nh = Math.max(1, Math.round(h * k));
    const canvas = new OffscreenCanvas(nw, nh);
    const c2 = canvas.getContext('2d')!;
    c2.imageSmoothingQuality = 'high';
    c2.drawImage(bmp, 0, 0, nw, nh);
    bmp.close();
    const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());
    // Only worth it when the picture gets clearly smaller.
    if (jpeg.length > stream.contents.length * 0.8) continue;
    const dict: Record<string, PDFObject> = {};
    for (const [key, val] of d.entries()) {
      const kname = key.decodeText();
      if (['Filter', 'DecodeParms', 'Length', 'Width', 'Height', 'ColorSpace', 'BitsPerComponent'].includes(kname)) continue;
      dict[kname] = val;
    }
    const next = ctx.stream(jpeg, {
      ...dict,
      Type: 'XObject',
      Subtype: 'Image',
      Width: nw,
      Height: nh,
      ColorSpace: 'DeviceRGB',
      BitsPerComponent: 8,
      Filter: 'DCTDecode',
    });
    ctx.assign(ref, next);
    images++;
  }
  onProgress?.(candidates.length, candidates.length);
  const out = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
  return { bytes: out, images };
}
