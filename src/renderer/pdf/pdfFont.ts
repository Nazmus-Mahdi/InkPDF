// A PDF font as Edit text needs it: which letter each code stands for, how wide it is, and which
// letters can be typed with it. PDF files usually hold only the letters a document uses, so a font
// "has" a letter only when that is certain (see textEdit.ts).
import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, type PDFContext } from '@cantoo/pdf-lib';
import { Encodings, Font as StdFont, FontNames } from '@cantoo/pdf-lib/standard-fonts';

export interface Code { code: number; bytes: number[] }

const N = (s: string) => PDFName.of(s);

// ---------------------------------------------------------------- letter names

const NAMES = new Map<string, string>();
for (const enc of [Encodings.WinAnsi, Encodings.Symbol]) {
  // Lowest number first: "hyphen" is "-", not the invisible soft hyphen.
  for (const cp of [...enc.supportedCodePoints].sort((a, b) => a - b)) {
    const { name } = enc.encodeUnicodeCodePoint(cp);
    if (!NAMES.has(name)) NAMES.set(name, String.fromCodePoint(cp));
  }
}
for (const [k, v] of Object.entries({
  ff: 'ff', fi: 'fi', fl: 'fl', ffi: 'ffi', ffl: 'ffl', dotlessi: 'ı', Lslash: 'Ł', lslash: 'ł', fraction: '⁄', hungarumlaut: '˝', ogonek: '˛', breve: '˘', dotaccent: '˙', ring: '˚', caron: 'ˇ',
  space: ' ', nbspace: '\u00a0', sfthyphen: '\u00ad', minus: '−', visiblespace: '␣', quotesingle: "'", quoteleft: '‘', quoteright: '’', quotedblleft: '“', quotedblright: '”', endash: '–', emdash: '—',
  Abreve: 'Ă', abreve: 'ă', Aogonek: 'Ą', aogonek: 'ą', Cacute: 'Ć', cacute: 'ć', Ccaron: 'Č', ccaron: 'č', Dcaron: 'Ď', dcaron: 'ď', Dcroat: 'Đ', dcroat: 'đ', Ecaron: 'Ě', ecaron: 'ě', Eogonek: 'Ę', eogonek: 'ę', Gbreve: 'Ğ', gbreve: 'ğ', Idotaccent: 'İ', Nacute: 'Ń', nacute: 'ń', Ncaron: 'Ň', ncaron: 'ň', Ohungarumlaut: 'Ő', ohungarumlaut: 'ő', Racute: 'Ŕ', racute: 'ŕ', Rcaron: 'Ř', rcaron: 'ř', Sacute: 'Ś', sacute: 'ś', Scedilla: 'Ş', scedilla: 'ş', Tcaron: 'Ť', tcaron: 'ť', Tcommaaccent: 'Ţ', tcommaaccent: 'ţ', Uhungarumlaut: 'Ű', uhungarumlaut: 'ű', Uring: 'Ů', uring: 'ů', Zacute: 'Ź', zacute: 'ź', Zdotaccent: 'Ż', zdotaccent: 'ż',
  epsilon1: 'ϵ', epsilon: 'ε', theta1: 'ϑ', phi1: 'ϕ', omega1: 'ϖ', rho1: 'ϱ', sigma1: 'ς', mu: 'µ', Delta: '∆', Omega: 'Ω', periodcentered: '·', bullet: '•', lessequal: '≤', greaterequal: '≥', arrowright: '→', arrowleft: '←', partialdiff: '∂', radical: '√', infinity: '∞', approxequal: '≈', notequal: '≠', integral: '∫', summation: '∑', product: '∏', prime: '′', asteriskmath: '∗', bar: '|', Euro: '€',
})) NAMES.set(k, v);

/** The text a glyph name stands for ("quoteright", "uni09B9", "f_i", "a.sc"), or '' when unknown. */
export function nameToText(name: string): string {
  const have = NAMES.get(name);
  if (have) return have;
  const u = /^uni((?:[0-9A-F]{4})+)(?:\.|$)/.exec(name);
  if (u) return u[1].match(/.{4}/g)!.map(h => String.fromCharCode(parseInt(h, 16))).join('');
  const w = /^u([0-9A-F]{4,6})(?:\.|$)/.exec(name);
  if (w && parseInt(w[1], 16) <= 0x10ffff) return String.fromCodePoint(parseInt(w[1], 16));
  const dot = name.indexOf('.');
  if (dot > 0) return nameToText(name.slice(0, dot));
  if (name.includes('_')) { const p = name.split('_').map(nameToText); return p.every(Boolean) ? p.join('') : ''; }
  return '';
}

const table = (label: string) => {
  const d = new TextDecoder(label);
  return Array.from({ length: 256 }, (_, i) => (i < 32 ? '' : d.decode(Uint8Array.of(i))));
};
const WIN = table('windows-1252');
const MAC = table('macintosh');
const STANDARD = Array.from({ length: 256 }, (_, i) => (i >= 32 && i < 127 ? String.fromCharCode(i) : ''));
STANDARD[0x27] = '’';
STANDARD[0x60] = '‘';
[...'¡¢£⁄¥ƒ§¤\'“«‹›ﬁﬂ'].forEach((c, i) => { STANDARD[0xa1 + i] = c === 'ﬁ' ? 'fi' : c === 'ﬂ' ? 'fl' : c; });
for (const [i, c] of Object.entries({ 0xb1: '–', 0xb2: '†', 0xb3: '‡', 0xb4: '·', 0xb6: '¶', 0xb7: '•', 0xb8: '‚', 0xb9: '„', 0xba: '”', 0xbb: '»', 0xbc: '…', 0xbd: '‰', 0xbf: '¿', 0xd0: '—', 0xe1: 'Æ', 0xe3: 'ª', 0xe8: 'Ł', 0xe9: 'Ø', 0xea: 'Œ', 0xeb: 'º', 0xf1: 'æ', 0xf5: 'ı', 0xf8: 'ł', 0xf9: 'ø', 0xfa: 'œ', 0xfb: 'ß' })) STANDARD[Number(i)] = c;

// ---------------------------------------------------------------- code maps (CMaps)

function decode(s: unknown): Uint8Array | null {
  if (!(s instanceof PDFStream)) return null;
  try {
    return s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : (s as any).getUnencodedContents?.() ?? null;
  } catch {
    return null;
  }
}
const latin = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };

interface CMap { spaces: { len: number; lo: number; hi: number }[]; map: Map<number, string>; ranges: { lo: number; hi: number; to: number }[] }

/** Reads a ToUnicode map (code → text) or an embedded encoding (code → character id, in `ranges`). */
function parseCMap(src: string): CMap {
  const out: CMap = { spaces: [], map: new Map(), ranges: [] };
  const toks = src.replace(/%[^\r\n]*/g, ' ').match(/<<|>>|<[0-9a-fA-F\s]*>|\[|\]|\/[^\s<>[\]/]+|[^\s<>[\]/]+/g) ?? [];
  const hex = (t: string) => t.slice(1, -1).replace(/\s/g, '');
  const text = (t: string) => {
    const h = hex(t);
    let s = '';
    for (let i = 0; i + 3 < h.length; i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
    return h.length === 2 ? String.fromCharCode(parseInt(h, 16)) : s;
  };
  const isHex = (t: string | undefined) => !!t && t[0] === '<' && t !== '<<';
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t === 'begincodespacerange') {
      for (i++; isHex(toks[i]) && isHex(toks[i + 1]); i += 2) out.spaces.push({ len: hex(toks[i]).length / 2, lo: parseInt(hex(toks[i]), 16), hi: parseInt(hex(toks[i + 1]), 16) });
      i--;
    } else if (t === 'beginbfchar') {
      for (i++; isHex(toks[i]); i += 2) if (isHex(toks[i + 1])) out.map.set(parseInt(hex(toks[i]), 16), text(toks[i + 1]));
      i--;
    } else if (t === 'beginbfrange') {
      for (i++; isHex(toks[i]) && isHex(toks[i + 1]); ) {
        const lo = parseInt(hex(toks[i]), 16), hi = Math.min(parseInt(hex(toks[i + 1]), 16), lo + 65535);
        i += 2;
        if (toks[i] === '[') {
          i++;
          for (let c = lo; toks[i] !== ']' && i < toks.length; c++, i++) if (c <= hi && isHex(toks[i])) out.map.set(c, text(toks[i]));
          i++;
        } else if (isHex(toks[i])) {
          const base = text(toks[i]);
          const last = base.charCodeAt(base.length - 1);
          for (let c = lo; c <= hi; c++) out.map.set(c, base.slice(0, -1) + String.fromCharCode(last + c - lo));
          i++;
        }
      }
      i--;
    } else if (t === 'begincidrange') {
      for (i++; isHex(toks[i]) && isHex(toks[i + 1]); i += 3) out.ranges.push({ lo: parseInt(hex(toks[i]), 16), hi: parseInt(hex(toks[i + 1]), 16), to: Number(toks[i + 2]) || 0 });
      i--;
    } else if (t === 'begincidchar') {
      for (i++; isHex(toks[i]); i += 2) { const c = parseInt(hex(toks[i]), 16); out.ranges.push({ lo: c, hi: c, to: Number(toks[i + 1]) || 0 }); }
      i--;
    }
  }
  return out;
}

// ---------------------------------------------------------------- the font

const STD: Record<string, FontNames> = {
  Helvetica: FontNames.Helvetica, 'Helvetica-Bold': FontNames.HelveticaBold, 'Helvetica-Oblique': FontNames.HelveticaOblique, 'Helvetica-BoldOblique': FontNames.HelveticaBoldOblique,
  'Times-Roman': FontNames.TimesRoman, 'Times-Bold': FontNames.TimesRomanBold, 'Times-Italic': FontNames.TimesRomanItalic, 'Times-BoldItalic': FontNames.TimesRomanBoldItalic,
  Courier: FontNames.Courier, 'Courier-Bold': FontNames.CourierBold, 'Courier-Oblique': FontNames.CourierOblique, 'Courier-BoldOblique': FontNames.CourierBoldOblique,
  Symbol: FontNames.Symbol, ZapfDingbats: FontNames.ZapfDingbats,
};

/** The standard font closest to a font's name and style. */
export function standardName(style: { mono: boolean; serif: boolean; bold: boolean; italic: boolean }): string {
  if (style.mono) return 'Courier' + (style.bold || style.italic ? '-' : '') + (style.bold ? 'Bold' : '') + (style.italic ? 'Oblique' : '');
  if (style.serif) return 'Times-' + (style.bold && style.italic ? 'BoldItalic' : style.bold ? 'Bold' : style.italic ? 'Italic' : 'Roman');
  return 'Helvetica' + (style.bold || style.italic ? '-' : '') + (style.bold ? 'Bold' : '') + (style.italic ? 'Oblique' : '');
}

const stdCache = new Map<string, StdFont>();
const std = (name: string) => {
  let f = stdCache.get(name);
  if (!f) stdCache.set(name, (f = StdFont.load(STD[name])));
  return f;
};

/** A character's code and width (1/1000 of the size) in a standard font, or null when it hasn't got it. */
export function standardChar(name: string, ch: string): { code: number; width: number } | null {
  const cp = ch.codePointAt(0)!;
  if (!Encodings.WinAnsi.canEncodeUnicodeCodePoint(cp)) return null;
  const e = Encodings.WinAnsi.encodeUnicodeCodePoint(cp);
  return { code: e.code, width: std(name).getWidthOfGlyph(e.name) || 250 };
}

export class PdfFont {
  readonly name: string;
  /** Why text in this font can't be changed, or ''. */
  problem = '';
  /** Only some of the font's letters are in the file (or it can't be told). */
  readonly partial: boolean;
  readonly mono: boolean;
  readonly serif: boolean;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly type3: boolean;
  private composite: boolean;
  private widths = new Map<number, number>();
  private defaultWidth = 0;
  private uni = new Map<number, string>();
  private cmap: CMap | null = null;
  private byText: Map<string, number> | null = null;
  private byTextFor = -1;

  constructor(readonly dict: PDFDict, readonly key: string) {
    const sub = dict.lookup(N('Subtype'));
    const subtype = sub instanceof PDFName ? sub.decodeText() : '';
    const base = dict.lookup(N('BaseFont'));
    const full = base instanceof PDFName ? base.decodeText() : '';
    this.name = full.replace(/^[A-Z]{6}\+/, '');
    this.composite = subtype === 'Type0';
    this.type3 = subtype === 'Type3';
    let desc = look(dict, 'FontDescriptor');
    if (this.composite) {
      const kids = dict.lookup(N('DescendantFonts'));
      const cid = kids instanceof PDFArray ? kids.lookup(0) : null;
      if (cid instanceof PDFDict) {
        desc = look(cid, 'FontDescriptor');
        this.readCidWidths(cid);
      } else this.problem = 'font';
    }
    const flags = num(desc?.lookup(N('Flags'))) ?? 0;
    const file = desc?.lookup(N('FontFile')) ?? desc?.lookup(N('FontFile2')) ?? desc?.lookup(N('FontFile3'));
    const n = this.name.toLowerCase();
    this.mono = !!(flags & 1) || /courier|mono|consol|typewriter|cmtt/.test(n);
    this.serif = !!(flags & 2) || /times|serif(?!.*sans)|roman|cmr|cmb|cmti|georgia|garamond|book|minion|palat|cambria|caladea|nimbusrom|century|sfrm|lmroman|constantia|tinos|charter|baskerville|bodoni|caslon|didot|utopia|stix|libertin|merriweather|playfair|crimson|charis|gelasio|antiqua/.test(n);
    this.bold = !!(flags & 0x40000) || /bold|black|heavy|semib|cmb|demi/.test(n) || (num(desc?.lookup(N('StemV'))) ?? 0) > 140;
    this.italic = !!(flags & 64) || /ital|obli|cmti|slant/.test(n);
    // A font kept in the file may lack letters the document never uses, even without a subset name.
    this.partial = this.type3 || !!file;

    const tu = decode(dict.lookup(N('ToUnicode')));
    if (tu) {
      const m = parseCMap(latin(tu));
      for (const [c, t] of m.map) if (t && !/[\ufffd\u0000]/.test(t)) this.uni.set(c, t);
      if (this.composite && !this.cmap) this.cmap = { spaces: m.spaces, map: new Map(), ranges: [] };
    }
    if (this.composite) {
      this.readCidEncoding();
      // The same space again: glyph 3 of a TrueType font, often left out of the letter list.
      if (!this.problem && !this.cmap?.ranges.length && this.uni.size && !this.uni.has(3) && desc?.has(N('FontFile2')) && ![...this.uni.values()].includes(' ') && this.blankWidth(3)) this.uni.set(3, ' ');
    }
    else this.readSimple(desc, file, flags, full);
    if (!this.problem && !this.uni.size) this.problem = 'letters';
  }

  private blankWidth(code: number) {
    const w = this.widths.get(code) ?? 0;
    return w > 120 && w < 700;
  }

  private readSimple(desc: PDFDict | null, file: unknown, flags: number, full: string) {
    const { dict } = this;
    const first = num(dict.lookup(N('FirstChar'))) ?? 0;
    const w = dict.lookup(N('Widths'));
    let k = 1;
    if (this.type3) {
      const m = dict.lookup(N('FontMatrix'));
      if (m instanceof PDFArray) k = (num(m.lookup(0)) ?? 0.001) * 1000;
    }
    if (w instanceof PDFArray) for (let i = 0; i < w.size(); i++) this.widths.set(first + i, (num(w.lookup(i)) ?? 0) * k);
    this.defaultWidth = num(desc?.lookup(N('MissingWidth'))) ?? 0;

    // Which letter each code is: ToUnicode wins, then /Encoding with its /Differences, then the font's own.
    const enc = dict.lookup(N('Encoding'));
    const baseName = enc instanceof PDFName ? enc.decodeText() : enc instanceof PDFDict && enc.lookup(N('BaseEncoding')) instanceof PDFName ? (enc.lookup(N('BaseEncoding')) as PDFName).decodeText() : '';
    const names: (string | undefined)[] = [];
    let start = baseName === 'WinAnsiEncoding' ? WIN : baseName === 'MacRomanEncoding' ? MAC : STANDARD;
    const symbolic = !!(flags & 4) && !(flags & 32);
    if (!baseName && file instanceof PDFStream) {
      // A Type 1 font lists its own encoding in plain text.
      const bytes = desc?.lookup(N('FontFile')) ? decode(file) : null;
      const head = bytes ? latin(bytes.subarray(0, 20000)).split('eexec')[0] : '';
      let own = 0;
      for (const m of head.matchAll(/dup\s+(\d+)\s*\/(\S+)\s+put/g)) { names[Number(m[1])] = m[2]; own++; }
      if (own) start = Array(256).fill('');
      else if (symbolic && !head.includes('StandardEncoding') && this.uni.size) start = Array(256).fill('');
    }
    if (enc instanceof PDFDict) {
      const d = enc.lookup(N('Differences'));
      let c = 0;
      if (d instanceof PDFArray) for (let i = 0; i < d.size(); i++) {
        const v = d.lookup(i);
        if (v instanceof PDFNumber) c = v.asNumber();
        else if (v instanceof PDFName) names[c++] = v.decodeText();
      }
    }
    const stdName = !file && STD[full] ? full : '';
    if (stdName === 'Symbol' || stdName === 'ZapfDingbats') {
      const e = stdName === 'Symbol' ? Encodings.Symbol : Encodings.ZapfDingbats;
      start = Array(256).fill('');
      for (const cp of e.supportedCodePoints) start[e.encodeUnicodeCodePoint(cp).code] = String.fromCodePoint(cp);
    }
    for (let c = 0; c < 256; c++) {
      let t = names[c] !== undefined ? nameToText(names[c]!) : start[c];
      // TeX's picture fonts call their letters by number ("a65"): the plain ASCII ones are what they say.
      if (!t && names[c] && c > 32 && c < 127 && /^[A-Za-z]{1,2}(\d{1,3})$/.exec(names[c]!)?.[1] === String(c)) t = String.fromCharCode(c);
      // Word's fonts name their space by its number in the font, always 3.
      if (!t && /^(?:g|gid|glyph|cid)0*3$/i.test(names[c] ?? '') && this.blankWidth(c)) t = ' ';
      if (t && !this.uni.has(c)) this.uni.set(c, t);
    }
    // The 14 standard fonts may leave their widths out.
    if (!this.widths.size && !this.type3) {
      const f = stdName || standardName(this);
      if (!stdName && file) this.problem = 'font';
      else for (const [c, t] of this.uni) {
        const cp = t.codePointAt(0)!;
        const e = [Encodings.WinAnsi, Encodings.Symbol, Encodings.ZapfDingbats].find(x => x.canEncodeUnicodeCodePoint(cp));
        const wd = e ? std(f).getWidthOfGlyph(names[c] ?? e.encodeUnicodeCodePoint(cp).name) : undefined;
        if (wd !== undefined) this.widths.set(c, wd as number);
      }
    }
  }

  private readCidEncoding() {
    const enc = this.dict.lookup(N('Encoding'));
    if (enc instanceof PDFName) {
      const n = enc.decodeText();
      if (n === 'Identity-H') this.cmap = null;
      else this.problem = /-V$/.test(n) ? 'vertical' : 'font';
      return;
    }
    const src = decode(enc);
    if (!src) { this.problem = 'font'; return; }
    const text = latin(src);
    if (/\/WMode\s+1/.test(text)) { this.problem = 'vertical'; return; }
    if (/\busecmap\b/.test(text)) { this.problem = 'font'; return; }
    this.cmap = parseCMap(text);
  }

  private readCidWidths(cid: PDFDict) {
    this.defaultWidth = num(cid.lookup(N('DW'))) ?? 1000;
    const w = cid.lookup(N('W'));
    if (!(w instanceof PDFArray)) return;
    for (let i = 0; i < w.size(); ) {
      const a = num(w.lookup(i)) ?? 0, b = w.lookup(i + 1);
      if (b instanceof PDFArray) {
        for (let k = 0; k < b.size(); k++) this.widths.set(a + k, num(b.lookup(k)) ?? 0);
        i += 2;
      } else {
        const hi = Math.min(num(b) ?? a, a + 65535), v = num(w.lookup(i + 2)) ?? 0;
        for (let c = a; c <= hi; c++) this.widths.set(c, v);
        i += 3;
      }
    }
  }

  /** Splits a string into this font's codes. */
  codes(s: Uint8Array): Code[] {
    const out: Code[] = [];
    if (!this.composite) {
      for (const b of s) out.push({ code: b, bytes: [b] });
      return out;
    }
    const spaces = this.cmap?.ranges.length ? this.cmap.spaces : [];
    for (let i = 0; i < s.length; ) {
      let len = 2, code = 0;
      if (spaces.length) {
        len = 0;
        for (let l = 1; l <= 4 && !len && i + l <= s.length; l++) {
          code = code * 256 + s[i + l - 1];
          if (spaces.some(r => r.len === l && code >= r.lo && code <= r.hi)) len = l;
        }
        len ||= Math.min(...spaces.map(r => r.len));
      }
      code = 0;
      for (let k = 0; k < len; k++) code = code * 256 + (s[i + k] ?? 0);
      out.push({ code, bytes: Array.from(s.subarray(i, i + len)) });
      i += len;
    }
    return out;
  }

  /** Width of a code, in 1/1000 of the font size. */
  width(code: number): number {
    if (this.composite && this.cmap?.ranges.length) {
      const r = this.cmap.ranges.find(x => code >= x.lo && code <= x.hi);
      code = r ? r.to + code - r.lo : 0;
    }
    return this.widths.get(code) ?? this.defaultWidth;
  }

  /** The letters a code stands for, or '' when the file doesn't say. */
  text(code: number): string {
    return this.uni.get(code) ?? '';
  }

  /** The bytes for a code: one for simple fonts, as many as its code space says otherwise. */
  bytesOf(code: number): number[] {
    if (!this.composite) return [code];
    const len = this.cmap?.ranges.length ? (this.cmap.spaces.find(r => code >= r.lo && code <= r.hi)?.len ?? 2) : 2;
    return Array.from({ length: len }, (_, i) => (code >> (8 * (len - 1 - i))) & 255);
  }

  /** A single-byte code 32 gets the word spacing (Tw), whatever letter it is. */
  isSpaceCode(c: Code) {
    return c.bytes.length === 1 && c.bytes[0] === 32;
  }

  /**
   * Codes for a text, longest pieces first (so "fi" can use its joined letter). `seen` holds the codes
   * this font is known to have. Returns the characters it can't write as `missing`.
   */
  encode(text: string, seen: Set<number>): { codes: Code[]; missing: string[] } {
    if (!this.byText || this.byTextFor !== seen.size) {
      this.byText = new Map();
      this.byTextFor = seen.size;
      for (const [c, t] of [...this.uni].sort((a, b) => a[0] - b[0])) if (!this.byText.has(t) || seen.has(c)) this.byText.set(t, c);
    }
    const ok = (t: string): number | null => {
      for (const x of [t, ALIKE.get(t)]) {
        const c = x === undefined ? undefined : this.byText!.get(x);
        if (c !== undefined && (seen.has(c) || (!this.partial && (this.width(c) > 0)))) return c;
      }
      return null;
    };
    const codes: Code[] = [], missing: string[] = [];
    const chars = [...text];
    for (let i = 0; i < chars.length; ) {
      let hit = false;
      for (let l = Math.min(3, chars.length - i); l > 0; l--) {
        const c = ok(chars.slice(i, i + l).join(''));
        if (c === null) continue;
        codes.push({ code: c, bytes: this.bytesOf(c) });
        i += l;
        hit = true;
        break;
      }
      if (!hit) missing.push(chars[i++]);
    }
    return { codes, missing };
  }
}

/** Characters people type for ones the file may have under another number. */
const ALIKE = new Map<string, string>([["'", '’'], ['’', "'"], ['"', '”'], ['-', '\u00ad'], [' ', '\u00a0'], ['\u00a0', ' '], ['µ', 'μ'], ['μ', 'µ'], ['Ω', 'Ω'], ['Δ', '∆'], ['∆', 'Δ'], ['−', '-'], ['‐', '-'], ['-', '‐']]);

const num = (v: unknown): number | undefined => (v instanceof PDFNumber ? v.asNumber() : undefined);
function look(d: PDFDict, k: string): PDFDict | null {
  const v = d.lookup(N(k));
  return v instanceof PDFDict ? v : null;
}

/** Font objects by reference, so each is read once per document. */
export class FontCache {
  private map = new Map<string, PdfFont>();
  constructor(readonly context: PDFContext) {}
  get(res: PDFDict | null, name: string): PdfFont | null {
    const fonts = res && look(res, 'Font');
    const raw = fonts?.get(N(name));
    const d = fonts?.lookup(N(name));
    if (!(d instanceof PDFDict)) return null;
    const key = raw instanceof PDFRef ? raw.toString() : 'inline:' + name + ':' + d.toString().slice(0, 200);
    let f = this.map.get(key);
    if (!f) this.map.set(key, (f = new PdfFont(d, key)));
    return f;
  }
}
