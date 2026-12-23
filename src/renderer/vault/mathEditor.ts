// Equations in the notes editor: drawn where they stand. With the cursor in one you see its TeX, and an
// equation on its own ($$…$$) also shows the result below while you type.
import { EditorSelection, type EditorState, type Extension, StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, keymap, WidgetType } from '@codemirror/view';
import { drawMath, drawnMath, showMath } from './math';
import { findMathBlocks } from './mathText';
import { setFocus } from './tableEditor';

export class MathWidget extends WidgetType {
  /** `block`: it stands for whole lines, where the editor would put the cursor after it instead of in it. */
  constructor(readonly tex: string, readonly display: boolean, readonly preview = false, readonly block = false) { super(); }
  eq(o: MathWidget) { return o.tex === this.tex && o.display === this.display && o.preview === this.preview; }
  toDOM(view: EditorView) {
    const el: HTMLElement = document.createElement(this.display ? 'div' : 'span');
    el.className = 'md-math' + (this.display ? ' display' : '') + (this.preview ? ' preview' : '');
    const have = drawnMath(this.tex, this.display);
    if (have) showMath(el, this.tex, have);
    else {
      el.textContent = this.tex;
      void drawMath(this.tex, this.display).then(d => {
        showMath(el, this.tex, d);
        view.requestMeasure();
      });
    }
    if (this.block && !this.preview) {
      el.addEventListener('mousedown', e => {
        if (e.button !== 0) return;
        e.preventDefault();
        const line = view.state.doc.lineAt(view.posAtDOM(el));
        view.focus();
        view.dispatch({ selection: EditorSelection.cursor(Math.min(line.to + 1, view.state.doc.length)) });
      });
    }
    return el;
  }
  ignoreEvent() { return this.block; }
}

/** Equations over several lines. (A view plugin can't replace line ends, so these come from the state.) */
export function mathBlocks(): Extension {
  interface S { blocks: { from: number; to: number; tex: string }[]; focused: boolean; deco: DecorationSet }
  const find = (state: EditorState) => {
    const { doc } = state;
    return findMathBlocks(doc.lines, i => doc.line(i + 1).text).map(b => ({ from: doc.line(b.first + 1).from, to: doc.line(b.last + 1).to, tex: b.tex }));
  };
  const build = (state: EditorState, blocks: S['blocks'], focused: boolean) => Decoration.set(blocks.map(b => {
    const inside = focused && state.selection.ranges.some(r => r.from <= b.to && r.to >= b.from);
    return inside
      ? Decoration.widget({ widget: new MathWidget(b.tex, true, true, true), block: true, side: 1 }).range(b.to)
      : Decoration.replace({ widget: new MathWidget(b.tex, true, false, true), block: true }).range(b.from, b.to);
  }));
  const field = StateField.define<S>({
    create: s => { const blocks = find(s); return { blocks, focused: false, deco: build(s, blocks, false) }; },
    update(v, tr) {
      let focused = v.focused;
      for (const e of tr.effects) if (e.is(setFocus)) focused = e.value;
      if (!tr.docChanged && !tr.selection && focused === v.focused) return v;
      const blocks = tr.docChanged ? find(tr.state) : v.blocks;
      if (!blocks.length && !v.blocks.length) return { blocks, focused, deco: Decoration.none };
      return { blocks, focused, deco: build(tr.state, blocks, focused) };
    },
    provide: f => EditorView.decorations.from(f, v => v.deco),
  });
  /** The arrow keys go into an equation instead of over it. */
  const into = (down: boolean) => (view: EditorView): boolean => {
    const s = view.state.selection.main;
    if (!s.empty) return false;
    const line = view.state.doc.lineAt(s.head);
    const b = view.state.field(field).blocks.find(b => (down ? b.from === line.to + 1 : b.to === line.from - 1));
    if (!b) return false;
    view.dispatch({ selection: EditorSelection.cursor(down ? b.from : view.state.doc.lineAt(b.to).from), scrollIntoView: true });
    return true;
  };
  return [field, keymap.of([{ key: 'ArrowDown', run: into(true) }, { key: 'ArrowUp', run: into(false) }])];
}
