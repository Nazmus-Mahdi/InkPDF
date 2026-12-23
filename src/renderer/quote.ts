// Words and marks of a PDF as Markdown for a note. Pure: the links are made by the caller.
import type { Note } from './notes';

export interface PdfPlace {
  page?: number;
  /** Words: first item, letter, last item, letter. */
  spot?: string;
  /** A part of the page in the PDF's own units: left, bottom, right, top (the Obsidian plugin PDF++ writes these). */
  rect?: [number, number, number, number];
  /** Words to find. */
  search?: string;
}

/** The page and place in it a link points at, from what follows its `#`. */
export function placeOf(sub: string): PdfPlace {
  const page = /(?:^|&)page=(\d+)/i.exec(sub), spot = /(?:^|&)selection=(\d+,\d+,\d+,\d+)/i.exec(sub);
  const rect = /(?:^|&)rect=(-?[\d.]+(?:,-?[\d.]+){3})/i.exec(sub)?.[1].split(',').map(Number), search = /(?:^|&)search=([^&]+)/i.exec(sub)?.[1];
  return {
    page: page ? Number(page[1]) : undefined, spot: spot?.[1],
    rect: rect?.every(Number.isFinite) ? [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])] : undefined,
    search: search?.trim(),
  };
}

/** How a link to a PDF page reads: "page 3", without the numbers of the words. */
export function placeName(sub: string): string {
  const { page, search } = placeOf(sub);
  return page ? `page ${page}` : search ? `“${search}”` : sub;
}

/** A quote with where it is from, as a block. */
export function quoteBlock(text: string, link: string): string {
  const lines = text.trim().split(/\n+/).map(l => l.trim()).filter(Boolean);
  if (!lines.length) return link;
  // A line can't start a heading or list inside the quote by accident.
  const safe = lines.map(l => l.replace(/^([#>+*-]|\d+[.)])(?=\s)/, '\\$1'));
  safe[safe.length - 1] += ` (${link})`;
  return safe.map(l => '> ' + l).join('\n>\n');
}

/** One mark as Markdown, or '' for what has no words (pen strokes, shapes, pictures). */
export function markBlock(n: Note, link: string): string {
  if (!n.text) return '';
  switch (n.kind) {
    case 'texthl':
    case 'highlight': return quoteBlock(n.label === 'Strike-through' ? `~~${n.text}~~` : n.text, link);
    case 'comment': return `- **Comment:** ${n.text} (${link})`;
    case 'text': return `- ${n.text} (${link})`;
    case 'equation': return `$$${n.text}$$\n\n(${link})`;
    case 'measure': return `- ${n.label}: ${n.text} (${link})`;
    default: return '';
  }
}

/** All marks, in reading order. Items of a list stay together; everything else is a block of its own. */
export function marksBlock(notes: Note[], link: (n: Note) => string): string {
  let out = '';
  for (const b of notes.map(n => markBlock(n, link(n))).filter(Boolean)) out += (out ? (b.startsWith('- ') && /(^|\n)- [^\n]*$/.test(out) ? '\n' : '\n\n') : '') + b;
  return out;
}
