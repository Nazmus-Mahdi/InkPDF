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
import { insertPictures, tagPairs, wrap } from './format';
import { MathWidget, mathBlocks } from './mathEditor';
import { findMath } from './mathText';
import { isWebPicture, picturesInLine, pictureTarget, pictureWidth, splitAlt, withWidth } from './pictures';
import type { DrawingDoc } from './drawing';
import { DrawingPad } from './drawingPad';
import { inTable, tables } from './tableEditor';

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

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

/** The size of each picture shown before, so its place is kept while it loads again. */
const sizes = new Map<string, [number, number]>();

class Picture extends WidgetType {
  constructor(readonly target: string, readonly host: EditorHost, readonly alt = '', readonly width: number | null = null) { super(); }
  eq(o: Picture) { return o.target === this.target && o.width === this.width && o.alt === this.alt; }
  toDOM(view: EditorView) {
    const wrap = document.createElement('span');
    wrap.className = 'md-embed';
    const picture = () => {
      const img = document.createElement('img');
      const name = this.alt || this.target;
      img.alt = name;
      img.title = this.alt;
      img.decoding = 'sync';
      const size = sizes.get(this.target);
      if (size) img.style.aspectRatio = `${size[0]} / ${size[1]}`;
      if (this.width) img.width = this.width;
      else if (size) img.style.width = size[0] + 'px';
      const failed = (why: string) => {
        wrap.classList.add('failed');
        wrap.textContent = `${why} ${name}`;
        view.requestMeasure();
      };
      img.addEventListener('load', () => {
        if (img.naturalWidth) sizes.set(this.target, [img.naturalWidth, img.naturalHeight]);
        img.style.width = img.style.aspectRatio = '';
        view.requestMeasure();
      });
      img.addEventListener('error', () => failed('Can’t show'));
      if (isWebPicture(this.target)) img.src = this.target;
      else void this.host.imageUrl(this.target).then(u => { if (u) img.src = u; else failed('Can’t find'); });
      const box = document.createElement('span');
      box.className = 'md-pic';
      box.append(img, sizeHandle(view, wrap, img));
      wrap.append(box);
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
    // The box handles its own pointer and keys; so does the corner that sizes a picture.
    return !!(e.target as HTMLElement).closest?.('.dp, .md-size');
  }
}
/** The corner of a picture: drag it to set the width (written into the note), double-click for the full size. */
function sizeHandle(view: EditorView, wrap: HTMLElement, img: HTMLImageElement): HTMLElement {
  const el = document.createElement('span');
  el.className = 'md-size';
  el.title = 'Drag to resize. Double-click for full size.';
  const write = (width: number | null) => {
    const at = view.posAtDOM(wrap), line = view.state.doc.lineAt(at);
    const p = picturesInLine(line.text).find(p => at - line.from >= p.from - 1 && at - line.from <= p.to);
    if (!p) return;
    const old = line.text.slice(p.from, p.to), next = withWidth(old, width);
    if (next !== old) view.dispatch({ changes: { from: line.from + p.from, to: line.from + p.to, insert: next }, userEvent: 'input.resize' });
  };
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    el.setPointerCapture(e.pointerId);
    const x = e.clientX, w = img.getBoundingClientRect().width, max = wrap.getBoundingClientRect().width;
    let now = w;
    const move = (m: PointerEvent) => {
      now = Math.max(40, Math.min(max, w + m.clientX - x));
      img.style.width = now + 'px';
      img.style.maxHeight = 'none';
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      if (Math.abs(now - w) >= 3) write(now);
      else img.style.width = '';
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up, { once: true });
    el.addEventListener('pointercancel', up, { once: true });
  });
  el.addEventListener('dblclick', e => {
    e.preventDefault();
    e.stopPropagation();
    write(null);
  });
  return el;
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
    /** A picture always shows. With the cursor at its text, the text shows too, above it. */
    const picture = (from: number, to: number, w: Picture) => {
      if (focused && state.selection.ranges.some(r => r.from <= to && r.to >= from)) add(to, to, Decoration.widget({ widget: w, side: 1 }));
      else add(from, to, Decoration.replace({ widget: w }));
    };
    /** The picture of ![text](address), or null when it is written another way. */
    const imageOf = (node: SyntaxNode): Picture | null => {
      const url = node.getChild('URL'), marks = node.getChildren('LinkMark');
      if (!url || marks.length < 2) return null;
      const { alt, width } = splitAlt(state.doc.sliceString(marks[0].to, marks[1].from));
      return new Picture(pictureTarget(state.doc.sliceString(url.from, url.to)), host, alt, width);
    };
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
          // An address written as it is: https://… or <https://…>.
          if (n === 'URL' && node.node.parent?.name !== 'Link' && node.node.parent?.name !== 'Image' && !(focused && sel.from <= node.to && sel.to >= node.from)) {
            const href = state.doc.sliceString(node.from, node.to);
            if (isWebLink(href) || /^www\./i.test(href)) add(node.from, node.to, Decoration.mark({ class: 'md-mdlink', attributes: { 'data-href': isWebLink(href) ? href : 'https://' + href, title: 'Open in the browser' } }));
          }
          if (n === 'Image') {
            const w = imageOf(node.node);
            if (w) picture(node.from, node.to, w);
            return false;
          }
          // [![text](picture)](address): a picture that is a link, as web pages have them.
          const inner = n === 'Link' ? node.node.getChild('Image') : null, linked = inner && imageOf(inner);
          if (linked && !state.doc.sliceString(node.from + 1, inner!.from).trim() && !state.doc.sliceString(inner!.to, node.node.getChildren('LinkMark')[1]?.from ?? inner!.to).trim()) {
            picture(node.from, node.to, linked);
            return false;
          }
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
          // A drawing's box isn't shown twice while you edit its text; other pictures stay in view.
          const w = new Picture(target, host, pictureWidth(alias) === null ? alias : '', pictureWidth(alias));
          if (!/\.svg$/i.test(target)) {
            if (focused && state.selection.ranges.some(r => r.from <= b && r.to >= a)) add(a, b, Decoration.mark({ class: 'md-wikiraw' }));
            picture(a, b, w);
          } else if (!onActive(a)) add(a, b, Decoration.replace({ widget: w }));
          continue;
        }
        if (editing) {
          add(a, b, Decoration.mark({ class: 'md-wikiraw' }));
          continue;
        }
        const shown = alias || (target ? target.split('/').pop()! : '') + (sub ? (target ? ' › ' : '') + sub.replace(/^page=/, 'page ') : '');
        add(a, b, Decoration.replace({ widget: new LinkChip(shown || target, target, sub, !!target && !known(target)) }));
      }
      // $E = mc^2$, and $$…$$ within one line.
      for (const m of findMath(text)) {
        const a = from + m.from, b = from + m.to;
        if (inCode(a)) continue;
        if (!(focused && state.selection.ranges.some(r => r.from <= b && r.to >= a))) add(a, b, Decoration.replace({ widget: new MathWidget(m.tex, m.display) }));
        else {
          add(a, b, Decoration.mark({ class: 'md-tex' }));
          if (m.display) add(b, b, Decoration.widget({ widget: new MathWidget(m.tex, true, true), side: 1 }));
        }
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
      // The tags stay hidden while you work on the words; with the cursor right at one of them they show, to remove them.
      for (const p of tagPairs(text)) {
        const a = from + p.from, open = from + p.open, close = from + p.close, b = from + p.to;
        if (inCode(a)) continue;
        const at = sel.head, reveal = focused && sel.empty && ((at >= a && at <= open) || (at >= close && at <= b));
        if (!reveal) add(a, open, Decoration.replace({}));
        if (close > open) add(open, close, Decoration.mark({ class: p.tag === 'mark' && !p.style ? 'md-hl' : /^(u|sub|sup)$/.test(p.tag) ? 'md-' + p.tag : 'md-styled', attributes: p.style ? { style: p.style } : {} }));
        if (!reveal) add(close, b, Decoration.replace({}));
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
      // Inside hidden text nothing shows; a style that starts there and goes on past it does (a colour around a highlight).
      if (it.from < replacedTo && it.to > it.from && (isReplace || it.to <= replacedTo)) continue;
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
            if (isWebLink(href)) {
              openOnRelease(e, href);
              return true;
            }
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

/** A link that leaves the app: a web page or a mail address. */
export const isWebLink = (href: string) => /^(https?|mailto):/i.test(href);

/** Opens it in the browser (main's window-open handler does), once the press ends where it began. */
function openOnRelease(e: MouseEvent, href: string) {
  window.addEventListener('mouseup', u => { if (Math.hypot(u.clientX - e.clientX, u.clientY - e.clientY) < 5) window.open(href, '_blank'); }, { once: true });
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

/** Ctrl+B, Ctrl+I: the same as the toolbar's buttons. */
const toggleWrap = (mark: string) => (view: EditorView) => {
  wrap(view, mark);
  return true;
};

/** Pictures in a paste or drop. Word, Excel and web pages also send a picture of copied text: then the text is meant. */
function picturesIn(d: DataTransfer | null): File[] {
  if (!d || d.getData('text/plain').trim()) return [];
  return [...d.files].filter(f => f.type.startsWith('image/'));
}

async function addPictures(view: EditorView, host: EditorHost, files: File[], at?: number) {
  const doc = view.state.doc, embeds: string[] = [];
  for (const f of files) {
    const text = await host.pasteImage(f);
    if (text) embeds.push(text);
  }
  if (!embeds.length) return;
  // Something was typed while the picture was being saved: put it at the cursor then.
  insertPictures(view, embeds, view.state.doc === doc ? at : undefined, inTable(view));
}

/** The editor, and a way to open another text in it with a fresh Undo history. */
export function createEditor(parent: HTMLElement, host: EditorHost, exists: () => (target: string) => boolean) {
  const fresh = (doc: string) => EditorState.create({ doc, extensions: extensions(host, exists) });
  const view = new EditorView({ parent, state: fresh('') });
  return { view, open: (text: string) => view.setState(fresh(text)) };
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
    mathBlocks(),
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
        const files = picturesIn(e.clipboardData);
        if (!files.length) return false;
        e.preventDefault();
        void addPictures(view, host, files);
        return true;
      },
      drop(e, view) {
        const files = picturesIn(e.dataTransfer);
        if (!files.length) return false;
        e.preventDefault();
        void addPictures(view, host, files, view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? undefined);
        return true;
      },
    }),
  ];
}
