// Type / in a note to add something without knowing Markdown or looking for a button: headings, lists, a table,
// a callout, an equation, a drawing, a template… Typing goes on narrowing the list; Esc leaves the / as text.
import { pickedCompletion, type Completion, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { EditorView } from '@codemirror/view';
import { icon } from '../ui/dom';
import { setHeading, setLinePrefix, wrap } from './format';
import { insertTable } from './tableEditor';
import { formatDate } from './templates';

export type SlashAction = 'picture' | 'equation' | 'drawing' | 'noteLink' | 'pdfPage' | 'template';

interface Item { label: string; icon: string; words: string; hint?: string; run: (view: EditorView, act: (a: SlashAction) => void) => void }

/** Puts text at the cursor; | is where the cursor goes. A block starts on a line of its own. */
export function put(view: EditorView, text: string, block = false) {
  const at = view.state.selection.main.head, line = view.state.doc.lineAt(at), own = !line.text.slice(0, at - line.from).trim();
  const lead = block && !own ? '\n\n' : '', cut = text.indexOf('|'), insert = lead + text.replace('|', '');
  view.dispatch({ changes: { from: at, insert }, selection: { anchor: at + lead.length + (cut < 0 ? text.length : cut) }, scrollIntoView: true });
}

/** The next free number of a footnote, its mark at the cursor, and its text at the end, where the cursor goes. */
export function addFootnote(view: EditorView) {
  const doc = view.state.doc, text = doc.toString(), at = view.state.selection.main.head;
  const n = Math.max(0, ...[...text.matchAll(/\[\^(\d+)\]/g)].map(m => Number(m[1]))) + 1;
  const end = (/\n\[\^[^\]]+\]:[^\n]*\n*$/.test('\n' + text) ? (text.endsWith('\n') ? '' : '\n') : text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n') + `[^${n}]: `;
  view.dispatch({ changes: [{ from: at, insert: `[^${n}]` }, { from: doc.length, insert: end }], selection: { anchor: doc.length + `[^${n}]`.length + end.length }, scrollIntoView: true });
}

const callout = (kind: string, label: string, ic: string, words: string): Item => ({ label, icon: ic, words: 'callout box admonition ' + words, run: v => put(v, `> [!${kind}] |\n> `, true) });

const ITEMS: Item[] = [
  { label: 'Heading 1', icon: 'fmtHeading', words: 'h1 title', hint: '#', run: v => setHeading(v, 1) },
  { label: 'Heading 2', icon: 'fmtHeading', words: 'h2 section', hint: '##', run: v => setHeading(v, 2) },
  { label: 'Heading 3', icon: 'fmtHeading', words: 'h3 subsection', hint: '###', run: v => setHeading(v, 3) },
  { label: 'Bulleted list', icon: 'fmtList', words: 'bullets points unordered', hint: '-', run: v => setLinePrefix(v, 'bullet') },
  { label: 'Numbered list', icon: 'fmtNumbers', words: 'ordered steps', hint: '1.', run: v => setLinePrefix(v, 'number') },
  { label: 'Checklist', icon: 'fmtTasks', words: 'todo task checkbox', hint: '- [ ]', run: v => setLinePrefix(v, 'task') },
  { label: 'Table', icon: 'table', words: 'grid columns rows', run: v => insertTable(v, 3, 3) },
  { label: 'Quote', icon: 'quote', words: 'blockquote citation', hint: '>', run: v => setLinePrefix(v, 'quote') },
  callout('note', 'Note box', 'info', 'info'),
  callout('tip', 'Tip box', 'idea', 'hint'),
  callout('important', 'Important box', 'star', 'key'),
  callout('warning', 'Warning box', 'flag', 'caution attention danger'),
  callout('question', 'Question box', 'comment', 'faq help'),
  { label: 'Equation', icon: 'equation', words: 'math latex formula', hint: '$$', run: (_v, act) => act('equation') },
  { label: 'Picture', icon: 'fmtImage', words: 'image photo file', run: (_v, act) => act('picture') },
  { label: 'Drawing', icon: 'brush', words: 'handwriting sketch pen ink', run: (_v, act) => act('drawing') },
  { label: 'Link to a note', icon: 'link', words: 'wiki page', hint: '[[', run: (_v, act) => act('noteLink') },
  { label: 'Link to the PDF page', icon: 'file', words: 'paper reading source', run: (_v, act) => act('pdfPage') },
  { label: 'Template', icon: 'copy', words: 'insert form', run: (_v, act) => act('template') },
  { label: 'Today’s date', icon: 'calendar', words: 'date day now', run: v => put(v, formatDate(new Date(), 'YYYY-MM-DD')) },
  { label: 'Time now', icon: 'clock', words: 'hour', run: v => put(v, formatDate(new Date(), 'HH:mm')) },
  { label: 'Footnote', icon: 'text', words: 'reference endnote', run: v => addFootnote(v) },
  { label: 'Code', icon: 'fmtCode', words: 'snippet block programming', hint: '```', run: v => put(v, '```\n|\n```', true) },
  { label: 'Highlight', icon: 'highlighter', words: 'mark yellow', hint: '==', run: v => { put(v, 'text'); const at = v.state.selection.main.head; v.dispatch({ selection: { anchor: at - 4, head: at } }); wrap(v, '=='); } },
  { label: 'Dividing line', icon: 'minus', words: 'hr rule separator break', hint: '---', run: v => put(v, '---\n|', true) },
];

export function slashMenu(act: (a: SlashAction) => void) {
  return (ctx: CompletionContext): CompletionResult | null => {
    // At the start of a line or after a space: 1/2 and and/or are just text.
    const m = ctx.matchBefore(/(^|\s)\/[\p{L}\d ]{0,20}$/u);
    if (!m || m.text.endsWith('  ')) return null;
    const from = m.from + m.text.indexOf('/') + 1;
    return {
      from,
      options: ITEMS.map((it, i): Completion => ({
        label: `${it.label} ${it.words}`, displayLabel: it.label, detail: it.hint, type: it.icon, boost: 20 - i / 2,
        apply: (view, c, _from, to) => {
          view.dispatch({ changes: { from: from - 1, to }, annotations: pickedCompletion.of(c), userEvent: 'input.complete' });
          it.run(view, act);
          view.focus();
        },
      })),
      validFor: /^[\p{L}\d ]{0,20}$/u,
    };
  };
}

/** The pictures in front of the suggestions of this menu. */
export const slashIcons = { position: 20, render: (c: Completion) => { const el = document.createElement('span'); el.className = 'slash-ic'; if (c.displayLabel && c.type) el.append(icon(c.type, 15)); return c.displayLabel ? el : null; } };
