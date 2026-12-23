// Notes mode: the Markdown editor (CodeMirror 6, which Obsidian uses too) with a live preview:
// headings, bold, links and lists look finished, and their Markdown marks show again only on the
// line you're editing. [[Wiki links]] are clickable, ![[pictures]] show, `[[` suggests notes.
import { EditorSelection, EditorState, Prec, RangeSetBuilder, type Extension } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, keymap, ViewPlugin, type ViewUpdate, WidgetType, drawSelection, highlightActiveLine, placeholder } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from '@codemirror/commands';
import { markdown, markdownLanguage, insertNewlineContinueMarkupCommand, deleteMarkupBackward } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting, syntaxTree, indentOnInput, bracketMatching } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { openSearchPanel, search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import type { MarkdownConfig } from '@lezer/markdown';
import { insertPictures, tagPairs, wrap } from './format';
import { MathWidget, mathBlocks } from './mathEditor';
import { calloutOf, commentsIn, footnoteText } from './extras';
import { findMath } from './mathText';
import { placeName } from '../quote';
import { icon } from '../ui/dom';
import { isPdfTarget, isWebPicture, pdfPictureWidth, picturesInLine, pictureTarget, pictureWidth, splitAlt, withWidth } from './pictures';
import type { DrawingDoc } from './drawing';
import { DrawingPad } from './drawingPad';
import { inTable, tables } from './tableEditor';
import { htmlToMarkdown } from './pasteHtml';
import { slashIcons, slashMenu, type SlashAction } from './slash';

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
  draggedQuote(): string;
  /** Something picked in the / menu that needs more than text. */
  slash(what: SlashAction): void;
  /** The selection changed (for the word count). */
  selected(): void;
  /** Another note's content, for ![[Note]]; null when there is no such note. */
  noteContent(target: string, sub: string): Promise<HTMLElement | null>;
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

/** The icon in front of a callout's title, and its kind's name when it has no title. */
class CalloutHead extends WidgetType {
  constructor(readonly icon: string, readonly name: string) { super(); }
  eq(o: CalloutHead) { return o.icon === this.icon && o.name === this.name; }
  toDOM() {
    const s = document.createElement('span');
    s.className = 'callout-ic';
    s.append(icon(this.icon, 15), this.name);
    return s;
  }
  ignoreEvent() { return false; }
}

/** ![[Note]] on a line of its own: the note, to read here and change there. */
class NoteEmbed extends WidgetType {
  constructor(readonly target: string, readonly sub: string, readonly host: EditorHost) { super(); }
  eq(o: NoteEmbed) { return o.target === this.target && o.sub === this.sub; }
  toDOM(view: EditorView) {
    const box = document.createElement('span');
    box.className = 'md-note markdown';
    void this.host.noteContent(this.target, this.sub).then(el => {
      if (el) box.append(el);
      else { box.classList.add('missing'); box.textContent = `Can’t find ${this.target}${this.sub ? ' › ' + this.sub : ''}`; }
      view.requestMeasure();
    });
    return box;
  }
  ignoreEvent(e: Event) { return !(e.target as HTMLElement).closest?.('.md-wikilink, .md-mdlink'); }
}

type SyntaxNode = ReturnType<typeof syntaxTree>['topNode'];

/** The size of each picture shown before, so its place is kept while it loads again. */
const sizes = new Map<string, [number, number]>();

class Picture extends WidgetType {
  constructor(readonly target: string, readonly host: EditorHost, readonly alt = '', readonly width: number | null = null, readonly pdf: { target: string; sub: string } | null = null) { super(); }
  eq(o: Picture) { return o.target === this.target && o.width === this.width && o.alt === this.alt && !o.pdf === !this.pdf; }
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
      if (this.pdf) {
        wrap.classList.add('md-pdfpic');
        wrap.append(new LinkChip(this.alt, this.pdf.target, this.pdf.sub, false).toDOM());
      }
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
/** What a part of a PDF is called under its picture. */
const pdfName = (target: string, sub: string) => target.split('/').pop()!.replace(/\.pdf$/i, '') + (sub ? ', ' + placeName(sub) : '');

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
    // The whole text, only when something needs it (large notes).
    let all: string | null = null;
    const whole = () => (all ??= state.doc.toString());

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
            const head = state.doc.lineAt(node.from), lead = /^\s*>\s?/.exec(head.text)?.[0].length ?? 0, c = lead ? calloutOf(head.text.slice(lead)) : null;
            if (c && node.node.parent?.name !== 'Blockquote') {
              const last = state.doc.lineAt(node.to).number, at = head.from + lead;
              for (let l = head.number; l <= last; l++) add(state.doc.line(l).from, state.doc.line(l).from, Decoration.line({ class: `md-callout callout-${c.look}${l === head.number ? ' first' : ''}${l === last ? ' last' : ''}` }));
              if (!onActive(at)) add(at, at + c.length, Decoration.replace({ widget: new CalloutHead(c.icon, at + c.length >= head.to ? c.title : '') }));
              if (head.to > at + c.length) add(at + c.length, head.to, Decoration.mark({ class: 'callout-name' }));
              return;
            }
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
        // A page of a PDF, or a part of one.
        if (m[1] === '!' && isPdfTarget(target) && known(target)) {
          const width = pictureWidth(alias), name = width === null && alias ? alias : pdfName(target, sub);
          if (focused && state.selection.ranges.some(r => r.from <= b && r.to >= a)) add(a, b, Decoration.mark({ class: 'md-wikiraw' }));
          picture(a, b, new Picture(target + (sub ? '#' + sub : ''), host, name, width ?? pdfPictureWidth(sub) ?? 640, { target, sub }));
          continue;
        }
        if (editing) {
          add(a, b, Decoration.mark({ class: 'md-wikiraw' }));
          continue;
        }
        if (m[1] === '!' && target && !/\.[a-z0-9]{2,5}$/i.test(target.replace(/\.md$/i, '')) && known(target)) {
          const line = state.doc.lineAt(a);
          if (!line.text.replace(m[0], '').trim()) {
            if (!onActive(a)) add(a, b, Decoration.replace({ widget: new NoteEmbed(target, sub, host) }));
            continue;
          }
        }
        const shown = alias || (target ? target.split('/').pop()! : '') + (sub ? (target ? ' › ' : '') + placeName(sub) : '');
        add(a, b, Decoration.replace({ widget: new LinkChip(shown || target, target, sub, !!target && !known(target)) }));
      }
      // Footnotes: a small number that shows its text when pointed at, and its text at the end of the note.
      for (const m of text.matchAll(/\[\^([^\]\s]+)\](:?)/g)) {
        const a = from + m.index!, b = a + m[0].length;
        if (inCode(a)) continue;
        const def = m[2] && a === state.doc.lineAt(a).from;
        if (def) add(a, b, Decoration.mark({ class: 'md-fndef', attributes: { 'data-fn': m[1], title: 'Back to where it is used' } }));
        else {
          const end = m[2] ? b - 1 : b, hidden = !onActive(a);
          if (hidden) { add(a, a + 2, Decoration.replace({})); add(end - 1, end, Decoration.replace({})); }
          add(hidden ? a + 2 : a, hidden ? end - 1 : end, Decoration.mark({ class: 'md-fnref', attributes: { 'data-fn': m[1], title: footnoteText(whole(), m[1]) || 'This footnote has no text yet' } }));
        }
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
    // %%comments%% are for you: pale here, and left out of the reading view and of PDFs.
    for (const [a, b] of commentsIn(whole())) for (let l = state.doc.lineAt(a).number; l <= state.doc.lineAt(b).number; l++) {
      const line = state.doc.line(l), x = Math.max(a, line.from), y = Math.min(b, line.to);
      if (y > x) add(x, y, Decoration.mark({ class: 'md-comment' }));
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
          // A footnote's number goes to its text, and back.
          const fn = el.closest<HTMLElement>('.md-fnref, .md-fndef');
          if (fn && (fn.classList.contains('md-fndef') ? e.ctrlKey || e.metaKey : true)) {
            const doc = view.state.doc.toString(), id = `[^${fn.dataset.fn}]`, there = fn.classList.contains('md-fndef') ? doc.indexOf(id) : doc.search(new RegExp(`^${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`, 'm'));
            if (there >= 0) {
              e.preventDefault();
              const pos = view.state.doc.lineAt(there).to;
              view.dispatch({ selection: EditorSelection.cursor(fn.classList.contains('md-fndef') ? there + id.length : pos), scrollIntoView: true });
              view.focus();
              return true;
            }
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

/** The words of the find bar. */
const PHRASES = {
  Find: 'Find', Replace: 'Replace with', next: 'Next', previous: 'Previous', all: 'Select all', 'match case': 'Match case', regexp: 'Pattern', 'by word': 'Whole words', replace: 'Replace', 'replace all': 'Replace all', close: 'Close',
};

/** Tab: a list item or selected lines go in; in running text it is a tab where the cursor is, not a moved line. */
const tab = (view: EditorView) => {
  const r = view.state.selection.main, line = view.state.doc.lineAt(r.head);
  if (!r.empty || /^\s*([-*+]|\d+[.)]|>)\s/.test(line.text)) return indentMore(view);
  view.dispatch(view.state.replaceSelection('\t'), { userEvent: 'input', scrollIntoView: true });
  return true;
};

/** Ctrl+K: [words](address), with the cursor where the address goes (or the words, when none are selected). */
const webLink = (view: EditorView) => {
  const r = view.state.selection.main, text = view.state.sliceDoc(r.from, r.to), web = /^https?:\/\/\S+$/.test(text);
  view.dispatch({ changes: { from: r.from, to: r.to, insert: web ? `[](${text})` : `[${text}]()` }, selection: { anchor: r.from + (web || !text ? 1 : text.length + 3) }, userEvent: 'input' });
  return true;
};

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

/** Formatted text becomes Markdown. In code, in a table and over a selected word (an address makes a link) it stays plain. */
function pasteFormatted(e: ClipboardEvent, view: EditorView): boolean {
  const html = e.clipboardData?.getData('text/html') ?? '', plain = e.clipboardData?.getData('text/plain') ?? '', { state } = view, r = state.selection.main;
  if (!html || inTable(view) || /^https?:\/\/\S+$/.test(plain.trim())) return false;
  for (let n = syntaxTree(state).resolveInner(r.from, -1); n.parent; n = n.parent) if (/Code/.test(n.name)) return false;
  const md = htmlToMarkdown(html, plain);
  if (!md) return false;
  e.preventDefault();
  view.dispatch(state.replaceSelection(md), { userEvent: 'input.paste', scrollIntoView: true });
  return true;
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
    autocompletion({ override: [linkCompletion(host), slashMenu(what => host.slash(what))], icons: false, addToOptions: [slashIcons], tooltipClass: () => 'nv-complete' }),
    EditorState.phrases.of(PHRASES),
    // A sign typed over selected words goes around them (as in Obsidian), instead of in their place.
    EditorView.inputHandler.of((view, _from, _to, text) => {
      if (!/^[*_`~=$]$/.test(text) || view.composing || view.state.selection.ranges.some(r => r.empty)) return false;
      view.dispatch(view.state.changeByRange(r => ({ changes: [{ from: r.from, insert: text }, { from: r.to, insert: text }], range: EditorSelection.range(r.from + 1, r.to + 1) })), { userEvent: 'input.type' });
      return true;
    }),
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
      { key: 'Mod-k', run: webLink },
      { key: 'Mod-h', run: view => { openSearchPanel(view); (view.dom.querySelector('.cm-search [name=replace]') as HTMLInputElement | null)?.select(); return true; } },
    ])),
    keymap.of([...closeBracketsKeymap, ...completionKeymap, ...searchKeymap, ...defaultKeymap, ...historyKeymap, { key: 'Tab', run: tab, shift: indentLess }]),
    EditorView.updateListener.of(u => {
      if (u.docChanged) host.changed(u.state.doc.toString());
      if (u.docChanged || u.selectionSet) host.selected();
    }),
    EditorView.domEventHandlers({
      paste(e, view) {
        const files = picturesIn(e.clipboardData);
        if (!files.length) return pasteFormatted(e, view);
        e.preventDefault();
        void addPictures(view, host, files);
        return true;
      },
      drop(e, view) {
        // Words dragged here from the PDF beside the note come as a quote with a link back.
        const quote = e.dataTransfer?.types.includes('application/x-ink-quote') ? host.draggedQuote() : '';
        if (quote) {
          e.preventDefault();
          const at = view.state.doc.lineAt(view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.doc.length);
          const insert = (at.text.trim() ? '\n\n' : '') + quote + '\n';
          view.dispatch({ changes: { from: at.to, insert }, selection: { anchor: at.to + insert.length } });
          view.focus();
          return true;
        }
        const files = picturesIn(e.dataTransfer);
        if (!files.length) return false;
        e.preventDefault();
        void addPictures(view, host, files, view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? undefined);
        return true;
      },
    }),
  ];
}
