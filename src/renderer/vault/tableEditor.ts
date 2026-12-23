// Tables in the notes editor: Tab, Enter and | move between cells, the columns line up while you
// type, and a table you aren't editing shows finished. See tables.ts for the table text itself.
import { EditorSelection, EditorState, type Extension, Prec, StateEffect, StateField, type Text, type TransactionSpec } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, keymap, WidgetType } from '@codemirror/view';
import { type Align, cellAt, cells, editTable, emptyTable, findTables, formatTable, isDelimiter, offsetIn, type TableBlock, tableAt, type TableEdit } from './tables';
import { fillMath } from './math';
import { renderNote } from './reading';
import type { EditorHost } from './editor';

const at = (doc: Text, n: number) => tableAt(doc.lines, i => doc.line(i + 1).text, n);

/** The table at the cursor, and the cell. `row` counts the header as 0; null on the |---| line. */
function here(state: EditorState): { t: TableBlock; row: number | null; col: number; at: number } | null {
  const head = state.selection.main.head, line = state.doc.lineAt(head);
  const t = at(state.doc, line.number - 1);
  if (!t) return null;
  const n = line.number - 1 - t.first;
  return { t, row: n === 1 ? null : n === 0 ? 0 : n - 1, ...cellAt(line.text, head - line.from) };
}

/** Replaces the table with these rows and puts the cursor in a cell (its text selected with `select`). */
function write(state: EditorState, t: { first: number; last: number }, rows: string[][], align: Align[], row: number, col: number, place: number | 'end' | 'all'): TransactionSpec {
  const lines = formatTable(rows, align);
  const from = state.doc.line(t.first + 1).from, to = state.doc.line(t.last + 1).to;
  const n = row === 0 ? 0 : row + 1;
  const base = from + lines.slice(0, n).reduce((s, l) => s + l.length + 1, 0);
  const text = rows[row]?.[col] ?? '';
  const a = base + offsetIn(lines[n], col, place === 'end' ? text.length : place === 'all' ? 0 : place);
  const insert = lines.join('\n');
  return {
    changes: state.sliceDoc(from, to) === insert ? [] : { from, to, insert },
    selection: place === 'all' && text ? EditorSelection.range(a, a + text.length) : EditorSelection.cursor(a),
    scrollIntoView: true,
    userEvent: 'input.table',
  };
}

/** Tab / Shift+Tab: the next or previous cell. Tab in the last cell adds a row. */
const step = (dir: 1 | -1) => (view: EditorView): boolean => {
  const { state } = view;
  let h = here(state);
  if (!h) {
    if (dir < 0) return false;
    // "| Name | Age" with no |---| line yet: Tab makes it a table.
    const made = begin(state);
    if (!made) return false;
    h = made;
  }
  const rows = h.t.rows, cols = h.t.align.length;
  let row = h.row ?? (dir > 0 ? 0 : 1), col = h.row === null ? (dir > 0 ? cols - 1 : 0) : Math.min(h.col, cols - 1);
  col += dir;
  if (col >= cols) { col = 0; row++; }
  if (col < 0) { col = cols - 1; row--; }
  if (row < 0) return true; // before the first cell: stay
  if (row >= rows.length) rows.push(Array(cols).fill(''));
  view.dispatch(write(state, h.t, rows, h.t.align, row, col, 'all'));
  return true;
};

/** A header line typed by hand, seen as a table of one row. */
function begin(state: EditorState) {
  const head = state.selection.main.head, line = state.doc.lineAt(head);
  if (!state.selection.main.empty || !/^\s*\|.*[^\s|]/.test(line.text) || isDelimiter(line.text)) return null;
  const row = cells(line.text).map(c => c.text), n = line.number - 1;
  return { t: { first: n, last: n, rows: [row], align: row.map(() => '' as Align) }, row: 0, ...cellAt(line.text, head - line.from) };
}

/** Enter: the same column one row down. In the last row it adds one; in an empty last row it leaves the table. */
function enter(view: EditorView): boolean {
  const { state } = view;
  if (!state.selection.main.empty) return false;
  let h = here(state);
  if (!h) {
    // At the end of "| Name | Age |": start the table.
    const line = state.doc.lineAt(state.selection.main.head);
    if (!/\|\s*$/.test(line.text) || state.selection.main.head < line.to || (line.text.match(/\|/g) ?? []).length < 2) return false;
    h = begin(state);
    if (!h) return false;
    h.col = 0;
  }
  const { rows, align } = h.t;
  const row = (h.row ?? 0) + 1;
  if (h.row !== null && h.row > 0 && row === rows.length && rows[h.row].every(c => !c)) {
    const line = state.doc.line(h.t.last + 1);
    // A blank line stays between: text right under a table counts as one more row in Markdown.
    view.dispatch({ changes: { from: line.from, to: line.to, insert: '\n' }, selection: EditorSelection.cursor(line.from + 1), scrollIntoView: true, userEvent: 'input.table' });
    return true;
  }
  if (row >= rows.length) rows.push(Array(align.length).fill(''));
  view.dispatch(write(state, h.t, rows, align, row, Math.min(h.col, align.length - 1), 'end'));
  return true;
}

/** | typed after a cell's text goes to the next cell; inside the text it is kept as text (\|). */
function bar(view: EditorView): boolean {
  const { state } = view, head = state.selection.main.head;
  const h = state.selection.main.empty ? here(state) : null;
  if (!h || h.row === null) return false;
  const line = state.doc.lineAt(head), c = cells(line.text)[h.col];
  if (!c) return false;
  if (state.sliceDoc(head, line.from + c.to).trim()) {
    view.dispatch(state.replaceSelection('\\|'), { userEvent: 'input.type' });
    return true;
  }
  if (h.col < h.t.align.length - 1) view.dispatch(write(state, h.t, h.t.rows, h.t.align, h.row, h.col + 1, 'end'));
  else view.dispatch({ selection: EditorSelection.cursor(line.to) });
  return true;
}

/** After each key typed in a table: line the columns up again, in the same Undo step. */
const lineUp = EditorState.transactionFilter.of(tr => {
  if (!tr.docChanged || tr.isUserEvent('input.type.compose') || !(tr.isUserEvent('input') || tr.isUserEvent('delete')) || tr.isUserEvent('input.table')) return tr;
  const doc = tr.newDoc, sel = tr.newSelection;
  if (sel.ranges.length > 1 || !sel.main.empty) return tr;
  const line = doc.lineAt(sel.main.head), n = line.number - 1;
  const t = at(doc, n);
  // The |---| line is left alone while the cursor is in it.
  if (!t || n === t.first + 1) return tr;
  const lines = formatTable(t.rows, t.align);
  const from = doc.line(t.first + 1).from, to = doc.line(t.last + 1).to, insert = lines.join('\n');
  if (doc.sliceString(from, to) === insert) return tr;
  const c = cellAt(line.text, sel.main.head - line.from), i = n - t.first;
  const base = from + lines.slice(0, i).reduce((s, l) => s + l.length + 1, 0);
  return [tr, { changes: { from, to, insert }, selection: EditorSelection.cursor(base + offsetIn(lines[i], c.col, c.at)), sequential: true }];
});

// ---------------------------------------------------------------- toolbar

/** Whether the cursor is in a table. */
export const inTable = (view: EditorView) => !!here(view.state);

export function changeTable(view: EditorView, what: TableEdit) {
  const h = here(view.state);
  if (!h) return;
  view.focus();
  const next = editTable(h.t, h.row ?? 0, h.col, what);
  if (next) view.dispatch(write(view.state, h.t, next.rows, next.align, next.row, next.col, 'end'));
  else {
    // The last row or column went: so does the table.
    const from = view.state.doc.line(h.t.first + 1).from, to = view.state.doc.line(h.t.last + 1).to;
    view.dispatch({ changes: { from, to }, selection: EditorSelection.cursor(from) });
  }
}

/** Puts an empty table on its own lines at the cursor, with the cursor in its first cell. */
export function insertTable(view: EditorView, cols: number, rows: number) {
  const { state } = view, line = state.doc.lineAt(state.selection.main.head);
  const empty = !line.text.trim();
  const lines = emptyTable(cols, rows);
  // A blank line before and after: text right above or below would become part of the table.
  const above = empty ? (line.number > 1 && state.doc.line(line.number - 1).text.trim() ? '\n' : '') : '\n\n';
  const below = line.number < state.doc.lines && state.doc.line(line.number + 1).text.trim() ? '\n' : '';
  const from = empty ? line.from : line.to;
  const pad = line.number === state.doc.lines ? '\n' : '';
  view.dispatch({
    changes: { from, to: line.to, insert: above + lines.join('\n') + below + pad },
    selection: EditorSelection.cursor(from + above.length + offsetIn(lines[0], 0, 0)),
    scrollIntoView: true,
    userEvent: 'input.table',
  });
  view.focus();
}

// ---------------------------------------------------------------- the finished look

class TableWidget extends WidgetType {
  constructor(readonly text: string, readonly from: number, readonly host: EditorHost, readonly known: (t: string) => boolean) { super(); }
  eq(o: TableWidget) { return o.text === this.text && o.from === this.from; }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'md-tablewidget markdown';
    el.innerHTML = renderNote(this.text, { exists: this.known });
    if (el.querySelector('.md-math')) void fillMath(el).then(() => view.requestMeasure());
    for (const img of el.querySelectorAll<HTMLImageElement>('img[data-embed]')) {
      img.addEventListener('load', () => view.requestMeasure());
      void this.host.imageUrl(img.dataset.embed!).then(u => { if (u) img.src = u; });
    }
    el.addEventListener('mousedown', e => {
      const t = e.target as HTMLElement;
      if (e.button !== 0) return;
      e.preventDefault();
      const link = t.closest('.md-wikilink') as HTMLElement | null;
      if (link) return this.host.openLink(link.dataset.target ?? '', link.dataset.sub ?? '', e.ctrlKey);
      if (t.closest('a[href^="http"]')) return;
      // A click in a cell starts editing there.
      const cell = t.closest('td, th') as HTMLTableCellElement | null;
      const start = view.posAtDOM(el), first = view.state.doc.lineAt(start).number;
      const row = cell ? (cell.parentElement as HTMLTableRowElement).rowIndex : 0;
      const line = view.state.doc.line(Math.min(view.state.doc.lines, first + (row ? row + 1 : 0)));
      const col = cell?.cellIndex ?? 0;
      const pos = line.from + offsetIn(line.text, col, cells(line.text)[col]?.text.length ?? 0);
      // Focus first: getting focus makes the editor read the browser's own cursor, which is not in the table yet.
      view.focus();
      view.dispatch({ selection: EditorSelection.cursor(pos) });
    });
    return el;
  }
  ignoreEvent() { return true; }
}

export const setFocus = StateEffect.define<boolean>();

function finished(host: EditorHost, exists: () => (t: string) => boolean): Extension {
  interface S { tables: [number, number][]; focused: boolean; deco: DecorationSet }
  const find = (doc: Text): [number, number][] => findTables(doc.lines, i => doc.line(i + 1).text).map(([a, b]) => [doc.line(a + 1).from, doc.line(b + 1).to]);
  const build = (state: EditorState, tables: [number, number][], focused: boolean): DecorationSet => {
    const known = exists();
    return Decoration.set(tables
      .filter(([a, b]) => !focused || !state.selection.ranges.some(r => r.from <= b && r.to >= a))
      .map(([a, b]) => Decoration.replace({ widget: new TableWidget(state.sliceDoc(a, b), a, host, known), block: true }).range(a, b)));
  };
  const field = StateField.define<S>({
    create: s => { const tables = find(s.doc); return { tables, focused: false, deco: build(s, tables, false) }; },
    update(v, tr) {
      let focused = v.focused;
      for (const e of tr.effects) if (e.is(setFocus)) focused = e.value;
      if (!tr.docChanged && !tr.selection && focused === v.focused) return v;
      const tables = tr.docChanged ? find(tr.newDoc) : v.tables;
      if (!tables.length && !v.tables.length) return { tables, focused, deco: Decoration.none };
      return { tables, focused, deco: build(tr.state, tables, focused) };
    },
    provide: f => EditorView.decorations.from(f, v => v.deco),
  });
  return [field, EditorView.focusChangeEffect.of((_s, focusing) => {
    // While a menu or another window has the focus, the table being edited stays open: closing it
    // would lose the cursor's place in it.
    if (!focusing && (!document.hasFocus() || document.activeElement?.closest('.menu, dialog'))) return null;
    return setFocus.of(focusing);
  })];
}

export function tables(host: EditorHost, exists: () => (t: string) => boolean): Extension {
  return [
    lineUp,
    finished(host, exists),
    Prec.highest(keymap.of([
      { key: 'Tab', run: step(1), shift: step(-1) },
      { key: 'Enter', run: enter },
      { key: '|', run: bar, shift: bar },
    ])),
  ];
}
