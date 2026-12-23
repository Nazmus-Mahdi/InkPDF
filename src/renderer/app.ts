// The window controller: title bar, start screen, document lifecycle, saving, printing,
// search, zoom, drag and drop, and keyboard shortcuts.
import { FabricImage, type FabricObject, Textbox } from 'fabric';
import type { InkApi } from '../main/preload';
import { Annotations } from './canvas/annotations';
import type { PageLayer } from './canvas/layer';
import { HIGHLIGHT_COLORS, LINE_COLORS, lineColor, loadToolSettings, resetToolSettings, toolSettings, saveToolSettings } from './canvas/settings';
import type { ToolName } from './canvas/tool';
import { makeGraph } from './math/graph';
import { Presenter } from './ui/present';
import { makeEquation } from './math/latex';
import { ZoomBox } from './ui/zoomBox';
import { PDFDocument } from '@cantoo/pdf-lib';
import { CanvasView, type CanvasBg } from './canvas/canvasView';
import { customStamps, forgetStamp, makeStamp, rememberStamp, stampName, STAMPS, type StampSpec } from './canvas/stamps';
import { stampDialog } from './ui/stampDialog';
import { dropUnreachable, readInk, writeInk, type CanvasMeta } from './pdf/pdfio';
import { rotateObjects } from './canvas/rotateObjects';
import { addSpace, rotatePage as rotatePageInDoc } from './pdf/templates';
import { appendPage, CELL, displayedSize, drawTemplate, insertPage, makePagesPdf, setUserUnit, sizeFromChoice, type NewDocSpec } from './pdf/templates';
import { duplicatePage as duplicatePageInDoc } from './pdf/templates';
import { uid } from './core/util';
import { spaceDialog, insertPageDialog, newDocDialog } from './ui/pageDialogs';
import { compressPdf, type CompressLevel } from './pdf/compress';
import { pdfjsLib } from './pdf/pdfjs';
import { addInvisibleText, ocrFont, placeWords, recognize, type PlacedWord } from './pdf/ocr';
import { describePages, extractPages, insertPdf, parsePageRange, unmarkInk } from './pdf/combine';
import { SplitView, type SplitSource } from './ui/splitView';
import { NotesView } from './vault/notesView';
import { DocViewer } from './pdf/viewer';
import { cleanBookmarks, remapBookmarks, type Bookmark } from './pdf/bookmarks';
import { movePage as movePageInDoc } from './pdf/templates';
import { TabBar } from './ui/tabbar';
import { clear, h, icon } from './ui/dom';
import { equationDialog, graphDialog } from './ui/mathDialogs';
import { collectNotes, notesToMarkdown, type Note, type PageText } from './notes';
import { selectedPlace, showPlace, showRect } from './pdf/places';
import { pngOf } from './pdf/png';
import { markBlock, marksBlock, placeOf, quoteBlock } from './quote';
import { cleanText } from './ui/cleanCopy';
import { commandsIn, searchCommands, type Command } from './ui/commands';
import { AutoScroll } from './ui/autoScroll';
import { MiniBar } from './ui/miniBar';
import { LaserBar } from './ui/laserBar';
import { ReadAloud } from './ui/readAloud';
import { closeMenu, promptDialog, showDialog, showMenu, toast, type MenuItem } from './ui/overlay';
import { placeFor, rememberPlace } from './ui/places';
import { Rail } from './ui/rail';
import { iconAt } from './canvas/icons';
import { COMMENT_COLORS, makeComment } from './canvas/tools/comment';
import { pagePng } from './pdf/pagePicture';
import { NUMBER_PLACES, NUMBER_STYLES, addPageNumbers, numberText, type NumberPlace, type NumberStyle } from './pdf/pageNumbers';
import { MEASURE_UNITS, PAPER_SCALE, formatScale, formatValue, measureHook, ratioFor, type MeasureScale, type MeasureUnit } from './canvas/tools/measure';
import { Sidebar } from './ui/sidebar';
import { FocusLine, type FocusSize } from './ui/focusLine';
import { EditText } from './ui/editText';
import { TextBar } from './ui/textBar';
import { RefPreview } from './ui/refPreview';
import { fmtTime, LEAD_IN_MS, micError, Player, Recorder, type AudioClip } from './ui/audio';
import { AudioBar } from './ui/audioBar';
import { NoteCard } from './ui/noteCard';
import { HandwritingIndex, type HwHit } from './ui/handwriting';
import { makeVoice } from './canvas/tools/voice';
import { forgetSignature, savedSignature, signatureDialog } from './ui/signature';
import { selectedTextRects, type MarkStyle } from './canvas/textHighlight';
import { Ruler } from './ui/ruler';

declare global {
  interface Window {
    ink: InkApi;
  }
}

const api = window.ink;
/** Resolution of Copy area as picture, and its size cap (pixels). */
const SNIP_DPI = 220;
const SNIP_MAX_PX = 24e6;
type Box = { x: number; y: number; w: number; h: number };

interface OpenDoc {
  path: string;
  name: string;
  base: Uint8Array;
  password?: string;
  hadInk: boolean;
  /** Your own bookmarks (Ctrl+D), saved into the file. */
  bookmarks: Bookmark[];
  /** Recordings: audio notes linked to ink, and voice notes. Saved inside the PDF. */
  audio: AudioClip[];
}

/** One open document: its own viewer, annotations, rail and sidebar. Only the active tab is shown. */
interface DocTab {
  id: number;
  pane: HTMLElement;
  container: HTMLDivElement;
  view: DocViewer;
  ann: Annotations;
  rail: Rail;
  sidebar: Sidebar;
  quick: HTMLElement[];
  doc: OpenDoc | null;
  dirty: boolean;
  /** Set while the document is an infinite canvas. */
  canvas: CanvasView | null;
  /** Counts edits, so a save can tell whether something changed while it was running. */
  rev: number;
}

/** Blank space around an infinite canvas drawing when it is saved as a page. */
const CANVAS_MARGIN = 24;

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

/** The developer's links in the About box. */
const ABOUT_LINKS: [string, string][] = [
  ['GitHub', 'https://github.com/Nazmus-Mahdi'],
  ['LinkedIn', 'https://www.linkedin.com/in/nazmus-sakib-mahdi-b11112363/'],
  ['Facebook', 'https://www.facebook.com/nazmus.sakib.mahdi/'],
];

export class App {
  private root = document.getElementById('app')!;
  /** Reading focus: dims all but a band of lines around the pointer (F). */
  private focusLine!: FocusLine;
  private editText!: EditText;
  private busy = false;
  private textBar!: TextBar;
  private bar!: MiniBar;
  private reader!: ReadAloud;
  private scroller!: AutoScroll;
  private laserBar!: LaserBar;
  /** Opens on a click on a comment or a text highlight. */
  private card!: NoteCard;
  /** Popup that shows where a link in the PDF points (citations, figures) while you hover it. */
  private refPreview!: RefPreview;
  /** The see-through straightedge for drawing straight lines (R). */
  private ruler!: Ruler;
  private tabs: DocTab[] = [];
  /** Notes mode (Obsidian-style vault of Markdown notes). */
  private nv!: NotesView;
  private tab!: DocTab;
  private nextTabId = 1;
  private tabbar!: TabBar;
  /** Files opened from outside (Explorer, other windows) wait here while another one loads. */
  private openQueue: Promise<void> = Promise.resolve();
  private closingWindow = false;
  // The active tab's document and tools. Everything below works on the active tab.
  private get doc() { return this.tab.doc; }
  private set doc(d: OpenDoc | null) { this.tab.doc = d; }
  private get dirty() { return this.tab.dirty; }
  private get view() { return this.tab.view; }
  private get ann() { return this.tab.ann; }
  private get rail() { return this.tab.rail; }
  private get sidebar() { return this.tab.sidebar; }
  private get canvas() { return this.tab.canvas; }
  private set canvas(c: CanvasView | null) { this.tab.canvas = c; }
  private el = {} as {
    titlebar: HTMLElement;
    name: HTMLElement;
    state: HTMLElement;
    sideBtn: HTMLButtonElement;
    center: HTMLElement;
    pageIn: HTMLInputElement;
    pageCount: HTMLElement;
    zoomBtn: HTMLButtonElement;
    fitBtn: HTMLButtonElement;
    /** Notes mode on/off (title bar). */
    notesBtn: HTMLButtonElement;
    /** Split view on/off (title bar). */
    splitBtn: HTMLButtonElement;
    quick: HTMLDivElement;
    annotBtn: HTMLButtonElement;
    saveBtn: HTMLButtonElement;
    searchBtn: HTMLButtonElement;
    more: HTMLButtonElement;
    stage: HTMLElement;
    /** The active tab's scrolling area. */
    container: HTMLDivElement;
    start: HTMLElement;
    recent: HTMLElement;
    findbar: HTMLElement;
    findInput: HTMLInputElement;
    hwChip: HTMLButtonElement;
    findCount: HTMLElement;
    loading: HTMLElement;
    drop: HTMLElement;
  };
  private findOpts = { caseSensitive: false, entireWord: false };

  async init() {
    loadToolSettings();
    resetToolSettings();
    // Page colour is no longer remembered between launches (an older version stored it).
    localStorage.removeItem('ink.pageColor');
    this.buildShell();
    this.applyPageColor();
    this.ruler = new Ruler(this.el.stage);
    measureHook.scale = () => this.measureScale();
    this.bar = new MiniBar(this.el.stage);
    this.reader = new ReadAloud(this.bar, () => this.nothingToRead());
    this.scroller = new AutoScroll(this.bar);
    this.laserBar = new LaserBar(this.bar, {
      ann: () => this.ann, off: () => this.setAnnotating(false),
      options: () => (this.rail.optionsOpen ? this.rail.closeFlyout() : this.rail.openFlyout('laser', this.el.annotBtn)),
    });
    this.textBar = new TextBar(this.el.stage, () => this.el.container, () => !!this.doc && !this.canvas && !this.ann.annotating, (c, style) => void this.highlightText(c, style), () => void this.quoteToNote());
    this.audioBar = new AudioBar(this.el.stage);
    this.card = new NoteCard(this.root);
    this.refPreview = new RefPreview(() => (this.doc && !this.canvas ? this.view : null), () => !this.ann.annotating);
    this.activate(this.createTab());
    this.focusLine = new FocusLine(this.el.stage);
    this.editText = new EditText({
      stage: this.el.stage,
      view: () => this.view,
      source: () => (this.doc && !this.canvas ? { base: this.doc.base, password: this.doc.password } : null),
      apply: edit => this.changePages(edit, i => i, this.view.page - 1, '', {}, true),
      onStop: () => this.el.container.focus({ preventScroll: true }),
    });
    this.wireWindow();
    const init = await api.initial();
    this.root.classList.toggle('dev', !!init.dev);
    if (init.file) await this.openPath(init.file);
    else if (init.newDoc) await this.newDocument(init.newDoc as NewDocSpec);
    else await this.showStart();
  }

  // ================================================================== shell

  private buildShell() {
    const tb = (name: string, title: string, onClick: (e: MouseEvent) => void, cls = '') =>
      h('button', { type: 'button', class: 'tb ' + cls, title, 'aria-label': title, onclick: onClick }, icon(name, 18));

    const logo = h('button', { type: 'button', class: 'logo', title: 'About Ink PDF', 'aria-label': 'About Ink PDF', onclick: () => this.about() });
    logo.innerHTML = LOGO_HTML;
    this.el.sideBtn = tb('sidebar', 'Pages and contents', () => this.toggleSidebar(), 'doc-only pdf-only');
    this.el.name = h('span', { class: 'docname' }, 'Ink PDF');
    this.el.state = h('span', { class: 'docstate' });

    this.el.pageIn = h('input', { class: 'page-in', type: 'text', inputmode: 'numeric', 'aria-label': 'Page number', value: '1' });
    this.el.pageCount = h('span', { class: 'page-count' }, '/ 0');
    this.el.pageIn.addEventListener('change', () => {
      const n = parseInt(this.el.pageIn.value, 10);
      if (Number.isFinite(n)) this.view.page = n;
      this.el.pageIn.value = String(this.view.page);
      this.el.container.focus();
    });
    this.el.pageIn.addEventListener('focus', () => this.el.pageIn.select());
    this.el.pageIn.addEventListener('keydown', e => {
      if (e.key === 'Enter') this.el.pageIn.dispatchEvent(new Event('change'));
      if (e.key === 'Escape') {
        this.el.pageIn.value = String(this.view.page);
        this.el.container.focus();
      }
    });
    this.el.zoomBtn = h('button', { type: 'button', class: 'zoom-btn', title: 'Zoom options', onclick: () => this.zoomMenu() }, h('span', {}, '100%'), icon('chevronDown', 14));
    this.el.center = h('div', { class: 'tb-center doc-only' },
      h('div', { class: 'pill pdf-only' }, this.el.pageIn, this.el.pageCount),
      h('div', { class: 'tsep pdf-only' }),
      tb('zoomOut', 'Zoom out (Ctrl+−)', () => this.zoomBy(-1)),
      this.el.zoomBtn,
      tb('zoomIn', 'Zoom in (Ctrl++)', () => this.zoomBy(1)),
      h('div', { class: 'tsep opt' }),
      (this.el.fitBtn = tb('fitPage', 'Fit to page', () => this.toggleFit(), 'opt')),
      tb('rotateRight', 'Rotate page clockwise', () => this.view.rotate(90), 'opt pdf-only'),
      (this.el.splitBtn = tb('split', 'Split view (Ctrl+\\)', () => void this.toggleSplit(), 'opt pdf-only split-btn')),
    );

    this.el.searchBtn = tb('search', 'Find (Ctrl+F)', () => (this.el.findbar.hidden ? this.openFind() : this.closeFind()), 'doc-only pdf-only');
    // Pen, highlighter and eraser are one click away; they share a group with Annotate.
    this.el.quick = h('div', { class: 'quick', role: 'group', 'aria-label': 'Quick tools' });
    this.el.annotBtn = h('button', { type: 'button', class: 'annot-btn', title: 'Annotate (A)', 'aria-pressed': 'false', onclick: () => this.toggleAnnotate() }, icon('annotate', 17), h('span', {}, 'Annotate'));
    this.el.saveBtn = tb('save', 'Save (Ctrl+S)', () => void this.save(), 'doc-only');
    this.el.more = tb('more', 'More options', () => this.moreMenu());
    this.el.notesBtn = h('button', { type: 'button', class: 'notes-btn', title: 'Notes (Ctrl+Shift+O)', 'aria-pressed': 'false', onclick: () => void this.notesButton() }, icon('notebook', 17), h('span', {}, 'Notes'));

    this.el.titlebar = h('header', { class: 'titlebar' },
      h('div', { class: 'tb-left' }, logo, this.el.sideBtn, h('div', { class: 'title' }, this.el.name, this.el.state)),
      this.el.center,
      h('div', { class: 'tb-right' }, this.el.notesBtn, this.el.searchBtn, h('div', { class: 'annot-group doc-only' }, this.el.quick, this.el.annotBtn), this.el.saveBtn, this.el.more, h('div', { class: 'wco' })),
    );

    // Stage: one pane per tab (scrolling document and tools), find bar, start screen and overlays.
    this.el.findInput = h('input', { type: 'search', class: 'find-in', placeholder: 'Find in document', 'aria-label': 'Find in document', spellcheck: false });
    this.el.findCount = h('span', { class: 'find-count' });
    const caseBtn = h('button', { type: 'button', class: 'fb toggle', title: 'Match case', 'aria-pressed': 'false' }, icon('caseSensitive', 17));
    const wordBtn = h('button', { type: 'button', class: 'fb toggle', title: 'Whole words', 'aria-pressed': 'false' }, icon('wholeWord', 17));
    caseBtn.onclick = () => { this.findOpts.caseSensitive = !this.findOpts.caseSensitive; caseBtn.classList.toggle('on', this.findOpts.caseSensitive); this.runFind(); };
    wordBtn.onclick = () => { this.findOpts.entireWord = !this.findOpts.entireWord; wordBtn.classList.toggle('on', this.findOpts.entireWord); this.runFind(); };
    this.el.hwChip = h('button', { type: 'button', class: 'find-hw', title: 'Matches in your handwriting: click to go to the next one', onclick: () => void this.nextHw() });
    this.el.hwChip.hidden = true;
    this.el.findbar = h('div', { class: 'findbar', role: 'search' },
      icon('search', 16), this.el.findInput, this.el.findCount, this.el.hwChip,
      caseBtn, wordBtn,
      h('div', { class: 'vsep' }),
      h('button', { type: 'button', class: 'fb', title: 'Previous (Shift+Enter)', onclick: () => this.runFind(true, true) }, icon('chevronUp', 17)),
      h('button', { type: 'button', class: 'fb', title: 'Next (Enter)', onclick: () => this.runFind(true) }, icon('chevronDown', 17)),
      h('button', { type: 'button', class: 'fb', title: 'Close (Esc)', onclick: () => this.closeFind() }, icon('close', 17)),
    );
    this.el.findbar.hidden = true;
    this.el.findInput.addEventListener('input', () => this.runFind());
    this.el.findInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.runFind(true, e.shiftKey); }
      if (e.key === 'Escape') { e.preventDefault(); this.closeFind(); }
    });

    this.el.recent = h('div', { class: 'recent' });
    this.el.start = h('div', { class: 'start' },
      h('div', { class: 'start-card' },
        h('div', { class: 'start-hero' },
          h('div', { class: 'start-logo' }, h('img', { src: 'icon.png', alt: '', draggable: 'false' })),
          h('h1', {}, 'Ink PDF'),
          h('p', {}, 'Read comfortably. Annotate when you need to.'),
          h('div', { class: 'start-grid' },
            h('div', { class: 'start-col' },
              h('div', { class: 'start-col-head' }, icon('file', 16), 'PDF'),
              h('button', { type: 'button', class: 'start-opt primary', onclick: () => void this.openDialog() }, icon('folderOpen', 20), h('span', {}, h('b', {}, 'Open PDF'), h('small', {}, 'Read and annotate a file'))),
              h('button', { type: 'button', class: 'start-opt', onclick: () => void this.newDocDialog() }, icon('newPdf', 20), h('span', {}, h('b', {}, 'Create PDF'), h('small', {}, 'Blank pages or an infinite canvas'))),
            ),
            h('div', { class: 'start-col' },
              h('div', { class: 'start-col-head' }, icon('notebook', 16), 'Notes'),
              h('button', { type: 'button', class: 'start-opt primary', onclick: () => void this.openNotesDialog() }, icon('folder', 20), h('span', {}, h('b', {}, 'Open notes'), h('small', {}, 'A folder of notes, like an Obsidian vault'))),
              h('button', { type: 'button', class: 'start-opt', onclick: () => void this.createNotes() }, icon('newNote', 20), h('span', {}, h('b', {}, 'Create notes'), h('small', {}, 'Start a new notes folder'))),
            ),
          ),
          h('p', { class: 'start-hint' }, 'or drop a PDF anywhere in this window'),
        ),
        this.el.recent,
      ),
    );
    this.el.loading = h('div', { class: 'loading' }, h('div', { class: 'spinner' }), h('span', {}, 'Opening…'));
    this.el.loading.hidden = true;
    this.el.drop = h('div', { class: 'drop' }, h('div', { class: 'drop-card' }, icon('file', 28), h('span', {}, 'Drop to open')));
    this.el.drop.hidden = true;
    this.el.stage = h('main', { class: 'stage' }, this.el.findbar, this.el.start, this.el.loading, this.el.drop);

    this.tabbar = new TabBar({
      select: id => this.selectTab(id),
      close: id => void this.closeTab(this.tabs.find(t => t.id === id)),
      closeOthers: id => void this.closeOtherTabs(id),
      reopen: () => void this.reopenTab(),
      canReopen: () => this.closed.length > 0,
      showInFolder: id => {
        const p = this.tabs.find(t => t.id === id)?.doc?.path;
        if (p) void api.showInFolder(p);
      },
      open: () => void this.openDialog(),
    });
    this.nv = new NotesView({
      openPdf: (p, sub) => void this.openPdfAt(p, sub),
      draggedQuote: () => this.quoteOfSelection()?.() ?? '',
      activePdf: () => this.activePdf(),
      leave: () => this.leaveNotes(),
      dirtyChanged: () => {
        this.syncWindow();
        for (const x of this.splits.values()) x.noteChanged();
      },
      pdfOpen: p => this.tabs.some(t => t.doc?.path && t.doc.path.toLowerCase() === p.toLowerCase()),
      besidePdf: () => void this.noteBesidePdf(),
      setTitle: t => {
        this.el.name.textContent = t;
        this.el.name.title = this.nv.vault?.path ?? '';
        api.setTitle(`${t} – Ink PDF`);
      },
    });
    const body = h('div', { class: 'body' }, this.el.stage, this.nv.el);
    clear(this.root);
    this.root.append(this.el.titlebar, this.tabbar.el, body);
    this.root.classList.add('no-doc');
  }

  // ================================================================== start screen

  private async showStart() {
    this.root.classList.add('no-doc');
    this.el.start.hidden = false;
    api.setTitle('Ink PDF');
    this.el.name.textContent = 'Ink PDF';
    const [list, vaults] = await Promise.all([api.recent(), api.vault.recent()]);
    clear(this.el.recent);
    if (vaults.length) {
      const vl = h('div', { class: 'recent-list' });
      for (const v of vaults.slice(0, 6)) {
        const row = h('div', { class: 'recent-row vault', role: 'button', tabindex: '0', title: v.path },
          h('div', { class: 'file-ico notes' }, icon('notebook', 18)),
          h('div', { class: 'rr-text' }, h('span', { class: 'rr-name' }, v.name), h('span', { class: 'rr-dir' }, v.dir)),
          v.obsidian ? h('span', { class: 'rr-when obs', title: 'One of your Obsidian vaults. It opens where it is; nothing is copied.' }, 'Obsidian') : h('span', { class: 'rr-when' }, ago(v.opened)),
        );
        const open = () => void this.openRecentVault(v.path);
        row.addEventListener('click', open);
        row.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
        row.addEventListener('contextmenu', e => {
          e.preventDefault();
          showMenu({ x: e.clientX, y: e.clientY }, [
            { label: 'Open', icon: 'folder', action: open },
            { label: 'Remove from list', icon: 'close', action: async () => { await api.vault.removeRecent(v.path); void this.showStart(); } },
          ]);
        });
        vl.append(row);
      }
      this.el.recent.append(h('div', { class: 'recent-head' }, 'Your notes'), vl);
    }
    if (!list.length) return;
    const ul = h('div', { class: 'recent-list' });
    // Several PDFs were open together: one click brings them all back.
    const again = this.lastOpen.filter(p => list.some((r: { path: string }) => r.path === p));
    if (again.length > 1) {
      const all = async () => { for (const p of again) await this.openPath(p); };
      ul.append(h('button', { type: 'button', class: 'recent-row again', title: again.map(p => p.split(/[\\/]/).pop()).join('\n'), onclick: () => void all() },
        h('div', { class: 'file-ico' }, icon('newWindow', 18)),
        h('div', { class: 'rr-text' }, h('span', { class: 'rr-name' }, `Open the ${again.length} PDFs from last time`), h('span', { class: 'rr-dir' }, again.map(p => p.split(/[\\/]/).pop()!.replace(/\.pdf$/i, '')).join(', ')))));
    }
    for (const r of list) {
      const row = h('div', { class: 'recent-row', role: 'button', tabindex: '0', title: r.path },
        h('div', { class: 'file-ico' }, icon('file', 18)),
        h('div', { class: 'rr-text' }, h('span', { class: 'rr-name' }, r.name), h('span', { class: 'rr-dir' }, r.dir)),
        h('span', { class: 'rr-when' }, ago(r.opened)),
      );
      const open = () => void this.openPath(r.path);
      row.addEventListener('click', open);
      row.addEventListener('keydown', e => { if (e.key === 'Enter') open(); });
      row.addEventListener('contextmenu', e => {
        e.preventDefault();
        showMenu({ x: e.clientX, y: e.clientY }, [
          { label: 'Open', icon: 'file', action: open },
          { label: 'Show in folder', icon: 'folderOpen', action: () => void api.showInFolder(r.path) },
          { separator: true },
          { label: 'Remove from list', icon: 'close', action: async () => { await api.removeRecent(r.path); void this.showStart(); } },
        ]);
      });
      ul.append(row);
    }
    this.el.recent.append(h('div', { class: 'recent-head' }, vaults.length ? 'Recent PDFs' : 'Recent'), ul);
  }

  // ================================================================== notes mode

  /** The title-bar Notes button: shows the notes, or asks for a notes folder the first time. */
  private async notesButton() {
    if (this.nv.active) return this.leaveNotes();
    if (this.nv.vault) return this.enterNotes();
    const vaults = await api.vault.recent();
    showMenu(this.el.notesBtn, [
      ...vaults.slice(0, 8).map((v): MenuItem => ({ label: v.name, icon: 'notebook', hint: v.obsidian ? 'Obsidian' : undefined, action: () => void this.openRecentVault(v.path) })),
      ...(vaults.length ? [{ separator: true } as MenuItem] : []),
      { label: 'Open notes…', icon: 'folderOpen', action: () => void this.openNotesDialog() },
      { label: 'Create notes…', icon: 'newNote', action: () => void this.createNotes() },
    ]);
  }

  async openNotesDialog() {
    if (!(await this.nv.confirmLeave())) return;
    const v = await api.vault.pick();
    if (!v) return;
    this.enterNotes();
    await this.nv.open(v);
  }

  async createNotes() {
    if (!(await this.nv.confirmLeave())) return;
    const name = await promptDialog('Create notes', 'Name of the new notes folder', 'My notes', 'Choose where…');
    if (name === null) return;
    const r = await api.vault.create(name);
    if (!r.ok) return void toast('Couldn’t create the notes folder: ' + r.error, 5000);
    if (!r.value) return;
    this.enterNotes();
    await this.nv.open(r.value);
  }

  private async openRecentVault(p: string) {
    if (!(await this.nv.confirmLeave())) return;
    const v = await api.vault.openRecent(p);
    if (!v) {
      toast('That notes folder isn’t there any more');
      void this.showStart();
      return;
    }
    this.enterNotes();
    await this.nv.open(v);
  }

  private enterNotes() {
    this.card.hide();
    this.editText.stop();
    if (!this.el.findbar.hidden) this.closeFind();
    closeMenu();
    this.ann.setSpace(false);
    this.nv.dock();
    this.root.classList.add('notes-mode');
    this.el.notesBtn.classList.add('on');
    this.el.notesBtn.setAttribute('aria-pressed', 'true');
    this.nv.show(true);
  }

  private leaveNotes() {
    if (!this.nv.active) return;
    // An unsaved note stays as it is (not saved, not lost): back in notes it is still there.
    this.nv.show(false);
    this.root.classList.remove('notes-mode');
    this.el.notesBtn.classList.remove('on');
    this.el.notesBtn.setAttribute('aria-pressed', 'false');
    // The title bar goes back to the PDF (or the start screen).
    this.showActive();
  }

  /** A note's link to a PDF: opens it (or its tab) at a page. */
  private async openPdfAt(p: string, sub = '') {
    this.leaveNotes();
    await this.openPath(p);
    const { page, spot, rect, search } = placeOf(sub);
    if (!this.doc || this.canvas || this.doc.path.toLowerCase() !== p.toLowerCase()) return;
    if (!page && search) return this.findWords(search);
    if (!page) return;
    this.view.page = Math.min(Math.max(1, page), this.view.pageCount);
    // A link to exact words, or to a part of the page, shows it for a moment.
    if (page > this.view.pageCount) return;
    if (spot) await showPlace(this.view, page, spot);
    else if (rect) await showRect(this.view, page, rect);
  }

  /** The PDF being read (active tab first), for a note's "Link to the PDF page". */
  private activePdf() {
    const tabs = [this.tab, ...this.tabs.filter(t => t !== this.tab)];
    const t = tabs.find(x => x.doc?.path && !x.canvas);
    return t ? { path: t.doc!.path, name: t.doc!.name, page: t.view.page } : null;
  }

  // ================================================================== tabs

  /** A new, empty tab. It is not shown until it is activated. */
  private createTab(): DocTab {
    // Under the last page: one more page, for when the writing reaches the end.
    const addPage = h('div', { class: 'add-page-row' }, h('button', { type: 'button', class: 'add-page', title: 'A new page like this one, at the end', onclick: () => void this.addPageAtEnd() }, icon('plus', 16), 'Add a page'));
    const container = h('div', { class: 'doc-scroll', tabindex: '0' }, h('div', { class: 'pdfViewer' }), addPage) as HTMLDivElement;
    const pane = h('div', { class: 'tab-pane' }, container);
    pane.hidden = true;
    this.el.findbar.before(pane);
    const view = new DocViewer(container, container.querySelector('.pdfViewer') as HTMLDivElement);
    const ann = new Annotations(view);
    const sidebar = new Sidebar(view);
    sidebar.onPageMenu = (i, x, y) => this.pageMenu(i + 1, x, y);
    sidebar.onMovePage = (from, to) => void this.movePage(from + 1, to + 1);
    sidebar.notesSource = () => this.notes();
    sidebar.ink = { objects: i => ann.pageObjects(i), draw: (i, ctx, m) => ann.drawPage(i, ctx, m) };
    view.keepFit(() => !!tab.doc && !tab.canvas && !pane.hidden && !this.pres?.on);
    sidebar.onJumpToNote = n => void this.jumpToNote(n);
    sidebar.onExportNotes = () => void this.exportNotes();
    sidebar.onNotesToNote = () => void this.marksToNote();
    container.addEventListener('dragstart', e => { if (selectedTextRects(window.getSelection()).size) e.dataTransfer?.setData('application/x-ink-quote', '1'); });
    this.textBar.watch(container);
    const rail = new Rail(pane, ann, {
      equation: () => void this.insertEquation(),
      graph: () => void this.insertGraph(),
      image: anchor => void this.imageMenu(anchor),
      signature: anchor => void this.signatureMenu(anchor),
      edit: o => void this.editObject(this.ann.active!, o),
      play: o => void this.playObject(o),
      record: () => void this.toggleRecording(),
      recording: () => !!this.rec,
      done: () => this.setAnnotating(false),
      activate: t => {
        // The highlighter with words selected: highlight them, like H and as in other readers.
        if (t === 'highlighter' && !this.ann.annotating && !this.canvas && selectedTextRects(window.getSelection()).size) return void this.highlightText();
        this.useTool(t);
      },
      measureScale: how => void this.setMeasureScale(how),
      laserChanged: () => this.laserBar.repaint(),
    });
    const quick = rail.quickButtons(['pen', 'highlighter', 'eraser']);
    const tab: DocTab = { id: this.nextTabId++, pane, container, view, ann, rail, sidebar, quick, doc: null, dirty: false, canvas: null, rev: 0 };
    sidebar.bookmarksSource = () => (tab.canvas ? [] : tab.doc?.bookmarks ?? []);
    sidebar.onBookmarkMenu = (i, x, y) => showMenu({ x, y }, [
      { label: 'Rename…', icon: 'text', action: () => void this.renameBookmark(i) },
      { label: 'Remove bookmark', icon: 'bookmark', action: () => void this.toggleBookmark(i) },
    ]);
    // New tabs open next to the current one.
    const at = this.tab ? this.tabs.indexOf(this.tab) + 1 : this.tabs.length;
    this.tabs.splice(at, 0, tab);
    this.wireViewer(tab);
    this.wireAnnotations(tab);
    container.addEventListener('contextmenu', e => void this.pageContext(tab, e));
    return tab;
  }

  /** Shows a tab and points the title bar, find bar and shortcuts at its document. */
  private activate(tab: DocTab) {
    this.card.hide();
    const prev = this.tab; // undefined at start-up; may be a tab that was just closed
    const old = this.tabs.includes(prev) ? prev : null;
    if (old && old !== tab) {
      this.editText.stop();
      if (!this.el.findbar.hidden) this.closeFind();
      closeMenu();
      old.ann.setSpace(false);
      old.pane.hidden = true;
      old.sidebar.el.remove();
    }
    this.tab = tab;
    tab.pane.hidden = false;
    if (!tab.sidebar.el.isConnected) this.el.stage.before(tab.sidebar.el);
    this.el.container = tab.container;
    this.el.quick.replaceChildren(...tab.quick);
    this.root.classList.toggle('is-canvas', !!tab.canvas);
    if (prev && prev !== tab) this.showActive();
    this.renderTabs();
    this.syncSplitBtn();
    this.laserBar.sync();
  }

  /** Brings the title bar up to date with the active tab after a switch. */
  private showActive() {
    const tab = this.tab;
    const d = tab.doc;
    if (!d) {
      this.syncAnnotateUi(false);
      void this.showStart();
      return;
    }
    this.root.classList.remove('no-doc');
    this.el.start.hidden = true;
    this.el.name.textContent = d.name;
    this.el.name.title = d.path || 'Not saved yet';
    api.setTitle(`${d.name} – Ink PDF`);
    this.showDirty();
    this.syncAnnotateUi(tab.ann.annotating);
    this.placeNote();
    if (tab.canvas) {
      this.updateZoomLabel();
      this.updateFitBtn();
      tab.canvas.host.focus();
      return;
    }
    const v = tab.view;
    // The window may have been resized while the tab was hidden: refit and redraw.
    const sv = v.scaleValue;
    if (typeof sv === 'string' && sv && !Number.isFinite(Number(sv))) v.setScale(sv as any);
    v.viewer.update();
    this.el.pageCount.textContent = `/ ${v.pageCount}`;
    this.el.pageIn.value = String(v.page);
    this.updateZoomLabel();
    this.updateFitBtn();
    if (this.root.classList.contains('side-open')) tab.sidebar.build();
    tab.container.focus();
  }

  private selectTab(id: number) {
    const t = this.tabs.find(x => x.id === id);
    if (!t || this.busy) return;
    // While the right half of split view waits for a pick, clicking a tab fills it.
    const s = this.splits.get(this.tab);
    if (s?.picking && t.doc && !t.canvas) return void s.show(this.splitSource(t));
    if (t === this.tab) return;
    this.activate(t);
  }

  /** Next (1) or previous (-1) tab, wrapping around. */
  private cycleTab(dir: 1 | -1) {
    if (this.tabs.length < 2 || this.busy) return;
    const i = this.tabs.indexOf(this.tab);
    this.activate(this.tabs[(i + dir + this.tabs.length) % this.tabs.length]);
  }

  private renderTabs() {
    this.tabbar.render(this.tabs.map(t => ({
      id: t.id,
      name: t.doc?.name ?? (t === this.tab && this.busy ? 'Opening…' : 'New tab'),
      path: t.doc?.path ?? '',
      dirty: t.dirty,
    })), this.tab.id);
    this.root.classList.toggle('has-tabs', this.tabs.length > 1);
  }

  /** Tells the main process which files this window has open and whether any has unsaved changes. */
  private syncWindow() {
    const files = this.tabs.map(t => t.doc?.path ?? '').filter(Boolean);
    api.setFiles(files);
    if (files.length) localStorage.setItem('ink.open', JSON.stringify(files));
    api.setDirty(this.tabs.some(t => t.dirty) || !!this.nv?.unsaved);
  }

  /** Asks to save a tab with unsaved changes. Resolves false when the user cancels. */
  private async confirmClose(tab: DocTab): Promise<boolean> {
    // An audio notes recording in this tab is kept first, so closing asks to save it too.
    if (this.rec?.tab === tab) await this.stopRecording();
    // So is a line of the PDF's text that is still being typed.
    if (tab === this.tab && !(await this.editText.commit())) return false;
    if (!tab.dirty || !tab.doc) return true;
    if (tab !== this.tab) this.activate(tab);
    const choice = await showDialog({
      title: `Save changes to ${tab.doc.name}?`,
      body: h('p', { class: 'msg' }, 'Your annotations will be lost if you don’t save them.'),
      actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'discard', label: 'Don’t save' }, { id: 'save', label: 'Save', primary: true }],
    });
    if (choice === 'save') return this.save();
    return choice === 'discard';
  }

  /** Closes a tab, asking to save first. The last tab goes back to the start screen. */
  async closeTab(tab: DocTab | undefined = this.tab): Promise<boolean> {
    if (!tab || this.busy) return false;
    if (!(await this.confirmClose(tab))) return false;
    this.discardTab(tab);
    return true;
  }

  /** Files of tabs closed in this window, the last one at the end. */
  private closed: string[] = [];

  /** Ctrl+Shift+T: opens the tab that was closed last, on the page it was on. */
  private async reopenTab() {
    const p = this.closed.pop();
    if (p) await this.openPath(p);
    else toast('No closed tab to open again');
  }

  /** The PDFs that were open together last time, for the start screen. Read before this window writes its own. */
  private lastOpen: string[] = (() => { try { return JSON.parse(localStorage.getItem('ink.open') ?? '[]'); } catch { return []; } })();

  private async closeOtherTabs(id: number) {
    for (const t of [...this.tabs]) {
      if (t.id === id) continue;
      if (!(await this.closeTab(t))) return;
    }
    this.selectTab(id);
  }

  /** Removes a tab without asking. */
  private discardTab(tab: DocTab) {
    if (tab.doc?.path) this.closed = [...this.closed.filter(p => p !== tab.doc!.path), tab.doc.path].slice(-20);
    if (this.rec?.tab === tab) this.rec.r.cancel(), (this.rec = null), this.audioBar.hide();
    if (this.player.clip && tab.doc?.audio.includes(this.player.clip)) this.closePlayer();
    this.splits.get(tab)?.close();
    this.splits.delete(tab);
    for (const s of this.splits.values()) s.sourceGone(tab.id);
    this.syncSplitBtn();
    tab.view.close();
    tab.ann.reset({});
    tab.canvas?.dispose();
    tab.canvas = null;
    tab.doc = null;
    tab.dirty = false;
    if (this.tabs.length === 1) {
      // The window stays open on the start screen.
      tab.ann.setAnnotating(false);
      tab.rail.enabled = false;
      this.root.classList.remove('is-canvas', 'annotating');
      if (!this.el.findbar.hidden) this.closeFind();
      this.showActive();
      this.renderTabs();
      this.syncWindow();
      return;
    }
    const i = this.tabs.indexOf(tab);
    this.tabs.splice(i, 1);
    tab.rail.dispose();
    tab.pane.remove();
    tab.sidebar.el.remove();
    if (tab === this.tab) this.activate(this.tabs[Math.min(i, this.tabs.length - 1)]);
    else this.renderTabs();
    this.syncWindow();
  }

  /** Closing the window: asks about each tab with unsaved changes, then closes. */
  private async closeWindow() {
    if (this.closingWindow) return;
    this.closingWindow = true;
    try {
      // A save or page change may still be running: let it finish first.
      for (let n = 0; this.busy && n < 600; n++) await new Promise(r => setTimeout(r, 100));
      // A note with unsaved changes asks first, like a PDF.
      if (this.nv.unsaved) {
        if (!this.nv.active && !this.nv.embedded) this.enterNotes();
        if (!(await this.nv.confirmLeave())) return;
      }
      for (const t of [...this.tabs]) if (!(await this.confirmClose(t))) return;
      api.closeNow();
    } finally {
      this.closingWindow = false;
    }
  }

  /** Opens files one after another, so several arriving at once each get a tab. */
  private queueOpen(p: string) {
    this.openQueue = this.openQueue.then(async () => {
      while (this.busy) await new Promise(r => setTimeout(r, 50));
      await this.openPath(p);
    });
    return this.openQueue;
  }

  // ================================================================== opening

  async openDialog() {
    // Each picked file opens in its own tab.
    for (const p of (await api.openDialog()) ?? []) await this.queueOpen(p);
  }

  /** Opens a PDF in a new tab (or in this tab while it shows the start screen). */
  async openPath(p: string) {
    if (this.busy) return;
    // Opened from Explorer or dropped while notes are on screen: it must not open behind them.
    this.leaveNotes();
    const same = this.tabs.find(t => t.doc?.path && t.doc.path.toLowerCase() === p.toLowerCase());
    if (same) {
      // Already open: show that tab.
      this.activate(same);
      return;
    }
    const prev = this.tab;
    const fresh = !!this.doc;
    this.busy = true;
    if (fresh) {
      this.activate(this.createTab());
      this.root.classList.add('no-doc');
      this.syncAnnotateUi(false);
    }
    this.renderTabs();
    this.el.loading.hidden = false;
    this.el.start.hidden = true;
    try {
      const file = await api.readFile(p);
      const bytes: Uint8Array = file.bytes;
      if (!isPdf(bytes)) throw new Error('This file is not a PDF.');
      let password: string | undefined;
      let ink: Awaited<ReturnType<typeof readInk>> | null = null;
      for (;;) {
        try {
          ink = await readInk(bytes, password);
          if (ink.canvas) break;
          // Reset before opening: open() resolves after 'pagesinit', which starts the page observer.
          this.ann.reset(ink.pages);
          await this.view.open(ink.base.slice(), password);
          break;
        } catch (err: any) {
          if (err instanceof pdfjsLib.PasswordException || err?.name === 'PasswordException') {
            this.el.loading.hidden = true;
            password = (await askPassword(file.name, password !== undefined)) ?? undefined;
            if (password === undefined) throw new Error('cancelled');
            this.el.loading.hidden = false;
            continue;
          }
          throw err;
        }
      }
      this.doc = { path: file.path, name: file.name, base: ink.base, password, hadInk: ink.found > 0 || Object.keys(ink.pages).length > 0, bookmarks: ink.canvas ? [] : cleanBookmarks(ink.bookmarks, this.view.pageCount), audio: ink.audio ?? [] };
      api.opened(file.path);
      if (ink.canvas) await this.enterCanvas(ink.pages[0] ?? [], ink.canvas);
      this.showDoc();
    } catch (err: any) {
      if (err?.message !== 'cancelled') {
        await showDialog({
          title: 'Can’t open this file',
          body: h('p', { class: 'msg' }, friendlyError(err)),
          actions: [{ id: 'ok', label: 'OK', primary: true }],
        });
      }
      if (!this.doc) {
        if (fresh) this.dropFreshTab(prev);
        else await this.showStart();
      }
    } finally {
      this.busy = false;
      this.el.loading.hidden = true;
      this.renderTabs();
      this.syncWindow();
    }
  }

  /** A new tab whose document didn't open goes away; the tab before it comes back. */
  private dropFreshTab(prev: DocTab) {
    const t = this.tab;
    this.tabs.splice(this.tabs.indexOf(t), 1);
    t.view.close();
    t.rail.dispose();
    t.pane.remove();
    t.sidebar.el.remove();
    this.activate(prev);
  }

  /** Title bar, rail and panels for the document that was just loaded. */
  private showDoc() {
    this.resetModes();
    const d = this.doc!;
    this.setDirty(false);
    this.root.classList.remove('no-doc');
    this.el.start.hidden = true;
    this.el.name.textContent = d.name;
    this.el.name.title = d.path || 'Not saved yet';
    api.setTitle(`${d.name} – Ink PDF`);
    this.rail.enabled = true;
    if (this.canvas) {
      // A canvas is for drawing: it opens with the tools out.
      this.rail.quiet = false;
      this.setAnnotating(true);
      this.updateZoomLabel();
      this.updateFitBtn();
      this.canvas.host.focus();
      return;
    }
    this.setAnnotating(false);
    this.afterPdfOpen();
    this.el.pageIn.value = '1';
    this.el.container.focus();
    // Open where you left off.
    const at = placeFor(d.path);
    if (at && at <= this.view.pageCount) {
      this.view.page = at;
      this.el.pageIn.value = String(at);
      toast(`Opened at page ${at}, where you left off.`, 6000, { label: 'Go to page 1', run: () => { this.view.page = 1; } });
    } else void this.offerOcr(d);
  }

  // ================================================================== scanned pages (OCR)

  /** Pages (0-based) with no text a reader could search: scans and photos of pages. */
  private async pagesWithoutText(max = Infinity): Promise<number[]> {
    const pdf = this.view.doc;
    if (!pdf) return [];
    const out: number[] = [];
    for (let i = 0; i < Math.min(pdf.numPages, max); i++) {
      const tc = await (await pdf.getPage(i + 1)).getTextContent();
      const chars = tc.items.reduce((n, it) => n + ('str' in it ? it.str.trim().length : 0), 0);
      if (chars < 8) out.push(i);
    }
    return out;
  }

  /** Whether one of the first pages draws a picture. A blank or lined page has no text either, but isn't a scan. */
  private async hasPicture(max: number): Promise<boolean> {
    const pdf = this.view.doc, { OPS } = pdfjsLib;
    if (!pdf) return false;
    const pics = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintInlineImageXObjectGroup, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectGroup, OPS.paintImageMaskXObjectRepeat]);
    for (let i = 1; i <= Math.min(pdf.numPages, max); i++) {
      const ops = await (await pdf.getPage(i)).getOperatorList();
      if (ops.fnArray.some(f => pics.has(f))) return true;
    }
    return false;
  }

  /** A PDF whose first pages have no text at all is likely a scan: offer to make it searchable. */
  private async offerOcr(d: OpenDoc) {
    const first = Math.min(3, this.view.pageCount);
    if (!first || !d.path || (await this.pagesWithoutText(first)).length < first || !(await this.hasPicture(first)) || this.doc !== d || this.busy) return;
    toast('This PDF is a scan, so its words can’t be searched yet.', 10000, { label: 'Make searchable', run: () => { if (this.doc === d) void this.makeSearchable(); } });
  }

  /**
   * Make scanned pages searchable: reads the words on every page that has no text (offline, with
   * Tesseract) and adds them as invisible text, so Find, text selection, highlighting and other
   * readers work. Like other page changes it is part of the next save, and the toast offers Undo.
   */
  async makeSearchable() {
    const d = this.doc;
    if (!d || this.canvas || this.busy) return;
    const tab = this.tab;
    const pdf = this.view.doc!;
    toast('Looking for scanned pages…', 60000);
    const todo = await this.pagesWithoutText();
    if (!todo.length) return toast('Every page already has text you can search.', 4000);
    let stop = false;
    const found = new Map<number, PlacedWord[]>();
    this.busy = true;
    try {
      for (const [k, i] of todo.entries()) {
        if (stop || this.tab !== tab || tab.doc !== d) break;
        toast(`Reading the words on page ${i + 1} (${k + 1} of ${todo.length})…`, 600000, { label: 'Stop', run: () => { stop = true; } });
        const page = await pdf.getPage(i + 1);
        const one = page.getViewport({ scale: 1 });
        // About 300 dpi, the resolution Tesseract reads best, capped at 30 MP.
        const scale = Math.min(300 / 72, Math.sqrt(30e6 / (one.width * one.height)));
        const vp = page.getViewport({ scale });
        const cv = document.createElement('canvas');
        cv.width = Math.ceil(vp.width);
        cv.height = Math.ceil(vp.height);
        await page.render({ canvas: cv, canvasContext: cv.getContext('2d')!, viewport: vp, background: '#ffffff', annotationMode: pdfjsLib.AnnotationMode.DISABLE } as any).promise;
        const words = await recognize(cv, false, scale * 72);
        cv.width = cv.height = 0;
        if (words.length) found.set(i, placeWords(words, (x, y) => vp.convertToPdfPoint(x, y)));
      }
    } catch (err) {
      this.busy = false;
      await showDialog({ title: 'Couldn’t read the scanned pages', body: h('p', { class: 'msg' }, friendlyError(err)), actions: [{ id: 'ok', label: 'OK', primary: true }] });
      return;
    }
    this.busy = false;
    if (this.tab !== tab || tab.doc !== d) return;
    if (!found.size) return toast(stop ? 'Stopped. No text was added.' : 'No words could be read on the scanned pages.', 5000);
    const n = found.size;
    const what = `${n === 1 ? '1 page' : `${n} pages`} ${stop ? 'read before you stopped' : 'made searchable'}`;
    await this.changePages(async doc => {
      const font = await ocrFont(doc);
      for (const [i, words] of found) addInvisibleText(doc, i, words, font);
    }, i => i, this.view.page - 1, `${what[0].toUpperCase()}${what.slice(1)}. Find, select and highlight now work there.`);
  }

  /**
   * A newly opened or created document starts in default mode: modes and tool options used
   * with an earlier document are switched off. Favourite pens, your own stamps and signature,
   * the theme and Recent files are kept.
   */
  private resetModes() {
    this.bar.close();
    if (this.pres?.on) void this.pres.stop();
    if (this.zb?.on) void this.zb.set(false);
    if (this.ruler.visible) this.ruler.toggle(false);
    if (this.focusLine?.on) this.focusLine.set(false);
    this.editText?.stop();
    this.inkWatch?.();
    this.inkWatch = null;
    this.root.classList.remove('ink-hidden');
    this.pageColorNow = 'normal';
    this.applyPageColor();
    resetToolSettings();
    for (const t of this.tabs) t.rail.refresh();
  }

  private afterPdfOpen() {
    const doc = this.view.doc!;
    const tab = this.tab;
    (doc.annotationStorage as any).onSetModified = () => this.setDirty(true, tab);
    this.el.pageCount.textContent = `/ ${doc.numPages}`;
    if (this.root.classList.contains('side-open')) this.sidebar.build();
    // A PDF made here is for writing: Add a page shows all the time, elsewhere only while annotating.
    void doc.getMetadata().then(m => tab.pane.classList.toggle('own-doc', (m.info as any)?.Creator === 'Ink PDF')).catch(() => {});
  }

  // ================================================================== new documents

  async newDocDialog() {
    const spec = await newDocDialog();
    if (!spec) return;
    // A window with a document opens the new one in a new tab.
    await this.newDocument(spec);
  }

  async newDocument(spec: NewDocSpec) {
    if (this.busy) return;
    this.leaveNotes();
    const prev = this.tab;
    const fresh = !!this.doc;
    this.busy = true;
    if (fresh) {
      this.activate(this.createTab());
      this.syncAnnotateUi(false);
    }
    try {
      if (spec.kind === 'canvas') {
        this.doc = { path: '', name: 'Untitled canvas', base: new Uint8Array(), hadInk: false, bookmarks: [], audio: [] };
        await this.enterCanvas([], { bg: spec.template });
      } else {
        const bytes = await makePagesPdf(spec);
        this.ann.reset({});
        await this.view.open(bytes.slice());
        this.doc = { path: '', name: 'Untitled', base: bytes, hadInk: false, bookmarks: [], audio: [] };
      }
      this.showDoc();
    } catch (err) {
      this.doc = null;
      await showDialog({ title: 'Couldn’t create the PDF', body: h('p', { class: 'msg' }, friendlyError(err)), actions: [{ id: 'ok', label: 'OK', primary: true }] });
      if (fresh) this.dropFreshTab(prev);
      else await this.showStart();
    } finally {
      this.busy = false;
      this.renderTabs();
      this.syncWindow();
    }
  }

  // ================================================================== infinite canvas

  private async enterCanvas(objects: string[], meta: CanvasMeta) {
    this.canvas?.dispose();
    const cv = new CanvasView();
    cv.setBackground(meta.bg ?? 'dotted');
    this.el.container.after(cv.host);
    this.canvas = cv;
    this.root.classList.add('is-canvas');
    cv.onChange(() => {
      this.updateZoomLabel();
      this.rail.positionSelbar();
    });
    this.ann.reset(objects.length ? { 0: objects } : {}, cv);
    await this.ann.ensureLayer(0);
    const v = meta.view;
    if (v && [v.x, v.y, v.z].every(Number.isFinite) && v.z > 0) {
      cv.z = v.z;
      cv.x = v.x;
      cv.y = v.y;
      cv.pan(0, 0);
    } else cv.fit(this.canvasBounds());
  }

  /** Scene rectangle around everything drawn on the canvas, or null when it is empty. */
  private canvasBounds() {
    const l = this.ann.layers.get(0);
    const objs = l?.canvas.getObjects() ?? [];
    if (!objs.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const o of objs) {
      const r = o.getBoundingRect();
      x0 = Math.min(x0, r.left);
      y0 = Math.min(y0, r.top);
      x1 = Math.max(x1, r.left + r.width);
      y1 = Math.max(y1, r.top + r.height);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /** The canvas as one PDF page that fits the drawing, plus the editable data to reopen it as a canvas. */
  private async buildCanvasBytes(): Promise<Uint8Array> {
    const cv = this.canvas!;
    this.ann.finishEditing();
    const list = this.ann.snapshot().get(0) ?? [];
    const b = this.canvasBounds();
    const M = CANVAS_MARGIN;
    // Nothing drawn yet: save the area in view.
    const box = b ? { x: b.x - M, y: b.y - M, w: b.w + 2 * M, h: b.h + 2 * M } : { x: cv.x, y: cv.y, w: cv.width / cv.z, h: cv.height / cv.z };
    // PDF pages are limited to 14,400 units a side; larger drawings use /UserUnit.
    const k = Math.max(1, Math.max(box.w, box.h) / 14000);
    const doc = await PDFDocument.create();
    doc.setCreator('Ink PDF');
    doc.setProducer('Ink PDF');
    const page = doc.addPage([box.w / k, box.h / k]);
    setUserUnit(page, k);
    const cell = CELL / k;
    const mod = (v: number) => ((v % cell) + cell) % cell;
    // Pattern cells line up with the scene grid the screen shows.
    drawTemplate(doc, page, cv.bg, { ox: mod(-box.x / k), oy: mod((box.y + box.h) / k), cell });
    const base = await doc.save({ useObjectStreams: false });
    // PDF user space -> scene: x = k·u + left, y = bottom − k·v.
    const t = [k, 0, 0, -k, box.x, box.y + box.h];
    const canvas: CanvasMeta = { bg: cv.bg, view: { x: cv.x, y: cv.y, z: cv.z } };
    return writeInk({ base, pages: list.length ? new Map([[0, list]]) : new Map(), transforms: new Map([[0, t]]), meta: { canvas }, audio: this.doc?.audio ?? [] });
  }

  private setCanvasBg(bg: CanvasBg) {
    if (!this.canvas || this.canvas.bg === bg) return;
    this.canvas.setBackground(bg);
    this.setDirty(true);
  }

  // ================================================================== zoom (pages or canvas)

  private zoomBy(dir: 1 | -1) {
    if (this.canvas) return dir > 0 ? this.canvas.zoomIn() : this.canvas.zoomOut();
    return dir > 0 ? this.view.zoomIn() : this.view.zoomOut();
  }

  private updateZoomLabel() {
    const z = this.canvas ? this.canvas.z : this.view.scale;
    (this.el.zoomBtn.firstChild as HTMLElement).textContent = Math.round(z * 100) + '%';
  }

  // ================================================================== page operations

  /** Inserts a page into the open PDF. `page` is 1-based; it defaults to the current page. */
  async insertPageFlow(page?: number, where: 'before' | 'after' = 'after') {
    if (!this.doc || this.canvas || this.busy) return;
    const cur = page ?? this.view.page;
    const total = this.view.pageCount;
    const choice = await insertPageDialog(cur, total, where);
    if (!choice) return;
    const at = choice.where === 'before' ? cur - 1 : choice.where === 'after' ? cur : total;
    await this.changePages(doc => {
      const size = sizeFromChoice(choice.size, choice.landscape, displayedSize(doc, cur - 1));
      insertPage(doc, { at, template: choice.template, size });
    }, i => (i >= at ? i + 1 : i), at, `Page ${at + 1} inserted`);
  }

  /** One more page at the end, with the last page's background and size. */
  async addPageAtEnd() {
    if (!this.doc || this.canvas || this.busy) return;
    const n = this.view.pageCount;
    await this.changePages(appendPage, i => i, n, `Page ${n + 1} added`);
    this.el.container.focus({ preventScroll: true });
  }

  async deletePage(page: number) {
    if (!this.doc || this.canvas || this.busy) return;
    if (this.view.pageCount <= 1) {
      toast('A PDF needs at least one page.');
      return;
    }
    const i0 = page - 1;
    await this.changePages(doc => doc.removePage(i0), i => (i === i0 ? null : i > i0 ? i - 1 : i), Math.min(i0, this.view.pageCount - 2), `Page ${page} deleted`);
  }

  /** Adds a copy of page `page` (1-based) right after it, with its annotations (as new objects). */
  async duplicatePage(page: number) {
    if (!this.doc || this.canvas || this.busy) return;
    const i0 = page - 1;
    this.ann.finishEditing();
    const copy = (this.ann.snapshot().get(i0) ?? []).map(s => JSON.stringify({ ...JSON.parse(s), id: uid('o') }));
    await this.changePages(doc => duplicatePageInDoc(doc, i0), i => (i > i0 ? i + 1 : i), i0 + 1, `Page ${page} duplicated`, copy.length ? { [i0 + 1]: copy } : {});
  }

  /** Moves page `page` (1-based) so that it becomes page `to`. Its annotations move with it. */
  async movePage(page: number, to: number) {
    if (!this.doc || this.canvas || this.busy) return;
    const n = this.view.pageCount;
    const a = page - 1, b = Math.max(0, Math.min(n - 1, to - 1));
    if (a < 0 || a >= n || a === b) return;
    await this.changePages(doc => movePageInDoc(doc, a, b), i => (i === a ? b : a < b && i > a && i <= b ? i - 1 : b < a && i >= b && i < a ? i + 1 : i), b, `Page ${page} moved to ${b + 1}`);
  }

  /**
   * Turns one page a quarter turn (1 clockwise, -1 counterclockwise) in the file itself, for a scan
   * with a sideways page. Its annotations turn with it. The view's own rotation is not changed.
   */
  async rotatePage(page: number, dir: 1 | -1) {
    if (!this.doc || this.canvas || this.busy) return;
    const i0 = page - 1;
    this.ann.finishEditing();
    const vp = (await this.view.doc!.getPage(page)).getViewport({ scale: 1 });
    const turned = await rotateObjects(this.ann.snapshot().get(i0) ?? [], dir, vp.width, vp.height);
    await this.changePages(doc => rotatePageInDoc(doc, i0, dir), i => i, i0, `Page ${page} turned ${dir > 0 ? 'right' : 'left'}`, turned.length ? { [i0]: turned } : {});
  }

  /**
   * Edits the page list of the base document, moves annotations with their pages and reloads.
   * The change is part of the next save; a toast offers to undo it. `quiet` is for changes inside
   * the pages (Edit text): no toast, the view stays where it is, and errors go to the caller.
   * Returns a function that takes the change back, or null when there was an error.
   */
  private async changePages(edit: (doc: PDFDocument) => void | Promise<void>, remap: (i: number) => number | null, goTo: number, label: string, extra: Record<number, string[]> = {}, quiet = false): Promise<(() => Promise<boolean>) | null> {
    const d = this.doc!;
    if (this.busy) return null;
    this.busy = true;
    if (!quiet) this.editText.close();
    try {
      this.ann.finishEditing();
      const pdfDoc = this.view.doc!;
      // Keep typed form values: they live in pdf.js until saved into the bytes.
      const base = (pdfDoc.annotationStorage as any).size > 0 ? await pdfDoc.saveDocument() : d.base;
      const doc = await PDFDocument.load(base, { updateMetadata: false, ignoreEncryption: true, password: d.password } as any);
      await edit(doc);
      // A deleted page's content and pictures would otherwise stay in the file.
      dropUnreachable(doc);
      const next = await doc.save({ useObjectStreams: false, updateFieldAppearances: false });
      const before = this.ann.snapshot();
      const page = this.view.page - 1;
      const pages: Record<number, string[]> = {};
      for (const [i, list] of before) {
        const j = remap(i);
        if (j !== null) pages[j] = list;
      }
      // Annotations that arrive with new pages (pages added from another PDF).
      Object.assign(pages, extra);
      const marksBefore = d.bookmarks;
      d.bookmarks = remapBookmarks(d.bookmarks, remap);
      const steps = this.ann.history;
      await this.reloadPdf(next, pages, goTo, quiet);
      // Undo still reaches what you wrote before. (Pages given new annotations, like a turned one, start again.)
      this.ann.keepHistory(steps, i => { const j = remap(i); return j === null || j in extra ? null : j; });
      this.setDirty(true);
      // Undo belongs to this tab: if another tab is showing, switch back first.
      const tab = this.tab;
      const back = async () => {
        if (this.busy || !this.tabs.includes(tab) || tab.doc !== d) return false;
        // Another change since then: going back would drop that one too.
        if (quiet && d.base !== next) return false;
        if (this.tab !== tab) this.activate(tab);
        d.bookmarks = marksBefore;
        const now = this.ann.history;
        await this.reloadPdf(base, quiet ? Object.fromEntries(this.ann.snapshot()) : Object.fromEntries(before), page, quiet);
        this.ann.keepHistory(quiet ? now : steps, i => i);
        this.setDirty(true, tab);
        return true;
      };
      if (!quiet) toast(label, 6000, { label: 'Undo', run: () => void back() });
      return back;
    } catch (err) {
      if (quiet) throw err;
      await showDialog({ title: 'Couldn’t change the pages', body: h('p', { class: 'msg' }, friendlyError(err)), actions: [{ id: 'ok', label: 'OK', primary: true }] });
      return null;
    } finally {
      this.busy = false;
    }
  }

  /** Writes page numbers onto the pages (real text, so they print and show everywhere). */
  async pageNumbersFlow() {
    if (!this.doc || this.canvas || this.busy) return;
    const count = this.view.pageCount;
    const pick = <T extends string>(opts: [T, string][], cur: T, label: string) => {
      const sel = h('select', { class: 'field', 'aria-label': label }) as HTMLSelectElement;
      for (const [v, t] of opts) sel.append(h('option', { value: v, selected: v === cur }, t));
      return sel;
    };
    const saved = JSON.parse(localStorage.getItem('ink.pageNumbers') ?? '{}');
    const style = pick(NUMBER_STYLES, (saved.style as NumberStyle) ?? 'n', 'Style');
    const place = pick(NUMBER_PLACES, (saved.place as NumberPlace) ?? 'bottom-center', 'Position');
    const from = h('input', { class: 'field', type: 'number', min: '1', max: String(count), value: '1', 'aria-label': 'First page with a number' }) as HTMLInputElement;
    const start = h('input', { class: 'field', type: 'number', min: '0', value: '1', 'aria-label': 'Number on that page' }) as HTMLInputElement;
    const preview = h('p', { class: 'msg muted' });
    const update = () => {
      const f = Math.min(count, Math.max(1, Math.round(Number(from.value) || 1))), s = Math.max(0, Math.round(Number(start.value) || 0));
      preview.textContent = `Page ${f} shows “${numberText(style.value as NumberStyle, s, s + count - f)}”${f === 2 ? '; page 1 gets no number' : f > 2 ? `; pages 1 to ${f - 1} get no number` : ''}.`;
    };
    for (const el of [style, place, from, start]) el.addEventListener('input', update);
    update();
    const row = (label: string, el: HTMLElement) => h('label', { class: 'form-row' }, h('span', {}, label), el);
    const body = h('div', { class: 'stack' },
      row('Style', style), row('Position', place), row('Start on page', from), row('First number', start), preview,
      h('p', { class: 'msg small' }, 'The numbers become part of the pages. Undo right after if you change your mind.'));
    const id = await showDialog({ title: 'Add page numbers', body, actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Add numbers', primary: true }] });
    if (id !== 'ok') return;
    const spec = {
      style: style.value as NumberStyle,
      place: place.value as NumberPlace,
      fromPage: Math.min(count, Math.max(1, Math.round(Number(from.value) || 1))),
      startAt: Math.max(0, Math.round(Number(start.value) || 0)),
      size: 10,
    };
    localStorage.setItem('ink.pageNumbers', JSON.stringify({ style: spec.style, place: spec.place }));
    await this.changePages(doc => addPageNumbers(doc, spec), i => i, this.view.page - 1, 'Page numbers added');
  }

  // ================================================================== merge and split

  /** Adds all pages of one or more other PDFs (merge). Their Ink PDF annotations stay editable. */
  async addPagesFromPdf() {
    if (!this.doc || this.canvas || this.busy) return;
    const files = await api.pickPdfs();
    if (!files.length) return;
    const fail = (msg: string) => showDialog({ title: 'Couldn’t add the pages', body: h('p', { class: 'msg' }, msg), actions: [{ id: 'ok', label: 'OK', primary: true }] });
    const srcs: { doc: PDFDocument; pages: Record<number, string[]>; audio: AudioClip[]; count: number; name: string }[] = [];
    for (const f of files) {
      if (!isPdf(f.bytes)) return void (await fail(`${f.name} is not a PDF.`));
      try {
        const ink = await readInk(f.bytes);
        // An infinite canvas file keeps its drawing as ordinary annotations: its editable data is for a canvas, not a page.
        const doc = await PDFDocument.load(ink.canvas ? f.bytes : ink.base, { updateMetadata: false, ignoreEncryption: true } as any);
        if (doc.isEncrypted) return void (await fail(`${f.name} is protected by a password. Open it in Ink PDF and save a copy (copies are saved without the password), then add the copy.`));
        if (ink.canvas) unmarkInk(doc);
        srcs.push({ doc, pages: ink.canvas ? {} : ink.pages, audio: ink.canvas ? [] : usedAudio(ink.audio ?? [], Object.values(ink.pages)), count: doc.getPageCount(), name: f.name });
      } catch (err) {
        return void (await fail(`${f.name}: ${friendlyError(err)}`));
      }
    }
    const added = srcs.reduce((s, x) => s + x.count, 0);
    if (!added) return;
    const cur = this.view.page, total = this.view.pageCount;
    const where = h('select', { class: 'field small', 'aria-label': 'Position' },
      h('option', { value: 'after', selected: true }, `After page ${cur}`),
      h('option', { value: 'start' }, 'At the start'),
      h('option', { value: 'end', disabled: cur === total }, 'At the end'));
    const what = srcs.length === 1 ? srcs[0].name : `${srcs.length} files`;
    const body = h('div', { class: 'stack' },
      h('p', { class: 'msg' }, `${added === 1 ? '1 page' : `${added} pages`} from ${what}. The files themselves are not changed.`),
      h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Add'), where));
    const r = await showDialog({ title: 'Add pages from PDF', body, actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Add pages', primary: true }] });
    if (r !== 'ok') return;
    const at = where.value === 'start' ? 0 : where.value === 'end' ? total : cur;
    const extra: Record<number, string[]> = {};
    let off = at;
    for (const s of srcs) {
      for (const [k, list] of Object.entries(s.pages)) if (Number(k) < s.count) extra[off + Number(k)] = list;
      off += s.count;
    }
    const d = this.doc;
    const merged = await this.changePages(doc => {
      let n = at;
      for (const s of srcs) n += insertPdf(doc, s.doc, n);
    }, i => (i >= at ? i + added : i), at, `${added === 1 ? '1 page' : `${added} pages`} added from ${what}`, extra);
    if (merged) d.audio.push(...srcs.flatMap(s => s.audio).filter(a => !d.audio.some(b => b.id === a.id)));
  }

  /** Copies chosen pages, with their annotations, into new PDF files (split). The open file is not changed. */
  async extractPagesFlow(preset?: string) {
    if (!this.doc || this.canvas || this.busy) return;
    const total = this.view.pageCount;
    const range = h('input', { type: 'text', class: 'field', value: preset ?? String(this.view.page), 'aria-label': 'Pages', placeholder: 'For example 1-3, 5' });
    const mode = h('select', { class: 'field small', 'aria-label': 'Output' },
      h('option', { value: 'one', selected: true }, 'One PDF with these pages'),
      h('option', { value: 'each' }, 'One PDF for each page'));
    const err = h('p', { class: 'error' });
    let idx: number[] | null = null;
    const body = h('div', { class: 'stack' },
      h('p', { class: 'msg' }, `Pages of ${total}: type numbers and ranges, like 1-3, 5. The open file is not changed.`),
      range, h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Save as'), mode), err);
    range.addEventListener('input', () => (err.textContent = ''));
    range.addEventListener('keydown', e => {
      if (e.key === 'Enter') (range.closest('dialog')!.querySelector('.primary') as HTMLButtonElement).click();
    });
    const r = await showDialog({
      title: 'Extract pages', body,
      actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Extract…', primary: true }],
      onAction: id => {
        if (id !== 'ok') return true;
        idx = parsePageRange(range.value, total);
        err.textContent = idx ? '' : `Use page numbers from 1 to ${total}, like 1-3, 5.`;
        return !!idx;
      },
    });
    if (r !== 'ok' || !idx) return;
    const pick: number[] = idx;
    const d = this.doc;
    this.busy = true;
    try {
      this.ann.finishEditing();
      const pdfDoc = this.view.doc!;
      const base = (pdfDoc.annotationStorage as any).size > 0 ? await pdfDoc.saveDocument() : d.base;
      const snap = this.ann.snapshot();
      const build = async (list: number[]) => {
        const bytes = await extractPages(base, list, d.password);
        const pages = new Map<number, string[]>(), transforms = new Map<number, number[]>();
        for (const [k, i] of list.entries()) {
          const objs = snap.get(i);
          if (!objs?.length) continue;
          pages.set(k, objs);
          transforms.set(k, await this.ann.baseTransform(i));
        }
        return pages.size ? writeInk({ base: bytes, pages, transforms, audio: usedAudio(d.audio.filter(a => a.kind === 'voice'), pages.values()) }) : bytes;
      };
      const stem = d.name.replace(/\.pdf$/i, '');
      const dir = d.path ? d.path.slice(0, d.path.length - d.name.length) : '';
      const same = (a: string, b: string) => a.replace(/\\/g, '/').toLowerCase() === b.replace(/\\/g, '/').toLowerCase();
      if (mode.value === 'one') {
        const target = await api.saveAsDialog(`${dir}${stem} (pages ${describePages(pick)}).pdf`, 'Save extracted pages');
        if (!target) return;
        if (d.path && same(target, d.path)) {
          await showDialog({ title: 'Pick another name', body: h('p', { class: 'msg' }, 'That is the file you have open. Extracted pages always go to a new file.'), actions: [{ id: 'ok', label: 'OK', primary: true }] });
          return;
        }
        const w = await api.writeCopy(target, await build(pick));
        if (!w.ok) throw new Error(w.error);
        toast(`${pick.length === 1 ? '1 page' : `${pick.length} pages`} saved to ${target.split(/[\\/]/).pop()}`);
      } else {
        const folder = await api.pickFolder('Choose a folder for the pages');
        if (!folder) return;
        const sep = folder.includes('\\') ? '\\' : '/';
        for (const i of pick) {
          const w = await api.writeCopy(`${folder}${sep}${stem} (page ${i + 1}).pdf`, await build([i]), true);
          if (!w.ok) throw new Error(w.error);
        }
        toast(`${pick.length === 1 ? '1 file' : `${pick.length} files`} saved to ${folder.split(/[\\/]/).pop()}`);
      }
    } catch (e) {
      await showDialog({ title: 'Couldn’t extract the pages', body: h('p', { class: 'msg' }, friendlyError(e)), actions: [{ id: 'ok', label: 'OK', primary: true }] });
    } finally {
      this.busy = false;
    }
  }

  /** Saves pages as PNG pictures (for slides, reports and chats), with or without the annotations. */
  async pagePicturesFlow() {
    if (!this.doc || this.canvas || this.busy) return;
    const total = this.view.pageCount;
    const range = h('input', { type: 'text', class: 'field', value: String(this.view.page), 'aria-label': 'Pages', placeholder: 'For example 1-3, 5' }) as HTMLInputElement;
    const dpi = h('select', { class: 'field', 'aria-label': 'Sharpness' },
      h('option', { value: '150', selected: true }, 'For the screen (150 dpi)'),
      h('option', { value: '300' }, 'For printing (300 dpi)')) as HTMLSelectElement;
    const ink = h('input', { type: 'checkbox', checked: true, 'aria-label': 'Include my annotations' }) as HTMLInputElement;
    const err = h('p', { class: 'error' });
    let idx: number[] | null = null;
    const body = h('div', { class: 'stack' },
      h('p', { class: 'msg' }, `Pages of ${total}: type numbers and ranges, like 1-3, 5, or all. Each page becomes a PNG file.`),
      range, dpi, h('label', { class: 'check-row' }, ink, h('span', {}, 'Include my annotations')), err);
    range.addEventListener('input', () => (err.textContent = ''));
    const r = await showDialog({
      title: 'Save pages as pictures', body,
      actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Choose folder…', primary: true }],
      onAction: id => {
        if (id !== 'ok') return true;
        idx = parsePageRange(range.value, total);
        err.textContent = idx ? '' : `Use page numbers from 1 to ${total}, like 1-3, 5.`;
        return !!idx;
      },
    });
    if (r !== 'ok' || !idx) return;
    const pick: number[] = idx;
    const folder = await api.pickFolder('Choose a folder for the pictures');
    if (!folder) return;
    const d = this.doc;
    this.busy = true;
    try {
      this.ann.finishEditing();
      const snap = ink.checked ? this.ann.snapshot() : new Map<number, string[]>();
      const pdf = this.view.doc!;
      const stem = d.name.replace(/\.pdf$/i, '');
      const sep = folder.includes('\\') ? '\\' : '/';
      let n = 0;
      for (const i of pick) {
        toast(`Saving page ${i + 1} (${++n} of ${pick.length})…`, 60000);
        const png = await pagePng(await pdf.getPage(i + 1), snap.get(i), Number(dpi.value));
        const w = await api.writeCopy(`${folder}${sep}${stem} (page ${i + 1}).png`, png, true);
        if (!w.ok) throw new Error(w.error);
      }
      toast(`${pick.length === 1 ? '1 picture' : `${pick.length} pictures`} saved to ${folder.split(/[\\/]/).pop()}`, 4000, { label: 'Show', run: () => void api.showInFolder(folder) });
    } catch (e) {
      await showDialog({ title: 'Couldn’t save the pictures', body: h('p', { class: 'msg' }, friendlyError(e)), actions: [{ id: 'ok', label: 'OK', primary: true }] });
    } finally {
      this.busy = false;
    }
  }

  /** Shows new base bytes with these annotations, keeping zoom and annotate mode. */
  private async reloadPdf(bytes: Uint8Array, pages: Record<number, string[]>, goTo: number, stay = false) {
    const scale = this.view.scaleValue;
    const place = stay ? this.holdPlace() : null;
    this.ann.reset(pages);
    await this.view.open(bytes.slice(), this.doc!.password);
    this.doc!.base = bytes;
    const n = Number(scale);
    this.view.setScale(Number.isFinite(n) && String(scale).trim() !== '' ? n : (scale as any));
    this.view.page = Math.max(1, Math.min(goTo + 1, this.view.pageCount));
    this.el.pageIn.value = String(this.view.page);
    this.afterPdfOpen();
    if (this.ann.annotating) this.ann.setTool(this.ann.toolName);
    place?.();
  }

  /**
   * Remembers what is on screen and shows a still picture of it while the document is read again.
   * The returned function scrolls back to the same place and removes the picture once the page is drawn.
   */
  private holdPlace(): () => void {
    const c = this.el.container, view = this.view, page = view.page;
    const div = () => view.pageView(page - 1)?.div as HTMLElement | undefined;
    const dy = c.scrollTop - (div()?.offsetTop ?? 0), left = c.scrollLeft;
    const at = this.el.stage.getBoundingClientRect(), seen = c.getBoundingClientRect();
    const still = h('div', { class: 'page-still', 'aria-hidden': 'true' });
    still.style.cssText = `left:${seen.left - at.left}px;top:${seen.top - at.top}px;width:${c.clientWidth}px;height:${c.clientHeight}px`;
    for (const src of c.querySelectorAll<HTMLCanvasElement>('.page canvas')) {
      const b = src.getBoundingClientRect();
      if (!b.width || !src.width || b.bottom < seen.top || b.top > seen.bottom) continue;
      const copy = h('canvas', {}) as HTMLCanvasElement;
      copy.width = src.width;
      copy.height = src.height;
      copy.getContext('2d')!.drawImage(src, 0, 0);
      copy.style.cssText = `left:${b.left - seen.left}px;top:${b.top - seen.top}px;width:${b.width}px;height:${b.height}px`;
      still.append(copy);
    }
    this.el.stage.append(still);
    const drop = () => { view.eventBus.off('pagerendered', drop); clearTimeout(timer); requestAnimationFrame(() => still.remove()); };
    const timer = setTimeout(drop, 4000);
    return () => {
      const go = () => { c.scrollTop = (div()?.offsetTop ?? 0) + dy; c.scrollLeft = left; };
      go();
      // Pages of other sizes find their place a little later.
      void (view.viewer as any).pagesPromise?.then(() => { if (still.isConnected) go(); });
      view.eventBus.on('pagerendered', drop);
    };
  }

  private present() {
    this.editText.stop();
    void this.presenter.start();
  }

  /** Clicking a line of the PDF's own text changes it (Ctrl+Shift+E). */
  toggleEditText() {
    if (this.editText.on) return void this.editText.done();
    if (!this.doc || this.canvas || this.busy) return;
    if (this.ann.annotating) this.setAnnotating(false);
    if (this.zb?.on) void this.zb.set(false);
    this.editText.start();
  }

  private pageMenu(page: number, x: number, y: number) {
    showMenu({ x, y }, [
      { label: 'Insert page before…', icon: 'pageAdd', action: () => void this.insertPageFlow(page, 'before') },
      { label: 'Insert page after…', icon: 'pageAdd', action: () => void this.insertPageFlow(page, 'after') },
      { label: 'Duplicate page', icon: 'copy', action: () => void this.duplicatePage(page) },
      { separator: true },
      { label: 'Move page up', icon: 'chevronUp', disabled: page <= 1, action: () => void this.movePage(page, page - 1) },
      { label: 'Move page down', icon: 'chevronDown', disabled: page >= this.view.pageCount, action: () => void this.movePage(page, page + 1) },
      { label: 'Turn page right', icon: 'rotateRight', action: () => void this.rotatePage(page, 1) },
      { label: 'Turn page left', icon: 'rotateLeft', action: () => void this.rotatePage(page, -1) },
      { separator: true },
      { label: 'Delete page', icon: 'pageRemove', disabled: this.view.pageCount <= 1, action: () => void this.deletePage(page) },
      { separator: true },
      { label: this.pageBookmarked(page - 1) ? 'Remove bookmark' : 'Bookmark this page', icon: 'bookmark', action: () => void this.toggleBookmark(page - 1) },
    ]);
  }

  // ================================================================== your own bookmarks

  private pageBookmarked(i = this.view.page - 1) {
    return !!this.doc?.bookmarks.some(b => b.page === i);
  }

  /** A default name: the page number and the first line of text on the page, if any. */
  private async bookmarkTitle(i: number): Promise<string> {
    try {
      const page = await this.view.doc!.getPage(i + 1);
      const tc = await page.getTextContent();
      let line = '';
      for (const it of tc.items as any[]) {
        line += it.str ?? '';
        if (it.hasEOL || line.length > 60) {
          if (line.trim()) break;
          line = '';
        }
      }
      line = line.replace(/\s+/g, ' ').trim();
      if (line.length > 48) line = line.slice(0, 47).trimEnd() + '…';
      return line ? `Page ${i + 1}: ${line}` : `Page ${i + 1}`;
    } catch {
      return `Page ${i + 1}`;
    }
  }

  /** Ctrl+D: bookmarks the page, or removes its bookmark. */
  async toggleBookmark(i = this.view.page - 1) {
    const d = this.doc;
    if (!d || this.canvas || i < 0 || i >= this.view.pageCount) return;
    const at = d.bookmarks.findIndex(b => b.page === i);
    if (at >= 0) {
      const [gone] = d.bookmarks.splice(at, 1);
      this.bookmarksChanged();
      toast(`Bookmark removed from page ${i + 1}`, 4000, {
        label: 'Undo',
        run: () => {
          if (this.doc !== d || d.bookmarks.some(b => b.page === gone.page)) return;
          d.bookmarks = remapBookmarks([...d.bookmarks, gone], x => x);
          this.bookmarksChanged();
        },
      });
      return;
    }
    const title = await this.bookmarkTitle(i);
    if (this.doc !== d || d.bookmarks.some(b => b.page === i)) return;
    d.bookmarks = remapBookmarks([...d.bookmarks, { page: i, title }], x => x);
    this.bookmarksChanged();
    toast(`Page ${i + 1} bookmarked`, 4000, { label: 'Rename', run: () => void this.renameBookmark(i) });
  }

  async renameBookmark(i: number) {
    const d = this.doc;
    const b = d?.bookmarks.find(x => x.page === i);
    if (!d || !b) return;
    const input = h('input', { class: 'field', type: 'text', value: b.title, 'aria-label': 'Bookmark name', maxlength: '200' }) as HTMLInputElement;
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') (input.closest('dialog')?.querySelector('.btn.primary') as HTMLButtonElement | null)?.click();
    });
    setTimeout(() => input.select(), 0);
    const id = await showDialog({ title: 'Rename bookmark', body: input, actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Rename', primary: true }] });
    const title = input.value.trim();
    if (id !== 'ok' || !title || title === b.title || this.doc !== d) return;
    b.title = title.slice(0, 200);
    this.bookmarksChanged();
  }

  private bookmarksChanged() {
    this.setDirty(true);
    this.sidebar.refreshBookmarks();
  }

  // ================================================================== saving

  private setDirty(d: boolean, tab = this.tab) {
    const changed = tab.dirty !== d;
    if (d) tab.rev++;
    tab.dirty = d;
    if (tab === this.tab) this.showDirty();
    if (changed) this.renderTabs();
    this.syncWindow();
  }

  private showDirty() {
    const d = this.dirty;
    this.el.state.textContent = d ? 'Edited' : '';
    this.el.state.classList.toggle('on', d);
    this.el.saveBtn.classList.toggle('attention', d);
  }

  /** The current document with annotations and form values, as bytes. */
  /** The file bytes of a tab (the active one by default). Reads everything from that tab, so switching tabs meanwhile is safe. */
  private async buildBytes(tab = this.tab): Promise<Uint8Array> {
    if (tab.canvas) {
      if (tab !== this.tab) throw new Error('Show the canvas tab to save it.');
      return this.buildCanvasBytes();
    }
    const d = tab.doc!;
    const ann = tab.ann;
    ann.finishEditing();
    const pages = ann.snapshot();
    const pdfDoc = tab.view.doc!;
    let base = d.base;
    if ((pdfDoc.annotationStorage as any).size > 0) base = await pdfDoc.saveDocument();
    if (!pages.size && !d.hadInk && !d.bookmarks.length && !d.audio.length && base === d.base) return base;
    const transforms = new Map<number, number[]>();
    for (const i of pages.keys()) transforms.set(i, await ann.baseTransform(i));
    return writeInk({ base, pages, transforms, password: d.password, meta: d.bookmarks.length ? { bookmarks: d.bookmarks } : undefined, audio: d.audio });
  }

  /** Save a smaller copy: large pictures scaled down and stored as JPEG. The open file stays as it is. */
  async saveSmallerCopy() {
    const d = this.doc;
    if (!d || this.canvas || this.busy) return;
    let level: CompressLevel = 'balanced';
    const opt = (id: CompressLevel, title: string, note: string) => {
      const input = h('input', { type: 'radio', name: 'compress-level', value: id, checked: id === level, onchange: () => { level = id; } });
      return h('label', { class: 'radio-row' }, input, h('span', {}, h('b', {}, title), h('br'), h('span', { class: 'small' }, note)));
    };
    const size = d.base.length;
    const body = h('div', { class: 'compress' },
      h('p', { class: 'msg' }, `Pictures in the PDF are made smaller; text and drawings stay sharp. ${d.path ? 'The file you have open is not changed.' : ''}`),
      opt('balanced', 'Balanced', 'Good on screen and in print (about 200 dpi)'),
      opt('smallest', 'Smallest', 'Good for email and phones (about 130 dpi)'),
      h('p', { class: 'small' }, `Now: ${fmtSize(size)} without your notes.`));
    const id = await showDialog({ title: 'Save a smaller copy', body, actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'go', label: 'Make copy…', primary: true }] });
    if (id !== 'go' || this.doc !== d) return;
    this.busy = true;
    try {
      toast('Making a smaller copy…', 60000);
      const full = await this.buildBytes();
      const { bytes, images } = await compressPdf(full, level);
      const before = full.length;
      if (!images || bytes.length > before * 0.95) {
        toast('This PDF is already compact: a copy would not be smaller.', 5000);
        return;
      }
      const suggested = (d.path || d.name).replace(/(\.pdf)?$/i, ' (smaller).pdf');
      const target = await api.saveAsDialog(suggested, 'Save a smaller copy');
      if (!target) return toast('No copy was saved.', 2000);
      const w = await api.writeCopy(target, bytes);
      if (!w.ok) throw new Error(w.error);
      toast(`Saved a smaller copy: ${fmtSize(before)} → ${fmtSize(bytes.length)}`, 6000);
    } catch (err) {
      await showDialog({ title: 'Couldn’t make a smaller copy', body: h('p', { class: 'msg' }, friendlyError(err)), actions: [{ id: 'ok', label: 'OK', primary: true }] });
    } finally {
      this.busy = false;
    }
  }

  async save(): Promise<boolean> {
    if (!(await this.editText.commit())) return false;
    if (!this.doc || this.busy) return false;
    if (!this.doc.path) return this.saveAs();
    // The tab, file and edit count this save started with: the user may switch tabs or keep drawing meanwhile.
    const tab = this.tab, path = this.doc.path, rev = tab.rev;
    this.busy = true;
    this.el.state.textContent = 'Saving…';
    try {
      const bytes = await this.buildBytes(tab);
      const r = await api.save(path, bytes);
      if (tab !== this.tab) this.showDirty();
      if (!r.ok) {
        this.el.state.textContent = this.dirty ? 'Edited' : '';
        const choice = await showDialog({
          title: 'Couldn’t save',
          body: h('p', { class: 'msg' }, `${r.error ?? 'The file could not be written.'} You can save a copy instead.`),
          actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'copy', label: 'Save a copy…', primary: true }],
        });
        this.busy = false;
        return choice === 'copy' ? this.saveAs() : false;
      }
      // Edits made while saving are not in the file: keep the tab edited.
      if (tab.rev === rev) this.setDirty(false, tab);
      else this.setDirty(true, tab);
      toast('Saved');
      return true;
    } catch (err) {
      this.el.state.textContent = this.dirty ? 'Edited' : '';
      await showDialog({ title: 'Couldn’t save', body: h('p', { class: 'msg' }, friendlyError(err)), actions: [{ id: 'ok', label: 'OK', primary: true }] });
      return false;
    } finally {
      this.busy = false;
    }
  }

  async saveAs(): Promise<boolean> {
    if (!(await this.editText.commit())) return false;
    if (!this.doc) return false;
    const untitled = !this.doc.path;
    const suggested = untitled ? this.doc.name + '.pdf' : this.doc.path.replace(/(\.pdf)?$/i, ' (annotated).pdf');
    const target = await api.saveAsDialog(suggested, untitled ? 'Save' : 'Save a copy');
    if (!target || !this.doc) return false;
    const tab = this.tab, d = this.doc, rev = tab.rev;
    this.busy = true;
    try {
      const bytes = await this.buildBytes(tab);
      const r = await api.write(target, bytes);
      if (!r.ok) throw new Error(r.error);
      d.path = target;
      d.name = target.split(/[\\/]/).pop()!;
      if (tab === this.tab) {
        this.el.name.textContent = d.name;
        this.el.name.title = target;
        api.setTitle(`${d.name} – Ink PDF`);
      }
      this.setDirty(tab.rev !== rev, tab);
      this.renderTabs();
      toast('Saved as ' + d.name);
      return true;
    } catch (err) {
      await showDialog({ title: 'Couldn’t save', body: h('p', { class: 'msg' }, friendlyError(err)), actions: [{ id: 'ok', label: 'OK', primary: true }] });
      return false;
    } finally {
      this.busy = false;
    }
  }

  async print() {
    if (!this.doc) return;
    toast('Preparing to print…', 1500);
    try {
      const bytes = await this.buildBytes();
      const r = await api.print(bytes, this.doc.name);
      if (!r.ok && r.error) toast('Printing failed: ' + r.error, 4000);
    } catch (err) {
      toast('Printing failed: ' + friendlyError(err), 4000);
    }
  }

  // ================================================================== annotation actions

  setAnnotating(on: boolean) {
    if (on && !this.doc) return;
    if (on) this.editText.stop();
    if (on) this.root.classList.remove('ink-hidden'); // drawing shows your annotations again
    if (on) window.getSelection()?.removeAllRanges(); // selected words are for reading
    this.ann.setAnnotating(on);
    this.syncAnnotateUi(on);
    if (!on) this.el.container.focus();
  }

  get inkHidden() {
    return this.root.classList.contains('ink-hidden');
  }

  /** Hides your annotations on screen, to read the PDF as it was. Drawing shows them again. */
  toggleInk() {
    if (!this.doc || this.canvas) return;
    const hide = !this.inkHidden;
    if (hide && this.ann.annotating) this.setAnnotating(false);
    this.root.classList.toggle('ink-hidden', hide);
    this.inkWatch?.();
    this.inkWatch = null;
    if (hide) {
      // Anything that starts drawing or adds an item (a pasted picture, an equation) shows them again.
      const show = () => { this.root.classList.remove('ink-hidden'); this.inkWatch?.(); this.inkWatch = null; };
      const offs = [this.ann.on('mode', (on: boolean) => on && show()), this.ann.on('change', show)];
      this.inkWatch = () => offs.forEach(f => f());
    }
    toast(hide ? 'Your annotations are hidden. Press A or pick a tool to show them again.' : 'Your annotations are shown.');
  }
  private inkWatch: (() => void) | null = null;

  private syncAnnotateUi(on: boolean) {
    this.root.classList.toggle('annotating', on);
    this.el.annotBtn.classList.toggle('on', on);
    this.el.annotBtn.setAttribute('aria-pressed', String(on));
    this.el.annotBtn.title = on ? 'Finish annotating (Esc)' : 'Annotate (A)';
    this.textBar?.update();
  }

  /** Highlights the selected text (reading mode). Returns false when no page text is selected. */
  async highlightText(color?: string, style: MarkStyle = 'highlight') {
    if (!this.doc || this.canvas) return false;
    const n = await this.ann.highlightSelection(color ?? (style === 'highlight' ? undefined : lineColor(toolSettings.highlighter.color)), undefined, style);
    this.textBar.hide();
    return n > 0;
  }

  // ================================================================== notes list

  /** All annotations of the document, in page and reading order. */
  async notes(): Promise<Note[]> {
    const doc = this.view.doc;
    if (!doc || this.canvas) return [];
    const texts = new Map<number, Promise<PageText | null>>();
    const pageText = (i: number) => {
      let p = texts.get(i);
      if (!p) {
        p = (async () => {
          const page = await doc.getPage(i + 1);
          const vp = page.getViewport({ scale: 1 });
          const tc = await page.getTextContent();
          return { items: tc.items.filter((it: any) => 'str' in it) as any, toScene: (x: number, y: number) => vp.convertToViewportPoint(x, y) as [number, number] };
        })().catch(() => null);
        texts.set(i, p);
      }
      return p;
    };
    return collectNotes(this.ann.snapshot(), pageText);
  }

  /** Scrolls a note into view and marks it briefly; while annotating with Select, selects it. */
  async jumpToNote(n: Note) {
    const doc = this.view.doc;
    if (!doc || this.canvas || n.page >= this.view.pageCount) return;
    // The list may have opened just now: the page changing its size would close the card again.
    await this.view.settled();
    if (doc !== this.view.doc) return;
    const page = await doc.getPage(n.page + 1);
    const vp1 = page.getViewport({ scale: 1 });
    const [ux0, uy0] = vp1.convertToPdfPoint(n.box.x0, n.box.y0);
    const [ux1, uy1] = vp1.convertToPdfPoint(n.box.x1, n.box.y1);
    this.view.page = n.page + 1;
    await new Promise(r => requestAnimationFrame(r));
    const pv = this.view.pageView(n.page);
    if (!pv?.div || !pv.viewport) return;
    const [ax, ay] = pv.viewport.convertToViewportPoint(ux0, uy0);
    const [bx, by] = pv.viewport.convertToViewportPoint(ux1, uy1);
    const x = Math.min(ax, bx), y = Math.min(ay, by), w = Math.abs(bx - ax), hgt = Math.abs(by - ay);
    const div = pv.div as HTMLElement;
    const dr = div.getBoundingClientRect(), cr = this.el.container.getBoundingClientRect();
    const top = dr.top + div.clientTop + y, left = dr.left + div.clientLeft + x;
    this.el.container.scrollBy({
      top: top + hgt / 2 - (cr.top + cr.height / 3),
      left: left < cr.left || left + w > cr.right ? left + w / 2 - (cr.left + cr.width / 2) : 0,
    });
    div.querySelector('.note-flash')?.remove();
    const flash = h('div', { class: 'note-flash', style: { left: x - 3 + 'px', top: y - 3 + 'px', width: w + 6 + 'px', height: hgt + 6 + 'px' } });
    div.append(flash);
    setTimeout(() => flash.remove(), 1700);
    if (this.ann.annotating && this.ann.toolName === 'select') {
      const l = await this.ann.ensureLayer(n.page);
      const o = l?.canvas.getObjects().find(o => o.id === n.id);
      if (l && o && o.selectable !== false) {
        l.canvas.setActiveObject(o);
        l.canvas.requestRenderAll();
        this.ann.onSelection(l);
      }
    }
    // Picked in the list: read the comment, or hear the voice note, right away.
    if (n.kind !== 'comment' && n.kind !== 'voice') return;
    const tab = this.tab, l = await this.ann.ensureLayer(n.page);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); // the scrolling above closes the card
    const o = l?.canvas.getObjects().find(o => o.id === n.id);
    if (l && o && tab === this.tab) this.openIcon(tab, l, o);
  }

  /** Opens the sidebar on its Notes tab. */
  showNotes() {
    if (!this.doc || this.canvas) return;
    this.root.classList.add('side-open');
    this.el.sideBtn.classList.add('on');
    this.sidebar.showNotes();
  }

  /** Saves the notes list as Markdown. */
  async exportNotes() {
    if (!this.doc) return;
    this.ann.finishEditing();
    const notes = await this.notes();
    const md = notesToMarkdown(this.doc.name, notes);
    const suggested = this.doc.path ? this.doc.path.replace(/(\.pdf)?$/i, ' notes.md') : this.doc.name + ' notes.md';
    const r = await api.exportText(suggested, md);
    if (r.ok) toast(`Notes saved to ${r.path!.split(/[\\/]/).pop()}`);
    else if (r.error) toast('Couldn’t save the notes: ' + r.error, 5000);
  }

  /** Annotate button and A key: full annotation mode with the rail, or finish annotating. */
  private toggleAnnotate() {
    if (this.ann.annotating) return this.setAnnotating(false);
    this.rail.quiet = false;
    this.setAnnotating(true);
  }

  /** The measure scale of the open document (kept per file on this computer). */
  private measureScale(): MeasureScale {
    const key = this.doc?.path ?? '';
    try {
      const s = JSON.parse(localStorage.getItem('ink.measureScales') ?? '{}')[key];
      if (s && Number.isFinite(s.ratio) && s.ratio > 0 && MEASURE_UNITS.includes(s.unit)) return s;
    } catch { /* fall through */ }
    return PAPER_SCALE;
  }

  private saveMeasureScale(s: MeasureScale) {
    let all: Record<string, MeasureScale> = {};
    try { all = JSON.parse(localStorage.getItem('ink.measureScales') ?? '{}'); } catch { /* start over */ }
    const key = this.doc?.path ?? '';
    if (s.ratio === 1 && s.unit === 'mm') delete all[key];
    else all[key] = s;
    // Keep the list short: the 200 most recent files.
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete all[k];
    localStorage.setItem('ink.measureScales', JSON.stringify(all));
    this.rail.rerenderFlyout();
    toast(s.ratio === 1 && s.unit === 'mm' ? 'Measuring real paper size.' : `Scale set: ${formatScale(s)}, in ${s.unit}.`);
  }

  /** Sets the scale: from a line drawn over a known length, typed as 1 : N, or back to paper size. */
  private async setMeasureScale(how: 'line' | 'type' | 'paper') {
    closeMenu();
    measureHook.calibrate = null;
    if (how !== 'paper') this.rail.closeFlyout();
    if (how === 'paper') return this.saveMeasureScale(PAPER_SCALE);
    const unitPick = (cur: MeasureUnit) => {
      const sel = h('select', { class: 'field', 'aria-label': 'Unit' }) as HTMLSelectElement;
      for (const u of MEASURE_UNITS) sel.append(h('option', { value: u, selected: u === cur }, u));
      return sel;
    };
    const now = this.measureScale();
    if (how === 'type') {
      const ratio = h('input', { class: 'field', type: 'number', min: '0', step: 'any', value: String(now.ratio), 'aria-label': 'Scale' }) as HTMLInputElement;
      const unit = unitPick(now.unit === 'mm' && now.ratio === 1 ? 'm' : now.unit);
      setTimeout(() => ratio.select(), 0);
      const body = h('div', { class: 'stack' },
        h('p', { class: 'msg' }, 'The scale printed on the drawing or map, like 1 : 500. Use 1 to measure the paper itself.'),
        h('div', { class: 'scale-row' }, h('span', {}, '1 :'), ratio, h('span', {}, 'show in'), unit));
      const id = await showDialog({ title: 'Measure scale', body, actions: [{ id: 'paper', label: 'Paper size' }, { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Set scale', primary: true }] });
      if (id === 'paper') return this.saveMeasureScale(PAPER_SCALE);
      const r = Number(ratio.value);
      if (id !== 'ok' || !(r > 0)) return;
      return this.saveMeasureScale({ ratio: r, unit: unit.value as MeasureUnit });
    }
    // From a line: draw it, then say how long it really is.
    this.useTool('measure');
    toast('Drag a line over something of known length, like the scale bar.', 6000);
    measureHook.calibrate = lengthPt => void (async () => {
      const real = h('input', { class: 'field', type: 'number', min: '0', step: 'any', 'aria-label': 'Real length' }) as HTMLInputElement;
      const unit = unitPick(now.ratio === 1 && now.unit === 'mm' ? 'm' : now.unit);
      setTimeout(() => real.focus(), 0);
      const body = h('div', { class: 'stack' },
        h('p', { class: 'msg' }, `The line is ${formatValue(lengthPt * 25.4 / 72)} mm on the paper. How long is it in real life?`),
        h('div', { class: 'scale-row' }, real, unit));
      const id = await showDialog({ title: 'Set the scale', body, actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Set scale', primary: true }] });
      const v = Number(real.value);
      if (id !== 'ok' || !(v > 0)) return;
      const u = unit.value as MeasureUnit;
      this.saveMeasureScale({ ratio: ratioFor(lengthPt, v, u), unit: u });
    })();
  }

  useTool(t: ToolName) {
    if (!this.doc) return;
    if (!this.ann.annotating) this.setAnnotating(true);
    this.ann.setTool(t);
  }

  /** Picks favourite pen i (keys 1 to 9): its colour and thickness, without opening the rail. */
  useFavouritePen(i: number) {
    const f = toolSettings.pen.favs[i];
    if (!this.doc || !f) return;
    // The same pen again: off, like any tool.
    if (this.ann.annotating && this.ann.toolName === 'pen' && toolSettings.pen.color === f.color && toolSettings.pen.size === f.size) return this.setAnnotating(false);
    toolSettings.pen.color = f.color;
    toolSettings.pen.size = f.size;
    saveToolSettings();
    if (!this.ann.annotating) this.rail.quiet = true;
    this.useTool('pen');
    this.ann.setTool('pen'); // re-applies the tinted cursor
    this.rail.refresh();
  }

  async insertEquation() {
    if (!this.doc) return;
    const data = await equationDialog();
    if (!data) return;
    const { img } = await makeEquation(data);
    await this.ann.insert([img]);
  }

  /** The zoom box for small handwriting (Z). Made on first use. */
  private zb: ZoomBox | null = null;
  private get zoomBox() {
    return (this.zb ??= new ZoomBox(this.el.stage, {
      ann: () => this.ann,
      doc: () => (this.doc && !this.canvas ? this.view.doc : null),
      startAnnotating: () => {
        if (!this.ann.annotating) this.setAnnotating(true);
        if (this.ann.toolName !== 'pen' && this.ann.toolName !== 'highlighter') this.ann.setTool('pen');
      },
    }));
  }

  async toggleZoomBox() {
    if (!this.doc || this.canvas) return;
    await this.zoomBox.set(!this.zoomBox.on);
  }

  async insertGraph() {
    if (!this.doc) return;
    const cfg = await graphDialog();
    if (!cfg) return;
    await this.ann.insert([await makeGraph(cfg)]);
  }

  /** Stamps like Approved or Draft, your own stamps, and Make a stamp…. */
  private stampMenu(anchor: HTMLElement) {
    const mine = customStamps();
    const item = (s: StampSpec): MenuItem => ({ label: s.text + (s.date ? ' + date' : ''), action: () => void this.placeStamp(s) });
    showMenu(anchor, [
      ...STAMPS.map(item),
      ...(mine.length ? [{ separator: true }, ...mine.map(item)] : []),
      { separator: true },
      { label: 'Make a stamp…', icon: 'plus', action: () => void this.makeOwnStamp() },
      ...(mine.length ? [{ label: 'Forget my stamps', icon: 'trash', action: () => mine.forEach(forgetStamp) }] : []),
    ]);
  }

  /** Places a stamp in the middle of the page in view, below any stamps already there. */
  async placeStamp(s: StampSpec) {
    if (!this.doc) return;
    if (!this.ann.annotating) this.useTool('select');
    const l = await this.ann.currentLayer();
    if (!l) return;
    const img = await makeStamp(s);
    const at = this.ann.visibleCenter(l);
    const h = img.getScaledHeight();
    const taken = (y: number) => l.canvas.getObjects().some(o => stampName(o) && Math.abs(o.getCenterPoint().x - at.x) < 4 && Math.abs(o.getCenterPoint().y - y) < h * 0.9);
    while (taken(at.y) && at.y + h < l.sceneSize.h) at.y += h + 8;
    l.insert([img], at);
  }

  private async makeOwnStamp() {
    const s = await stampDialog();
    if (!s) return;
    rememberStamp(s);
    await this.placeStamp(s);
  }

  private async imageMenu(anchor: HTMLElement) {
    const has = await api.clipboardHasImage();
    showMenu(anchor, [
      { label: 'From file…', icon: 'imageFile', action: () => void this.insertImage() },
      { label: 'Paste from clipboard', icon: 'paste', hint: 'Ctrl+V', disabled: !has, action: () => void this.pasteClipboardImage() },
      { separator: true },
      { label: 'Stamp', icon: 'stamp', action: () => this.stampMenu(anchor) },
    ]);
  }

  /**
   * Copy area as picture: the page and (optionally) the annotations inside a scene rectangle,
   * rendered at SNIP_DPI and put on the clipboard as a PNG.
   */
  private async copyArea(layer: PageLayer, r: Box) {
    const vpt = layer.canvas.viewportTransform; // scene -> CSS px of the layer
    const xs = [r.x, r.x + r.w].flatMap(x => [r.y, r.y + r.h].map(y => vpt[0] * x + vpt[2] * y + vpt[4]));
    const ys = [r.x, r.x + r.w].flatMap(x => [r.y, r.y + r.h].map(y => vpt[1] * x + vpt[3] * y + vpt[5]));
    const left = Math.min(...xs), top = Math.min(...ys);
    const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
    // Pixels per CSS px for SNIP_DPI, capped so the picture stays under SNIP_MAX_PX pixels.
    let k = SNIP_DPI / 72 / layer.zoom;
    k = Math.min(k, Math.sqrt(SNIP_MAX_PX / (width * height)));
    k = Math.max(k, 1);
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(width * k));
    out.height = Math.max(1, Math.round(height * k));
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    try {
      if (!this.canvas) {
        const pv = this.view.pageView(layer.index);
        const viewport = pv.viewport.clone({ scale: pv.viewport.scale * k });
        await pv.pdfPage.render({ canvasContext: ctx, canvas: out, viewport, transform: [1, 0, 0, 1, -left * k, -top * k] }).promise;
      }
      if (toolSettings.snip.annotations && layer.canvas.getObjects().length) {
        const marks = layer.renderArea(k, { left, top, width, height });
        ctx.drawImage(marks, 0, 0, out.width, out.height);
      }
      const blob = await pngOf(out);
      const ok = blob && (await api.copyImage(new Uint8Array(await blob.arrayBuffer())));
      toast(ok ? 'Copied as a picture. Paste it anywhere with Ctrl+V.' : 'Could not copy the picture.');
    } catch {
      toast('Could not copy the picture.');
    }
  }

  /** Inserts the picture on the system clipboard. Returns false when there is none. */
  async pasteClipboardImage() {
    const pic = await api.clipboardImage();
    if (!pic) {
      toast('There is no picture on the clipboard.');
      return false;
    }
    if (!this.ann.annotating) this.useTool('select');
    await this.insertImage(new Blob([pic.bytes as BlobPart], { type: pic.type }));
    return true;
  }

  async insertImage(blob?: Blob) {
    if (!this.doc) return;
    let f = blob;
    if (!f) {
      const picked = await api.pickImage();
      if (!picked) return;
      f = new Blob([picked.bytes], { type: picked.type });
    }
    try {
      const url = await normalizeImage(f, 2400);
      const img = await FabricImage.fromURL(url);
      const s = Math.min(1, 360 / (img.width || 1));
      img.set({ scaleX: s, scaleY: s, kind: 'image' } as any);
      await this.ann.insert([img]);
    } catch {
      toast('That image could not be read.');
    }
  }

  /** Signature: place the saved one, draw a new one, or forget it. Without one, opens the pad. */
  async signatureMenu(anchor?: HTMLElement | { x: number; y: number }) {
    if (!this.doc) return;
    const saved = savedSignature();
    if (!saved || !anchor) return void this.drawSignature();
    showMenu(anchor, [
      { label: 'Place my signature', icon: 'signature', action: () => void this.placeSignature(saved) },
      { label: 'Draw a new signature…', icon: 'pen', action: () => void this.drawSignature() },
      { separator: true },
      { label: 'Forget my signature', icon: 'trash', action: () => { forgetSignature(); toast('Your saved signature was removed from this computer.'); } },
    ]);
  }

  private async drawSignature() {
    const url = await signatureDialog();
    if (url) await this.placeSignature(url);
  }

  private async placeSignature(url: string) {
    if (!this.doc) return;
    if (!this.ann.annotating) this.useTool('select');
    try {
      const img = await FabricImage.fromURL(url);
      // About 5.6 cm wide: the size of a handwritten signature on paper.
      const s = 160 / (img.width || 1);
      img.set({ scaleX: s, scaleY: s, kind: 'image' } as any);
      await this.ann.insert([img]);
    } catch {
      toast('The signature could not be placed.');
    }
  }

  async editObject(layer: PageLayer, o: FabricObject) {
    if (!layer) return;
    let next: FabricObject | null = null;
    if (o.kind === 'equation' && o.eq) {
      const data = await equationDialog(o.eq);
      if (data) next = (await makeEquation(data)).img;
    } else if (o.kind === 'comment') {
      return this.editComment(layer, o);
    } else if (o.kind === 'voice') {
      this.playObject(o);
      return;
    } else if (o.kind === 'graph' && o.graph) {
      const cfg = await graphDialog(o.graph);
      if (cfg) next = await makeGraph(cfg);
    }
    if (next) this.ann.replace(layer, o, next);
  }

  /** The sticky-note editor: type the comment, pick its colour, or delete it. */
  private async editComment(layer: PageLayer, o: FabricObject) {
    this.card.hide();
    const isNew = !o.note;
    let color = (o.fill as string) || toolSettings.comment.color;
    const area = h('textarea', { class: 'field comment-text', rows: '5', placeholder: 'Type your comment', 'aria-label': 'Comment' }) as HTMLTextAreaElement;
    area.value = o.note ?? '';
    const swatches = COMMENT_COLORS.map(c => {
      const b = h('button', { type: 'button', class: 'swatch' + (c === color ? ' on' : ''), title: c, 'aria-label': `Colour ${c}`, style: { '--c': c } as any, onclick: () => {
        color = c;
        swatches.forEach(s => s.classList.toggle('on', s === b));
      } });
      return b;
    });
    area.addEventListener('keydown', e => {
      // Ctrl+Enter saves, as in chat and mail apps.
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (area.closest('dialog')?.querySelector('.btn.primary') as HTMLButtonElement | null)?.click();
    });
    setTimeout(() => area.focus(), 0);
    const body = h('div', { class: 'comment-edit' }, area, h('div', { class: 'swatches' }, ...swatches));
    const actions = [
      ...(isNew ? [] : [{ id: 'delete', label: 'Delete', danger: true }]),
      { id: 'cancel', label: 'Cancel' },
      { id: 'save', label: 'Save', primary: true },
    ];
    const id = await showDialog({ title: isNew ? 'New comment' : 'Comment', body, actions });
    const text = area.value.trim();
    if (!layer.canvas.getObjects().includes(o)) return;
    if (id === 'delete' || (isNew && (id !== 'save' || !text))) {
      layer.canvas.remove(o);
      layer.commit();
      return;
    }
    if (id !== 'save' || (text === (o.note ?? '') && color === o.fill)) return;
    const next = makeComment(0, 0, text, color);
    next.set({ left: o.left, top: o.top, originX: o.originX, originY: o.originY, angle: o.angle });
    toolSettings.comment.color = color;
    saveToolSettings();
    this.ann.replace(layer, o, next);
  }

  // ================================================================== viewer wiring

  /** Viewer events of one tab; the title bar only follows the active tab. */
  private wireViewer(tab: DocTab) {
    const bus = tab.view.eventBus;
    const active = () => tab === this.tab;
    // The page each file is on, to open it there next time.
    bus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => {
      if (tab.doc?.path && !tab.canvas) rememberPlace(tab.doc.path, pageNumber);
    });
    bus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => {
      if (active() && document.activeElement !== this.el.pageIn) this.el.pageIn.value = String(pageNumber);
    });
    bus.on('scalechanging', ({ scale }: { scale: number }) => {
      if (!active()) return;
      (this.el.zoomBtn.firstChild as HTMLElement).textContent = Math.round(scale * 100) + '%';
      this.updateFitBtn();
      tab.rail.positionSelbar();
    });
    bus.on('updatefindmatchescount', ({ matchesCount }: any) => {
      if (active()) this.showFindCount(matchesCount);
    });
    bus.on('updatefindcontrolstate', ({ state, matchesCount }: any) => {
      if (!active()) return;
      this.showFindCount(matchesCount);
      this.el.findbar.classList.toggle('notfound', state === 1 && !!this.el.findInput.value);
    });
    tab.container.addEventListener('scroll', () => { tab.rail.positionSelbar(); this.card.hide(); }, { passive: true });
    bus.on('scalechanging', () => { this.card.hide(); if (active()) this.reader.remark(); });
  }

  private wireAnnotations(tab: DocTab) {
    let notesTimer = 0;
    tab.ann.on('change', () => {
      this.setDirty(true, tab);
      tab.sidebar.inkChanged();
      clearTimeout(notesTimer);
      notesTimer = setTimeout(() => tab.sidebar.refreshNotes(), 250) as unknown as number;
    });
    for (const what of ['mode', 'tool']) tab.ann.on(what, () => { if (tab === this.tab) this.laserBar.sync(); });
    tab.ann.on('edit', ({ layer, obj }: { layer: PageLayer; obj: FabricObject }) => void this.editObject(layer, obj));
    tab.ann.on('capture', ({ layer, rect }: { layer: PageLayer; rect: Box }) => void this.copyArea(layer, rect));
    tab.ann.on('context', (c: { layer: PageLayer; obj: FabricObject | null; at: { x: number; y: number }; x: number; y: number }) => void this.drawContext(tab, c));
    tab.ann.on('voice', ({ layer, at }: { layer: PageLayer; at: { x: number; y: number } }) => void this.recordVoiceNote(tab, layer, at));
    // While audio notes are recording, everything new in this tab remembers the moment.
    tab.ann.stamp = o => {
      const r = this.rec;
      if (r && r.tab === tab && !o.audio && o.kind !== 'voice') o.audio = { clip: r.clip, t: Math.round(r.r.elapsed()) };
    };
    tab.ann.audioTap = o => this.playObject(o, tab);
    tab.ann.iconTap = (layer, o) => this.openIcon(tab, layer, o);
    tab.ann.markTap = (layer, o, at) => this.openHighlight(layer, o, at);
    tab.ann.editTap = (layer, o) => {
      if (this.pres?.on) return;
      this.useTool('select');
      layer.canvas.setActiveObject(o);
      layer.canvas.requestRenderAll();
      this.ann.onSelection(layer);
      if (o.kind === 'text') {
        // At the end of the text, to go on writing.
        const box = o as Textbox;
        box.enterEditing();
        box.setSelectionStart(box.text.length);
        box.setSelectionEnd(box.text.length);
      }
      else if (o.kind === 'equation' || o.kind === 'graph') void this.editObject(layer, o);
    };
  }

  /** A click on a comment shows its text; on a voice note it plays or pauses. `edit` is off in the second view. */
  private openIcon(tab: DocTab, layer: PageLayer, o: FabricObject, edit = true) {
    if (o.kind === 'voice') return this.toggleVoice(tab, o);
    const r = o.getBoundingRect();
    const a = layer.sceneToClient(r.left, r.top), b = layer.sceneToClient(r.left + r.width, r.top + r.height);
    this.card.comment({
      id: (edit ? '' : 'second:') + o.id,
      text: o.note ?? '',
      color: String(o.fill ?? toolSettings.comment.color),
      at: { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) },
      edit: edit && !o.locked ? () => void this.editComment(layer, o) : undefined,
      remove: edit && !o.locked ? () => this.removeObject(layer, o, 'Comment deleted') : undefined,
    });
  }

  /** Right-click on a page: what you can do with the selected words, a link, a comment, or that spot. */
  private async pageContext(tab: DocTab, e: MouseEvent) {
    const t = e.target as HTMLElement;
    if (!tab.doc || tab.canvas || t.closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && selectedTextRects(sel).size) {
      // The menu takes the focus: put the selection back before using it.
      const ranges = Array.from({ length: sel.rangeCount }, (_, i) => sel.getRangeAt(i).cloneRange());
      const use = (fn: () => void) => () => {
        sel.removeAllRanges();
        for (const r of ranges) sel.addRange(r);
        fn();
      };
      this.textBar.hide();
      return showMenu(at, [
        { label: 'Copy', icon: 'copy', hint: 'Ctrl+C', action: use(() => document.execCommand('copy')) },
        { label: 'Copy without line breaks', hint: 'Ctrl+Shift+C', action: use(() => void this.textBar.copy(false)) },
        { label: 'Copy as a quote', icon: 'quote', action: use(() => void this.textBar.copy(true)) },
        { label: 'Add to a note', icon: 'newNote', hint: 'Q', action: use(() => void this.quoteToNote()) },
        { label: 'Read aloud from here', icon: 'speaker', action: use(() => this.readAloud()) },
        { separator: true },
        { label: 'Highlight', icon: 'highlighter', hint: 'H', action: use(() => void this.highlightText()) },
        { label: 'Underline', icon: 'underline', hint: 'U', action: use(() => void this.highlightText(undefined, 'underline')) },
        { label: 'Strike through', icon: 'strike', hint: 'X', action: use(() => void this.highlightText(undefined, 'strike')) },
      ]);
    }
    const link = t.closest('.annotationLayer a[href]') as HTMLAnchorElement | null;
    if (link && /^(https?|mailto):/i.test(link.href)) {
      return showMenu(at, [
        { label: 'Open link', icon: 'globe', action: () => link.click() },
        { label: 'Copy link address', icon: 'copy', action: () => void navigator.clipboard.writeText(link.href) },
      ]);
    }
    const n = Number((t.closest('.page') as HTMLElement | null)?.dataset.pageNumber);
    if (!n) return;
    const picture = await api.clipboardHasImage();
    const layer = await tab.ann.ensureLayer(n - 1);
    if (!layer || tab !== this.tab) return;
    const p = layer.toScene(at.x, at.y);
    const o = iconAt(layer, p);
    if (o) {
      return showMenu(at, [
        { label: o.kind === 'voice' ? 'Play' : 'Open', icon: o.kind === 'voice' ? 'play' : 'comment', action: () => this.openIcon(tab, layer, o) },
        ...(o.kind === 'comment' ? [{ label: 'Edit…', icon: 'edit', disabled: o.locked, action: () => void this.editComment(layer, o) }] : []),
        { separator: true },
        { label: 'Delete', icon: 'trash', danger: true, disabled: o.locked, action: () => this.removeObject(layer, o, o.kind === 'voice' ? 'Voice note deleted' : 'Comment deleted') },
      ]);
    }
    showMenu(at, [
      { label: 'Add a comment here…', icon: 'comment', action: () => {
        const c = makeComment(p.x, p.y, '');
        layer.canvas.add(c);
        layer.commit();
        void this.editComment(layer, c);
      } },
      { label: 'Add a voice note here…', icon: 'mic', action: () => void this.recordVoiceNote(tab, layer, p) },
      ...(picture ? [{ label: 'Paste picture', icon: 'paste', hint: 'Ctrl+V', action: () => void this.pasteClipboardImage() }] : []),
      { separator: true },
      { label: 'Copy an area as a picture', icon: 'snip', hint: 'C', action: () => this.useTool('snip') },
      { label: 'Find…', icon: 'search', hint: 'Ctrl+F', action: () => this.openFind() },
      { label: this.pageBookmarked(n - 1) ? 'Remove bookmark' : 'Bookmark this page', icon: 'bookmark', hint: 'Ctrl+D', action: () => void this.toggleBookmark(n - 1) },
    ]);
  }

  /** Right-click with a tool on: what you can do with the object there, or with the page. */
  private async drawContext(tab: DocTab, { layer, obj, at, x, y }: { layer: PageLayer; obj: FabricObject | null; at: { x: number; y: number }; x: number; y: number }) {
    const ann = tab.ann, spot = { x, y };
    if (obj) {
      const one = ann.selection.length === 1 ? obj : null, locked = ann.selection.every(o => o.locked);
      const first: MenuItem[] = one?.kind === 'comment' || one?.kind === 'voice'
        ? [{ label: one.kind === 'voice' ? 'Play' : 'Open', icon: one.kind === 'voice' ? 'play' : 'comment', action: () => this.openIcon(tab, layer, one) }]
        : one?.kind === 'equation' || one?.kind === 'graph' ? [{ label: 'Edit…', icon: 'edit', action: () => void this.editObject(layer, one) }] : [];
      return showMenu(spot, [
        ...first, ...(first.length ? [{ separator: true }] : []),
        { label: 'Copy', icon: 'copy', hint: 'Ctrl+C', action: () => { ann.copy(); void api.clearClipboard(); } },
        { label: 'Cut', icon: 'snip', hint: 'Ctrl+X', disabled: locked, action: () => { ann.cut(); void api.clearClipboard(); } },
        { label: 'Duplicate', hint: 'Ctrl+D', action: () => void ann.duplicate() },
        { separator: true },
        { label: 'Bring to front', icon: 'forward', action: () => ann.reorder('front') },
        { label: 'Send to back', icon: 'backward', action: () => ann.reorder('back') },
        { label: locked ? 'Unlock' : 'Lock', icon: locked ? 'unlock' : 'lock', action: () => ann.toggleLock() },
        { separator: true },
        { label: 'Delete', icon: 'trash', hint: 'Del', danger: true, disabled: locked, action: () => ann.deleteSelection() },
      ]);
    }
    const paste = ann.hasClipboard || await api.clipboardHasImage();
    if (tab !== this.tab) return;
    showMenu(spot, [
      { label: 'Turn the tool off', icon: 'check', hint: 'Esc', action: () => this.setAnnotating(false) },
      { separator: true },
      { label: 'Paste', icon: 'paste', hint: 'Ctrl+V', disabled: !paste, action: () => void (ann.hasClipboard ? ann.paste() : this.pasteClipboardImage()) },
      { label: 'Select everything on the page', icon: 'select', hint: 'Ctrl+A', disabled: !layer.count, action: () => void ann.selectAll() },
      { separator: true },
      { label: 'Add a comment here…', icon: 'comment', action: () => {
        const c = makeComment(at.x, at.y, '');
        layer.canvas.add(c);
        layer.commit();
        void this.editComment(layer, c);
      } },
    ]);
  }

  /** A click on a text highlight while reading: another colour, or remove it. */
  private openHighlight(layer: PageLayer, o: FabricObject, at: { x: number; y: number }) {
    if (this.pres?.on) return;
    this.card.highlight({
      id: String(o.id),
      name: o.mark === 'underline' ? 'Underline' : o.mark === 'strike' ? 'Strike-through' : 'Highlight',
      colors: o.mark ? LINE_COLORS : HIGHLIGHT_COLORS,
      color: String(o.fill),
      at: { left: at.x - 20, right: at.x + 20, top: at.y - 12, bottom: at.y + 12 },
      recolor: c => {
        o.set({ fill: c });
        layer.invalidate(o);
        layer.canvas.requestRenderAll();
        layer.commit();
      },
      note: () => void this.marksToNote(n => n.id === o.id),
      remove: () => this.removeObject(layer, o, o.mark === 'underline' ? 'Underline removed' : o.mark === 'strike' ? 'Strike-through removed' : 'Highlight removed'),
    });
  }

  private removeObject(layer: PageLayer, o: FabricObject, said: string) {
    if (!layer.canvas.getObjects().includes(o)) return;
    layer.canvas.remove(o);
    layer.commit();
    const ann = this.ann;
    toast(said, 5000, { label: 'Undo', run: () => void ann.undo() });
  }

  /** Plays a voice note; while it plays, another click pauses it, and the next one goes on. */
  private toggleVoice(tab: DocTab, o: FabricObject) {
    const a = this.player.audio;
    if (this.player.clip && this.player.clip.id === o.audio?.clip && this.audioBar.showing === 'play') {
      if (!a.paused) return a.pause();
      if (a.currentTime > 0 && !a.ended) return void a.play().catch(() => {});
    }
    if (!this.playObject(o, tab)) toast('The recording of this voice note isn’t in this PDF.', 4000);
  }

  // ================================================================== sound: audio notes and voice notes

  /** Audio notes being recorded: which document and tab, and the id the recording will have. */
  private rec: { r: Recorder; tab: DocTab; doc: OpenDoc; clip: string } | null = null;
  private player = this.makePlayer();

  /** The player; while a recording plays, ink written after that moment shows faded, like a replay. */
  private makePlayer() {
    const p = new Player();
    const sync = () => {
      const c = p.clip;
      const tab = c && this.tabs.find(t => t.doc?.audio.includes(c));
      for (const t of this.tabs) if (t !== tab) t.ann.setReplay(null);
      if (tab && c) tab.ann.setReplay(c.kind === 'lecture' && !p.audio.ended ? c.id : null, p.time);
    };
    p.audio.addEventListener('timeupdate', sync);
    p.audio.addEventListener('seeked', sync);
    p.audio.addEventListener('ended', sync);
    p.audio.addEventListener('emptied', sync);
    return p;
  }
  private audioBar!: AudioBar;

  /** Starts or stops recording audio notes for the current document. */
  async toggleRecording() {
    if (this.rec) return this.stopRecording();
    const d = this.doc;
    if (!d || this.busy) return;
    let r: Recorder;
    try {
      r = await Recorder.start();
    } catch (err) {
      await showDialog({ title: 'Can’t record', body: h('p', { class: 'msg' }, micError(err)), actions: [{ id: 'ok', label: 'OK', primary: true }] });
      return;
    }
    this.closePlayer();
    this.rec = { r, tab: this.tab, doc: d, clip: uid('a') };
    this.audioBar.recording(r, () => void this.stopRecording());
    toast('Recording. What you write now is linked to this moment, so you can tap it later to hear it.', 5000);
  }

  async stopRecording() {
    const rec = this.rec;
    if (!rec) return;
    this.rec = null;
    this.audioBar.hide();
    const out = await rec.r.stop();
    if (!this.tabs.includes(rec.tab) || rec.tab.doc !== rec.doc) return;
    if (out.dur < 500 || !out.bytes.length) return toast('The recording was too short to keep.');
    const clip: AudioClip = { id: rec.clip, kind: 'lecture', mime: out.mime, bytes: out.bytes, dur: out.dur, at: rec.r.at };
    rec.doc.audio.push(clip);
    this.setDirty(true, rec.tab);
    toast(`Recording kept (${fmtTime(out.dur)}). Click anything you wrote meanwhile to hear that moment.`, 6000, { label: 'Play', run: () => void this.playClip(clip, 0) });
  }

  /** Plays a recording from a moment, with the player bar. */
  async playClip(clip: AudioClip, from: number) {
    if (this.rec) return toast('Stop recording first.');
    // The bar shows at once: play() resolves only once enough of the recording has loaded.
    this.player.load(clip);
    this.audioBar.player(this.player, this.doc?.audio ?? [clip], c => void this.playClip(c, 0), () => this.closePlayer());
    try {
      await this.player.play(clip, from);
    } catch (err) {
      // Pausing or closing before it started is not a failure.
      if ((err as any)?.name === 'AbortError') return;
      this.closePlayer();
      toast('This recording couldn’t be played.');
    }
  }

  closePlayer() {
    this.player.stop();
    if (this.audioBar.showing === 'play') this.audioBar.hide();
  }

  /** An object with a recording was clicked: a voice note plays from its start, ink from when it was written. */
  playObject(o: FabricObject, tab = this.tab): boolean {
    const a = o.audio;
    const clip = a && tab.doc?.audio.find(c => c.id === a.clip);
    if (!a || !clip) return false;
    void this.playClip(clip, o.kind === 'voice' ? 0 : Math.max(0, a.t - LEAD_IN_MS));
    return true;
  }

  /** The lecture recordings of the current document, for the menu. */
  private lectures() {
    return (this.doc?.audio ?? []).filter(c => c.kind === 'lecture');
  }

  /** Voice note: records a short comment, then pins it at the point that was clicked. */
  private async recordVoiceNote(tab: DocTab, layer: PageLayer, at: { x: number; y: number }) {
    const d = tab.doc;
    if (!d) return;
    if (this.rec) return toast('Stop the audio notes recording first.');
    let r: Recorder;
    try {
      r = await Recorder.start();
    } catch (err) {
      await showDialog({ title: 'Can’t record', body: h('p', { class: 'msg' }, micError(err)), actions: [{ id: 'ok', label: 'OK', primary: true }] });
      return;
    }
    const time = h('div', { class: 'voice-time' }, '0:00');
    const bar = h('i', {});
    const body = h('div', { class: 'voice-rec' }, h('span', { class: 'rec-dot' }), time, h('span', { class: 'ab-meter' }, bar));
    const tick = setInterval(() => {
      time.textContent = fmtTime(r.elapsed());
      bar.style.transform = `scaleX(${r.level().toFixed(2)})`;
      // Voice notes are short; long talks are what audio notes are for.
      if (r.elapsed() > 10 * 60_000) (document.querySelector('dialog .btn.primary') as HTMLButtonElement | null)?.click();
    }, 100);
    const id = await showDialog({ title: 'Recording a voice note', body, actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'save', label: 'Stop and add', primary: true }] });
    clearInterval(tick);
    if (id !== 'save') return r.cancel();
    const out = await r.stop();
    if (tab.doc !== d || !this.tabs.includes(tab)) return;
    if (out.dur < 300 || !out.bytes.length) return toast('The voice note was too short to keep.');
    const clip: AudioClip = { id: uid('a'), kind: 'voice', mime: out.mime, bytes: out.bytes, dur: out.dur, at: r.at };
    d.audio.push(clip);
    const o = makeVoice(at.x, at.y, clip.id, fmtTime(out.dur));
    layer.canvas.add(o);
    layer.commit();
    toast(`Voice note added (${fmtTime(out.dur)}). Click it to hear it.`, 4000);
  }

  /** The ruler turned the pen on: putting the ruler away turns it off again. */
  private rulerPen = false;

  /** R: shows or hides the ruler. Showing it starts the pen, like P, if you are reading. */
  toggleRuler(on = !this.ruler.visible) {
    if (!this.doc) return;
    if (on && !this.ann.annotating) {
      this.rail.quiet = true;
      this.useTool('pen');
      this.rulerPen = true;
    } else if (!on && this.rulerPen && this.ann.annotating && this.ann.toolName === 'pen') this.setAnnotating(false); // back to reading, as before
    if (!on) this.rulerPen = false;
    this.ruler.toggle(on);
  }

  private toggleSidebar() {
    const open = !this.root.classList.contains('side-open');
    this.root.classList.toggle('side-open', open);
    this.el.sideBtn.classList.toggle('on', open);
    if (open) this.sidebar.build();
  }

  private toggleFit() {
    if (this.canvas) return this.canvas.fit(this.canvasBounds());
    this.view.setScale(this.view.scaleValue === 'page-fit' ? 'page-width' : 'page-fit');
    this.updateFitBtn();
  }

  /** The fit button shows what it will do next: fit the whole page, or fit the width. */
  private updateFitBtn() {
    if (this.canvas) {
      this.el.fitBtn.title = 'Fit drawing in view';
      this.el.fitBtn.setAttribute('aria-label', 'Fit drawing in view');
      this.el.fitBtn.replaceChildren(icon('fitPage', 18));
      return;
    }
    const toWidth = this.view.scaleValue === 'page-fit';
    const label = toWidth ? 'Fit to width' : 'Fit to page';
    this.el.fitBtn.title = label;
    this.el.fitBtn.setAttribute('aria-label', label);
    this.el.fitBtn.replaceChildren(icon(toWidth ? 'fitWidth' : 'fitPage', 18));
  }

  private toggleFullScreen() {
    void api.toggleFullScreen();
  }

  /** Presenting (F5): one page at a time, full screen. Made on first use. */
  private pres: Presenter | null = null;
  private get presenter() {
    return (this.pres ??= new Presenter({
      view: () => this.view,
      ann: () => this.ann,
      root: this.root,
      stage: this.el.stage,
      toggleFullScreen: () => api.toggleFullScreen(),
      stopAnnotating: () => this.setAnnotating(false),
    }));
  }

  private zoomMenu() {
    if (this.canvas) {
      const cv = this.canvas;
      showMenu(this.el.zoomBtn, [
        { label: 'Fit drawing in view', icon: 'fitPage', action: () => cv.fit(this.canvasBounds()) },
        { separator: true },
        ...ZOOMS.map(z => ({ label: Math.round(z * 100) + '%', checked: Math.abs(cv.z - z) < 0.005 ? true : undefined, action: () => cv.setZoom(z) })),
      ]);
      return;
    }
    const cur = this.view.scaleValue;
    const items: MenuItem[] = [
      { label: 'Fit to width', icon: 'fitWidth', checked: cur === 'page-width' ? true : undefined, action: () => this.view.setScale('page-width') },
      { label: 'Fit to page', icon: 'fitPage', checked: cur === 'page-fit' ? true : undefined, action: () => this.view.setScale('page-fit') },
      { separator: true },
      ...ZOOMS.map(z => ({ label: Math.round(z * 100) + '%', checked: Math.abs(this.view.scale - z) < 0.005 ? true : undefined, action: () => this.view.setScale(z) })),
      { separator: true },
      { label: 'Two-page view', icon: 'twoPage', checked: this.view.spread !== 0 ? true : undefined, action: () => { this.view.spread = this.view.spread ? 0 : 1; } },
    ];
    showMenu(this.el.zoomBtn, items);
  }

  /** Split views by tab (Ctrl+\\): the same PDF a second time, on the right. */
  private splits = new Map<DocTab, SplitView>();

  async toggleSplit() {
    const tab = this.tab;
    // Never a silent no-op (in 1.0.9 the item was greyed out here and clicking did nothing).
    if (!this.doc) {
      toast('Open a PDF first, then split view shows a second PDF beside it', 4000, { label: 'Open PDF', run: () => void this.openDialog() });
      return;
    }
    if (this.canvas) {
      toast('Split view works with PDF pages. This file is an infinite canvas, which has no pages to split.', 4500);
      return;
    }
    const cur = this.splits.get(tab);
    if (cur) {
      this.splits.delete(tab);
      cur.close();
    } else {
      // The right half waits for a pick: this PDF or another open one (PPC's wish: not automatically this one).
      const s = new SplitView(tab.pane, {
        choices: () => this.tabs.filter(t => t.doc && !t.canvas).map(t => ({ source: this.splitSource(t), same: t === tab })),
        openOther: () => this.openForSplit(tab),
        close: () => { if (this.splits.get(tab) === s) void this.toggleSplit(); },
        showNote: into => this.pickSplitNote(into),
        noteName: () => this.nv.noteTitle,
        noteGone: () => this.noteLeft(),
      });
      this.splits.set(tab, s);
      // Comments open and voice notes play in the second view too; they are changed on the left.
      s.ann.iconTap = (layer, o) => {
        const from = this.tabs.find(t => t.id === s.src?.id);
        if (from) this.openIcon(from, layer, o, false);
      };
      s.container.addEventListener('scroll', () => this.card.hide(), { passive: true });
    }
    // The left side changed width: fit its pages again.
    tab.view.setScale(tab.view.scaleValue as any);
    this.syncSplitBtn();
  }

  /** The notes folder used last, or one the user picks. */
  private async ensureVault(): Promise<boolean> {
    if (this.nv.vault) return true;
    let v = null;
    for (const r of await api.vault.recent()) if ((v = await api.vault.openRecent(r.path))) break;
    v ??= await api.vault.pick();
    return !!v && (await this.nv.open(v));
  }

  // ================================================================== from a PDF to a note

  /** The selected words as a quote with a link back to them; made later, when the note is known. */
  private quoteOfSelection(): (() => string) | null {
    const sel = window.getSelection(), t = this.tab, rects = selectedTextRects(sel);
    if (!t.doc?.path || t.canvas || !rects.size) return null;
    const pages = [...rects.keys()].map(i => i + 1).sort((a, b) => a - b), text = cleanText(sel!.toString()), at = selectedPlace(t.view, sel);
    const doc = { path: t.doc.path, name: t.doc.name }, page = at?.page ?? pages[0];
    return () => quoteBlock(text, this.nv.pdfLink(doc, `page=${page}${at ? '&selection=' + at.spot : ''}`, this.sourceLabel(doc.name, page, pages.at(-1)!)));
  }

  /** "p. 3" in the note of this PDF; with the PDF's name in others. */
  private sourceLabel(name: string, page: number, last = page) {
    const base = name.replace(/\.pdf$/i, ''), p = last > page ? `pp. ${page}–${last}` : `p. ${page}`;
    return this.noteFor(this.tab.doc?.path ?? '') === this.nv.openPath ? p : `${base}, ${p}`;
  }

  /** Q, or "Add to a note" in the bar over selected words. */
  private async quoteToNote() {
    const quote = this.quoteOfSelection();
    if (!quote) return void this.needsFile();
    if (!(await this.noteBeside())) return;
    this.nv.insertBlock(quote());
    window.getSelection()?.removeAllRanges();
    this.textBar.hide();
  }

  /** All highlights, comments and text boxes in a note, each with a link back. `only` picks some of them. */
  private async marksToNote(only?: (n: Note) => boolean) {
    if (!this.doc?.path || this.canvas) return void this.needsFile();
    this.ann.finishEditing();
    const doc = { path: this.doc.path, name: this.doc.name }, notes = (await this.notes()).filter(n => !only || only(n));
    if (!notes.some(n => markBlock(n, ''))) return void toast('There is nothing with words here yet: highlight something first', 4000);
    if (!(await this.noteBeside())) return;
    this.nv.insertBlock(marksBlock(notes, n => this.nv.pdfLink(doc, `page=${n.page + 1}${n.spot ? '&selection=' + n.spot : ''}`, this.sourceLabel(doc.name, n.page + 1))));
    const n = notes.filter(x => markBlock(x, '')).length;
    if (n > 1) toast(`${n} notes added`);
  }

  private needsFile() {
    if (this.doc && !this.doc.path) toast('Save this PDF first, so the note can link to it', 5000, { label: 'Save', run: () => void this.save() });
  }

  private noteFor(pdf: string): string {
    try { return JSON.parse(localStorage.getItem('ink.noteFor') ?? '{}')[pdf.toLowerCase()] ?? ''; } catch { return ''; }
  }

  /** Shows a note beside the PDF being read: the one there is, the one used for this PDF before, or one the user picks. */
  private async noteBeside(): Promise<boolean> {
    const t = this.tab, now = this.splits.get(t);
    if (now?.note && this.nv.embedded && this.nv.openPath) return true;
    if (!(await this.ensureVault())) return false;
    const pdf = t.doc!.path, before = this.noteFor(pdf), name = t.doc!.name.replace(/\.pdf$/i, '');
    const ok = before && this.nv.has(before) ? await this.nv.openNote(before) : await this.nv.pickNote({ label: `New note “${name}”`, name });
    if (!ok || !this.nv.openPath || this.tab !== t) return false;
    const list = (() => { try { return JSON.parse(localStorage.getItem('ink.noteFor') ?? '{}'); } catch { return {}; } })();
    delete list[pdf.toLowerCase()];
    localStorage.setItem('ink.noteFor', JSON.stringify(Object.fromEntries([...Object.entries(list).slice(-299), [pdf.toLowerCase(), this.nv.openPath]])));
    if (!this.splits.has(t)) await this.toggleSplit();
    this.splits.get(t)!.holdNote();
    this.placeNote();
    return true;
  }

  /** The split's "A note…": the notes folder used last (or a pick), then which note. */
  private async pickSplitNote(into: HTMLElement): Promise<boolean> {
    if (!(await this.ensureVault())) return false;
    if (!(await this.nv.pickNote())) return false;
    this.nv.attach(into);
    requestAnimationFrame(() => this.nv.focusEditor());
    return true;
  }

  /** Notes → Show beside the PDF: the open note goes to the right half of the PDF being read. */
  private async noteBesidePdf() {
    const t = [this.tab, ...this.tabs].find(x => x.doc?.path && !x.canvas);
    if (!t) return;
    this.leaveNotes();
    if (t !== this.tab) this.activate(t);
    if (!this.splits.has(t)) await this.toggleSplit();
    this.splits.get(t)!.holdNote();
    this.placeNote();
    this.nv.focusEditor();
  }

  /** The note belongs to the shown tab's split, or to the notes workspace. There is one open note. */
  private placeNote() {
    const s = this.splits.get(this.tab);
    if (s?.note && !this.nv.active) this.nv.attach(s.noteHost);
    else this.nv.dock();
  }

  /** The notes went out of view. Unsaved text is kept, but say so. */
  private noteLeft() {
    this.placeNote();
    const names = this.nv.unsavedNames;
    if (!names.length || this.nv.embedded) return;
    toast(names.length === 1 ? `“${names[0]}” still has unsaved changes` : `${names.length} notes still have unsaved changes`, 6000, { label: names.length === 1 ? 'Save' : 'Save all', run: () => void this.nv.saveAll() });
  }

  /** A tab as something the right half of split view can show. */
  private splitSource(t: DocTab): SplitSource {
    return { id: t.id, name: t.doc?.name ?? 'PDF', view: t.view, ann: t.ann, password: () => t.doc?.password };
  }

  /** "Open another PDF…" in the right half: opens it in its own tab, then comes back here. */
  private async openForSplit(home: DocTab): Promise<SplitSource | null> {
    const paths = await api.openDialog();
    if (!paths?.[0]) return null;
    await this.queueOpen(paths[0]);
    const t = this.tabs.find(x => x.doc?.path && x.doc.path.toLowerCase() === paths[0].toLowerCase());
    if (this.tabs.includes(home) && this.tab !== home) this.activate(home);
    return t && !t.canvas && t !== home ? this.splitSource(t) : t === home ? this.splitSource(home) : null;
  }

  /** The title-bar split button shows whether the active tab is split. */
  private syncSplitBtn() {
    const on = this.splits.has(this.tab);
    this.el.splitBtn.classList.toggle('on', on);
    this.el.splitBtn.setAttribute('aria-pressed', String(on));
  }

  private moreMenu() {
    showMenu(this.el.more, this.moreItems());
  }

  private moreItems(): MenuItem[] {
    const has = !!this.doc;
    const sub = (label: string, icon: string, list: () => MenuItem[], disabled = false): MenuItem => ({ label, icon, disabled, sub: list });
    return [
      { label: 'Search commands…', icon: 'search', hint: 'Ctrl+Shift+P', action: () => void this.searchCommands() },
      { separator: true },
      { label: 'Open…', icon: 'folderOpen', hint: 'Ctrl+O', action: () => void this.openDialog() },
      { label: 'New PDF…', icon: 'newPdf', hint: 'Ctrl+Shift+N', action: () => void this.newDocDialog() },
      { label: 'New window', icon: 'newWindow', hint: 'Ctrl+N', action: () => api.newWindow() },
      { label: 'Close tab', icon: 'close', hint: 'Ctrl+W', disabled: !has, action: () => void this.closeTab() },
      { separator: true },
      { label: 'Save', icon: 'save', hint: 'Ctrl+S', disabled: !has, action: () => void this.save() },
      { label: 'Save a copy…', hint: 'Ctrl+Shift+S', disabled: !has, action: () => void this.saveAs() },
      ...(this.canvas ? [] : [{ label: 'Save a smaller copy…', icon: 'export', words: 'compress reduce size', disabled: !has, action: () => void this.saveSmallerCopy() }]),
      { label: 'Print…', icon: 'print', hint: 'Ctrl+P', disabled: !has, action: () => void this.print() },
      { label: 'Show in folder', icon: 'folderOpen', disabled: !has || !this.doc?.path, action: () => void api.showInFolder(this.doc!.path) },
      { separator: true },
      ...(this.canvas ? [
        { label: 'Background', icon: 'canvas', sub: () => this.canvasBgMenu() },
      ] : [
        sub('Pages', 'pageAdd', () => this.pagesMenu(), !has),
        sub('Add to page', 'stamp', () => [
          { label: 'Stamp', icon: 'stamp', action: () => this.stampMenu(this.el.more) },
          { label: 'Signature…', icon: 'signature', action: () => void this.signatureMenu(this.el.more) },
        ], !has),
        sub('Notes', 'annotate', () => [
          { label: 'Notes list', icon: 'annotate', action: () => this.showNotes() },
          { label: 'Export notes…', icon: 'export', action: () => void this.exportNotes() },
          { label: 'Put my highlights in a note…', icon: 'newNote', action: () => void this.marksToNote() },
          { label: this.rec ? 'Stop recording audio notes' : 'Record audio notes', icon: this.rec ? 'stop' : 'mic', hint: 'Ctrl+Shift+R', action: () => void this.toggleRecording() },
          ...(this.lectures().length ? [{ label: 'Play the recording', icon: 'play', action: () => void this.playClip(this.lectures()[this.lectures().length - 1], 0) }] : []),
          { label: 'Test myself on my highlights', icon: 'cover', words: 'quiz study cover recall flashcards hide', checked: this.ann.quiz ? true : undefined, action: () => this.toggleQuiz() },
          { label: this.inkHidden ? 'Show my annotations' : 'Hide my annotations', icon: this.inkHidden ? 'eye' : 'eyeOff', action: () => this.toggleInk() },
        ], !has),
      ]),
      sub('View', 'eye', () => this.viewMenu()),
      { separator: true },
      { label: 'Keyboard shortcuts', icon: 'keyboard', hint: 'F1', action: () => this.showShortcuts() },
      { label: 'About Ink PDF', icon: 'info', action: () => this.about() },
      { separator: true },
      { label: 'Exit', icon: 'close', hint: 'Alt+F4', words: 'quit close app', action: () => api.quit() },
    ];
  }

  /** Every command there is now, in one list to search (Ctrl+Shift+P). */
  private searchCommands() {
    if (document.querySelector('dialog[open]')) return;
    const notes = this.nv.active || this.nv.embedded, pdf = !!this.doc && !this.nv.active;
    const tool = (label: string, icon: string, hint: string, name: ToolName, words = ''): Command => ({ label, path: 'Tools', icon, hint, words, run: () => { this.useTool(name); this.rail.showFull(); } });
    const go = (label: string, icon: string, hint: string, run: () => void, words = ''): Command => ({ label, path: '', icon, hint, words, run });
    const list: Command[] = [
      ...(notes ? this.nv.commands() : []),
      ...(pdf ? [
        tool('Pen', 'pen', 'P', 'pen', 'draw write ink'), tool('Highlighter', 'highlighter', 'H', 'highlighter', 'marker'), tool('Eraser', 'eraser', 'E', 'eraser', 'rubber delete'),
        tool('Select and move', 'select', 'V', 'select', 'lasso pointer'), tool('Shapes', 'shape', 'S', 'shape', 'rectangle circle arrow line dashed'), tool('Text box', 'text', 'T', 'text', 'type write'),
        tool('Comment', 'comment', 'N', 'comment', 'sticky note annotation'), tool('Voice note', 'mic', 'O', 'voice', 'audio record'), tool('Measure', 'measure', 'M', 'measure', 'distance area scale'),
        tool('Laser pointer', 'laser', 'K', 'laser', 'present'), tool('Copy an area as a picture', 'snip', 'C', 'snip', 'screenshot snapshot crop'),
        go('Equation', 'equation', 'Ctrl+E', () => void this.insertEquation(), 'math latex formula'), go('Graph', 'graph', 'Ctrl+Shift+G', () => void this.insertGraph(), 'plot function chart'),
        go('Picture', 'image', 'Ctrl+V', () => void this.insertImage(), 'image photo insert'),
        go('Find', 'search', 'Ctrl+F', () => this.openFind(), 'search text'), go('Go to page', 'file', 'Ctrl+G', () => { this.el.pageIn.focus(); this.el.pageIn.select(); }, 'jump'),
        go('Pages and contents', 'sidebar', '', () => this.el.sideBtn.click(), 'sidebar thumbnails outline bookmarks'),
        go('Fit to width', 'fitWidth', 'Ctrl+0', () => this.view.setScale('page-width'), 'zoom'), go('Fit to page', 'fitPage', '', () => this.view.setScale('page-fit'), 'zoom'),
        ...(this.closed.length ? [go('Open the last closed tab again', 'undo', 'Ctrl+Shift+T', () => void this.reopenTab(), 'reopen restore')] : []),
        go('Two-page view', 'twoPage', '', () => { this.view.spread = this.view.spread ? 0 : 1; }, 'spread book'),
      ] : []),
      ...commandsIn(this.moreItems().filter(i => !i.label?.startsWith('Search commands'))),
      go(this.nv.active ? 'Back to the PDFs' : 'Notes', 'notebook', 'Ctrl+Shift+O', () => this.el.notesBtn.click(), 'obsidian vault'),
    ];
    return searchCommands(list);
  }

  private pagesMenu(): MenuItem[] {
    const p = this.view.page;
    return [
      { label: 'Edit the PDF’s text', icon: 'textEdit', words: 'change correct words', hint: 'Ctrl+Shift+E', checked: this.editText.on ? true : undefined, action: () => this.toggleEditText() },
      { separator: true },
      { label: 'Insert page…', icon: 'pageAdd', words: 'add blank new page', action: () => void this.insertPageFlow() },
      { label: 'Duplicate this page', icon: 'copy', action: () => void this.duplicatePage(p) },
      { label: 'Delete this page', icon: 'pageRemove', disabled: this.view.pageCount <= 1, action: () => void this.deletePage(p) },
      { separator: true },
      { label: 'Add writing space…', icon: 'panelRight', words: 'margin notes room extend larger', action: () => void this.addSpaceFlow() },
      { label: 'Add pages from PDF…', icon: 'newPdf', words: 'merge combine join append', action: () => void this.addPagesFromPdf() },
      { label: 'Extract pages…', icon: 'file', words: 'split separate cut', action: () => void this.extractPagesFlow() },
      { label: 'Save pages as pictures…', icon: 'image', words: 'export png jpg image', action: () => void this.pagePicturesFlow() },
      { separator: true },
      { label: 'Add page numbers…', icon: 'pageNumbers', action: () => void this.pageNumbersFlow() },
      { label: 'Make scanned pages searchable', icon: 'ocr', words: 'ocr recognize text scan', action: () => void this.makeSearchable() },
      { label: this.pageBookmarked() ? 'Remove bookmark' : 'Bookmark this page', icon: 'bookmark', hint: 'Ctrl+D', action: () => void this.toggleBookmark() },
    ];
  }

  private viewMenu(): MenuItem[] {
    const has = !!this.doc, pdf = has && !this.canvas;
    return [
      { label: 'Split view', icon: 'split', hint: 'Ctrl+\\', checked: this.splits.has(this.tab) ? true : undefined, action: () => void this.toggleSplit() },
      { label: 'Zoom box', icon: 'zoombox', hint: 'Z', disabled: !pdf, action: () => void this.toggleZoomBox() },
      { label: 'Ruler', icon: 'ruler', hint: 'R', checked: this.ruler.visible ? true : undefined, disabled: !has, action: () => this.toggleRuler() },
      { label: 'Reading focus', icon: 'focus', words: 'line guide dim', hint: 'F', disabled: !has, sub: () => this.focusMenu() },
      { label: 'Read aloud', icon: 'speaker', words: 'speak voice listen text to speech', disabled: !pdf, checked: this.reader.on ? true : undefined, action: () => this.readAloud() },
      { label: 'Auto-scroll', icon: 'scrollDown', words: 'automatic teleprompter', disabled: !pdf, checked: this.scroller.on ? true : undefined, action: () => this.autoScroll() },
      { label: 'Preview links on hover', icon: 'eye', checked: this.refPreview.on ? true : undefined, action: () => this.refPreview.set(!this.refPreview.on) },
      ...(this.canvas ? [] : [
        { label: 'Rotate clockwise', icon: 'rotateRight', words: 'turn', disabled: !has, action: () => this.view.rotate(90) },
        { label: 'Rotate counterclockwise', icon: 'rotateLeft', disabled: !has, action: () => this.view.rotate(-90) },
      ]),
      { separator: true },
      { label: 'Full screen', icon: 'fullscreen', hint: 'F11', action: () => this.toggleFullScreen() },
      { label: 'Present', icon: 'present', hint: 'F5', disabled: !pdf, action: () => this.present() },
      { separator: true },
      { label: 'Theme', icon: 'theme', sub: () => this.themeMenu() },
      { label: 'Page colour', icon: 'file', sub: () => this.pageColorMenu() },
    ];
  }

  private canvasBgMenu(): MenuItem[] {
    const cur = this.canvas?.bg;
    const items: [CanvasBg, string][] = [['blank', 'Blank'], ['dotted', 'Dotted'], ['grid', 'Grid']];
    return items.map(([id, label]) => ({ label, checked: cur === id ? true : undefined, action: () => this.setCanvasBg(id) }));
  }

  private focusMenu(): MenuItem[] {
    const f = this.focusLine;
    const item = (n: FocusSize, label: string) => ({ label, checked: f.on && f.size === n ? true : undefined, action: () => f.set(true, n) });
    return [
      { label: 'Off', checked: f.on ? undefined : true, action: () => f.set(false) },
      item(1, 'One line'),
      item(3, 'Three lines'),
      item(5, 'Five lines'),
    ];
  }

  private themeMenu(): MenuItem[] {
    const cur = localStorage.getItem('ink.theme') ?? 'system';
    const set = (t: string) => {
      localStorage.setItem('ink.theme', t);
      void api.setTheme(t);
    };
    return [
      { label: 'Use system setting', checked: cur === 'system' ? true : undefined, action: () => set('system') },
      { label: 'Light', checked: cur === 'light' ? true : undefined, action: () => set('light') },
      { label: 'Dark', checked: cur === 'dark' ? true : undefined, words: 'night black', action: () => set('dark') },
    ];
  }

  /**
   * Page colour on screen: normal, dark (pages shown inverted, colours kept), or dark only
   * while the app theme is dark. Only the view changes: saving and printing are not affected.
   */
  private pageColorMenu(): MenuItem[] {
    const cur = this.pageColorNow;
    return [
      { label: 'Normal', checked: cur === 'normal' ? true : undefined, action: () => this.setPageColor('normal') },
      { label: 'Dark pages', checked: cur === 'dark' ? true : undefined, words: 'night mode invert', action: () => this.setPageColor('dark') },
      { label: 'Dark with a dark theme', checked: cur === 'auto' ? true : undefined, action: () => this.setPageColor('auto') },
      { label: 'Warm paper', checked: cur === 'warm' ? true : undefined, words: 'sepia cream', action: () => this.setPageColor('warm') },
    ];
  }

  /** For tests: the live tool options. */
  debugToolSettings() {
    return toolSettings;
  }

  /** Page colour of this window; every newly opened PDF starts with Normal. */
  private pageColorNow: PageColor = 'normal';

  setPageColor(c: PageColor) {
    this.pageColorNow = c;
    this.applyPageColor();
  }

  private applyPageColor() {
    const c = this.pageColorNow;
    this.root.classList.toggle('pages-dark', c === 'dark');
    this.root.classList.toggle('pages-auto', c === 'auto');
    this.root.classList.toggle('pages-warm', c === 'warm');
  }

  // ================================================================== reading aloud, scrolling, testing yourself

  private readAloud() {
    if (this.doc && !this.canvas) void this.reader.start(this.view);
  }

  private nothingToRead() {
    toast('There are no words to read here. If this is a scan, make it searchable first.', 7000, { label: 'Make searchable', run: () => void this.makeSearchable() });
  }

  private autoScroll() {
    if (this.doc && !this.canvas) this.scroller.toggle(this.el.container);
  }

  /** Covers every highlight on the page until it is clicked, to test yourself on what you marked. Screen only. */
  toggleQuiz() {
    const ann = this.ann;
    if (ann.quiz) return this.bar.close();
    const { all } = ann.quizCount();
    if (!all) return void toast('Highlight what you want to learn first. Then this covers it, and you click to check yourself.', 6000);
    this.setAnnotating(false);
    ann.setQuiz(true);
    const label = h('span', { class: 'mb-label' }), count = () => { const c = ann.quizCount(); label.textContent = c.seen ? `${c.seen} of ${c.all} uncovered` : `${c.all === 1 ? '1 highlight' : `${c.all} highlights`} covered. Click one to check yourself`; };
    count();
    const off = ann.on('quiz', count);
    this.bar.open('Test yourself', [label, h('div', { class: 'vsep' }), h('button', { type: 'button', class: 'mb-btn text', title: 'Cover them all again', onclick: () => { ann.setQuiz(true); count(); } }, icon('cover', 16), h('span', {}, 'Cover all'))],
      () => { off(); ann.setQuiz(false); });
  }

  /** Room for writing beside or under the pages. */
  private async addSpaceFlow() {
    if (!this.doc || this.canvas || this.busy) return;
    const s = await spaceDialog(this.view.page, this.view.pageCount), at = this.view.page - 1;
    if (!s) return;
    await this.changePages(doc => { for (let i = 0; i < doc.getPageCount(); i++) if (s.all || i === at) addSpace(doc, i, s); }, i => i, at, 'Writing space added');
    this.view.setScale('page-width');
  }

  private about() {
    void showDialog({
      title: 'About Ink PDF',
      body: h('div', { class: 'stack' },
        h('p', { class: 'msg about-version' }, `Ink PDF ${__VERSION__} — a clean PDF reader with annotation tools that stay out of the way.`),
        h('p', { class: 'msg about-dev' }, 'Developed by Nazmus Sakib Mahdi'),
        // The names are the links (no addresses shown). target=_blank goes to the window-open handler in main,
        // which opens http(s) links in the default browser.
        h('p', { class: 'msg about-links' }, 'Find me on ',
          ...ABOUT_LINKS.flatMap(([name, url], i) => [
            h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, name),
            i === ABOUT_LINKS.length - 1 ? '.' : i === ABOUT_LINKS.length - 2 ? ' and ' : ', ',
          ]),
        ),
      ),
      actions: [{ id: 'ok', label: 'Close', primary: true }],
    });
  }

  private showShortcuts() {
    const groups: [string, [string, string][]][] = [
      ['Presenting', [['F5', 'Present: one page at a time, full screen'], ['← → · Space · click', 'Previous · next page'], ['B · W', 'Black or white screen'], ['Esc', 'Stop presenting']]],
      ['Reading', [
        ['Ctrl+O', 'Open'], ['Ctrl+Shift+N', 'New PDF (pages or infinite canvas)'], ['Ctrl+S', 'Save'], ['Ctrl+Shift+S', 'Save a copy'], ['Ctrl+P', 'Print'], ['R', 'Ruler (strokes along its edge are straight)'],
        ['Ctrl+F · F3', 'Find · next match'], ['Ctrl + wheel · Ctrl+= / −', 'Zoom'], ['Ctrl+0', 'Fit to width'],
        ['Ctrl+Shift+E', 'Edit the PDF’s own text'], ['Page Up / Down · Home / End', 'Move through pages'], ['← · →', 'Previous page · next page'], ['Ctrl+G', 'Go to page'], ['Ctrl+D', 'Bookmark this page (again removes it)'], ['H · U · X', 'Highlight, underline or strike through selected text'], ['Q', 'Add selected text to a note, with a link back'],
      ]],
      ['Tabs', [
        ['Ctrl+O', 'Open a PDF in a new tab'], ['Ctrl+Tab · Ctrl+Shift+Tab', 'Next tab · previous tab'], ['Ctrl+W', 'Close tab'],
        ['Ctrl+\\', 'Split view: the same PDF side by side'],
      ]],
      ['Handwriting', [['Z', 'Zoom box: write big, the ink lands small']]],
      ['Annotating', [
        ['A', 'Show or hide the tools'], ['Same key or button again', 'Turn a tool off'], ['V · L', 'Select · lasso'], ['P · H · E', 'Pen · highlighter · eraser'], ['S · T', 'Shapes · text'],
        ['K', 'Laser pointer (for presenting)'], ['C', 'Copy an area as a picture'], ['N', 'Comment (sticky note)'], ['O', 'Voice note'], ['M', 'Measure lengths and areas'], ['Ctrl+Shift+R', 'Record audio notes (linked to what you write)'],
        ['Ctrl+E · Ctrl+Shift+G', 'Equation · graph'], ['Ctrl+Z · Ctrl+Y', 'Undo · redo'], ['Ctrl+C · X · V · D', 'Copy · cut · paste · duplicate'],
        ['Delete', 'Delete selection'], ['Arrow keys · Shift + arrow', 'Move the selection a little · more'], ['Ctrl+] · Ctrl+[', 'Bring forward · send backward'], ['Space + drag · middle button', 'Pan'],
        ['1 – 9', 'Favourite pens'], ['Shift while drawing shapes', 'Square, circle, 15° angles'], ['Esc', 'Back to reading'],
      ]],
      ['View', [
        ['F', 'Reading focus: dim all but a few lines'],
      ]],
      ['Everywhere', [['Ctrl+Shift+P', 'Search all commands'], ['Ctrl+Shift+T', 'Open the last closed tab again'], ['Ctrl+Shift+O', 'Notes, and back'], ['F1', 'This list']]],
      ['Notes', [
        ['/', 'Add a heading, table, box, equation, drawing…'], ['[[', 'Link to a note'], ['Ctrl+N', 'New note'], ['Ctrl+O', 'Find a note'], ['Ctrl+P', 'Search commands'], ['Ctrl+Shift+F', 'Search all notes'],
        ['Ctrl+F · Ctrl+H', 'Find · replace in the note'], ['Ctrl+B · I · K', 'Bold · italic · web link'], ['Ctrl+Shift+H', 'Highlight'], ['Ctrl+E', 'Reading view'], ['Ctrl+Shift+D', 'Drawing box'],
        ['Ctrl+Shift+L', 'Link to the PDF page you are reading'], ['Tab · Shift+Tab', 'List item in · out'], ['Alt+↑ · Alt+↓', 'Move the line'], ['Alt+← · Alt+→', 'Back · forward'],
      ]],
    ];
    const body = h('div', { class: 'keys-wrap' }, ...groups.map(([title, rows]) => h('section', {},
      h('h3', {}, title),
      h('table', { class: 'keys' }, ...rows.map(([k, v]) => h('tr', {}, h('td', {}, ...k.split(' · ').flatMap((x, i) => (i ? [' · ', h('kbd', {}, x)] : [h('kbd', {}, x)]))), h('td', {}, v)))),
    )));
    void showDialog({ title: 'Keyboard shortcuts', body, wide: true, actions: [{ id: 'ok', label: 'Close', primary: true }] });
  }

  // ================================================================== find

  /** Finds words in the PDF, as if they were typed in Find. */
  private findWords(q: string) {
    window.getSelection()?.removeAllRanges();
    this.el.findInput.value = q;
    this.openFind();
  }

  openFind() {
    if (!this.doc) return;
    this.el.findbar.hidden = false;
    this.el.searchBtn.classList.add('on');
    const sel = window.getSelection()?.toString().trim();
    if (sel && sel.length < 80 && !sel.includes('\n')) this.el.findInput.value = sel;
    this.el.findInput.focus();
    this.el.findInput.select();
    if (this.el.findInput.value) this.runFind();
  }

  closeFind() {
    this.el.findbar.hidden = true;
    this.el.searchBtn.classList.remove('on');
    this.view.closeFind();
    this.clearHw();
    this.el.container.focus();
  }

  private runFind(again = false, previous = false) {
    const q = this.el.findInput.value;
    if (!q) {
      this.view.closeFind();
      this.el.findCount.textContent = '';
      this.clearHw();
      return;
    }
    // Nothing in the printed text, but found in your writing: Enter goes through those.
    if (again && this.hwHits.length && this.findTotal === 0) return void this.nextHw(previous);
    this.view.find(q, { again, previous, ...this.findOpts });
    if (!again) {
      clearTimeout(this.hwTimer);
      this.hwTimer = setTimeout(() => void this.searchHw(q), 350) as unknown as number;
    }
  }

  // ================================================================== search your handwriting

  private hwIndex = new WeakMap<DocTab, HandwritingIndex>();
  private hwHits: HwHit[] = [];
  private hwAt = -1;
  private hwSeq = 0;
  private hwTimer: number | undefined;
  /** Matches in the printed text, from pdf.js (-1 while unknown). */
  private findTotal = -1;
  private hwMarks: HTMLElement[] = [];

  /** Looks for the words in your handwriting too (reading any writing that is new or changed first). */
  private async searchHw(q: string) {
    const tab = this.tab;
    if (!tab.doc || tab.canvas) return;
    const seq = ++this.hwSeq;
    let index = this.hwIndex.get(tab);
    if (!index) this.hwIndex.set(tab, (index = new HandwritingIndex(tab.ann)));
    const chip = this.el.hwChip;
    this.clearMarks();
    this.hwHits = [];
    this.hwAt = -1;
    if (index.pending()) {
      chip.hidden = false;
      chip.classList.add('busy');
      chip.textContent = 'Reading your writing…';
    }
    let hits: HwHit[] = [];
    try {
      hits = await index.search(q, (d, n) => {
        if (seq === this.hwSeq) chip.textContent = `Reading your writing… ${d + 1}/${n}`;
      }, () => seq !== this.hwSeq);
    } catch {
      hits = [];
    }
    if (seq !== this.hwSeq || this.tab !== tab || this.el.findbar.hidden) return;
    chip.classList.remove('busy');
    this.hwHits = hits;
    this.showHwCount();
    // Found only in your writing: go to the first one.
    if (hits.length && this.findTotal === 0) void this.nextHw();
  }

  private showHwCount() {
    const n = this.hwHits.length, chip = this.el.hwChip;
    chip.hidden = !n;
    chip.textContent = '';
    if (!n) return;
    if (this.findTotal === 0) this.el.findCount.textContent = 'Not in the text';
    chip.append(icon('pen', 14), h('span', {}, this.hwAt >= 0 ? `${this.hwAt + 1} of ${n} in your writing` : `${n} in your writing`));
  }

  private clearMarks() {
    this.hwMarks.forEach(m => m.remove());
    this.hwMarks = [];
  }

  private clearHw() {
    this.hwSeq++;
    clearTimeout(this.hwTimer);
    this.hwHits = [];
    this.hwAt = -1;
    this.clearMarks();
    this.el.hwChip.hidden = true;
  }

  /** Goes to the next (or previous) match in your handwriting and marks it. */
  private async nextHw(previous = false) {
    const n = this.hwHits.length;
    if (!n) return;
    this.hwAt = (this.hwAt + (previous ? -1 : 1) + n) % n;
    const hit = this.hwHits[this.hwAt];
    this.showHwCount();
    this.clearMarks();
    if (this.view.page !== hit.page + 1) this.view.page = hit.page + 1;
    const layer = await this.ann.ensureLayer(hit.page);
    if (!layer) return;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const c = this.el.container.getBoundingClientRect();
    const mid = layer.sceneToClient(hit.x + hit.w / 2, hit.y + hit.h / 2);
    this.el.container.scrollBy({ top: mid.y - (c.top + c.height / 2), left: 0 });
    await new Promise(r => requestAnimationFrame(r));
    const a = layer.sceneToClient(hit.x, hit.y), b = layer.sceneToClient(hit.x + hit.w, hit.y + hit.h);
    const box = layer.el.getBoundingClientRect();
    const pad = 3;
    const mark = h('div', { class: 'hw-mark' });
    Object.assign(mark.style, {
      left: `${Math.min(a.x, b.x) - box.left - pad}px`, top: `${Math.min(a.y, b.y) - box.top - pad}px`,
      width: `${Math.abs(b.x - a.x) + 2 * pad}px`, height: `${Math.abs(b.y - a.y) + 2 * pad}px`,
    });
    layer.el.append(mark);
    this.hwMarks.push(mark);
  }

  private showFindCount(m: { current: number; total: number } | undefined) {
    this.findTotal = m ? m.total : -1;
    if (!m || !this.el.findInput.value) {
      this.el.findCount.textContent = '';
      return;
    }
    this.el.findCount.textContent = m.total ? `${m.current} of ${m.total}` : 'No results';
  }

  // ================================================================== window, keyboard, drag and drop

  private wireWindow() {
    api.on('app:open-file', (p: string) => void this.queueOpen(p));
    api.on('app:close-request', () => void this.closeWindow());
    api.on('app:fullscreen', (on: boolean) => this.root.classList.toggle('fullscreen', on));
    // Full screen hides Windows' minimize and close buttons, so the window shows its own.
    const wb = (name: string, title: string, fn: () => void, cls = '') =>
      h('button', { type: 'button', class: 'fs-btn ' + cls, title, 'aria-label': title, onclick: fn }, icon(name, 16));
    this.root.append(h('div', { class: 'fs-controls', role: 'group', 'aria-label': 'Window' },
      wb('minus', 'Minimize', () => api.minimize()),
      wb('fullscreen', 'Exit full screen (Esc)', () => (this.pres?.on ? void this.pres.stop() : this.toggleFullScreen())),
      wb('close', 'Close', () => api.closeWindow(), 'fs-close')));
    api.on('app:theme', (t: string) => localStorage.setItem('ink.theme', t));
    api.on('vault:changed', (root: string) => void this.nv.folderChanged(root));

    window.addEventListener('keydown', e => this.onKey(e, true));
    window.addEventListener('keyup', e => this.onKey(e, false));
    window.addEventListener('blur', () => this.ann.setSpace(false));
    window.addEventListener('focus', () => void this.nv.onFocus());
    window.addEventListener('paste', e => void this.onPaste(e));
    window.addEventListener('resize', () => this.rail.positionSelbar());

    // Drag and drop
    let depth = 0;
    const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
    window.addEventListener('dragenter', e => {
      if (!hasFiles(e) || this.nv.active) return;
      e.preventDefault();
      depth++;
      this.el.drop.hidden = false;
    });
    window.addEventListener('dragover', e => {
      if (hasFiles(e)) e.preventDefault();
    });
    window.addEventListener('dragleave', () => {
      if (--depth <= 0) {
        depth = 0;
        this.el.drop.hidden = true;
      }
    });
    window.addEventListener('drop', async e => {
      e.preventDefault();
      if (this.nv.active) {
        // In notes: a PDF dropped on the note is linked there; dropped anywhere else it opens.
        const list = [...(e.dataTransfer?.files ?? [])].filter(f => /\.pdf$/i.test(f.name)).map(f => ({ path: api.pathForFile(f), name: f.name })).filter(f => f.path);
        if (list.length && (e.target as HTMLElement).closest?.('.nv-editor') && this.nv.openPath) this.nv.insertBlock(list.map(f => this.nv.pdfLink(f, '', '', true)).join('\n'));
        else for (const f of list) await this.queueOpen(f.path);
        return;
      }
      depth = 0;
      this.el.drop.hidden = true;
      const files = [...(e.dataTransfer?.files ?? [])];
      // A picture dropped on the note beside the PDF goes into the note (the editor takes it).
      if ((e.target as HTMLElement).closest?.('.split-note') && !files.some(f => /\.pdf$/i.test(f.name))) return;
      const pdfs = files.filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
      const imgs = files.filter(f => f.type.startsWith('image/'));
      if (!pdfs.length && imgs.length && this.doc) {
        for (const f of imgs) await this.insertImage(f);
        return;
      }
      // Each dropped PDF opens in its own tab.
      for (const f of pdfs) {
        const p = api.pathForFile(f);
        if (p) await this.queueOpen(p);
      }
    });
  }

  private async onPaste(e: ClipboardEvent) {
    if (!this.doc) return;
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, [contenteditable]')) return;
    const file = [...(e.clipboardData?.items ?? [])].find(i => i.type.startsWith('image/'))?.getAsFile();
    if (file) {
      // A picture pastes in reading mode too: it switches to annotating.
      e.preventDefault();
      if (!this.ann.annotating) this.useTool('select');
      await this.insertImage(file);
      return;
    }
    if (!this.ann.annotating) return;
    e.preventDefault();
    if (this.ann.hasClipboard) await this.ann.paste();
    else await this.pasteClipboardImage();
  }

  private onKey(e: KeyboardEvent, down: boolean) {
    const t = e.target as HTMLElement;
    const typing = !!t.closest('input, textarea, select, [contenteditable]');
    const inDialog = !!t.closest('dialog') || !!document.querySelector('dialog[open]');
    if (inDialog) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const run = (fn: () => void) => {
      e.preventDefault();
      e.stopPropagation();
      fn();
    };

    if (e.code === 'Space' && !typing && this.ann.annotating) {
      this.ann.setSpace(down);
      e.preventDefault();
      return;
    }
    if (!down) return;
    if (e.code === 'Space' && !typing && !t.closest('button, select') && (this.reader.on || this.scroller.on) && !this.nv.active) return run(() => (this.reader.on ? this.reader.toggle() : this.scroller.pause()));

    // Notes mode has its own keys; the PDF behind it must not react (Ctrl+S, Ctrl+W, P…).
    if (ctrl && e.shiftKey && k === 'o') return run(() => (this.nv.active ? this.leaveNotes() : void this.notesButton()));
    if (ctrl && e.shiftKey && k === 'p') return run(() => void this.searchCommands());
    // In notes also Ctrl+P, as in Obsidian (printing is for PDFs).
    if (ctrl && k === 'p' && (this.nv.active || (this.nv.embedded && t.closest('.split-note')))) return run(() => void this.searchCommands());
    if (this.nv.active) {
      if (this.nv.onKey(e)) return;
      if (e.key === 'F1') return run(() => this.showShortcuts());
      if (e.key === 'F11') return run(() => this.toggleFullScreen());
      if (ctrl && e.shiftKey && k === 'n') return run(() => void this.newDocDialog());
      return;
    }

    // Keys typed in the note beside the PDF belong to the note (Ctrl+S saves the note, not the PDF).
    if (this.nv.embedded && t.closest('.split-note')) {
      if (this.nv.onKey(e)) return;
      if (e.key === 'F1') return run(() => this.showShortcuts());
      if (e.key === 'F11') return run(() => this.toggleFullScreen());
      if (ctrl && e.key === 'Tab') return run(() => this.cycleTab(e.shiftKey ? -1 : 1));
      if (ctrl && (e.key === '\\' || e.code === 'Backslash' || e.code === 'IntlBackslash')) return run(() => void this.toggleSplit());
      return;
    }

    // Global
    if (ctrl && k === 'o') return run(() => void this.openDialog());
    if (ctrl && e.shiftKey && k === 'n') return run(() => void this.newDocDialog());
    if (ctrl && k === 'n') return run(() => api.newWindow());
    if (ctrl && e.shiftKey && k === 't') return run(() => void this.reopenTab());
    if (e.key === 'F1') return run(() => this.showShortcuts());
    if (e.key === 'F11') return run(() => this.toggleFullScreen());
    if (e.key === 'Escape' && !typing && this.root.classList.contains('fullscreen') && !this.pres?.on && !this.ann.annotating) return run(() => this.toggleFullScreen());
    if (e.key === 'F5' && this.doc && !this.canvas) return run(() => this.present());
    if (!this.doc) return;
    if (ctrl && e.key === 'Tab') return run(() => this.cycleTab(e.shiftKey ? -1 : 1));
    if (ctrl && (k === 'w' || e.key === 'F4')) return run(() => void this.closeTab());
    if (ctrl && e.shiftKey && k === 's') return run(() => void this.saveAs());
    if (ctrl && k === 's') return run(() => void this.save());
    if (ctrl && k === 'p') return run(() => void this.print());
    // e.code too: on some keyboard layouts Ctrl changes the key's character.
    if (ctrl && (e.key === '\\' || e.code === 'Backslash' || e.code === 'IntlBackslash')) return run(() => void this.toggleSplit());
    if (ctrl && k === 'f' && !this.canvas) return run(() => this.openFind());
    if (e.key === 'F3' && !this.canvas) return run(() => (this.el.findbar.hidden ? this.openFind() : this.runFind(true, e.shiftKey)));
    if (ctrl && (k === '=' || k === '+')) return run(() => this.zoomBy(1));
    if (ctrl && k === '-') return run(() => this.zoomBy(-1));
    if (ctrl && k === '0') return run(() => (this.canvas ? this.canvas.fit(this.canvasBounds()) : this.view.setScale('page-width')));
    if (ctrl && e.shiftKey && k === 'g') return run(() => void this.insertGraph());
    if (ctrl && k === 'g' && !this.canvas) return run(() => this.el.pageIn.focus());
    if (ctrl && e.shiftKey && k === 'e' && !this.canvas) return run(() => this.toggleEditText());
    if (this.editText.onKey(e)) return run(() => {});
    if (ctrl && k === 'e') return run(() => void this.insertEquation());
    if (typing) return;

    const editingText = (this.ann.active?.canvas.getActiveObject() as any)?.isEditing;
    if (editingText) return;

    if (k === 'escape') {
      closeMenu();
      if (!this.el.findbar.hidden) return run(() => this.closeFind());
      if (this.bar.on && !this.ann.annotating) return run(() => this.bar.close());
      // The options of a tool close first; the tool stays on.
      if (!this.rail.flyout.hidden) return run(() => this.rail.closeFlyout());
      if (this.ann.annotating) {
        if (this.ann.selection.length) return run(() => this.ann.deselectAll());
        return run(() => this.setAnnotating(false));
      }
      return;
    }

    if (k === 'z' && !ctrl && !e.altKey && !e.shiftKey && !typing) return run(() => void this.toggleZoomBox());
    if (ctrl && !e.shiftKey && k === 'z') return run(() => void this.ann.undo());
    if (ctrl && (k === 'y' || (e.shiftKey && k === 'z'))) return run(() => void this.ann.redo());

    if (this.ann.annotating) {
      if (ctrl && k === 'c' && this.ann.selection.length) return run(() => { this.ann.copy(); void api.clearClipboard(); });
      if (ctrl && k === 'x' && this.ann.selection.length) return run(() => { this.ann.cut(); void api.clearClipboard(); });
      if (ctrl && k === 'd' && this.ann.selection.length) return run(() => void this.ann.duplicate());
      if (ctrl && k === 'a') return run(() => void this.ann.selectAll());
      if (ctrl && k === ']') return run(() => this.ann.reorder(e.shiftKey ? 'front' : 'forward'));
      if (ctrl && k === '[') return run(() => this.ann.reorder(e.shiftKey ? 'back' : 'backward'));
      if (/^arrow(left|right|up|down)$/.test(k) && !ctrl && !e.altKey && this.ann.selection.length) {
        const d = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k]!;
        return run(() => this.ann.nudge(d[0], d[1], e.shiftKey ? 10 : 1));
      }
      if ((k === 'delete' || k === 'backspace') && this.ann.selection.length) return run(() => this.ann.deleteSelection());
    }
    // Ctrl+D duplicates a selection (above); with nothing selected it bookmarks the page.
    if (ctrl && k === 'd' && !this.canvas) return run(() => void this.toggleBookmark());
    if (ctrl && e.shiftKey && k === 'r' && this.doc) return run(() => void this.toggleRecording());
    if (ctrl || e.altKey) return;
    // ← and → turn the page while reading, unless the page is wider than the window: then they scroll.
    if ((k === 'arrowleft' || k === 'arrowright') && !this.ann.annotating && !this.canvas && !e.shiftKey && !t.closest('.sidebar, [role="toolbar"], [role="tablist"]')) {
      const c = this.el.container;
      if (c.scrollWidth <= c.clientWidth + 1) return run(() => void (k === 'arrowright' ? this.view.viewer.nextPage() : this.view.viewer.previousPage()));
    }
    if (k === 'r' && !e.shiftKey) return run(() => this.toggleRuler());
    // H with text selected while reading highlights that text; otherwise it picks the highlighter.
    if (k === 'h' && !this.ann.annotating && !this.canvas && selectedTextRects(window.getSelection()).size) return run(() => void this.highlightText());
    if (k === 'q' && !e.shiftKey && !this.ann.annotating && !this.canvas && selectedTextRects(window.getSelection()).size) return run(() => void this.quoteToNote());
    if ((k === 'u' || k === 'x') && !e.shiftKey && !this.ann.annotating && !this.canvas && selectedTextRects(window.getSelection()).size) return run(() => void this.highlightText(undefined, k === 'u' ? 'underline' : 'strike'));
    const tools: Record<string, ToolName> = { v: 'select', p: 'pen', h: 'highlighter', e: 'eraser', s: 'shape', t: 'text', k: 'laser', c: 'snip', n: 'comment', m: 'measure', o: 'voice' };
    if (tools[k] && e.repeat) return run(() => {}); // the key is held down
    // The key of the tool that is on turns it off, like a click on its button.
    if (tools[k] && this.ann.annotating && this.ann.toolName === tools[k]) return run(() => this.setAnnotating(false));
    if (tools[k]) return run(() => {
      // P, H, E and K (laser) behave like the title-bar quick tools: no rail. Other tools bring the rail.
      const quick = k === 'p' || k === 'h' || k === 'e' || k === 'k';
      if (quick && !this.ann.annotating) this.rail.quiet = true;
      this.useTool(tools[k]);
      if (!quick) this.rail.showFull();
    });
    if (k === 'l' && this.ann.annotating && this.ann.toolName === 'select' && toolSettings.select.lasso) return run(() => this.setAnnotating(false));
    if (k === 'l') return run(() => {
      toolSettings.select.lasso = true;
      saveToolSettings();
      this.useTool('select');
      this.ann.applySelectMode();
    });
    if (k === 'f' && !e.shiftKey) return run(() => this.focusLine.set(!this.focusLine.on));
    if (k === 'a') return run(() => this.toggleAnnotate());
    // 1 to 9: favourite pens.
    if (/^[1-9]$/.test(e.key) && toolSettings.pen.favs[Number(e.key) - 1]) return run(() => this.useFavouritePen(Number(e.key) - 1));
  }
}

// ---------------------------------------------------------------- helpers

type PageColor = 'normal' | 'dark' | 'auto' | 'warm';

function isPdf(b: Uint8Array) {
  const head = new TextDecoder().decode(b.subarray(0, Math.min(1024, b.length)));
  return head.includes('%PDF-');
}

/** The recordings these objects use, so pages copied to another PDF take their sound with them. */
function usedAudio(audio: AudioClip[], pages: Iterable<string[]>): AudioClip[] {
  const ids = new Set<string>();
  for (const list of pages) for (const s of list) {
    const id = /"audio":\{"clip":"([\w-]+)"/.exec(s)?.[1];
    if (id) ids.add(id);
  }
  return audio.filter(a => ids.has(a.id));
}

function fmtSize(n: number): string {
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + ' MB';
  return Math.max(1, Math.round(n / 1e3)) + ' KB';
}

function friendlyError(err: unknown): string {
  const e = err as any;
  const name = e?.name ?? '';
  if (name === 'InvalidPDFException') return 'The file is damaged or is not a valid PDF.';
  if (name === 'EncryptedPDFError') return 'This PDF is protected and can’t be changed.';
  return String(e?.message ?? e ?? 'Unknown error');
}

async function askPassword(name: string, retry: boolean): Promise<string | null> {
  const input = h('input', { type: 'password', class: 'field', autofocus: true, 'aria-label': 'Password' });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') (input.closest('dialog')!.querySelector('.primary') as HTMLButtonElement).click();
  });
  const r = await showDialog({
    title: 'Password required',
    body: h('div', { class: 'stack tight' },
      h('p', { class: 'msg' }, `${name} is protected. Enter its password to open it.`),
      retry ? h('p', { class: 'error' }, 'That password is not correct.') : null,
      input,
    ),
    actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Open', primary: true }],
  });
  return r === 'ok' ? input.value : null;
}

async function normalizeImage(f: Blob, maxSide: number): Promise<string> {
  const bmp = await createImageBitmap(f);
  const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  const png = f.type === 'image/png' || f.type === 'image/gif' || f.type === 'image/webp';
  return c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.92);
}

function ago(t: number) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 2) return 'Yesterday';
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} days ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * The title-bar logo (20 px): a ready-made file for each display scale (build/logo-20..40.png, made
 * from build/logo-4096.png by tools/make-icons.py), so it stays sharp instead of shrinking icon.png.
 */
export const LOGO_HTML = '<img src="logo-20.png" srcset="logo-20.png 1x, logo-25.png 1.25x, logo-30.png 1.5x, logo-35.png 1.75x, logo-40.png 2x" width="20" height="20" alt="" draggable="false">';
