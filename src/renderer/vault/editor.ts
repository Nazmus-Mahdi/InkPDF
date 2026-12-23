// Notes mode: the Markdown editor (CodeMirror 6, which Obsidian uses too) with a live preview:
// headings, bold, links and lists look finished, and their Markdown marks show again only on the
// line you're editing. [[Wiki links]] are clickable, ![[pictures]] show, `[[` suggests notes.
import { EditorState, Prec, RangeSetBuilder, type Extension } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, keymap, ViewPlugin, type ViewUpdate, WidgetType, drawSelection, highlightActiveLine, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage, insertNewlineContinueMarkupCommand, deleteMarkupBackward } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting, syntaxTree, indentOnInput, bracketMatching } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import type { MarkdownConfig } from '@lezer/markdown';
import { cleanStyle } from './format';
import type { DrawingDoc } from './drawing';
import { DrawingPad } from './drawingPad';
import { tables } from './tableEditor';

/** YAML front matter (--- … --- at the very top) is one block, so its closing --- isn't read as a heading underline. */
const frontMatter: MarkdownConfig = {
  defineNodes: ['FrontMatter'],
  parseBlock: [{
    name: 'FrontMatter',
    before: 'HorizontalRule',
    parse(cx, line) {
      if (cx.lineStart !== 0 || line.text.trimEnd() !== '---') return false;
      const start = cx.lineStart;
      let closed = false;
      while (cx.nextLine()) {
        if (line.text.trimEnd() === '---' || line.text.trimEnd() === '...') {
          closed = true;
          break;
        }
      }
      if (!closed) return false;
      const end = cx.lineStart + line.text.length;
      cx.nextLine();
      cx.addElement(cx.elt('FrontMatter', start, end));
      return true;
    },
  }],
};

export interface EditorHost {
  /** Opens a link target ("Note", "paper.pdf", with "#heading" / "#page=4" in sub). */
  openLink(target: string, sub: string, newPane: boolean): void;
  /** Files to suggest after `[[`: name to insert and the path shown. */
  linkTargets(): { insert: string; label: string; detail: string }[];
  /** A blob URL for a picture embed, or null. */
  imageUrl(target: string): Promise<string | null>;
  /** The drawing behind an .svg embed, or null when it's an ordinary picture. */
  drawing(target: string): Promise<DrawingDoc | null>;
  /** The text changed. */
  changed(text: string): void;
  /** The selection changed (for the word count). */
  selected(): void;
  /** A picture was pasted; returns the text to insert (an embed), or null. */
  pasteImage(file: File): Promise<string | null>;
}

const hl = HighlightStyle.define([
  { tag: t.heading1, class: 'md-h md-h1' },
  { tag: t.heading2, class: 'md-h md-h2' },
  { tag: t.heading3, class: 'md-h md-h3' },
  { tag: [t.heading4, t.heading5, t.heading6], class: 'md-h md-h4' },
  { tag: t.strong, class: 'md-strong' },
  { tag: t.emphasis, class: 'md-em' },
  { tag: t.strikethrough, class: 'md-strike' },
  { tag: t.link, class: 'md-link' },
  { tag: t.url, class: 'md-url' },
  { tag: t.monospace, class: 'md-code' },
  { tag: t.quote, class: 'md-quote' },
  { tag: t.processingInstruction, class: 'md-mark' },
  { tag: t.meta, class: 'md-meta' },
  { tag: t.contentSeparator, class: 'md-mark' },
]);

class Bullet extends WidgetType {
  toDOM() {
    const s = document.createElement('span');
    s.className = 'md-bullet';
    s.textContent = '•';
    return s;
  }
  eq() { return true; }
}

class Check extends WidgetType {
  constructor(readonly on: boolean, readonly pos: number) { super(); }
  eq(o: Check) { return o.on === this.on && o.pos === this.pos; }
  toDOM(view: EditorView) {
    const b = document.createElement('input');
    b.type = 'checkbox';
    b.className = 'md-check';
    b.checked = this.on;
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', e => {
      e.preventDefault();
      view.dispatch({ changes: { from: this.pos, to: this.pos + 3, insert: this.on ? '[ ]' : '[x]' } });
    });
    return b;
  }
  ignoreEvent() { return true; }
}

class Rule extends WidgetType {
  toDOM() {
    const s = document.createElement('span');
    s.className = 'md-hr';
    return s;
  }
  eq() { return true; }
}

class LinkChip extends WidgetType {
  constructor(readonly text: string, readonly target: string, readonly sub: string, readonly missing: boolean) { super(); }
  eq(o: LinkChip) { return o.text === this.text && o.target === this.target && o.sub === this.sub && o.missing === this.missing; }
  toDOM() {
    const a = document.createElement('span');
    a.className = 'md-wikilink' + (this.missing ? ' missing' : '');
    a.textContent = this.text;
    a.dataset.target = this.target;
    a.dataset.sub = this.sub;
    a.title = this.missing ? `${this.target} (not created yet: click to create it)` : this.target + (this.sub ? ' › ' + this.sub : '');
    return a;
  }
  ignoreEvent() { return false; }
}

class Picture extends WidgetType {
  constructor(readonly target: string, readonly host: EditorHost) { super(); }
  eq(o: Picture) { return o.target === this.target; }
  toDOM(view: EditorView) {
    const wrap = document.createElement('span');
    wrap.className = 'md-embed';
    const picture = () => {
      const img = document.createElement('img');
      img.alt = this.target;
      img.addEventListener('load', () => view.requestMeasure());
      void this.host.imageUrl(this.target).then(u => {
        if (u) img.src = u;
        else wrap.textContent = `Can't find ${this.target}`;
      });
      wrap.append(img);
    };
    if (!/\.svg$/i.test(this.target)) picture();
    else void this.host.drawing(this.target).then(doc => {
      if (!doc) return picture();
      if (pads.get(wrap) === null) return; // gone before the file was read
      wrap.classList.add('drawing');
      const pad = new DrawingPad(doc, { resized: () => view.requestMeasure(), done: () => view.focus() });
      pads.set(wrap, pad);
      wrap.append(pad.el);
      view.requestMeasure();
    });
    return wrap;
  }
  destroy(dom: HTMLElement) {
    pads.get(dom)?.destroy();
    pads.set(dom, null);
  }
  ignoreEvent(e: Event) {
    // The box handles its own pointer and keys.
    return !!(e.target as HTMLElement).closest?.('.dp');
  }
}
/** The drawing box inside each embed (null once the embed is gone). */
const pads = new WeakMap<HTMLElement, DrawingPad | null>();

const WIKI = /(!?)\[\[([^\[\]\n|#]*)(?:#([^\[\]\n|]*))?(?:\|([^\[\]\n]*))?\]\]/g;
const TAG = /(^|[\s(,;])(#[\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu;
const IMG = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;

function livePreview(host: EditorHost, exists: () => (target: string) => boolean): Extension {
  const build = (view: EditorView): DecorationSet => {
    const { state } = view;
    const sel = state.selection.main;
    const activeLines = new Set<number>();
    for (const r of state.selection.ranges) {
      for (let l = state.doc.lineAt(r.from).number; l <= state.doc.lineAt(r.to).number; l++) activeLines.add(l);
    }
    const focused = view.hasFocus;
    const onActive = (pos: number) => focused && activeLines.has(state.doc.lineAt(pos).number);
    const items: { from: number; to: number; deco: Decoration }[] = [];
    const add = (from: number, to: number, deco: Decoration) => items.push({ from, to, deco });
    const codeRanges: [number, number][] = [];
    const tableRanges: [number, number][] = [];
    const known = exists();

    for (const { from, to } of view.visibleRanges) {
      syntaxTree(state).iterate({
        from, to,
        enter: node => {
          const n = node.name;
          if (n === 'FrontMatter') {
            // Shown as a small properties card, like Obsidian; the --- lines appear while you edit it.
            codeRanges.push([node.from, node.to]);
            const editing = focused && sel.from <= node.to && sel.to >= node.from;
            const first = state.doc.lineAt(node.from).number, last = state.doc.lineAt(node.to).number;
            for (let l = first; l <= last; l++) {
              const line = state.doc.line(l);
              const fence = (l === first || l === last) && !editing;
              add(line.from, line.from, Decoration.line({ class: 'md-frontmatter' + (l === first ? ' fm-first' : '') + (l === last ? ' fm-last' : '') + (fence ? ' fm-fence' : '') }));
              if (fence && line.to > line.from) add(line.from, line.to, Decoration.replace({}));
              const key = /^([\w -]+):/.exec(line.text);
              if (key && l !== first && l !== last) add(line.from, line.from + key[0].length, Decoration.mark({ class: 'md-fm-key' }));
            }
            return false;
          }
          if (n === 'FencedCode' || n === 'CodeBlock') {
            codeRanges.push([node.from, node.to]);
            for (let l = state.doc.lineAt(node.from).number; l <= state.doc.lineAt(node.to).number; l++) {
              const line = state.doc.line(l);
              add(line.from, line.from, Decoration.line({ class: 'md-codeblock' }));
            }
            return false;
          }
          if (n === 'Table') {
            // The table being edited: fixed-width letters, so the columns line up, with every mark
            // showing (hiding ** or [[ ]] would push them out of line).
            const first = state.doc.lineAt(node.from).number, last = state.doc.lineAt(node.to).number;
            for (let l = first; l <= last && state.doc.line(l).text.includes('|'); l++) add(state.doc.line(l).from, state.doc.line(l).from, Decoration.line({ class: 'md-tableline' + (l === first ? ' md-tablehead' : l === first + 1 ? ' md-tablerule' : '') }));
            tableRanges.push([node.from, node.to]);
            for (const d of node.node.getChildren('TableHeader').concat(node.node.getChildren('TableRow'))) for (const b of d.getChildren('TableDelimiter')) add(b.from, b.to, Decoration.mark({ class: 'md-tablebar' }));
            return false;
          }
          if (n === 'InlineCode') codeRanges.push([node.from, node.to]);
          if (/^ATXHeading\d$/.test(n)) {
            const line = state.doc.lineAt(node.from);
            add(line.from, line.from, Decoration.line({ class: 'md-hline md-hline' + n.slice(-1) }));
          }
          if (n === 'Blockquote') {
            for (let l = state.doc.lineAt(node.from).number; l <= state.doc.lineAt(node.to).number; l++) {
              const line = state.doc.line(l);
              add(line.from, line.from, Decoration.line({ class: 'md-quoteline' }));
            }
          }
          const hide = (a: number, b: number) => { if (b > a) add(a, b, Decoration.replace({})); };
          if (n === 'HeaderMark' && !onActive(node.from)) {
            const after = state.doc.sliceString(node.to, node.to + 1) === ' ' ? 1 : 0;
            hide(node.from, node.to + after);
          }
          if ((n === 'EmphasisMark' || n === 'StrikethroughMark' || n === 'CodeMark') && !onActive(node.from)) {
            // Fenced code's ``` are CodeMarks too: keep them (the block is styled instead).
            const parent = node.node.parent?.name;
            if (parent !== 'FencedCode') hide(node.from, node.to);
          }
          if (n === 'QuoteMark' && !onActive(node.from)) {
            const after = state.doc.sliceString(node.to, node.to + 1) === ' ' ? 1 : 0;
            hide(node.from, node.to + after);
          }
          if (n === 'ListMark' && !onActive(node.from)) {
            const mark = state.doc.sliceString(node.from, node.to);
            const next = state.doc.sliceString(node.to, node.to + 4);
            if (/^[-*+]$/.test(mark) && !/^ \[[ xX]\]/.test(next)) add(node.from, node.to, Decoration.replace({ widget: new Bullet() }));
            else if (/^[-*+]$/.test(mark)) hide(node.from, node.to + 1);
          }
          if (n === 'TaskMarker') {
            const done = /x/i.test(state.doc.sliceString(node.from, node.to));
            const line = state.doc.lineAt(node.from);
            if (done) add(line.from, line.from, Decoration.line({ class: 'md-done' }));
            if (!onActive(node.from)) add(node.from, node.to, Decoration.replace({ widget: new Check(done, node.from) }));
          }
          if (n === 'HorizontalRule' && !onActive(node.from)) add(node.from, node.to, Decoration.replace({ widget: new Rule() }));
          if (n === 'Link' && !(sel.from >= node.from && sel.to <= node.to && focused)) {
            // [text](url): show only the text, as a link.
            const marks = node.node.getChildren('LinkMark');
            const url = node.node.getChild('URL');
            if (marks.length >= 2 && url) {
              const textFrom = marks[0].to, textTo = marks[1].from;
              hide(node.from, textFrom);
              add(textFrom, textTo, Decoration.mark({ class: 'md-mdlink', attributes: { 'data-href': state.doc.sliceString(url.from, url.to) } }));
              hide(textTo, node.to);
            }
            return false;
          }
        },
      });
      // Wiki links, embeds and tags: not part of CommonMark, found by pattern.
      const text = state.doc.sliceString(from, to);
      const inCode = (p: number) => codeRanges.some(([a, b]) => p >= a && p < b) || tableRanges.some(([a, b]) => p >= a && p < b);
      for (const m of text.matchAll(WIKI)) {
        const a = from + m.index!, b = a + m[0].length;
        if (inCode(a)) continue;
        const target = m[2].trim(), sub = (m[3] ?? '').trim(), alias = (m[4] ?? '').trim();
        const editing = focused && sel.from >= a && sel.to <= b;
        if (m[1] === '!' && IMG.test(target)) {
          if (!onActive(a)) add(a, b, Decoration.replace({ widget: new Picture(target, host) }));
          continue;
        }
        if (editing) {
          add(a, b, Decoration.mark({ class: 'md-wikiraw' }));
          continue;
        }
        const shown = alias || (target ? target.split('/').pop()! : '') + (sub ? (target ? ' › ' : '') + sub.replace(/^page=/, 'page ') : '');
        add(a, b, Decoration.replace({ widget: new LinkChip(shown || target, target, sub, !!target && !known(target)) }));
      }
      // ==highlight== and the colour/size HTML the toolbar writes: shown finished, marks hidden off the line being edited.
      for (const m of text.matchAll(/==([^=\n]+)==/g)) {
        const a = from + m.index!, b = a + m[0].length;
        if (inCode(a)) continue;
        const hideMarks = !onActive(a);
        if (hideMarks) add(a, a + 2, Decoration.replace({}));
        add(a + 2, b - 2, Decoration.mark({ class: 'md-hl' }));
        if (hideMarks) add(b - 2, b, Decoration.replace({}));
      }
      for (const m of text.matchAll(/<(span|mark)(?:\s+style\s*=\s*"([^"<>\n]*)")?\s*>([^<\n]*)<\/\1\s*>/gi)) {
        const a = from + m.index!, b = a + m[0].length;
        if (inCode(a)) continue;
        const openLen = m[0].indexOf('>') + 1, closeLen = m[1].length + 3;
        const style = m[2] !== undefined ? cleanStyle(m[2]) : '';
        const hideMarks = !onActive(a);
        if (hideMarks) add(a, a + openLen, Decoration.replace({}));
        add(a + openLen, b - closeLen, Decoration.mark({ class: m[1].toLowerCase() === 'mark' && !style ? 'md-hl' : 'md-styled', attributes: style ? { style } : {} }));
        if (hideMarks) add(b - closeLen, b, Decoration.replace({}));
      }
      const htmlTags = [...text.matchAll(/<\/?[a-z][^<>\n]*>/gi)].map(m => [from + m.index!, from + m.index! + m[0].length] as const);
      for (const m of text.matchAll(TAG)) {
        const a = from + m.index! + m[1].length, b = a + m[2].length;
        if (inCode(a) || htmlTags.some(([x, y]) => a > x && a < y)) continue;
        // Not a heading ("# x" has a space) and not inside a link.
        add(a, b, Decoration.mark({ class: 'md-tag', attributes: { 'data-tag': m[2] } }));
      }
    }
    // Ranges must be added in order; overlapping replaces are dropped (a link inside a wiki link).
    items.sort((x, y) => x.from - y.from || x.deco.startSide - y.deco.startSide);
    const b = new RangeSetBuilder<Decoration>();
    let replacedTo = -1;
    for (const it of items) {
      const isReplace = (it.deco as any).point === true || it.deco.spec.widget !== undefined && !it.deco.spec.block;
      if (it.from < replacedTo && it.to > it.from) continue;
      try {
        b.add(it.from, it.to, it.deco);
        if (isReplace && it.to > it.from) replacedTo = it.to;
      } catch {}
    }
    return b.finish();
  };

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) { this.decorations = build(view); }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged || syntaxTree(u.state) !== syntaxTree(u.startState)) this.decorations = build(u.view);
      }
    },
    {
      decorations: v => v.decorations,
      eventHandlers: {
        mousedown(e, view) {
          const el = e.target as HTMLElement;
          const chip = el.closest('.md-wikilink') as HTMLElement | null;
          if (chip) {
            e.preventDefault();
            host.openLink(chip.dataset.target ?? '', chip.dataset.sub ?? '', e.ctrlKey || e.metaKey);
            return true;
          }
          const md = el.closest('.md-mdlink') as HTMLElement | null;
          if (md && md.dataset.href) {
            e.preventDefault();
            const href = md.dataset.href;
            const hash = href.indexOf('#');
            let target = hash >= 0 ? href.slice(0, hash) : href;
            try { target = decodeURIComponent(target); } catch {}
            host.openLink(target, hash >= 0 ? href.slice(hash + 1) : '', e.ctrlKey || e.metaKey);
            return true;
          }
          // Ctrl+click on a raw [[link]] while editing it.
          if ((e.ctrlKey || e.metaKey) && el.closest('.md-wikiraw')) {
            const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
            if (pos != null) {
              const line = view.state.doc.lineAt(pos);
              for (const m of line.text.matchAll(WIKI)) {
                const a = line.from + m.index!;
                if (pos >= a && pos <= a + m[0].length) {
                  e.preventDefault();
                  host.openLink(m[2].trim(), (m[3] ?? '').trim(), true);
                  return true;
                }
              }
            }
          }
          const tag = el.closest('.md-tag') as HTMLElement | null;
          if (tag && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            view.dom.dispatchEvent(new CustomEvent('ink-tag', { bubbles: true, detail: tag.dataset.tag }));
            return true;
          }
          return false;
        },
      },
    },
  );
}

/** `[[` suggests notes (and PDFs and pictures) by name. */
function linkCompletion(host: EditorHost) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const m = ctx.matchBefore(/!?\[\[[^\[\]|#\n]*$/);
    if (!m) return null;
    const start = m.from + m.text.indexOf('[[') + 2;
    const after = ctx.state.doc.sliceString(ctx.pos, ctx.pos + 2);
    return {
      from: start,
      options: host.linkTargets().map(x => ({
        label: x.label,
        detail: x.detail,
        apply: (view: EditorView, _c: unknown, from: number, to: number) => {
          const insert = x.insert + (after === ']]' ? '' : ']]');
          view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + insert.length + (after === ']]' ? 2 : 0) } });
        },
      })),
      validFor: /^[^\[\]|#\n]*$/,
    };
  };
}

/** Wraps the selection in a mark (Ctrl+B, Ctrl+I), or removes it when already there. */
function toggleWrap(mark: string) {
  return (view: EditorView) => {
    view.dispatch(view.state.changeByRange(r => {
      const s = view.state.sliceDoc(r.from, r.to);
      const before = view.state.sliceDoc(r.from - mark.length, r.from), after = view.state.sliceDoc(r.to, r.to + mark.length);
      if (before === mark && after === mark) {
        return { changes: [{ from: r.from - mark.length, to: r.from }, { from: r.to, to: r.to + mark.length }], range: { anchor: r.from - mark.length, head: r.to - mark.length } as any };
      }
      return { changes: { from: r.from, to: r.to, insert: mark + s + mark }, range: { anchor: r.from + mark.length, head: r.to + mark.length } as any };
    }));
    return true;
  };
}

export function createEditor(parent: HTMLElement, host: EditorHost, exists: () => (target: string) => boolean) {
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc: '', extensions: extensions(host, exists) }),
  });
  return view;
}

export function extensions(host: EditorHost, exists: () => (target: string) => boolean): Extension[] {
  return [
    history(),
    drawSelection(),
    highlightActiveLine(),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    highlightSelectionMatches(),
    search({ top: true }),
    EditorView.lineWrapping,
    markdown({ base: markdownLanguage, addKeymap: false, extensions: [frontMatter] }),
    syntaxHighlighting(hl),
    placeholder('Start writing…'),
    autocompletion({ override: [linkCompletion(host)], icons: false }),
    livePreview(host, exists),
    tables(host, exists),
    Prec.high(keymap.of([
      // Like Obsidian: Enter continues a list, and Enter on an empty item ends it.
      { key: 'Enter', run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) },
      { key: 'Backspace', run: deleteMarkupBackward },
      // These belong to notes mode (search all notes, link a PDF page), not to the editor's own search.
      { key: 'Mod-Shift-f', run: () => true },
      { key: 'Mod-Shift-l', run: () => true },
      { key: 'Mod-b', run: toggleWrap('**') },
      { key: 'Mod-i', run: toggleWrap('*') },
    ])),
    keymap.of([...closeBracketsKeymap, ...completionKeymap, ...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
    EditorView.updateListener.of(u => {
      if (u.docChanged) host.changed(u.state.doc.toString());
      if (u.docChanged || u.selectionSet) host.selected();
    }),
    EditorView.domEventHandlers({
      paste(e, view) {
        const file = [...(e.clipboardData?.files ?? [])].find(f => f.type.startsWith('image/'));
        if (!file) return false;
        e.preventDefault();
        void host.pasteImage(file).then(text => {
          if (text) view.dispatch(view.state.replaceSelection(text));
        });
        return true;
      },
      drop(e, view) {
        const file = [...(e.dataTransfer?.files ?? [])].find(f => f.type.startsWith('image/'));
        if (!file) return false;
        e.preventDefault();
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.selection.main.head;
        void host.pasteImage(file).then(text => {
          if (text) view.dispatch({ changes: { from: pos, insert: text } });
        });
        return true;
      },
    }),
  ];
}
