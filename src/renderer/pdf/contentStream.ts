// Reading a PDF page's drawing commands ("content stream") without losing anything: every command is
// returned with the place it has in the bytes, so textEdit.ts can replace a few of them and leave the
// rest exactly as it was. Pure byte work, no PDF library.

export type Arg =
  | { t: 'num'; v: number }
  | { t: 'name'; v: string }
  | { t: 'str'; v: Uint8Array }
  | { t: 'arr'; v: Arg[] }
  | { t: 'dict' }
  | { t: 'word'; v: string };

export interface Op {
  op: string;
  args: Arg[];
  /** Bytes of the whole command, its arguments included. */
  start: number;
  end: number;
}

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([...'()<>[]{}/%'].map(c => c.charCodeAt(0)));
const regular = (b: number) => !WS.has(b) && !DELIM.has(b);
const hexVal = (b: number) => (b >= 48 && b <= 57 ? b - 48 : b >= 65 && b <= 70 ? b - 55 : b >= 97 && b <= 102 ? b - 87 : -1);

export class ContentError extends Error {}

/** All commands of a content stream, in order. Throws ContentError when the bytes don't make sense. */
export function parseContent(b: Uint8Array): Op[] {
  const ops: Op[] = [];
  const n = b.length;
  let i = 0;

  const skip = () => {
    while (i < n) {
      if (WS.has(b[i])) i++;
      else if (b[i] === 0x25) while (i < n && b[i] !== 10 && b[i] !== 13) i++;
      else break;
    }
  };

  const literal = (): Uint8Array => {
    const out: number[] = [];
    let depth = 1;
    i++;
    while (i < n) {
      const c = b[i++];
      if (c === 0x5c) {
        const e = b[i++];
        if (e === 0x6e) out.push(10);
        else if (e === 0x72) out.push(13);
        else if (e === 0x74) out.push(9);
        else if (e === 0x62) out.push(8);
        else if (e === 0x66) out.push(12);
        else if (e === 13) { if (b[i] === 10) i++; } // a line break after \ is nothing
        else if (e === 10) {}
        else if (e >= 48 && e <= 55) {
          let v = e - 48;
          for (let k = 0; k < 2 && b[i] >= 48 && b[i] <= 55; k++) v = v * 8 + b[i++] - 48;
          out.push(v & 255);
        } else if (e !== undefined) out.push(e);
      } else if (c === 0x28) { depth++; out.push(c); }
      else if (c === 0x29) {
        if (--depth === 0) return Uint8Array.from(out);
        out.push(c);
      } else if (c === 13) { out.push(10); if (b[i] === 10) i++; }
      else out.push(c);
    }
    throw new ContentError('A text string has no end');
  };

  const hex = (): Uint8Array => {
    const out: number[] = [];
    let hi = -1;
    i++;
    while (i < n && b[i] !== 0x3e) {
      const v = hexVal(b[i++]);
      if (v < 0) continue;
      if (hi < 0) hi = v;
      else { out.push(hi * 16 + v); hi = -1; }
    }
    if (i >= n) throw new ContentError('A text string has no end');
    i++;
    if (hi >= 0) out.push(hi * 16);
    return Uint8Array.from(out);
  };

  const value = (): Arg => {
    skip();
    const c = b[i];
    if (c === undefined) throw new ContentError('The page content ends too early');
    if (c === 0x28) return { t: 'str', v: literal() };
    if (c === 0x3c) {
      if (b[i + 1] !== 0x3c) return { t: 'str', v: hex() };
      i += 2;
      for (;;) {
        skip();
        if (i >= n) throw new ContentError('A dictionary has no end');
        if (b[i] === 0x3e && b[i + 1] === 0x3e) { i += 2; return { t: 'dict' }; }
        value();
      }
    }
    if (c === 0x5b) {
      const v: Arg[] = [];
      i++;
      for (;;) {
        skip();
        if (i >= n) throw new ContentError('A list has no end');
        if (b[i] === 0x5d) { i++; return { t: 'arr', v }; }
        v.push(value());
      }
    }
    if (c === 0x2f) {
      let s = '';
      i++;
      while (i < n && regular(b[i])) {
        if (b[i] === 0x23 && hexVal(b[i + 1]) >= 0 && hexVal(b[i + 2]) >= 0) { s += String.fromCharCode(hexVal(b[i + 1]) * 16 + hexVal(b[i + 2])); i += 3; }
        else s += String.fromCharCode(b[i++]);
      }
      return { t: 'name', v: s };
    }
    if (c === 0x5d || c === 0x29 || c === 0x3e || c === 0x7b || c === 0x7d) { i++; return { t: 'word', v: String.fromCharCode(c) }; }
    let s = '';
    while (i < n && regular(b[i])) s += String.fromCharCode(b[i++]);
    if (/^[+-]*(\d+\.?\d*|\.\d+)(-\d*)*$/.test(s)) {
      // Some writers make numbers like "--3" or "12.-5"; read them as other readers do.
      const v = parseFloat(/\d*\.?\d*/.exec(s.replace(/^[+-]+/, ''))![0]) * (s[0] === '-' ? -1 : 1);
      return { t: 'num', v: Number.isFinite(v) ? v : 0 };
    }
    if (/^[+-]?\.?$/.test(s)) return { t: 'num', v: 0 };
    return { t: 'word', v: s };
  };

  let args: Arg[] = [], start = -1;
  for (;;) {
    skip();
    if (i >= n) break;
    if (start < 0) start = i;
    const v = value();
    if (v.t !== 'word' || v.v === 'true' || v.v === 'false' || v.v === 'null') { args.push(v); continue; }
    if (v.v === 'BI') { skipImage(); }
    ops.push({ op: v.v, args, start, end: i });
    args = [];
    start = -1;
  }
  return ops;

  /** A picture written inside the commands: BI … ID <binary> EI. */
  function skipImage() {
    let len = -1;
    for (;;) {
      skip();
      if (i >= n) throw new ContentError('A picture has no end');
      const k = value();
      if (k.t === 'word' && k.v === 'ID') break;
      if (k.t === 'name' && (k.v === 'L' || k.v === 'Length')) { const v = value(); if (v.t === 'num') len = v.v; }
    }
    i++; // one space after ID
    if (len > 0 && i + len < n) {
      const at = i;
      i += len;
      skip();
      if (b[i] === 0x45 && b[i + 1] === 0x49) { i += 2; return; }
      i = at;
    }
    for (; i < n; i++) {
      if (b[i] !== 0x45 || b[i + 1] !== 0x49 || !WS.has(b[i - 1]) || !(i + 2 >= n || WS.has(b[i + 2]))) continue;
      // Picture bytes can hold " EI " by chance: real commands follow it as plain text.
      let ok = true;
      for (let k = i + 2; k < Math.min(n, i + 14); k++) if (b[k] > 126 || (b[k] < 32 && !WS.has(b[k])) || b[k] === 0) { ok = false; break; }
      if (ok) { i += 2; return; }
    }
    throw new ContentError('A picture has no end');
  }
}

/** Puts new bytes in place of some commands; everything else is copied unchanged. */
export function splice(b: Uint8Array, edits: { start: number; end: number; text: string }[]): Uint8Array {
  const list = [...edits].sort((a, c) => a.start - c.start || a.end - c.end);
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let at = 0, size = 0;
  const add = (p: Uint8Array) => { parts.push(p); size += p.length; };
  for (const e of list) {
    if (e.start < at) throw new ContentError('Overlapping changes');
    add(b.subarray(at, e.start));
    add(enc.encode(e.text));
    at = e.end;
  }
  add(b.subarray(at));
  const out = new Uint8Array(size);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
