// Notes mode: the formatting toolbar's commands (a small take on Obsidian's Editing Toolbar plugin).
// Everything is written as Markdown Obsidian understands: # headings, **bold**, *italic*, ~~strike~~,
// ==highlight==, lists, > quotes, `code`, and for colour and size the inline HTML Obsidian shows:
// <span style="color:…">, <span style="font-size:…">, <mark style="background:…">.
import { EditorSelection, type ChangeSpec, type EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

/** CSS properties a note may set on <span>/<mark>, and the values allowed (no url(), no expressions). */
const SAFE_PROPS = new Set(['color', 'background', 'background-color', 'font-size', 'font-weight', 'font-style', 'text-decoration']);
const SAFE_VALUE = /^[#a-z0-9(),.%\s-]{1,60}$/i;

/** Keeps only safe colour/size declarations from a style attribute. */
export function cleanStyle(style: string): string {
  const out: string[] = [];
  for (const decl of style.split(';')) {
    const i = decl.indexOf(':');
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase(), value = decl.slice(i + 1).trim();
    if (!SAFE_PROPS.has(prop) || !SAFE_VALUE.test(value) || /url|expression|\\/i.test(value)) continue;
    out.push(`${prop}: ${value}`);
  }
  return out.join('; ');
}

/** `<span style="…">`, `<mark style="…">`, `<mark>`, `<u>` and their closing tags: the inline HTML notes may use. */
export const INLINE_TAG = /^<(?:(span|mark)(?:\s+style\s*=\s*"([^"<>]*)")?|(u|sub|sup))\s*>|^<\/(span|mark|u|sub|sup)\s*>/i;

/** The safe HTML for one allowed tag, or null. */
export function safeTag(src: string): { html: string; length: number } | null {
  const m = INLINE_TAG.exec(src);
  if (!m) return null;
  if (m[4]) return { html: `</${m[4].toLowerCase()}>`, length: m[0].length };
  if (m[3]) return { html: `<${m[3].toLowerCase()}>`, length: m[0].length };
  const tag = m[1].toLowerCase(), style = m[2] !== undefined ? cleanStyle(m[2]) : '';
  return { html: style ? `<${tag} style="${style.replace(/"/g, '')}">` : `<${tag}>`, length: m[0].length };
}

export interface TagPair { tag: string; style: string; from: number; open: number; close: number; to: number }

/** Matched pairs of these tags in a text, also one inside another, each within one line. `open` and `close` are where the words start and end. */
export function tagPairs(text: string): TagPair[] {
  const out: TagPair[] = [];
  let stack: TagPair[] = [];
  for (const m of text.matchAll(/<(span|mark)(?:\s+style\s*=\s*"([^"<>\n]*)")?\s*>|<(u|sub|sup)\s*>|<\/(span|mark|u|sub|sup)\s*>|\n/gi)) {
    const at = m.index!, end = at + m[0].length;
    if (m[0] === '\n') stack = [];
    else if (m[4]) {
      const i = stack.findLastIndex(p => p.tag === m[4].toLowerCase());
      if (i < 0) continue;
      out.push({ ...stack[i], close: at, to: end });
      stack.length = i;
    } else stack.push({ tag: (m[1] ?? m[3]).toLowerCase(), style: m[2] ? cleanStyle(m[2]) : '', from: at, open: end, close: 0, to: 0 });
  }
  return out;
}

/** Toolbar choices. Colours read well on white and dark pages; the highlighter ones are Obsidian-like. */
export const TEXT_COLORS: [string, string][] = [
  ['Red', '#e03131'], ['Orange', '#e8590c'], ['Yellow', '#e6a700'], ['Green', '#2f9e44'],
  ['Blue', '#1c7ed6'], ['Purple', '#7048e8'], ['Pink', '#d6336c'], ['Grey', '#868e96'],
];
export const HIGHLIGHTS: [string, string][] = [
  ['Yellow', '#fff3a3'], ['Green', '#c3fae8'], ['Blue', '#d0ebff'], ['Pink', '#ffdeeb'], ['Purple', '#e5dbff'], ['Orange', '#ffe8cc'],
];
export const SIZES: [string, string | null][] = [['Small', '0.85em'], ['Normal', null], ['Large', '1.3em'], ['Huge', '1.7em']];

/** Whether text ends (or starts) with a mark. The * of italic isn't the half of a bold **. */
function marked(text: string, mark: string, atEnd: boolean): boolean {
  if (!(atEnd ? text.endsWith(mark) : text.startsWith(mark))) return false;
  if (mark !== '*') return true;
  return (atEnd ? /\**$/ : /^\**/).exec(text)![0].length % 2 === 1;
}

/**
 * A selection over several lines, as the words of each line: Markdown marks and colours don't reach over
 * a line end. List marks, # and > at the start of a line stay outside. Null for a selection in one line.
 */
function wordsPerLine(state: EditorState, r: { from: number; to: number }): { from: number; to: number }[] | null {
  const first = state.doc.lineAt(r.from).number, last = state.doc.lineAt(r.to).number;
  if (first === last) return null;
  const out: { from: number; to: number }[] = [];
  for (let n = first; n <= last; n++) {
    const l = state.doc.line(n);
    const mark = /^\s*(?:(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> |#{1,6} )\s*)*/.exec(l.text)![0].length;
    let from = Math.max(r.from, l.from + mark), to = Math.min(r.to, l.to);
    while (from < to && /\s/.test(state.sliceDoc(from, from + 1))) from++;
    while (to > from && /\s/.test(state.sliceDoc(to - 1, to))) to--;
    if (to > from) out.push({ from, to });
  }
  return out;
}

const PAIRS: Record<string, RegExp> = { '**': /\*\*(?!\s)(.+?)(?<!\s)\*\*/g, '*': /\*(?![\s*])([^*]*?)(?<!\s)\*/g, '~~': /~~(?!\s)(.+?)(?<!\s)~~/g, '==': /==(?!\s)(.+?)(?<!\s)==/g, '`': /`([^`]+)`/g };

/** The words between a pair of marks around a place in a line (`from` and `to` include the marks), or null. */
export function markedAt(line: string, col: number, mark: string): { from: number; to: number } | null {
  // The stars of bold aren't italic: they are left out of the search for single ones.
  if (mark === '*') for (const m of line.matchAll(PAIRS['**'])) line = line.slice(0, m.index) + '\0\0' + line.slice(m.index! + 2, m.index! + m[0].length - 2) + '\0\0' + line.slice(m.index! + m[0].length);
  for (const m of line.matchAll(PAIRS[mark] ?? /$^/g)) if (col >= m.index! && col <= m.index! + m[0].length) return { from: m.index!, to: m.index! + m[0].length };
  return null;
}

const isWord = (c: string) => /[\p{L}\p{M}\p{N}]/u.test(c);

/**
 * Bold, italic… without a selection, as in Word: in marked words it takes the marks off; in the middle of
 * a word it marks the word. Null when there is neither, and marks to type between are put in.
 */
function wrapHere(state: EditorState, head: number, mark: string) {
  const line = state.doc.lineAt(head), col = head - line.from, n = mark.length;
  const span = markedAt(line.text, col, mark);
  if (span) {
    if (col <= span.from || col >= span.to) return null;
    const a = line.from + span.from, b = line.from + span.to;
    return { changes: [{ from: a, to: a + n }, { from: b - n, to: b }], range: EditorSelection.cursor(Math.max(a, Math.min(head - n, b - 2 * n))) };
  }
  let i = col, j = col;
  while (i > 0 && isWord(line.text[i - 1])) i--;
  while (j < line.text.length && isWord(line.text[j])) j++;
  if (i === col || j === col) return null;
  return { changes: [{ from: line.from + i, insert: mark }, { from: line.from + j, insert: mark }], range: EditorSelection.cursor(head + n) };
}

/** Part of marked words is selected: only that part loses the marks. */
function unwrapPart(state: EditorState, r: { from: number; to: number }, mark: string) {
  const line = state.doc.lineAt(r.from), n = mark.length;
  const span = markedAt(line.text, r.from - line.from, mark);
  if (!span) return null;
  const a = line.from + span.from + n, b = line.from + span.to - n;
  if (r.from < a || r.to > b || (r.from === a && r.to === b)) return null;
  // The marks stand right at the words, never at a space.
  const keep = (s: string) => (s.trim() ? /^\s*/.exec(s)![0] + mark + s.trim() + mark + /\s*$/.exec(s)![0] : s);
  const left = keep(state.sliceDoc(a, r.from)), mid = state.sliceDoc(r.from, r.to), right = keep(state.sliceDoc(r.to, b));
  return { changes: { from: a - n, to: b + n, insert: left + mid + right }, range: EditorSelection.range(a - n + left.length, a - n + left.length + mid.length) };
}

/** Wraps each selection in `before`/`after`, or unwraps it when it already is wrapped. */
export function wrap(view: EditorView, before: string, after = before) {
  const { state } = view;
  view.dispatch(state.changeByRange(r => {
    const parts = wordsPerLine(state, r);
    if (parts) {
      const wrapped = (p: { from: number; to: number }) => p.to - p.from >= before.length + after.length && marked(state.sliceDoc(p.from, p.to), before, false) && marked(state.sliceDoc(p.from, p.to), after, true);
      const off = parts.every(wrapped), size = before.length + after.length;
      const todo = off ? parts : parts.filter(p => !wrapped(p));
      return {
        changes: todo.flatMap((p): { from: number; to?: number; insert?: string }[] => (off ? [{ from: p.from, to: p.from + before.length }, { from: p.to - after.length, to: p.to }] : [{ from: p.from, insert: before }, { from: p.to, insert: after }])),
        range: EditorSelection.range(r.from, r.to + (off ? -size : size) * todo.length),
      };
    }
    const left = state.sliceDoc(Math.max(0, r.from - before.length - 2), r.from), right = state.sliceDoc(r.to, r.to + after.length + 2);
    const outside = marked(left, before, true) && marked(right, after, false);
    // Typing at the end of a bold part, Ctrl+B again: go on after it in normal text.
    if (r.empty && !outside && marked(right, after, false) && state.sliceDoc(state.doc.lineAt(r.from).from, r.from).includes(before)) return { range: EditorSelection.cursor(r.to + after.length) };
    if (outside) {
      return {
        changes: [{ from: r.from - before.length, to: r.from }, { from: r.to, to: r.to + after.length }],
        range: EditorSelection.range(r.from - before.length, r.to - before.length),
      };
    }
    if (!outside && before === after) {
      const here = r.empty ? wrapHere(state, r.head, before) : unwrapPart(state, r, before);
      if (here) return here;
    }
    const text = state.sliceDoc(r.from, r.to);
    if (marked(text, before, false) && marked(text, after, true) && text.length >= before.length + after.length) {
      return { changes: { from: r.from, to: r.to, insert: text.slice(before.length, text.length - after.length) }, range: EditorSelection.range(r.from, r.to - before.length - after.length) };
    }
    return { changes: { from: r.from, to: r.to, insert: before + text + after }, range: EditorSelection.range(r.from + before.length, r.to + before.length) };
  }));
  view.focus();
}

/** Selected lines, each once. */
function lines(view: EditorView) {
  const out = new Map<number, { from: number; text: string }>();
  for (const r of view.state.selection.ranges) {
    for (let n = view.state.doc.lineAt(r.from).number; n <= view.state.doc.lineAt(r.to).number; n++) {
      const l = view.state.doc.line(n);
      out.set(n, { from: l.from, text: l.text });
    }
  }
  return [...out.values()];
}

/** Changes at the start of lines. A cursor there stays in front of the text, behind the new mark. */
function dispatchBefore(view: EditorView, changes: ChangeSpec[]) {
  const set = view.state.changes(changes);
  view.dispatch({ changes: set, selection: view.state.selection.map(set, 1) });
  view.focus();
}

/** Sets the selected lines' heading level (0 = normal text). */
export function setHeading(view: EditorView, level: number) {
  const changes: ChangeSpec[] = [];
  for (const l of lines(view)) {
    const m = /^(#{1,6})\s+/.exec(l.text);
    const cur = m ? m[0].length : 0;
    changes.push({ from: l.from, to: l.from + cur, insert: level ? '#'.repeat(level) + ' ' : '' });
  }
  dispatchBefore(view, changes);
}

const LIST = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )/;

/** Turns the selected lines into a list (or quote), or back into text when they already are one. */
export function setLinePrefix(view: EditorView, kind: 'bullet' | 'number' | 'task' | 'quote') {
  const ls = lines(view).filter(l => l.text.trim() || lines(view).length === 1);
  const want = (i: number) => (kind === 'bullet' ? '- ' : kind === 'number' ? `${i + 1}. ` : kind === 'task' ? '- [ ] ' : '> ');
  const is = (t: string) => kind === 'bullet' ? /^\s*[-*+] (?!\[[ xX]\] )/.test(t) : kind === 'number' ? /^\s*\d+[.)] /.test(t) : kind === 'task' ? /^\s*[-*+] \[[ xX]\] /.test(t) : /^\s*> /.test(t);
  const all = ls.every(l => is(l.text));
  const changes: ChangeSpec[] = ls.map((l, i) => {
    const m = LIST.exec(l.text);
    const indent = m ? m[1].length : (/^\s*/.exec(l.text)?.[0].length ?? 0);
    const end = m ? m[0].length : indent;
    return { from: l.from + indent, to: l.from + end, insert: all ? '' : want(i) };
  });
  dispatchBefore(view, changes);
}

/** Wraps the selection in inline HTML (colour, size, coloured highlight), replacing the same kind of wrapper. */
export function wrapStyle(view: EditorView, tag: 'span' | 'mark', prop: 'color' | 'font-size' | 'background', value: string | null) {
  const { state } = view;
  const open = (v: string) => `<${tag} style="${prop}: ${v}">`;
  const close = `</${tag}>`;
  const same = new RegExp(`^<${tag} style="${prop}:\\s*[^"]*">([\\s\\S]*)</${tag}>$`);
  view.dispatch(state.changeByRange(r => {
    const parts = wordsPerLine(state, r);
    if (parts) {
      const changes = parts.map(p => {
        const text = state.sliceDoc(p.from, p.to), inner = same.exec(text)?.[1] ?? text;
        return { from: p.from, to: p.to, insert: value ? open(value) + inner + close : inner };
      });
      return { changes, range: EditorSelection.range(r.from, r.to + changes.reduce((s, c) => s + c.insert.length - (c.to - c.from), 0)) };
    }
    let from = r.from, to = r.to;
    // A selection just inside an existing wrapper of this kind: take the wrapper too.
    const before = state.sliceDoc(Math.max(0, from - 60), from), after = state.sliceDoc(to, to + close.length);
    const m = new RegExp(`<${tag} style="${prop}:\\s*[^"]*">$`).exec(before);
    if (m && after === close) {
      from -= m[0].length;
      to += close.length;
    }
    let inner = state.sliceDoc(from, to);
    const w = same.exec(inner);
    if (w) inner = w[1];
    const insert = value ? open(value) + inner + close : inner;
    const start = from + (value ? open(value).length : 0);
    return { changes: { from, to, insert }, range: EditorSelection.range(start, start + inner.length) };
  }));
  view.focus();
}

/** What the toolbar's buttons would turn off here: the marks around the cursor and the kind of line. */
export function formatAt(state: EditorState): Set<string> {
  const r = state.selection.main, line = state.doc.lineAt(r.from), col = r.from - line.from, on = new Set<string>();
  // At the start of a selection its own first letter counts, not the space before it.
  const at = r.empty ? col : Math.min(col + 1, line.length);
  for (const [name, mark] of [['bold', '**'], ['italic', '*'], ['strike', '~~'], ['highlight', '=='], ['code', '`']]) {
    const s = markedAt(line.text, at, mark);
    if (s && at > s.from && at < s.to) on.add(name);
  }
  const t = line.text;
  for (const m of t.matchAll(/<u>(.*?)<\/u>/gi)) if (at > m.index! && at < m.index! + m[0].length) on.add('underline');
  if (/^#{1,6}\s/.test(t)) on.add('heading');
  if (/^\s*[-*+] \[[ xX]\] /.test(t)) on.add('task');
  else if (/^\s*[-*+] /.test(t)) on.add('bullet');
  else if (/^\s*\d+[.)] /.test(t)) on.add('number');
  else if (/^\s*> /.test(t)) on.add('quote');
  return on;
}

/** Removes Markdown marks and colour/size HTML from the selection. */
export function clearFormatting(view: EditorView) {
  const { state } = view;
  view.dispatch(state.changeByRange(r => {
    // The marks are hidden, so a selection usually ends just inside them: take them along.
    let { from, to } = r;
    for (let more = !r.empty; more;) {
      more = false;
      const left = state.sliceDoc(Math.max(0, from - 90), from), right = state.sliceDoc(to, to + 10);
      const open = /<(span|mark|u|sub|sup)(?:\s+style="[^"]*")?\s*>$/i.exec(left), close = /^<\/(span|mark|u|sub|sup)\s*>/i.exec(right);
      if (open && close && open[1].toLowerCase() === close[1].toLowerCase()) {
        from -= open[0].length;
        to += close[0].length;
        more = true;
        continue;
      }
      const m = ['**', '==', '~~', '__', '*', '`'].find(m => left.endsWith(m) && right.startsWith(m));
      if (m) {
        from -= m.length;
        to += m.length;
        more = true;
      }
    }
    let clean = state.sliceDoc(from, to);
    for (let was = ''; was !== clean;) {
      was = clean;
      clean = clean
        .replace(/<\/?(span|mark|u|sub|sup)(\s+style="[^"]*")?\s*>/gi, '')
        .replace(/(\*\*|__|==|~~)(.+?)\1/g, '$2')
        .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
        .replace(/(^|[^_\w])_([^_\n]+)_/g, '$1$2')
        .replace(/`([^`\n]+)`/g, '$1');
    }
    return { changes: { from, to, insert: clean }, range: EditorSelection.range(from, from + clean.length) };
  }));
  view.focus();
}

/**
 * Puts picture embeds into the note, each on a line of its own, with the cursor on the line after
 * them: the pictures show at once (on the line being edited you would see their text). `at` is where
 * they were dropped; without it they replace the selection. `inline` keeps them in the line (a table cell).
 */
export function insertPictures(view: EditorView, embeds: string[], at?: number, inline = false) {
  const { state } = view, sel = state.selection.main;
  const from = Math.min(at ?? sel.from, state.doc.length);
  let to = at === undefined ? sel.to : from, insert = embeds.join(inline ? ' ' : '\n'), skip = 0;
  if (!inline) {
    const line = state.doc.lineAt(from), end = state.doc.lineAt(to), after = state.sliceDoc(to, end.to);
    // An empty line, or an empty list item or quote, takes the picture as it is.
    if (!/^\s*(?:[-*+>]|\d+[.)])?\s*$/.test(state.sliceDoc(line.from, from))) insert = '\n' + insert;
    to += after.length - after.trimStart().length;
    // An empty line that is there already is used for the cursor.
    if (!after.trim() && end.number < state.doc.lines && !state.doc.line(end.number + 1).text.trim()) skip = 1;
    else insert += '\n';
  }
  view.dispatch({ changes: { from, to, insert }, selection: EditorSelection.cursor(from + insert.length + skip), scrollIntoView: true, userEvent: 'input.paste' });
  view.focus();
}
