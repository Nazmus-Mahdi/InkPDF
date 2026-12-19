// Copying text out of a PDF gives one line per printed line, with words cut by hyphens at the
// line ends. These turn the selection into running text, and into a quote with its page number.

/** Joins the lines of a selection into running text: line breaks become spaces, and a word
 *  split by a hyphen at the end of a line is joined again ("informa-\ntion" → "information").
 *  An empty line, or a line that ends a sentence and is clearly shorter than the others,
 *  keeps a paragraph break. */
export function cleanText(raw: string): string {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n').map(l => l.replace(/[ \t\u00a0]+/g, ' ').trim());
  const longest = Math.max(1, ...lines.map(l => l.length));
  let out = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) {
      if (out && !out.endsWith('\n\n')) out = out.trimEnd() + '\n\n';
      continue;
    }
    if (!out || out.endsWith('\n\n')) {
      out += line;
    } else if (/[a-zà-ÿ]-$/i.test(out) && /^[a-zà-ÿ]/.test(line)) {
      out = out.slice(0, -1) + line; // hyphen at the line end: one word
    } else if (/[-\u2010\u2013\u2014/]$/.test(out)) {
      out += line; // "well-" + "known", dashes and slashes join without a space
    } else {
      out += ' ' + line;
    }
    const next = lines[i + 1];
    // The first line may be cut by the selection, so only later lines can end a paragraph.
    if (next && i > 0 && /[.!?:)”"]$/.test(line) && line.length < longest * 0.6) out += '\n\n';
  }
  return out.replace(/ {2,}/g, ' ').trim();
}

/** “text” (p. 12), or (pp. 12–13) across pages. Pages are 1-based. */
export function quoteText(raw: string, pages: number[]): string {
  const text = cleanText(raw).replace(/\n\n/g, ' ');
  const ps = [...new Set(pages)].sort((a, b) => a - b);
  const where = !ps.length ? '' : ps.length === 1 ? ` (p. ${ps[0]})` : ` (pp. ${ps[0]}–${ps[ps.length - 1]})`;
  return `“${text}”${where}`;
}
