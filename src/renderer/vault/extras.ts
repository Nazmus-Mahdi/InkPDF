// Obsidian's additions to Markdown that this app shows too: callouts, footnotes, %%comments%% and embedded notes.
// Pure, unit-tested; the editor and the reading view both use it.

/** Kinds of callouts, with the look each has (styles.css: .callout-<look>) and its icon. As in Obsidian, unknown ones look like a note. */
const LOOKS: Record<string, [look: string, icon: string]> = {
  note: ['blue', 'pen'], info: ['blue', 'info'], todo: ['blue', 'fmtTasks'],
  abstract: ['teal', 'reading'], summary: ['teal', 'reading'], tldr: ['teal', 'reading'],
  tip: ['teal', 'idea'], hint: ['teal', 'idea'], important: ['purple', 'star'],
  success: ['green', 'check'], check: ['green', 'check'], done: ['green', 'check'],
  question: ['amber', 'comment'], help: ['amber', 'comment'], faq: ['amber', 'comment'],
  warning: ['orange', 'flag'], caution: ['orange', 'flag'], attention: ['orange', 'flag'],
  failure: ['red', 'close'], fail: ['red', 'close'], missing: ['red', 'close'], danger: ['red', 'flag'], error: ['red', 'flag'], bug: ['red', 'flag'],
  example: ['purple', 'fmtList'], quote: ['grey', 'quote'], cite: ['grey', 'quote'],
  // The highlights the Obsidian plugin PDF++ puts in notes.
  pdf: ['amber', 'highlighter'],
};

export interface Callout {
  look: string;
  icon: string;
  title: string;
  /** '-' starts folded, '+' open but can be folded, '' can't be folded. */
  fold: '' | '+' | '-';
  /** Length of the marker, from the [ on. */
  length: number;
}

/** Reads `[!warning]- Title` (the first line of a quote, without its >). */
export function calloutOf(line: string): Callout | null {
  const m = /^\[!([\w-]+)(?:\|[^\]]*)?\]([+-]?)[ \t]*/.exec(line);
  if (!m) return null;
  const kind = m[1].toLowerCase(), [look, icon] = LOOKS[kind] ?? LOOKS.note;
  return { look, icon, title: line.slice(m[0].length).trim() || kind[0].toUpperCase() + kind.slice(1).replace(/-/g, ' '), fold: m[2] as '' | '+' | '-', length: m[0].length };
}

/** Where fenced and inline code is: comments and footnotes don't count there. */
function codeIn(text: string): [number, number][] {
  return [...text.matchAll(/^([ \t]*)(```+|~~~+)[^\n]*\n[\s\S]*?(?:^\1\2[^\n]*$|$(?![\s\S]))|`[^`\n]+`/gm)].map(m => [m.index!, m.index! + m[0].length]);
}

/** Where the %%comments%% are: seen while writing, left out of the reading view and of PDFs. */
export function commentsIn(text: string): [number, number][] {
  if (!text.includes('%%')) return [];
  const code = codeIn(text);
  return [...text.matchAll(/%%[\s\S]*?(?:%%|$(?![\s\S]))/g)].map(m => [m.index!, m.index! + m[0].length] as [number, number]).filter(([a]) => !code.some(([x, y]) => a >= x && a < y));
}

export function withoutComments(text: string): string {
  let out = '', at = 0;
  for (const [a, b] of commentsIn(text)) { out += text.slice(at, a); at = b; }
  return out + text.slice(at);
}

/** The text of a footnote: `[^1]: this`. */
export function footnoteText(text: string, id: string): string {
  const m = new RegExp(`^\\[\\^${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]:[ \\t]*([^\\n]*(?:\\n(?:[ \\t]{2,}|\\t)[^\\n]+)*)`, 'm').exec(text);
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

/** The part of a note under a heading, up to the next one of its level. The whole note without a heading; null when it isn't there. */
export function partOf(text: string, heading: string, headings: { level: number; text: string; line: number }[]): string | null {
  if (!heading) return text;
  const i = headings.findIndex(h => h.text.toLowerCase() === heading.toLowerCase());
  if (i < 0) return null;
  const end = headings.slice(i + 1).find(h => h.level <= headings[i].level);
  return text.split('\n').slice(headings[i].line, end?.line).join('\n').trimEnd();
}
