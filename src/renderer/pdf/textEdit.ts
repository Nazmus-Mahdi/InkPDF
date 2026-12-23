// Edit a PDF's own text, one line at a time. A PDF has no paragraphs or even lines, only commands
// that put letters at places, so this file:
//   1. follows those commands and works out where every letter of a page is (readPage),
//   2. joins letters on the same baseline into lines (PageText.lines),
//   3. writes a changed line back (changeLine): letters before and after the change stay the same
//      objects, moved by exactly the change in width; only commands of that line are rewritten.
// Everything else in the page is copied byte for byte. After a change the page is read again and
// compared (verify): if any other letter moved or changed, nothing is kept.
import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef, PDFStream, type PDFDocument, type PDFPage } from '@cantoo/pdf-lib';
import { ContentError, type Op, parseContent, splice } from './contentStream';
import { type Code, FontCache, type PdfFont, standardChar, standardName } from './pdfFont';

type Mat = [number, number, number, number, number, number];
const I: Mat = [1, 0, 0, 1, 0, 0];
/** a, then b. */
const mul = (a: Mat, b: Mat): Mat => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
const N = (s: string) => PDFName.of(s);

/** One letter as drawn. Places along the line (`u`) are in page units. */
export interface Glyph {
  show: Show;
  code: Code;
  text: string;
  /** Start in the command's own text space, along its baseline. */
  tx: number;
  /** Start and end along the page direction of the line. */
  u0: number;
  u1: number;
  /** Baseline start on the page. */
  x: number;
  y: number;
}

/** One text-drawing command (Tj, TJ, ' or "). */
interface Show {
  sheet: Sheet;
  opIndex: number;
  font: PdfFont;
  fontName: string;
  size: number;
  tc: number;
  tw: number;
  th: number;
  tm: Mat;
  tlm: Mat;
  /** Text space to page: tm × ctm. */
  full: Mat;
  /** Unit vector of the baseline on the page, and page units per text-space unit along it. */
  dx: number;
  dy: number;
  sx: number;
  /** Letter height on the page. */
  px: number;
  hidden: boolean;
  color: string;
  glyphs: Glyph[];
  /** The next command draws right after this one's last letter (no move in between). */
  follower: Show | null;
}

/** The page's commands, or those of a form (a reusable piece) drawn on it. */
interface Sheet {
  bytes: Uint8Array;
  ops: Op[];
  res: PDFDict | null;
  /** Names of the forms from the page down to this one; empty for the page itself. */
  path: string[];
}

/** A letter or a gap that reads as a space. */
type Cell = { g: Glyph; text: string } | { g: null; text: ' ' };

export interface TextLine {
  index: number;
  text: string;
  /** Corners on the page (PDF units): start and end of the baseline, and the letter height. */
  x: number;
  y: number;
  dx: number;
  dy: number;
  length: number;
  size: number;
  /** For showing the text while it is edited. */
  style: { serif: boolean; mono: boolean; bold: boolean; italic: boolean; color: string };
  /** Why it can't be edited, or ''. */
  problem: '' | 'font' | 'letters' | 'vertical' | 'script' | 'double';
  /** @internal */
  cells: Cell[];
  /** @internal Spaces written after the last letter. */
  tail: Glyph[];
  /** @internal End of the line along its direction, and the start. */
  u0: number;
  u1: number;
  /** @internal Distance from the page's origin across the line. */
  v: number;
}

export interface PageText {
  lines: TextLine[];
  /** @internal */
  sheets: Sheet[];
  /** @internal */
  shows: Show[];
}

const MAX_FORMS = 200;

function bytesOf(s: unknown): Uint8Array | null {
  if (!(s instanceof PDFStream)) return null;
  if (s instanceof PDFRawStream) return decodePDFRawStream(s).decode();
  return (s as any).getUnencodedContents?.() ?? null;
}

/** The page's commands as one piece (a page may keep them in several streams). */
function pageBytes(page: PDFPage): Uint8Array {
  const c = page.node.lookup(N('Contents'));
  const parts: Uint8Array[] = [];
  if (c instanceof PDFArray) for (let i = 0; i < c.size(); i++) { const b = bytesOf(c.lookup(i)); if (b) parts.push(b); }
  else { const b = bytesOf(c); if (b) parts.push(b); }
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length + 1, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; out[o++] = 10; }
  return out;
}

const dictOf = (d: PDFDict | null | undefined, k: string): PDFDict | null => { const v = d?.lookup(N(k)); return v instanceof PDFDict ? v : null; };
const numsOf = (v: unknown): number[] | null => (v instanceof PDFArray ? Array.from({ length: v.size() }, (_, i) => Number((v.lookup(i) as any)?.asNumber?.() ?? 0)) : null);

// ================================================================== 1. reading

interface GState { ctm: Mat; font: PdfFont | null; fontName: string; size: number; tc: number; tw: number; th: number; tl: number; ts: number; tr: number; color: string }

/** Every letter and line of a page (0-based index). */
export function readPage(doc: PDFDocument, index: number, fonts = new FontCache(doc.context)): PageText {
  const page = doc.getPage(index);
  const out: PageText = { lines: [], sheets: [], shows: [] };
  const res = page.node.Resources() ?? null;
  const top: GState = { ctm: I, font: null, fontName: '', size: 0, tc: 0, tw: 0, th: 1, tl: 0, ts: 0, tr: 0, color: '#000000' };
  run({ bytes: pageBytes(page), ops: [], res, path: [] }, top, fonts, out, []);
  out.lines = findLines(out.shows);
  return out;
}

function run(sheet: Sheet, start: GState, fonts: FontCache, out: PageText, stackRefs: string[]) {
  sheet.ops = parseContent(sheet.bytes);
  out.sheets.push(sheet);
  let g: GState = { ...start };
  const stack: GState[] = [];
  let tm: Mat = I, tlm: Mat = I;
  let last: Show | null = null;
  const n = (op: Op, i: number) => { const a = op.args[i]; return a?.t === 'num' ? a.v : 0; };

  const show = (i: number, items: { s?: Uint8Array; n?: number }[]) => {
    if (!g.font) return;
    const f = g.font;
    const k = Math.sign(g.size) || 1;
    const full = mul(tm, g.ctm);
    const len = Math.hypot(full[0], full[1]) || 1e-9;
    const dir = k * Math.sign(g.th || 1);
    const sh: Show = {
      sheet, opIndex: i, font: f, fontName: g.fontName, size: g.size, tc: g.tc, tw: g.tw, th: g.th, tm, tlm, full,
      dx: (dir * full[0]) / len, dy: (dir * full[1]) / len, sx: len * dir,
      // Height across the baseline (slanted text keeps its height).
      px: Math.abs(g.size) * (Math.abs(full[0] * full[3] - full[1] * full[2]) / len),
      hidden: g.tr === 3 || g.tr === 7, color: g.color, glyphs: [], follower: null,
    };
    let tx = 0;
    for (const it of items) {
      if (it.n !== undefined) { tx -= (it.n / 1000) * g.size * g.th; continue; }
      for (const c of f.codes(it.s!)) {
        const w = (f.width(c.code) / 1000) * g.size * g.th;
        const x = tx * full[0] + g.ts * full[2] + full[4], y = tx * full[1] + g.ts * full[3] + full[5];
        const u = x * sh.dx + y * sh.dy;
        sh.glyphs.push({ show: sh, code: c, text: f.text(c.code), tx, x, y, u0: u, u1: u + w * sh.sx });
        tx += w + (g.tc + (f.isSpaceCode(c) ? g.tw : 0)) * g.th;
      }
    }
    tm = mul([1, 0, 0, 1, tx, 0], tm);
    if (last) last.follower = sh;
    last = sh;
    out.shows.push(sh);
  };
  const next = (x: number, y: number) => { tlm = mul([1, 0, 0, 1, x, y], tlm); tm = tlm; last = null; };

  sheet.ops.forEach((op, i) => {
    const a = op.args;
    switch (op.op) {
      case 'q': stack.push({ ...g }); break;
      case 'Q': if (stack.length) g = stack.pop()!; break;
      case 'cm': g.ctm = mul([n(op, 0), n(op, 1), n(op, 2), n(op, 3), n(op, 4), n(op, 5)], g.ctm); last = null; break;
      case 'BT': tm = tlm = I; last = null; break;
      case 'ET': last = null; break;
      case 'Tc': g.tc = n(op, 0); break;
      case 'Tw': g.tw = n(op, 0); break;
      case 'Tz': g.th = n(op, 0) / 100; break;
      case 'TL': g.tl = n(op, 0); break;
      case 'Ts': g.ts = n(op, 0); break;
      case 'Tr': g.tr = n(op, 0); break;
      case 'Tf':
        if (a[0]?.t === 'name') { g.font = fonts.get(sheet.res, a[0].v); g.fontName = a[0].v; g.size = n(op, 1); }
        break;
      case 'gs': {
        const gs = a[0]?.t === 'name' ? dictOf(dictOf(sheet.res, 'ExtGState'), a[0].v) : null;
        // A font set this way has no name to write it with again: its text is left alone.
        if (gs?.has(N('Font'))) g.font = null;
        break;
      }
      case 'Td': next(n(op, 0), n(op, 1)); break;
      case 'TD': g.tl = -n(op, 1); next(n(op, 0), n(op, 1)); break;
      case 'Tm': tm = tlm = [n(op, 0), n(op, 1), n(op, 2), n(op, 3), n(op, 4), n(op, 5)]; last = null; break;
      case 'T*': next(0, -g.tl); break;
      case 'Tj': if (a[0]?.t === 'str') show(i, [{ s: a[0].v }]); break;
      case 'TJ': if (a[0]?.t === 'arr') show(i, a[0].v.flatMap((x): { s?: Uint8Array; n?: number }[] => (x.t === 'str' ? [{ s: x.v }] : x.t === 'num' ? [{ n: x.v }] : []))); break;
      case "'": next(0, -g.tl); if (a[0]?.t === 'str') show(i, [{ s: a[0].v }]); break;
      case '"': g.tw = n(op, 0); g.tc = n(op, 1); next(0, -g.tl); if (a[2]?.t === 'str') show(i, [{ s: a[2].v }]); break;
      case 'g': g.color = rgb(n(op, 0), n(op, 0), n(op, 0)); break;
      case 'rg': g.color = rgb(n(op, 0), n(op, 1), n(op, 2)); break;
      case 'k': { const k = n(op, 3); g.color = rgb((1 - n(op, 0)) * (1 - k), (1 - n(op, 1)) * (1 - k), (1 - n(op, 2)) * (1 - k)); break; }
      case 'sc': case 'scn':
        if (a.length === 3 && a.every(x => x.t === 'num')) g.color = rgb(n(op, 0), n(op, 1), n(op, 2));
        else if (a.length === 1 && a[0].t === 'num') g.color = rgb(n(op, 0), n(op, 0), n(op, 0));
        break;
      case 'Do': {
        const name = a[0]?.t === 'name' ? a[0].v : '';
        const xo = dictOf(sheet.res, 'XObject'), ref = xo?.get(N(name)), form = xo?.lookup(N(name));
        if (!(form instanceof PDFStream) || form.dict.lookup(N('Subtype')) !== N('Form')) break;
        const id = ref instanceof PDFRef ? ref.toString() : name;
        if (stackRefs.includes(id) || out.sheets.length > MAX_FORMS) break;
        const m = numsOf(form.dict.lookup(N('Matrix')));
        let b: Uint8Array | null = null;
        try { b = bytesOf(form); } catch {}
        if (!b) break;
        try {
          run({ bytes: b, ops: [], res: dictOf(form.dict, 'Resources') ?? sheet.res, path: [...sheet.path, name] }, { ...g, ctm: m?.length === 6 ? mul(m as Mat, g.ctm) : g.ctm }, fonts, out, [...stackRefs, id]);
        } catch (err) {
          if (!(err instanceof ContentError)) throw err; // a damaged form: its text is left alone
        }
        break;
      }
    }
  });
}

const rgb = (r: number, g: number, b: number) => '#' + [r, g, b].map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');

// ================================================================== 2. lines

/** Scripts whose letters join, change shape or run from right to left: typing one letter isn't enough. */
const SHAPED = /[\u0590-\u08ff\u0900-\u0dff\u0e80-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

function findLines(shows: Show[]): TextLine[] {
  const all = shows.filter(s => !s.hidden && s.px > 0.5).flatMap(s => s.glyphs);
  // Letters on the same baseline, going the same way.
  const rows = new Map<string, { v: number; px: number; gs: Glyph[] }[]>();
  for (const g of all) {
    const s = g.show, key = `${Math.round(s.dx * 200)},${Math.round(s.dy * 200)}`;
    const v = -g.x * s.dy + g.y * s.dx;
    let list = rows.get(key);
    if (!list) rows.set(key, (list = []));
    let row = null;
    for (let i = list.length - 1; i >= 0; i--) if (Math.abs(list[i].v - v) <= 0.12 * Math.min(list[i].px, s.px)) { row = list[i]; break; }
    if (!row) list.push((row = { v, px: s.px, gs: [] }));
    row.gs.push(g);
  }
  const lines: TextLine[] = [];
  for (const row of [...rows.values()].flat()) {
    const gs = row.gs.map((g, i) => ({ g, i })).sort((a, b) => a.g.u0 - b.g.u0 || a.i - b.i).map(x => x.g);
    let part: Glyph[] = [], end = -Infinity;
    const flush = () => { if (part.some(g => !g.text || g.text.trim())) lines.push(makeLine(part, row.v)); part = []; };
    for (const g of gs) {
      const px = g.show.px;
      // A wide gap starts another line: the next column or table cell.
      if (part.length && g.u0 - end > 1.4 * px) flush();
      part.push(g);
      end = part.length === 1 ? g.u1 : Math.max(end, g.u1);
    }
    flush();
  }
  // Top to bottom, left to right.
  lines.sort((a, b) => b.y - a.y || a.x - b.x);
  lines.forEach((l, i) => { l.index = i; });
  return lines;
}

function makeLine(gs: Glyph[], v: number): TextLine {
  // Spaces at the ends are not part of the line.
  while (gs.length && !gs[0].text.trim() && gs[0].text) gs.shift();
  const tail: Glyph[] = [];
  while (gs.length && !gs[gs.length - 1].text.trim() && gs[gs.length - 1].text) tail.unshift(gs.pop()!);
  const cells: Cell[] = [];
  let double = 0;
  gs.forEach((g, i) => {
    const p = gs[i - 1];
    if (p) {
      const gap = g.u0 - p.u1, px = Math.min(g.show.px, p.show.px);
      if (gap < -0.6 * px && g.text === p.text) double++;
      // TeX and others leave a gap instead of writing a space.
      if (gap > spaceGap(p, g) && p.text !== ' ' && g.text !== ' ' && p.text !== '\u00a0' && g.text !== '\u00a0') cells.push({ g: null, text: ' ' });
    }
    cells.push({ g, text: g.text });
  });
  const main = [...gs].sort((a, b) => count(gs, b) - count(gs, a))[0];
  const s = main.show, f = s.font;
  const text = cells.map(c => c.text).join('');
  const bad = gs.find(g => g.show.font.problem);
  const problem: TextLine['problem'] = bad ? (bad.show.font.problem as TextLine['problem'])
    : gs.some(g => !g.text) ? 'letters'
    : RTL.test(text) ? 'script'
    : double > gs.length / 3 ? 'double' : '';
  const u0 = gs[0].u0, u1 = Math.max(...gs.map(g => g.u1));
  return {
    index: 0, text, x: gs[0].x, y: gs[0].y, dx: s.dx, dy: s.dy, length: u1 - u0, size: s.px,
    style: { serif: f.serif, mono: f.mono, bold: f.bold, italic: f.italic, color: s.color }, problem, cells, tail, u0, u1, v,
  };
}
const count = (gs: Glyph[], g: Glyph) => { let n = 0; for (const x of gs) if (x.show.font === g.show.font && x.show.size === g.show.size) n++; return n; };
/** A gap wider than this between two letters reads as a space. */
const spaceGap = (a: Glyph, b: Glyph) => 0.16 * Math.min(a.show.px, b.show.px) + Math.max(0, a.show.tc * a.show.th * a.show.sx);

// ================================================================== 3. changing a line

export interface EditResult {
  /** Letters written with a look-alike font, because the PDF's own font lacks them. */
  otherFont: string;
  /** The line is now longer than the space it has. */
  tooLong: boolean;
}

export class TextEditError extends Error {
  constructor(readonly reason: 'changed' | 'missing' | 'script' | 'verify' | 'problem', readonly detail = '') { super(reason + (detail ? ': ' + detail : '')); }
}

/** A letter to write: one that was there, or a new one. */
interface Out {
  show: Show;
  /** Which font: the show's own, or a standard one. */
  std: string | null;
  code: Code;
  text: string;
  /** Width in the show's text space, without letter or word spacing. */
  w: number;
  /** Place along the line, in page units. */
  u: number;
  /** The gap before this one is a space (for making a line fit). */
  gapBefore: boolean;
  old: Glyph | null;
}

/**
 * Changes one line of a page. `line` is an index into readPage(doc, page).lines; `was` is its text,
 * to be sure it is the same line. Changes `doc` in place, or throws and leaves the page as it was.
 */
export function changeLine(doc: PDFDocument, pageIndex: number, line: number, was: string, now: string): EditResult {
  const fonts = new FontCache(doc.context);
  const before = readPage(doc, pageIndex, fonts);
  const l = before.lines[line];
  if (!l || l.text !== was) throw new TextEditError('changed');
  if (l.problem) throw new TextEditError('problem', l.problem);
  now = now.replace(/[\r\n\t]+/g, ' ').replace(/\s+$/, '').normalize('NFC');
  if (now === was) return { otherFont: '', tooLong: false };

  // The part that differs, widened to whole letters.
  const cells = l.cells;
  const starts: number[] = [];
  let at = 0;
  for (const c of cells) { starts.push(at); at += c.text.length; }
  starts.push(at);
  let p = 0;
  while (p < was.length && p < now.length && was[p] === now[p]) p++;
  let q = 0;
  while (q < was.length - p && q < now.length - p && was[was.length - 1 - q] === now[now.length - 1 - q]) q++;
  let a = starts.findLastIndex(s => s <= p), b = starts.findIndex(s => s >= was.length - q);
  const part = () => now.slice(starts[a], now.length - (was.length - starts[b]));
  let ins = part();
  if (SHAPED.test(ins) || cells.slice(a, b).some(c => SHAPED.test(c.text))) throw new TextEditError('script');
  // A letter next to a joining script would change shape too.
  const near = (cells[a - 1]?.text ?? '') + (cells[b]?.text ?? '');
  if (SHAPED.test(near)) throw new TextEditError('script');

  const real = (i: number, step: number) => { for (; i >= 0 && i < cells.length; i += step) if (cells[i].g) return cells[i].g; return null; };
  const host = () => {
    const inside = cells.slice(a, b).find(c => c.g && c.text.trim())?.g;
    const left = cells[a - 1]?.text.trim() ? cells[a - 1].g : null, right = cells[b]?.text.trim() ? cells[b].g : null;
    // New text takes the look of what it replaces, else of the letter it touches.
    return (inside ?? (/^\s/.test(ins) ? null : left) ?? right ?? left ?? real(a - 1, -1) ?? real(b, 1))!.show;
  };
  let show = host();

  // Write the new part with the line's own font when the file has every letter it needs.
  const seen = new SeenCodes(doc, before, fonts, pageIndex);
  const gapOf = () => {
    // The usual space of this line: an average of its gaps, or a common width.
    const gaps = cells.flatMap((c, i) => (c.g ? [] : [real(i, 1)!.u0 - real(i, -1)!.u1]));
    return gaps.length ? gaps.reduce((s, x) => s + x, 0) / gaps.length : 0.27 * show.px;
  };
  let made: Pieces;
  let otherFont = '';
  const r = write(ins, show, seen, gapOf());
  if (r.missing.length) {
    // The whole word goes to a look-alike font: one odd letter inside a word looks worse.
    while (a > 0 && cells[a - 1].g && cells[a - 1].text.trim() && cells[a - 1].g!.show === show) a--;
    while (b < cells.length && cells[b].g && cells[b].text.trim() && cells[b].g!.show === show) b++;
    ins = part();
    if (SHAPED.test(ins)) throw new TextEditError('script');
    show = host();
    const std = standardName(show.font);
    const words = ins.split(/(\s+)/);
    made = [];
    const missing: string[] = [];
    let carry = 0;
    for (const word of words) {
      if (!word) continue;
      const own = write(word, show, seen, gapOf());
      if (!own.missing.length) {
        if (own.pieces.length) { own.pieces[0].gap += carry; carry = 0; }
        made.push(...own.pieces);
        carry += own.pieces.trailing ?? 0;
        continue;
      }
      for (const ch of word) {
        const c = standardChar(std, ch) ?? standardChar(std, ch.normalize('NFKC'));
        if (!c) missing.push(ch);
        else made.push({ code: { code: c.code, bytes: [c.code] }, text: ch, w: (c.width / 1000) * show.size * show.th, std, gap: carry });
        carry = 0;
      }
      otherFont += (otherFont ? ' ' : '') + word;
    }
    made.trailing = carry;
    if (missing.length) throw new TextEditError('missing', [...new Set(missing)].join(' '));
  } else made = r.pieces;
  const gone = cells.slice(a, b).flatMap(c => (c.g ? [c.g] : []));

  // ---- places along the line
  const sx = show.sx, prev = real(a - 1, -1), nextG = real(b, 1);
  const tcU = show.tc * show.th * sx;
  let from: number;
  const afterGap = a > 0 && !cells[a - 1].g;
  if (cells[a]?.g && (gone.length || afterGap)) from = cells[a].g!.u0;
  else if (prev) from = prev.u1 + prev.show.tc * prev.show.th * prev.show.sx;
  else from = nextG!.u0;
  const outs: Out[] = [];
  cells.slice(0, a).forEach((c, i) => { if (c.g) outs.push(keep(c.g, c.g.u0, i > 0 && !cells[i - 1].g)); });
  let u = from;
  made.forEach((m, i) => {
    u += m.gap;
    outs.push({ show, std: m.std, code: m.code, text: m.text, w: m.w, u, gapBefore: m.gap > 0 || (!i && afterGap), old: null });
    u += m.w * sx + tcU + (!m.std && show.font.isSpaceCode(m.code) ? show.tw * show.th * sx : 0);
  });
  if (made.trailing) u += made.trailing;
  // Where the old part ended decides how far the rest of the line moves.
  const lastOld = b > a ? cells[b - 1] : null;
  let oldEnd: number;
  if (!lastOld) oldEnd = from;
  else if (!lastOld.g) oldEnd = nextG ? nextG.u0 : from; // the part ends with a gap: the new part ends where the next letter starts
  else { const g = lastOld.g; oldEnd = g.u1 + (g.show.tc + (g.show.font.isSpaceCode(g.code) ? g.show.tw : 0)) * g.show.th * g.show.sx; }
  const shift = u - oldEnd;
  // The first letter after the change has a gap before it when the new part ends with one.
  const gapAt = (made.trailing ?? 0) > 0 || (!made.length && afterGap);
  cells.slice(b).forEach((c, i) => { if (c.g) outs.push(keep(c.g, c.g.u0 + shift, i ? !cells[b + i - 1].g : gapAt)); });

  // ---- keep the line inside its space
  const endOf = () => outs.reduce((m, o) => Math.max(m, o.u + o.w * o.show.sx), -Infinity);
  const box = doc.getPage(pageIndex).getCropBox();
  const edge = Math.max(...[[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => (box.x + i * box.width) * l.dx + (box.y + j * box.height) * l.dy));
  const room = roomFor(before, l, edge - 0.3 * l.size);
  const isGap = (o: Out, i: number) => i > 0 && (o.gapBefore || !outs[i - 1].text.trim());
  const spread = (total: number, min: number, max: number) => {
    const at = outs.map(isGap), k = at.filter(Boolean).length;
    if (!k) return;
    // Spaces stay wide enough to be seen (and read) as spaces.
    let thin = Infinity, stop = -Infinity;
    outs.forEach((o, i) => { if (at[i]) thin = Math.min(thin, o.u - stop); if (o.text.trim()) stop = o.u + o.w * o.show.sx; });
    const each = Math.max(min * l.size, Math.min(0, 0.18 * l.size - thin), Math.min(max * l.size, total / k));
    let sum = 0;
    outs.forEach((o, i) => { if (at[i]) sum += each; o.u += sum; });
  };
  let end = endOf();
  if (room.justified && outs.length) spread(l.u1 - end, -0.1, 0.25);
  else if (end > room.limit) spread(room.limit - end, -0.1, 0);
  end = endOf();
  // Still a little too long: letters may sit a hair closer (too little to notice).
  if (end > room.limit && outs.length > 8) {
    const each = Math.max(-0.012 * l.size, (room.limit - end) / (outs.length - 1));
    outs.forEach((o, i) => { o.u += each * i; });
    end = endOf();
  }
  // Spaces after the last letter stay after it, or they would sit inside the new words.
  for (const g of l.tail) outs.push(keep(g, g.u0 + (outs.length ? end : l.u0) - l.u1, false));
  const tooLong = end > room.limit + 0.15 * l.size && end > l.u1 + 0.05 * l.size;

  // ---- write the commands again
  const touched = new Set<Show>(gone.map(g => g.show));
  if (made.length) touched.add(show);
  for (const o of outs) if (o.old && Math.abs(o.u - o.old.u0) > 1e-6) touched.add(o.show);
  const removedSet = new Set(gone);
  const placed = new Map<Glyph, Out>();
  for (const o of outs) if (o.old) placed.set(o.old, o);
  // A command that starts where a changed one ended needs its place written out.
  for (const s of [...touched]) for (let f = s.follower; f && !touched.has(f); f = f.follower) touched.add(f);

  const stdNames = new Map<string, string>();
  const edits = new Map<Sheet, { start: number; end: number; text: string }[]>();
  for (const s of touched) {
    const list: Out[] = [];
    const inserted = outs.filter(o => !o.old && o.show === s);
    // New letters go in where the removed ones were, or next to their neighbour.
    const anchor = gone.find(g => g.show === s) ?? null;
    let done = !inserted.length;
    const put = () => { if (!done) { list.push(...inserted); done = true; } };
    for (const g of s.glyphs) {
      if (g === anchor) put();
      if (!anchor && s === show && nextG === g && !(prev && prev.show === s)) put();
      if (!removedSet.has(g)) list.push(placed.get(g) ?? keep(g, g.u0, false));
      if (!anchor && s === show && prev === g) put();
    }
    put();
    const op = s.sheet.ops[s.opIndex];
    if (!edits.has(s.sheet)) edits.set(s.sheet, []);
    edits.get(s.sheet)!.push({ start: op.start, end: op.end, text: writeShow(s, op, list, std => {
      let nm = stdNames.get(s.sheet.path.join('/') + '|' + std);
      if (!nm) stdNames.set(s.sheet.path.join('/') + '|' + std, (nm = 'Ink' + std.replace(/[^A-Za-z]/g, '')));
      return nm;
    }) });
  }

  // ---- store, then check
  const undo = store(doc, doc.getPage(pageIndex), edits, stdNames);
  try {
    verify(before, readPage(doc, pageIndex, new FontCache(doc.context)), removedSet, outs);
  } catch (err) {
    undo();
    throw err instanceof TextEditError ? err : new TextEditError('verify', String(err));
  }
  return { otherFont, tooLong };
}

const keep = (g: Glyph, u: number, gapBefore: boolean): Out => ({ show: g.show, std: null, code: g.code, text: g.text, w: (g.show.font.width(g.code.code) / 1000) * g.show.size * g.show.th, u, gapBefore, old: g });

type Piece = { code: Code; text: string; w: number; std: string | null; gap: number };
type Pieces = Piece[] & { trailing?: number };

/** New text as codes of a command's font. Spaces the font doesn't have become gaps. */
function write(text: string, s: Show, seen: SeenCodes, gap: number): { pieces: Pieces; missing: string[] } {
  const pieces: Pieces = [];
  const missing: string[] = [];
  let pending = 0;
  for (const part of text.split(/( +)/)) {
    if (!part) continue;
    const e = seen.encode(s.font, part);
    if (part[0] === ' ' && (e.missing.length || !s.glyphs.some(g => g.text === ' '))) {
      // This line's font may have a space while the line itself uses gaps: do as the line does.
      if (e.missing.length || s.glyphs.length > 1) { pending += gap * part.length; continue; }
    }
    missing.push(...e.missing);
    e.codes.forEach((c, i) => pieces.push({ code: c, text: s.font.text(c.code), w: (s.font.width(c.code) / 1000) * s.size * s.th, std: null, gap: i ? 0 : pending }));
    pending = 0;
  }
  pieces.trailing = pending;
  return { pieces, missing };
}

/** How far right the line may go, and whether its paragraph has straight right edges. */
function roomFor(page: PageText, l: TextLine, edge: number): { limit: number; justified: boolean } {
  let limit = -Infinity, same = 0, obstacle = Infinity;
  for (const o of page.lines) {
    if (o === l || Math.abs(o.dx - l.dx) > 0.01 || Math.abs(o.dy - l.dy) > 0.01) continue;
    const dv = Math.abs(o.v - l.v);
    if (dv < 0.5 * l.size && o.u0 >= l.u1 - 0.01) obstacle = Math.min(obstacle, o.u0 - 0.25 * l.size);
    if (Math.abs(o.size - l.size) > 0.12 * l.size) continue;
    // Lines of the same paragraph: close by, and mostly above or below this one.
    const over = Math.min(o.u1, l.u1) - Math.max(o.u0, l.u0);
    if (Math.max(o.length, l.length) < 14 * l.size) continue; // table cells and labels, not a paragraph
    if (dv < 0.5 * l.size || dv > 4 * l.size || over < 0.5 * Math.min(o.length, l.length)) continue;
    limit = Math.max(limit, o.u1);
    if (Math.abs(o.u1 - l.u1) < 0.06 * l.size) same++;
  }
  // A line on its own (a heading, a label) may grow until the next thing on its line, or the page's edge.
  const most = limit === -Infinity ? edge : Math.max(limit, l.u1);
  return { limit: Math.max(l.u1, Math.min(most, obstacle, edge)), justified: same >= 1 && l.length > 12 * l.size && Math.abs(limit - l.u1) < 0.06 * l.size };
}

const f = (v: number) => { const s = v.toFixed(5).replace(/\.?0+$/, ''); return s === '-0' ? '0' : s; };
const hex = (b: number[]) => b.map(x => x.toString(16).padStart(2, '0')).join('');
const nameText = (s: string) => '/' + [...s].map(c => (/[A-Za-z0-9_.+-]/.test(c) ? c : '#' + c.charCodeAt(0).toString(16).padStart(2, '0'))).join('');

/** A text command with its letters at new places. Leaves the text position for later commands as it was. */
function writeShow(s: Show, op: Op, list: Out[], stdFont: (std: string) => string): string {
  const out: string[] = [];
  if (op.op === '"') out.push(`${f(s.tw)} Tw ${f(s.tc)} Tc`);
  const base = s.glyphs[0]?.u0 ?? 0, tx0 = s.glyphs[0]?.tx ?? 0;
  // Page place → this command's text space.
  const tx = (o: Out) => tx0 + (o.u - base) / s.sx;
  for (let i = 0; i < list.length; ) {
    const std = list[i].std;
    let j = i;
    while (j < list.length && list[j].std === std) j++;
    const seg = list.slice(i, j);
    if (std) out.push(`${nameText(stdFont(std))} ${f(s.size)} Tf`);
    const start = tx(seg[0]), m = mul([1, 0, 0, 1, start, 0], s.tm);
    out.push(`${m.map(f).join(' ')} Tm`);
    let pen = start, run = '';
    const arr: string[] = [];
    for (const o of seg) {
      const want = tx(o), k = s.size * s.th;
      const move = -((want - pen) * 1000) / k;
      if (Math.abs(move) > 0.05) {
        if (run) arr.push(`<${run}>`);
        run = '';
        const r = Number(move.toFixed(2));
        arr.push(f(r));
        pen -= (r / 1000) * k;
      }
      run += hex(o.code.bytes);
      pen += o.w + (s.tc + (o.code.bytes.length === 1 && o.code.bytes[0] === 32 ? s.tw : 0)) * s.th;
    }
    if (run) arr.push(`<${run}>`);
    out.push(`[${arr.join(' ')}] TJ`);
    if (std) out.push(`${nameText(s.fontName)} ${f(s.size)} Tf`);
    i = j;
  }
  out.push(`${s.tlm.map(f).join(' ')} Tm`);
  // The breaks around it stay valid whatever comes before and after.
  return ' ' + out.join(' ') + ' ';
}

/** Puts the changed commands into the document. Forms are copied first: other pages may use them too. Returns an undo. */
function store(doc: PDFDocument, page: PDFPage, edits: Map<Sheet, { start: number; end: number; text: string }[]>, stdNames: Map<string, string>): () => void {
  const ctx = doc.context, node = page.node;
  const oldContents = node.get(N('Contents')), oldRes = node.get(N('Resources'));
  const undo = () => {
    if (oldContents) node.set(N('Contents'), oldContents);
    if (oldRes) node.set(N('Resources'), oldRes); else node.delete(N('Resources'));
  };
  const copy = (d: PDFDict | null | undefined) => {
    const c = ctx.obj({}) as PDFDict;
    if (d) for (const [k, v] of d.entries()) c.set(k, v);
    return c;
  };
  const withFonts = (res: PDFDict, path: string) => {
    const mine = [...stdNames].filter(([k]) => k.slice(0, k.lastIndexOf('|')) === path);
    if (!mine.length) return;
    const fonts = copy(dictOf(res, 'Font'));
    for (const [k, name] of mine) fonts.set(N(name), ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: k.slice(k.lastIndexOf('|') + 1), Encoding: 'WinAnsiEncoding' })));
    res.set(N('Font'), fonts);
  };
  try {
    const pageRes = copy(node.Resources());
    /** Rewrites a form and returns its new reference; goes into the forms inside it first. */
    const form = (path: string[], res: PDFDict) => {
      const name = path[path.length - 1], key = path.join('/');
      const xo = copy(dictOf(res, 'XObject'));
      const old = xo.lookup(N(name)) as PDFRawStream;
      const dict = copy(old.dict);
      const own = copy(dictOf(old.dict, 'Resources') ?? res);
      const sheet = [...edits.keys()].find(s => s.path.join('/') === key);
      let bytes = bytesOf(old)!;
      if (sheet) bytes = splice(sheet.bytes, edits.get(sheet)!);
      for (const next of inner(path)) form(next, own);
      withFonts(own, key);
      dict.set(N('Resources'), own);
      for (const k of ['Filter', 'DecodeParms', 'Length', 'F', 'FFilter', 'FDecodeParms']) dict.delete(N(k));
      const made = ctx.flateStream(bytes);
      for (const [k, v] of dict.entries()) made.dict.set(k, v);
      xo.set(N(name), ctx.register(made));
      res.set(N('XObject'), xo);
    };
    const paths = [...edits.keys()].filter(s => s.path.length).map(s => s.path);
    const inner = (path: string[]): string[][] => {
      const seen = new Map<string, string[]>();
      for (const p of paths) if (p.length > path.length && path.every((x, i) => p[i] === x)) { const n = p.slice(0, path.length + 1); seen.set(n.join('/'), n); }
      return [...seen.values()];
    };
    for (const p of inner([])) form(p, pageRes);
    withFonts(pageRes, '');
    node.set(N('Resources'), pageRes);
    const top = [...edits.keys()].find(s => !s.path.length);
    if (top) node.set(N('Contents'), ctx.register(ctx.flateStream(splice(top.bytes, edits.get(top)!))));
  } catch (err) {
    undo();
    throw err;
  }
  return undo;
}

/** The page read again must hold the same letters at the same places, but for the changed line. */
function verify(before: PageText, after: PageText, removed: Set<Glyph>, outs: Out[]) {
  type Mark = { key: string; x: number; y: number; px: number };
  const marks = (p: PageText, skip: (g: Glyph) => boolean): Mark[] => p.shows.flatMap(s => s.glyphs.filter(g => !skip(g)).map(g => ({ key: `${s.font.name}|${g.code.code}`, x: g.x, y: g.y, px: s.px })));
  const line = new Set(outs.map(o => o.old));
  const want = marks(before, g => removed.has(g) || line.has(g));
  for (const o of outs) {
    const s = o.show, g0 = s.glyphs[0], d = (o.u - g0.u0) / s.sx;
    want.push({ key: `${o.std ?? s.font.name}|${o.code.code}`, x: g0.x + d * s.full[0], y: g0.y + d * s.full[1], px: s.px });
  }
  const got = marks(after, () => false);
  if (want.length !== got.length) throw new TextEditError('verify', `${want.length} letters expected, ${got.length} found`);
  const pool = new Map<string, Mark[]>();
  for (const g of got) { const l = pool.get(g.key); if (l) l.push(g); else pool.set(g.key, [g]); }
  for (const g of want) {
    const list = pool.get(g.key) ?? [];
    const i = list.findIndex(o => Math.hypot(o.x - g.x, o.y - g.y) < 0.02 * g.px + 0.02);
    if (i < 0) throw new TextEditError('verify', `a letter is out of place (${g.key})`);
    list.splice(i, 1);
  }
}

/** The codes each font is known to have: the ones the document draws. This page first, others only when needed. */
class SeenCodes {
  private seen = new Map<string, Set<number>>();
  private next = 0;
  constructor(private doc: PDFDocument, page: PageText, private fonts: FontCache, private skip: number) {
    this.add(page);
  }

  private add(p: PageText) {
    for (const s of p.shows) {
      let set = this.seen.get(s.font.key);
      if (!set) this.seen.set(s.font.key, (set = new Set()));
      for (const g of s.glyphs) set.add(g.code.code);
    }
  }

  encode(font: PdfFont, text: string) {
    const t0 = performance.now(), pages = this.doc.getPageCount();
    for (;;) {
      const r = font.encode(text, this.seen.get(font.key) ?? new Set());
      if (!r.missing.length || this.next >= pages || performance.now() - t0 > 2500) return r;
      const i = this.next++;
      if (i === this.skip) continue;
      try { this.add(readPage(this.doc, i, this.fonts)); } catch {} // a page that can't be read adds nothing
    }
  }
}
