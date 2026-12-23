// The sentences of a page, with where each one is, for reading aloud. Pure, unit-tested.

export interface Piece { text: string; /** The printed line ends here. */ eol: boolean; /** Letter size: a heading ends where the size changes. */ size?: number }
export interface Sentence { text: string; /** First piece and letter, last piece and the letter after it (pdf/places.ts). */ spot: string }

/** Joins the pieces of a page into running text (a word cut by a hyphen at a line end is whole again) and cuts it into sentences. */
export function sentencesOf(pieces: Piece[]): Sentence[] {
  let text = '';
  const at: [number, number][] = [], cuts: number[] = [];
  const add = (c: string, i: number, o: number) => { if (c !== ' ' || (text && !text.endsWith(' '))) { text += c; at.push([i, o]); } };
  pieces.forEach((p, i) => {
    for (let o = 0; o < p.text.length; o++) add(/\s/.test(p.text[o]) ? ' ' : p.text[o], i, o);
    if (!p.eol) return;
    const after = pieces.slice(i + 1).find(x => x.text.trim()), next = after?.text.trimStart() ?? '';
    if (p.text.trim() && after && p.size && after.size && Math.max(p.size, after.size) / Math.min(p.size, after.size) > 1.12) {
      add(' ', i, p.text.length);
      cuts.push(text.length);
      return;
    }
    if (/\p{L}[-\u00ad]$/u.test(text) && /^\p{Ll}/u.test(next)) { text = text.slice(0, -1); at.pop(); }
    else add(' ', i, p.text.length);
  });
  const out: Sentence[] = [];
  const cutter = new Intl.Segmenter('en', { granularity: 'sentence' });
  const parts = [0, ...cuts].flatMap((from, k) => {
    const list: { segment: string; index: number }[] = [];
    for (const s of cutter.segment(text.slice(from, cuts[k] ?? text.length))) {
      const last = list.at(-1);
      // “A. Rahman” and “1. Results” are not two sentences.
      if (last && /(?:^|[\s(])\p{Lu}\.\s*$|^\s*\d+(?:\.\d+)*\.\s*$/u.test(last.segment)) last.segment += s.segment;
      else list.push({ segment: s.segment, index: from + s.index });
    }
    return list;
  });
  for (const s of parts) {
    const lead = s.segment.length - s.segment.trimStart().length, words = s.segment.trim();
    if (!/[\p{L}\p{N}]/u.test(words)) continue;
    const a = at[s.index + lead], b = at[s.index + lead + words.length - 1];
    out.push({ text: words, spot: [a[0], a[1], b[0], b[1] + 1].join() });
  }
  return out;
}
