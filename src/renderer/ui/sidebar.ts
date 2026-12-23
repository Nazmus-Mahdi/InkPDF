// Left sidebar: page thumbnails, the document outline (bookmarks) and the notes list.
import type { DocViewer } from '../pdf/viewer';
import { colorName, type Note } from '../notes';
import { invert, mul } from '../canvas/layer';
import { clear, h, icon } from './dom';
import type { Bookmark } from '../pdf/bookmarks';

const THUMB_W = 132;

export class Sidebar {
  readonly el: HTMLElement;
  private tabs: HTMLDivElement;
  private body: HTMLDivElement;
  private mode: 'pages' | 'outline' | 'notes' = 'pages';
  private thumbs: HTMLButtonElement[] = [];
  private io: IntersectionObserver | null = null;
  private rendered = new Set<number>();
  /** Each drawn thumbnail: the page as the PDF has it, and what was drawn over it. */
  private drawn = new Map<number, { page: HTMLCanvasElement; shown: HTMLCanvasElement; toPx: number[]; ink: string[] }>();
  /** Your annotations, drawn on the thumbnails too. */
  ink: { objects(i: number): string[]; draw(i: number, ctx: CanvasRenderingContext2D, toPx: number[]): Promise<void> } | null = null;
  private inkTimer = 0;
  private gen = 0;
  /** The notes list: all annotations of the document. */
  notesSource: (() => Promise<Note[]>) | null = null;
  /** The notes list's search text and type filter, kept while the list is rebuilt. */
  notesQuery = '';
  notesKind: NoteKind = 'all';
  onJumpToNote: ((n: Note) => void) | null = null;
  onNotesToNote: (() => void) | null = null;
  onExportNotes: (() => void) | null = null;
  /** Your own bookmarks (Ctrl+D), shown above the document outline and on the thumbnails. */
  bookmarksSource: (() => Bookmark[]) | null = null;
  /** Right-click on one of your bookmarks (page index, pointer position). */
  onBookmarkMenu: ((page: number, x: number, y: number) => void) | null = null;
  /** Right-click on a page thumbnail (page index, pointer position). */
  onPageMenu: ((i: number, x: number, y: number) => void) | null = null;
  /** A thumbnail was dragged: move page `from` so that it ends up at index `to` (both 0-based). */
  onMovePage: ((from: number, to: number) => void) | null = null;
  private drag: { from: number; id: number; x: number; y: number; on: boolean; ins: number } | null = null;
  private dropLine: HTMLDivElement | null = null;
  private justDragged = false;
  private scrollTimer = 0;

  constructor(private view: DocViewer) {
    this.el = h('aside', { class: 'sidebar', 'aria-label': 'Pages and outline' });
    this.tabs = h('div', { class: 'side-tabs', role: 'tablist' });
    this.body = h('div', { class: 'side-body' });
    this.el.append(this.tabs, this.body);
    this.renderTabs();
    view.eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => this.markCurrent(pageNumber));
    view.eventBus.on('rotationchanging', () => {
      if (this.mode === 'pages') this.build();
    });
  }

  private renderTabs() {
    clear(this.tabs);
    const tab = (id: 'pages' | 'outline' | 'notes', label: string) =>
      h('button', {
        type: 'button',
        role: 'tab',
        class: 'side-tab' + (this.mode === id ? ' on' : ''),
        'aria-selected': String(this.mode === id),
        onclick: () => {
          this.mode = id;
          this.renderTabs();
          this.build();
        },
      }, label);
    this.tabs.append(tab('pages', 'Pages'), tab('outline', 'Contents'), tab('notes', 'Notes'));
  }

  /** Rebuilds for the current document (call after opening). */
  build() {
    this.gen++;
    this.io?.disconnect();
    this.rendered.clear();
    this.drawn.clear();
    this.thumbs = [];
    clear(this.body);
    if (!this.view.doc) return;
    if (this.mode === 'pages') this.buildPages();
    else if (this.mode === 'notes') void this.buildNotes();
    else void this.buildOutline();
  }

  /** Shows the notes list (opens the Notes tab). */
  showNotes() {
    this.mode = 'notes';
    this.renderTabs();
    this.build();
  }

  /** Redraws what shows bookmarks (the Contents list and the thumbnail ribbons). */
  refreshBookmarks() {
    if (this.mode === 'outline' && this.el.offsetParent) this.build();
    const marked = new Set((this.bookmarksSource?.() ?? []).map(b => b.page));
    this.thumbs.forEach((t, i) => t.classList.toggle('marked', marked.has(i)));
  }

  /** Rebuilds the notes list if it is showing (after annotations change). */
  refreshNotes() {
    if (this.mode === 'notes' && this.el.offsetParent) this.build();
  }

  private async buildNotes() {
    const gen = this.gen;
    const notes = (await this.notesSource?.()) ?? [];
    if (gen !== this.gen) return;
    const scroll = this.body.scrollTop;
    clear(this.body);
    if (!notes.length) {
      this.body.append(h('div', { class: 'side-empty' }, icon('annotate', 22), h('p', {}, 'No notes yet. Highlights, drawings and text you add show up here.')));
      return;
    }
    const exportBtn = h('button', { type: 'button', class: 'btn small', title: 'Save the list as a Markdown file', onclick: () => this.onExportNotes?.() }, icon('export', 14), 'Export…');
    const noteBtn = h('button', { type: 'button', class: 'btn small', title: 'Put your highlights and comments in a note, with links back to them', onclick: () => this.onNotesToNote?.() }, icon('newNote', 14), 'To a note…');
    const list = h('div', { class: 'notes', role: 'list' });
    let page = -1;
    for (const n of notes) {
      if (n.page !== page) {
        page = n.page;
        list.append(h('div', { class: 'notes-page' }, `Page ${page + 1}`));
      }
      const color = colorName(n.color);
      list.append(h('button', {
        type: 'button',
        class: 'note',
        role: 'listitem',
        'data-id': n.id,
        'data-kind': kindOf(n.kind),
        'data-search': [n.label, n.text, color, `page ${n.page + 1}`].join(' ').toLowerCase(),
        title: `${n.label}${color ? ', ' + color : ''} on page ${n.page + 1}`,
        onclick: () => this.onJumpToNote?.(n),
      },
      h('span', { class: 'note-ic', style: n.color ? ({ '--c': n.color } as any) : {} }, icon(noteIcon(n), 15)),
      h('span', { class: 'note-body' },
        h('span', { class: 'note-label' }, n.label),
        n.text ? h('span', { class: 'note-text' }, n.text) : null)));
    }
    const count = h('span', { class: 'notes-count' });
    // Search and type filter: they hide rows in place, so typing never loses focus.
    const search = h('input', { type: 'search', class: 'field small notes-search', placeholder: 'Search notes', 'aria-label': 'Search notes', value: this.notesQuery, spellcheck: false });
    const kind = h('select', { class: 'field small notes-kind', 'aria-label': 'Show' },
      ...NOTE_KINDS.map(([id, label]) => h('option', { value: id, selected: id === this.notesKind }, label)));
    const apply = () => {
      this.notesQuery = search.value;
      this.notesKind = kind.value as NoteKind;
      const shown = filterNotes(list, this.notesQuery, this.notesKind);
      count.textContent = shown === notes.length ? (notes.length === 1 ? '1 note' : `${notes.length} notes`) : `${shown} of ${notes.length}`;
    };
    search.addEventListener('input', apply);
    kind.addEventListener('change', apply);
    this.body.append(h('div', { class: 'notes-head' }, count, noteBtn, exportBtn), h('div', { class: 'notes-filter' }, search, kind), list);
    apply();
    this.body.scrollTop = scroll;
  }

  private buildPages() {
    const list = h('div', { class: 'thumbs' });
    this.io = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const i = Number((e.target as HTMLElement).dataset.i);
        if (!this.rendered.has(i)) {
          this.rendered.add(i);
          void this.renderThumb(i, this.gen);
        }
      }
    }, { root: this.body, rootMargin: '400px 0px' });
    for (let i = 0; i < this.view.pageCount; i++) {
      const vp = this.view.pageView(i)?.viewport;
      const ratio = vp ? vp.height / vp.width : 1.294;
      const frame = h('div', { class: 'thumb-frame', style: { width: THUMB_W + 'px', height: Math.round(THUMB_W * ratio) + 'px' } });
      const b = h('button', {
        type: 'button',
        class: 'thumb',
        'data-i': String(i),
        'aria-label': `Page ${i + 1}`,
        onclick: () => {
          if (this.justDragged) return;
          this.view.page = i + 1;
        },
      }, frame, h('span', { class: 'thumb-n' }, String(i + 1)));
      b.addEventListener('pointerdown', e => this.dragStart(e, i));
      b.addEventListener('contextmenu', e => {
        e.preventDefault();
        this.onPageMenu?.(i, e.clientX, e.clientY);
      });
      this.thumbs.push(b);
      b.append(h('span', { class: 'thumb-mark', 'aria-hidden': 'true' }, icon('bookmark', 14)));
      list.append(b);
      this.io.observe(b);
    }
    this.dropLine = h('div', { class: 'drop-line' });
    this.dropLine.hidden = true;
    list.append(this.dropLine);
    list.addEventListener('pointermove', e => this.dragMove(e));
    list.addEventListener('pointerup', e => this.dragEnd(e, true));
    list.addEventListener('pointercancel', e => this.dragEnd(e, false));
    list.addEventListener('lostpointercapture', e => this.dragEnd(e, false));
    this.body.append(list);
    this.refreshBookmarks();
    this.markCurrent(this.view.page);
  }

  // ---------------------------------------------------------------- drag to reorder

  private dragStart(e: PointerEvent, i: number) {
    if (e.button !== 0 || this.view.pageCount < 2 || !this.onMovePage) return;
    this.drag = { from: i, id: e.pointerId, x: e.clientX, y: e.clientY, on: false, ins: i };
  }

  private dragMove(e: PointerEvent) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.on) {
      // A small move is still a click.
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      d.on = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      this.thumbs[d.from]?.classList.add('dragging');
      this.el.classList.add('reordering');
    }
    e.preventDefault();
    d.ins = this.insertionAt(e.clientY);
    this.showDropLine(d.ins, d.from);
    this.autoScroll(e.clientY);
  }

  private dragEnd(e: PointerEvent, drop: boolean) {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    clearInterval(this.scrollTimer);
    if (!d.on) return;
    this.thumbs[d.from]?.classList.remove('dragging');
    this.el.classList.remove('reordering');
    if (this.dropLine) this.dropLine.hidden = true;
    // The click that follows the release must not jump to the dragged page.
    this.justDragged = true;
    setTimeout(() => (this.justDragged = false));
    const to = d.ins > d.from ? d.ins - 1 : d.ins;
    if (drop && to !== d.from) this.onMovePage?.(d.from, to);
  }

  /** The gap the pointer is over: 0 is before the first page, pageCount after the last. */
  private insertionAt(y: number) {
    for (let i = 0; i < this.thumbs.length; i++) {
      const r = this.thumbs[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return i;
    }
    return this.thumbs.length;
  }

  private showDropLine(ins: number, from: number) {
    const line = this.dropLine;
    if (!line) return;
    if (ins === from || ins === from + 1) {
      line.hidden = true;
      return;
    }
    const list = line.parentElement!;
    const lr = list.getBoundingClientRect();
    const before = this.thumbs[ins - 1]?.getBoundingClientRect();
    const after = this.thumbs[ins]?.getBoundingClientRect();
    const y = before && after ? (before.bottom + after.top) / 2 : after ? after.top - 2 : before!.bottom + 2;
    line.style.transform = `translateY(${Math.round(y - lr.top - 1)}px)`;
    line.hidden = false;
  }

  /** Scrolls the page list while dragging near its top or bottom edge. */
  private autoScroll(y: number) {
    clearInterval(this.scrollTimer);
    const r = this.body.getBoundingClientRect();
    const edge = 36;
    const v = y < r.top + edge ? -1 : y > r.bottom - edge ? 1 : 0;
    if (!v) return;
    this.scrollTimer = setInterval(() => {
      this.body.scrollBy(0, v * 12);
      const d = this.drag;
      if (!d?.on) return clearInterval(this.scrollTimer);
      d.ins = this.insertionAt(y);
      this.showDropLine(d.ins, d.from);
    }, 30) as unknown as number;
  }

  private async renderThumb(i: number, gen: number) {
    const doc = this.view.doc;
    if (!doc) return;
    const page = await doc.getPage(i + 1);
    if (gen !== this.gen) return;
    const rotation = (page.rotate + this.view.viewer.pagesRotation) % 360;
    const base = page.getViewport({ scale: 1, rotation });
    const dpr = window.devicePixelRatio || 1;
    const vp = page.getViewport({ scale: (THUMB_W / base.width) * dpr, rotation });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    try {
      await page.render({ canvas, viewport: vp } as any).promise;
    } catch {
      return;
    }
    if (gen !== this.gen) return;
    const frame = this.thumbs[i]?.querySelector('.thumb-frame') as HTMLElement | null;
    if (!frame) return;
    frame.style.height = Math.round(THUMB_W * (vp.height / vp.width)) + 'px';
    const shown = document.createElement('canvas');
    shown.width = canvas.width;
    shown.height = canvas.height;
    this.drawn.set(i, { page: canvas, shown, toPx: mul(vp.transform as number[], invert(page.getViewport({ scale: 1 }).transform as number[])), ink: [] });
    await this.paintThumb(i);
    if (gen !== this.gen) return;
    clear(frame);
    frame.append(shown);
  }

  /** The page and your annotations on it. */
  private async paintThumb(i: number) {
    const t = this.drawn.get(i);
    if (!t) return;
    t.ink = this.ink?.objects(i) ?? [];
    // Off screen first, so the thumbnail never shows half-drawn.
    const c = document.createElement('canvas');
    c.width = t.page.width;
    c.height = t.page.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(t.page, 0, 0);
    if (t.ink.length) await this.ink!.draw(i, ctx, t.toPx).catch(() => {});
    if (this.drawn.get(i) !== t) return;
    const out = t.shown.getContext('2d')!;
    out.clearRect(0, 0, c.width, c.height);
    out.drawImage(c, 0, 0);
  }

  /** Annotations changed: draws the thumbnails they are on again, once you pause. */
  inkChanged() {
    clearTimeout(this.inkTimer);
    this.inkTimer = setTimeout(() => {
      if (this.mode !== 'pages' || !this.el.offsetParent) return;
      for (const [i, t] of this.drawn) {
        const now = this.ink?.objects(i) ?? [];
        if (now.length !== t.ink.length || now.some((s, k) => s !== t.ink[k])) void this.paintThumb(i);
      }
    }, 500) as unknown as number;
  }

  private markCurrent(n: number) {
    for (const t of this.body.querySelectorAll('.thumb.on')) t.classList.remove('on');
    const t = this.thumbs[n - 1];
    if (!t) return;
    t.classList.add('on');
    if (this.el.offsetParent) {
      const br = this.body.getBoundingClientRect(), tr = t.getBoundingClientRect();
      if (tr.top < br.top || tr.bottom > br.bottom) t.scrollIntoView({ block: 'nearest' });
    }
  }

  private async buildOutline() {
    const doc = this.view.doc!;
    const gen = this.gen;
    const outline = await doc.getOutline();
    if (gen !== this.gen) return;
    const marks = this.bookmarksSource?.() ?? [];
    if (marks.length) {
      const list = h('div', { class: 'marks', role: 'list', 'aria-label': 'Your bookmarks' });
      for (const b of marks) {
        const item = h('button', {
          type: 'button',
          class: 'mark-item',
          role: 'listitem',
          title: `${b.title} (right-click to rename or remove)`,
          onclick: () => { this.view.page = b.page + 1; },
        }, icon('bookmark', 15), h('span', { class: 'mark-t' }, b.title), h('span', { class: 'mark-n' }, String(b.page + 1)));
        item.addEventListener('contextmenu', e => {
          e.preventDefault();
          this.onBookmarkMenu?.(b.page, e.clientX, e.clientY);
        });
        list.append(item);
      }
      this.body.append(h('div', { class: 'notes-page' }, 'Your bookmarks'), list);
      if (outline?.length) this.body.append(h('div', { class: 'notes-page' }, 'Contents'));
    } else {
      this.body.append(h('p', { class: 'marks-hint' }, 'Press Ctrl+D to bookmark the page you are on.'));
    }
    if (!outline?.length) {
      if (!marks.length) this.body.append(h('div', { class: 'side-empty' }, icon('outline', 22), h('p', {}, 'This document has no outline.')));
      return;
    }
    const render = (items: any[], depth: number): HTMLElement => {
      const ul = h('ul', { class: 'tree', role: depth ? 'group' : 'tree' });
      for (const it of items) {
        const kids = it.items?.length ? render(it.items, depth + 1) : null;
        const toggle = kids
          ? h('button', { type: 'button', class: 'twisty', 'aria-label': 'Expand', onclick: (e: Event) => { e.stopPropagation(); li.classList.toggle('open'); } }, icon('next', 14))
          : h('span', { class: 'twisty-sp' });
        const label = h('button', {
          type: 'button',
          class: 'tree-item' + (it.bold ? ' bold' : '') + (it.italic ? ' italic' : ''),
          style: { paddingLeft: 4 + depth * 14 + 'px' },
          title: it.title,
          onclick: () => {
            if (it.dest) void this.view.linkService.goToDestination(it.dest);
            else if (it.url) window.open(it.url, '_blank');
          },
        }, toggle, h('span', { class: 'tree-t' }, it.title));
        const li = h('li', { role: 'treeitem', class: depth === 0 && items.length < 12 ? 'open' : '' }, label, kids);
        ul.append(li);
      }
      return ul;
    };
    this.body.append(render(outline, 0));
  }
}

function noteIcon(n: Note): string {
  switch (n.kind) {
    case 'ink': return 'pen';
    case 'highlight':
    case 'texthl': return n.label === 'Underline' ? 'underline' : n.label === 'Strike-through' ? 'strike' : 'highlighter';
    case 'text': return 'text';
    case 'equation': return 'equation';
    case 'graph': return 'graph';
    case 'image': return 'image';
    case 'shape':
      return ({ Rectangle: 'rect', Ellipse: 'ellipse', Triangle: 'triangle', Line: 'line', Arrow: 'arrow' } as Record<string, string>)[n.label] ?? 'shape';
    default: return 'annotate';
  }
}

// ---------------------------------------------------------------- notes list filter

type NoteKind = 'all' | 'highlight' | 'ink' | 'text' | 'shape' | 'picture';
const NOTE_KINDS: [NoteKind, string][] = [['all', 'All'], ['highlight', 'Highlights'], ['ink', 'Pen'], ['text', 'Text'], ['shape', 'Shapes'], ['picture', 'Pictures and math']];

function kindOf(kind: string): NoteKind {
  if (kind === 'highlight' || kind === 'texthl') return 'highlight';
  if (kind === 'ink') return 'ink';
  if (kind === 'text' || kind === 'comment') return 'text';
  if (kind === 'shape' || kind === 'measure') return 'shape';
  return 'picture';
}

/** Shows only the rows that match every word of the query and the type; returns how many show. */
function filterNotes(list: HTMLElement, query: string, kind: NoteKind): number {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  let shown = 0;
  let header: HTMLElement | null = null;
  let any = false;
  const close = () => { if (header) header.hidden = !any; };
  for (const el of [...list.children] as HTMLElement[]) {
    if (el.classList.contains('notes-page')) {
      close();
      header = el;
      any = false;
      continue;
    }
    const ok = (kind === 'all' || el.dataset.kind === kind) && words.every(w => (el.dataset.search ?? '').includes(w));
    el.hidden = !ok;
    if (ok) { shown++; any = true; }
  }
  close();
  return shown;
}
