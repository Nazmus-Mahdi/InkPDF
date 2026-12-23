// Notes mode: the formatting toolbar's commands (a small take on Obsidian's Editing Toolbar plugin).
// Everything is written as Markdown Obsidian understands: # headings, **bold**, *italic*, ~~strike~~,
// ==highlight==, lists, > quotes, `code`, and for colour and size the inline HTML Obsidian shows:
// <span style="color:…">, <span style="font-size:…">, <mark style="background:…">.
import { EditorSelection, type ChangeSpec } from '@codemirror/state';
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

/** Toolbar choices. Colours read well on white and dark pages; the highlighter ones are Obsidian-like. */
export const TEXT_COLORS: [string, string][] = [
  ['Red', '#e03131'], ['Orange', '#e8590c'], ['Yellow', '#e6a700'], ['Green', '#2f9e44'],
  ['Blue', '#1c7ed6'], ['Purple', '#7048e8'], ['Pink', '#d6336c'], ['Grey', '#868e96'],
];
export const HIGHLIGHTS: [string, string][] = [
  ['Yellow', '#fff3a3'], ['Green', '#c3fae8'], ['Blue', '#d0ebff'], ['Pink', '#ffdeeb'], ['Purple', '#e5dbff'], ['Orange', '#ffe8cc'],
];
export const SIZES: [string, string | null][] = [['Small', '0.85em'], ['Normal', null], ['Large', '1.3em'], ['Huge', '1.7em']];

/** Wraps each selection in `before`/`after`, or unwraps it when it already is wrapped. */
export function wrap(view: EditorView, before: string, after = before) {
  const { state } = view;
  view.dispatch(state.changeByRange(r => {
    const outside = state.sliceDoc(r.from - before.length, r.from) === before && state.sliceDoc(r.to, r.to + after.length) === after;
    if (outside) {
      return {
        changes: [{ from: r.from - before.length, to: r.from }, { from: r.to, to: r.to + after.length }],
        range: EditorSelection.range(r.from - before.length, r.to - before.length),
      };
    }
    const text = state.sliceDoc(r.from, r.to);
    if (text.startsWith(before) && text.endsWith(after) && text.length >= before.length + after.length) {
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

/** Sets the selected lines' heading level (0 = normal text). */
export function setHeading(view: EditorView, level: number) {
  const changes: ChangeSpec[] = [];
  for (const l of lines(view)) {
    const m = /^(#{1,6})\s+/.exec(l.text);
    const cur = m ? m[0].length : 0;
    changes.push({ from: l.from, to: l.from + cur, insert: level ? '#'.repeat(level) + ' ' : '' });
  }
  view.dispatch({ changes });
  view.focus();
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
  view.dispatch({ changes });
  view.focus();
}

/** Wraps the selection in inline HTML (colour, size, coloured highlight), replacing the same kind of wrapper. */
export function wrapStyle(view: EditorView, tag: 'span' | 'mark', prop: 'color' | 'font-size' | 'background', value: string | null) {
  const { state } = view;
  const open = (v: string) => `<${tag} style="${prop}: ${v}">`;
  const close = `</${tag}>`;
  const same = new RegExp(`^<${tag} style="${prop}:\\s*[^"]*">([\\s\\S]*)</${tag}>$`);
  view.dispatch(state.changeByRange(r => {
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

/** Removes Markdown marks and colour/size HTML from the selection. */
export function clearFormatting(view: EditorView) {
  const { state } = view;
  view.dispatch(state.changeByRange(r => {
    const text = state.sliceDoc(r.from, r.to);
    const clean = text
      .replace(/<\/?(span|mark|u|sub|sup)(\s+style="[^"]*")?\s*>/gi, '')
      .replace(/(\*\*|__|==|~~)(.+?)\1/g, '$2')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
      .replace(/(^|[^_\w])_([^_\n]+)_/g, '$1$2')
      .replace(/`([^`\n]+)`/g, '$1');
    return { changes: { from: r.from, to: r.to, insert: clean }, range: EditorSelection.range(r.from, r.from + clean.length) };
  }));
  view.focus();
}

/** Inserts text at the cursor (an image embed, a link) and puts the cursor after it. */
export function insert(view: EditorView, text: string) {
  view.dispatch(view.state.replaceSelection(text));
  view.focus();
}
