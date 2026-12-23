// Easy Markdown tables: finding a table around a line, and writing it with its columns lined up.
// Pure functions (no editor), unit-tested in tools/unit.mjs. The keys and the finished look are in
// tableEditor.ts. The text stays an ordinary Markdown table, so Obsidian shows it too.

export type Align = '' | 'left' | 'center' | 'right';

export interface TableBlock {
  /** First and last line (0-based). Line `first + 1` is the |---|---| line. */
  first: number;
  last: number;
  /** Header and body cells, without the |---| line, all rows equally long. */
  rows: string[][];
  align: Align[];
}

/** Cells of one line, with where each starts and ends in it (between the bars). A `\|` is text, not a bar. */
export function cells(line: string): { text: string; from: number; to: number }[] {
  const bars: number[] = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++;
    else if (line[i] === '|') bars.push(i);
  }
  const start = /^\s*\|/.test(line) ? bars.shift()! + 1 : /^\s*/.exec(line)![0].length;
  const out: { text: string; from: number; to: number }[] = [];
  let from = start;
  for (const b of bars) {
    out.push({ text: line.slice(from, b).trim(), from, to: b });
    from = b + 1;
  }
  // Text after the last bar is one more cell; only spaces there are nothing.
  if (line.slice(from).trim() || !out.length) out.push({ text: line.slice(from).trim(), from, to: line.length });
  return out;
}

const DELIM = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
export const isDelimiter = (line: string) => line.includes('-') && line.includes('|') && DELIM.test(line);
const hasBar = (line: string) => /(^|[^\\])\|/.test(line);

/** The table that line `n` is part of, or null. */
export function tableAt(count: number, line: (i: number) => string, n: number): TableBlock | null {
  if (n < 0 || n >= count || !hasBar(line(n))) return null;
  let first = n, last = n;
  while (first > 0 && hasBar(line(first - 1))) first--;
  while (last < count - 1 && hasBar(line(last + 1))) last++;
  // The header is the line above the |---| line; bars above it are not part of the table.
  let d = -1;
  for (let i = first + 1; i <= last; i++) if (isDelimiter(line(i))) { d = i; break; }
  if (d < 0 || n < d - 1) return null;
  first = d - 1;
  const align = cells(line(d)).map(({ text: t }): Align => (/^:-*:$/.test(t) ? 'center' : t.endsWith(':') ? 'right' : t.startsWith(':') ? 'left' : ''));
  const rows: string[][] = [];
  for (let i = first; i <= last; i++) if (i !== d) rows.push(cells(line(i)).map(c => c.text));
  const cols = Math.max(align.length, ...rows.map(r => r.length));
  for (const r of rows) while (r.length < cols) r.push('');
  while (align.length < cols) align.push('');
  return { first, last, rows, align };
}

/** How many columns of a fixed-width font a text takes: accents and vowel signs none, wide letters two. */
export function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    if (/\p{M}|\u200b|\u200c|\u200d/u.test(ch)) continue;
    const c = ch.codePointAt(0)!;
    w += (c >= 0x1100 && c <= 0x115f) || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xfe30 && c <= 0xfe6f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0x1f300 && c <= 0x1faff) ? 2 : 1;
  }
  return w;
}

/** The table's lines with every column lined up. */
export function formatTable(rows: string[][], align: Align[]): string[] {
  const cols = align.length;
  const width = Array.from({ length: cols }, (_, c) => Math.max(3, ...rows.map(r => textWidth(r[c] ?? ''))));
  const line = (r: string[]) => '|' + width.map((w, c) => {
    const t = r[c] ?? '', gap = w - textWidth(t);
    const before = align[c] === 'right' ? gap : align[c] === 'center' ? Math.floor(gap / 2) : 0;
    return ' ' + ' '.repeat(before) + t + ' '.repeat(gap - before) + ' ';
  }).join('|') + '|';
  const rule = '|' + width.map((w, c) => {
    const a = align[c];
    return ' ' + (a === 'left' || a === 'center' ? ':' : '-') + '-'.repeat(w - 2) + (a === 'right' || a === 'center' ? ':' : '-') + ' ';
  }).join('|') + '|';
  return [line(rows[0]), rule, ...rows.slice(1).map(line)];
}

/** Which cell of a line an offset is in, and how far into its text (spaces around the text left out). */
export function cellAt(line: string, offset: number): { col: number; at: number } {
  const cs = cells(line);
  let col = cs.findIndex(c => offset <= c.to);
  if (col < 0) col = cs.length; // after the last bar
  const c = cs[col];
  if (!c) return { col, at: 0 };
  const lead = /^\s*/.exec(line.slice(c.from, c.to))![0].length;
  const inside = offset - c.from - (c.text ? lead : Math.min(lead, 1));
  // One space typed after the text counts, so the next word starts after it.
  return { col, at: Math.max(0, Math.min(inside, c.text.length + (c.text ? 1 : 0))) };
}

/** Offset in a formatted line for a cell and a place in its text. */
export function offsetIn(line: string, col: number, at: number): number {
  const cs = cells(line);
  const c = cs[Math.min(col, cs.length - 1)];
  if (!c) return line.length;
  if (!c.text) return Math.min(c.from + 1, c.to);
  const lead = /^\s*/.exec(line.slice(c.from, c.to))![0].length;
  return Math.min(c.from + lead + Math.min(at, c.text.length + 1), c.to);
}

/** An empty table, ready to fill in. */
export const emptyTable = (cols: number, rows: number) => formatTable(Array.from({ length: rows }, () => Array(cols).fill('')), Array(cols).fill(''));

export type TableEdit = 'rowAbove' | 'rowBelow' | 'colLeft' | 'colRight' | 'deleteRow' | 'deleteCol' | 'left' | 'center' | 'right';

/** Changes a table's rows, columns or alignment. Returns the new table and the cell the cursor goes to; null when nothing is left. */
export function editTable(t: TableBlock, row: number, col: number, what: TableEdit): { rows: string[][]; align: Align[]; row: number; col: number } | null {
  const rows = t.rows.map(r => [...r]), align = [...t.align];
  col = Math.min(col, align.length - 1);
  const blank = () => Array(align.length).fill('') as string[];
  switch (what) {
    // The first row is the header: a row "above" it goes right under it.
    case 'rowAbove': row = Math.max(1, row); rows.splice(row, 0, blank()); break;
    case 'rowBelow': rows.splice(++row, 0, blank()); break;
    case 'colLeft':
    case 'colRight':
      if (what === 'colRight') col++;
      for (const r of rows) r.splice(col, 0, '');
      align.splice(col, 0, '');
      break;
    case 'deleteRow':
      if (rows.length === 1) return null;
      rows.splice(row, 1);
      row = Math.min(row, rows.length - 1);
      break;
    case 'deleteCol':
      if (align.length === 1) return null;
      for (const r of rows) r.splice(col, 1);
      align.splice(col, 1);
      col = Math.min(col, align.length - 1);
      break;
    default: align[col] = what;
  }
  return { rows, align, row, col };
}

/** Every table in a text: [first line, last line]. Tables in ``` code don't count. */
export function findTables(count: number, line: (i: number) => string): [number, number][] {
  const out: [number, number][] = [];
  let fence = '';
  for (let i = 0; i < count; i++) {
    const l = line(i);
    const f = /^\s*(```+|~~~+)/.exec(l);
    if (f) {
      if (!fence) fence = f[1];
      else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = '';
      continue;
    }
    if (fence || i === 0 || !isDelimiter(l) || !hasBar(line(i - 1))) continue;
    if (cells(line(i - 1)).length !== cells(l).length) continue; // Markdown's own rule for a table
    let last = i;
    while (last < count - 1 && hasBar(line(last + 1))) last++;
    out.push([i - 1, last]);
    i = last;
  }
  return out;
}
