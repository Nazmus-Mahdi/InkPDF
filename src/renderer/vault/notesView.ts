// Notes mode, like Obsidian: a vault (a folder of Markdown files) with a file tree on the left,
// the note in the middle (live preview or reading view) and its links on the right. Notes are
// plain .md files, so the same folder opens in Obsidian. Like PDFs in this app, a note is written
// to disk only by Save (Ctrl+S or the Save button): the owner doesn't want autosave. A note with changes
// keeps its tab when another one opens; closing the tab, the folder or the window asks first.
import { EditorView } from '@codemirror/view';
import { EditorSelection, type EditorState } from '@codemirror/state';
import { redo, undo } from '@codemirror/commands';
import { TabBar } from '../ui/tabbar';
import { clear, h, icon } from '../ui/dom';
import { closedByPress, confirmDialog, onlyCloses, promptDialog, showDialog, showMenu, toast, type MenuItem } from '../ui/overlay';
import { createEditor, isWebLink } from './editor';
import { exportPage } from './exportHtml';
import { equationDialog } from '../ui/mathDialogs';
import { fillMath } from './math';
import { renderNote, toggleTask } from './reading';
import { clearFormatting, formatAt, HIGHLIGHTS, insertPictures, setHeading, setLinePrefix, SIZES, TEXT_COLORS, wrap, wrapStyle } from './format';
import { changeTable, insertTable, inTable } from './tableEditor';
import { countLabel, countWords } from './words';
import { placeName, placeOf } from '../quote';
import { pdfPicture } from './pdfPicture';
import { isPdfTarget, splitPdfTarget } from './pictures';
import { commandsIn, type Command } from '../ui/commands';
import { addFootnote, put, type SlashAction } from './slash';
import { fillTemplate, formatDate, isTemplate } from './templates';
import { partOf } from './extras';
import { showGraph } from './graphView';
import { Peek } from './peek';
import { mergeText, movedText, nameFor, rebase, sectionAt } from './compose';
import { cleanLooks, dropLooks, type Looks, lookPicker, moveLooks } from './looks';
import { DrawingDoc, fromSvg, newDrawing, toSvg } from './drawing';
import { backlinks, fuzzyScore, makeNote, noteName, plainText, relink, resolveLink, search, tagCounts, unlinkedMentions, type NoteInfo } from './model';

type VaultEntry = Awaited<ReturnType<typeof window.ink.vault.list>>[number];
const vapi = () => window.ink.vault;

export interface NotesHost {
  /** Opens a PDF in the PDF side of the app, at a place (`page=3`, `page=3&selection=…`). */
  openPdf(path: string, sub?: string): void;
  /** The words selected in the PDF, as a quote with a link, while they are dragged into a note. */
  draggedQuote(): string;
  /** The PDF tab being read, for "Link to the PDF page". */
  activePdf(): { path: string; name: string; page: number } | null;
  /** Back to the PDFs. */
  leave(): void;
  setTitle(title: string): void;
  /** True when a tab has this PDF open (an export must not write over it). */
  pdfOpen(path: string): boolean;
  /** Shows the open note beside the PDF being read (split view). */
  besidePdf(): void;
  /** The open note gained or lost unsaved changes (the window asks before closing). */
  dirtyChanged(): void;
}

interface Current {
  path: string;
  rel: string;
  saved: string;
  text: string;
  /** The file used Windows line ends (\r\n): they are kept when saving. */
  crlf: boolean;
}

/** One tab: a note with its text, cursor, Undo and drawings, or a picture or other file. */
interface NoteTab {
  id: number;
  /** '' for a new, empty tab. */
  path: string;
  note: Current | null;
  /** The editor as it was when another tab came to the front. */
  state: EditorState | null;
  scroll: number;
  drawings: Map<string, DrawingDoc>;
}

const NONE = new Map<string, DrawingDoc>();
/** Files main opens in their own program (vault:open-outside has the last word), ones to read here, and ones to play here. */
const OUTSIDE = /\.(docx?|odt|rtf|xlsx?|ods|csv|tsv|pptx?|odp|epub|txt|mp3|m4a|wav|ogg|flac|mp4|mkv|mov|webm|avi|tiff?|heic|dwg|kml|kmz)$/i;
const TEXT_FILE = /\.(txt|csv|tsv|json|geojson|js|mjs|cjs|ts|tsx|jsx|py|ipynb|r|m|jl|c|cpp|h|java|cs|go|rs|rb|php|sql|sh|bat|ps1|ya?ml|toml|ini|cfg|conf|xml|html?|css|scss|tex|bib|ris|log|base|canvas|gitignore|env|srt|vtt)$/i;
const SOUND = /\.(mp3|m4a|wav|ogg|flac|mp4|webm|mov)$/i;
type VaultSettings = Awaited<ReturnType<typeof window.ink.vault.settings>>;

/** The editor works with \n line ends. */
const lf = (t: string) => t.replace(/\r\n?/g, '\n');


export class NotesView {
  readonly el: HTMLElement;
  vault: { path: string; name: string } | null = null;
  private entries: VaultEntry[] = [];
  private index = new Map<string, NoteInfo>();
  /** The notes (and pictures) open in tabs, and the one on screen. */
  private tabs: NoteTab[] = [];
  private tab: NoteTab | null = null;
  private tabBar: TabBar;
  private nextTab = 1;
  /** Tabs closed a moment ago, for Ctrl+Shift+T. */
  private closed: string[] = [];
  /** How Obsidian is set up in this folder: where new notes and pictures go, daily notes, templates. */
  private conf: VaultSettings | null = null;
  /** The note on screen: null while there is none, or a picture. */
  private get cur(): Current | null { return this.tab?.note ?? null; }
  private set cur(c: Current | null) { if (this.tab) this.tab.note = c; }
  private editor: EditorView;
  /** Puts another note's text in the editor, with a new Undo history. */
  private openInEditor: (text: string) => void;
  private mode: 'edit' | 'read' = 'edit';
  private back: string[] = [];
  private fwd: string[] = [];
  private expanded = new Set<string>();
  private selectedDir = '';
  private leftTab: 'files' | 'search' | 'tags' = 'files';
  private rightOpen = localStorage.getItem('ink.notes.right') !== '0';
  private urls = new Map<string, string>();
  private loading = false;
  /** Icons and colours in the file list, by path in the vault. */
  private looks: Looks = {};
  /** Drawings of the open note, by path in the vault. A new or changed one is written when the note is saved. */
  private get drawings(): Map<string, DrawingDoc> { return this.tab?.drawings ?? NONE; }

  private ui = {} as {
    left: HTMLElement; tree: HTMLElement; searchBox: HTMLInputElement; results: HTMLElement; tags: HTMLElement;
    vaultName: HTMLElement; tabs: Record<string, HTMLButtonElement>; panels: Record<string, HTMLElement>;
    main: HTMLElement; crumbs: HTMLElement; title: HTMLInputElement; editorHost: HTMLElement; reading: HTMLElement;
    empty: HTMLElement; doc: HTMLElement; modeBtn: HTMLButtonElement; backBtn: HTMLButtonElement; fwdBtn: HTMLButtonElement;
    right: HTMLElement; rightBtn: HTMLButtonElement; status: HTMLElement; picture: HTMLElement; saveBtn: HTMLButtonElement; format: HTMLElement; count: HTMLElement;
  };

  constructor(private host: NotesHost) {
    const ui = this.ui;
    const tb = (name: string, title: string, fn: (e: MouseEvent) => void, cls = '') =>
      h('button', { type: 'button', class: 'nb ' + cls, title, 'aria-label': title, onclick: fn }, icon(name, 17));

    // ---------------------------------------------------------------- left: files, search, tags
    ui.tabs = {
      files: tb('files', 'Files', () => this.showLeft('files'), 'on'),
      search: tb('search', 'Search (Ctrl+Shift+F)', () => this.showLeft('search')),
      tags: tb('tags', 'Tags', () => this.showLeft('tags')),
    };
    ui.tree = h('div', { class: 'nv-tree', role: 'tree', 'aria-label': 'Notes' });
    ui.searchBox = h('input', { type: 'search', class: 'nv-search-in', placeholder: 'Search notes, #tag, path:folder', spellcheck: false, 'aria-label': 'Search notes' });
    ui.searchBox.addEventListener('input', () => this.runSearch());
    ui.searchBox.addEventListener('keydown', e => { if (e.key === 'Enter') (ui.results.querySelector('.nv-hit') as HTMLElement | null)?.click(); });
    ui.results = h('div', { class: 'nv-results' });
    ui.tags = h('div', { class: 'nv-tags' });
    ui.panels = {
      files: h('div', { class: 'nv-panel' },
        h('div', { class: 'nv-actions' },
          tb('newNote', 'New note (Ctrl+N)', () => void this.newNote()),
          tb('folderPlus', 'New folder', () => void this.newFolder()),
          tb('calendar', 'Today’s note', () => void this.dailyNote()),
          tb('graphView', 'Graph of notes', () => this.graph()),
          tb('collapse', 'Collapse all', () => { this.expanded.clear(); this.saveExpanded(); this.renderTree(); }),
        ),
        ui.tree),
      search: h('div', { class: 'nv-panel', hidden: true }, h('div', { class: 'nv-searchbar' }, icon('search', 15), ui.searchBox), ui.results),
      tags: h('div', { class: 'nv-panel', hidden: true }, ui.tags),
    };
    ui.vaultName = h('button', { type: 'button', class: 'nv-vault', title: 'Notes folder', onclick: (e: MouseEvent) => void this.vaultMenu(e.currentTarget as HTMLElement) });
    ui.left = h('aside', { class: 'nv-left' },
      h('div', { class: 'nv-tabs', role: 'tablist' }, ui.tabs.files, ui.tabs.search, ui.tabs.tags),
      ui.panels.files, ui.panels.search, ui.panels.tags,
      ui.vaultName,
    );
    // Drop on the empty part of the tree: move to the vault's top folder.
    ui.tree.addEventListener('dragover', e => { e.preventDefault(); });
    ui.tree.addEventListener('drop', e => {
      if ((e.target as HTMLElement).closest('.nv-row')) return;
      e.preventDefault();
      const from = e.dataTransfer?.getData('text/x-ink-note');
      if (from) void this.moveInto(from, '');
    });

    // ---------------------------------------------------------------- middle: the note
    ui.backBtn = tb('backArrow', 'Back (Alt+←)', () => void this.go(-1));
    ui.fwdBtn = tb('arrow', 'Forward (Alt+→)', () => void this.go(1));
    ui.crumbs = h('div', { class: 'nv-crumbs' });
    ui.modeBtn = tb('reading', 'Reading view (Ctrl+E)', () => this.toggleMode());
    ui.rightBtn = tb('panelRight', 'Links and outline', () => this.toggleRight(), 'nv-right-btn' + (this.rightOpen ? ' on' : ''));
    const linkPdf = tb('link', 'Link to the PDF page you are reading', () => this.linkPdfPage(), 'nv-linkpdf');
    const more = tb('more', 'More', e => this.noteMenu(e.currentTarget as HTMLElement));
    ui.title = h('input', { class: 'nv-title', type: 'text', spellcheck: false, 'aria-label': 'Note name' });
    ui.title.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.editor.focus(); }
      if (e.key === 'Escape') { ui.title.value = this.cur ? noteName(this.cur.rel) : ''; this.editor.focus(); }
    });
    ui.title.addEventListener('change', () => { this.renaming = this.renameCurrent(ui.title.value); });
    ui.editorHost = h('div', { class: 'nv-editor' });
    ui.reading = h('div', { class: 'nv-reading markdown', hidden: true });
    ui.reading.addEventListener('click', e => this.readingClick(e));
    ui.picture = h('div', { class: 'nv-picture', hidden: true });
    ui.doc = h('div', { class: 'nv-doc' }, ui.title, ui.editorHost, ui.reading, ui.picture);
    ui.empty = h('div', { class: 'nv-empty' },
      h('div', { class: 'nv-empty-ico' }, icon('notebook', 34)),
      h('p', {}, 'No note open'),
      h('div', { class: 'nv-empty-actions' },
        h('button', { type: 'button', class: 'btn primary', onclick: () => void this.newNote() }, icon('newNote', 16), 'New note'),
        h('button', { type: 'button', class: 'btn', onclick: () => void this.dailyNote() }, icon('calendar', 16), 'Today’s note'),
        h('button', { type: 'button', class: 'btn', onclick: () => void this.quickSwitcher() }, icon('search', 16), 'Find a note'),
      ),
      h('p', { class: 'nv-empty-hint' }, 'Ctrl+N new note · Ctrl+O find a note · Ctrl+Shift+F search all notes'),
    );
    ui.status = h('span', { class: 'nv-status', 'aria-live': 'polite' });
    ui.saveBtn = tb('save', 'Save note (Ctrl+S)', () => void this.save(), 'nv-save');
    ui.saveBtn.disabled = true;
    ui.format = this.buildFormatBar(tb);
    ui.count = h('div', { class: 'nv-count-words' });
    this.tabBar = new TabBar({
      select: id => void this.showTab(this.tabs.find(t => t.id === id)),
      close: id => void this.closeTab(this.tabs.find(t => t.id === id)),
      closeOthers: id => void this.closeOthers(this.tabs.find(t => t.id === id)),
      reopen: () => void this.reopenTab(),
      canReopen: () => this.closed.length > 0,
      showInFolder: id => { const p = this.tabs.find(t => t.id === id)?.path; if (p) void vapi().show(p); },
      open: () => this.emptyTab(),
      move: (id, before) => this.moveTab(id, before),
    }, { add: 'New tab (Ctrl+T)', label: 'Open notes', min: () => (this.embedded ? 2 : 1) });
    ui.main = h('section', { class: 'nv-main' },
      this.tabBar.el,
      h('div', { class: 'nv-head' }, ui.backBtn, ui.fwdBtn, ui.crumbs, ui.status, ui.saveBtn, linkPdf, ui.modeBtn, more, ui.rightBtn),
      ui.format,
      h('div', { class: 'nv-scroll', onmousedown: (e: MouseEvent) => this.clickAround(e) }, ui.doc, ui.empty),
      ui.count,
    );
    // Links to notes show the note when the pointer rests on them.
    new Peek(ui.main, (target, sub) => (target ? this.noteContent(target, sub) : Promise.resolve(null)));

    // ---------------------------------------------------------------- right: links and outline
    ui.right = h('aside', { class: 'nv-right' });

    this.el = h('div', { class: 'notes-ws', hidden: true }, ui.left, ui.main, ui.right);
    ui.left.append(this.grip('left', 264));
    ui.main.append(this.grip('right', 280));
    this.el.classList.toggle('right-closed', !this.rightOpen);
    const ed = createEditor(ui.editorHost, {
      openLink: (t, sub, newTab) => void this.openLink(t, sub, newTab),
      linkTargets: () => this.linkTargets(),
      imageUrl: t => this.imageUrl(t),
      changed: text => this.changed(text),
      draggedQuote: () => this.host.draggedQuote(),
      slash: what => this.slash(what),
      noteContent: (target, sub) => this.noteContent(target, sub),
      pasteImage: f => this.pasteImage(f),
      drawing: t => this.drawing(t),
      selected: () => { this.queueCount(); this.syncFormat(); },
    }, () => (t: string) => this.resolve(t) !== null);
    this.editor = ed.view;
    this.openInEditor = ed.open;
    this.editor.dom.addEventListener('ink-tag', e => this.searchFor('tag:' + (e as CustomEvent).detail));
    this.showDoc(false);
  }

  /** The edge of a side panel: drag it to make the panel wider or narrower (remembered), double-click for the usual width. */
  private grip(side: 'left' | 'right', usual: number): HTMLElement {
    const key = 'ink.notes.w.' + side, name = side === 'left' ? '--nv-l' : '--nv-r';
    const set = (w: number | null) => {
      if (w === null) this.el.style.removeProperty(name);
      else this.el.style.setProperty(name, Math.round(Math.max(180, Math.min(560, w))) + 'px');
    };
    const saved = Number(localStorage.getItem(key));
    if (saved) set(saved);
    const g = h('div', { class: 'nv-grip ' + side, title: 'Drag to resize. Double-click for the usual width.' });
    g.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      g.setPointerCapture(e.pointerId);
      g.classList.add('on');
      const x = e.clientX, from = (side === 'left' ? this.ui.left : this.ui.right).getBoundingClientRect().width || usual;
      let now = 0;
      const move = (m: PointerEvent) => set((now = from + (side === 'left' ? m.clientX - x : x - m.clientX)));
      const up = () => {
        g.removeEventListener('pointermove', move);
        g.classList.remove('on');
        if (now) localStorage.setItem(key, String(Math.max(180, Math.min(560, now))));
        this.editor.requestMeasure();
      };
      g.addEventListener('pointermove', move);
      g.addEventListener('pointerup', up, { once: true });
      g.addEventListener('pointercancel', up, { once: true });
    });
    g.addEventListener('dblclick', () => {
      localStorage.removeItem(key);
      set(null);
      this.editor.requestMeasure();
    });
    return g;
  }

  /** A click beside or under the text of the note goes on writing there, not only a click on the text. */
  private clickAround(e: MouseEvent) {
    const t = e.target as HTMLElement;
    // Handled already: a table or picture that was clicked may be gone from the page by now.
    if (e.defaultPrevented) return;
    if (e.button !== 0 || !this.cur || this.mode !== 'edit' || t.closest('.cm-content, .cm-panels, .nv-title, button, input, .nv-picture')) return;
    if (t.classList.contains('nv-scroll') && e.offsetX > t.clientWidth) return; // the scrollbar
    e.preventDefault();
    const v = this.editor, end = v.contentDOM.getBoundingClientRect().bottom;
    const at = e.clientY >= end - 4 ? v.state.doc.length : v.posAtCoords({ x: e.clientX, y: e.clientY }, false);
    v.focus();
    v.dispatch({ selection: EditorSelection.cursor(at) });
  }

  get active() { return !this.el.hidden; }

  /** True while the note is shown beside a PDF (split view) instead of in the notes workspace. */
  embedded = false;

  /** Moves the note's part of the workspace into another element (the right half of split view). */
  attach(into: HTMLElement) {
    if (this.ui.main.parentElement === into) return;
    this.embedded = true;
    this.ui.main.classList.add('in-split');
    into.append(this.ui.main);
    this.renderTabs();
    this.editor.requestMeasure();
  }

  /** Puts it back into the notes workspace. */
  dock() {
    if (!this.embedded) return;
    this.embedded = false;
    this.ui.main.classList.remove('in-split');
    this.ui.right.before(this.ui.main);
    this.renderTabs();
    this.editor.requestMeasure();
  }

  get noteTitle() {
    const n = this.cur ? noteName(this.cur.rel) : 'Notes';
    return this.unsavedHere ? '● ' + n : n;
  }

  /** Asks which note to open. False when none was. */
  pickNote(first?: { label: string; name: string }) {
    return this.quickSwitcher(true, undefined, first);
  }

  focusEditor() {
    if (this.cur && this.mode === 'edit') this.editor.focus();
  }

  show(on: boolean) {
    this.el.hidden = !on;
    if (on) this.updateTitle();
  }

  // ================================================================== vault

  /** Opens a notes folder. False when the user kept an unsaved note instead. */
  async open(v: { path: string; name: string }): Promise<boolean> {
    if (!(await this.confirmLeave())) return false;
    this.vault = v;
    this.tabs = [];
    this.tab = null;
    this.closed = [];
    this.back = [];
    this.fwd = [];
    this.selectedDir = '';
    try {
      this.expanded = new Set(JSON.parse(localStorage.getItem('ink.notes.expanded.' + v.path) ?? '[]'));
    } catch {
      this.expanded = new Set();
    }
    this.ui.vaultName.replaceChildren(icon('folder', 15), h('span', {}, v.name), icon('chevronDown', 13));
    this.ui.vaultName.title = v.path;
    this.conf = await vapi().settings(v.path);
    await this.refresh();
    this.showDoc(false);
    await this.restoreTabs();
    this.updateTitle();
    this.updateDirty();
    return true;
  }

  /** The tabs of last time; the first time, the ones open in Obsidian or its newest note; else Welcome. */
  private async restoreTabs() {
    const root = this.vault!.path, there = (p: string) => this.entries.some(e => e.path === p && e.kind !== 'folder');
    let saved: { paths: string[]; at: string } | null = null;
    try { saved = JSON.parse(localStorage.getItem('ink.notes.tabs.' + root) ?? 'null'); } catch {}
    const last = localStorage.getItem('ink.notes.last.' + root), paths = saved?.paths ?? (last ? [last] : (this.conf?.open ?? []).map(r => this.join(r)));
    // PDFs open on the PDF side, not in a tab here.
    let list = paths.filter(p => typeof p === 'string' && there(p) && !/\.pdf$/i.test(p));
    const newest = this.conf?.recent.map(r => this.join(r)).find(p => /\.md$/i.test(p) && there(p));
    if (!list.length && !saved) list = newest ? [newest] : this.entries.filter(e => e.kind === 'note' && /^welcome\.md$/i.test(e.rel)).map(e => e.path);
    this.tabs = list.map(path => this.makeTab(path));
    const at = saved?.at ?? (last || (this.conf?.active ? this.join(this.conf.active) : ''));
    if (this.tabs.length) await this.showTab(this.tabs.find(t => t.path === at) ?? this.tabs.at(-1)!);
    else this.renderTabs();
  }

  /** Reads the folder again: file tree and every note (for links, tags and search). */
  async refresh() {
    if (!this.vault) return;
    const [entries, notes, looks] = await Promise.all([vapi().list(this.vault.path), vapi().readNotes(this.vault.path), vapi().readLooks(this.vault.path)]);
    this.looks = cleanLooks(looks);
    this.entries = entries.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true, sensitivity: 'base' }));
    const relOf = new Map(entries.map(e => [e.path, e.rel]));
    this.index = new Map();
    for (const n of notes) {
      const rel = relOf.get(n.path);
      if (rel) this.index.set(rel, makeNote(n.path, rel, n.text, n.mtime));
    }
    // Unsaved text of open notes wins over what's on disk.
    for (const t of this.tabs) if (t.note && (t === this.tab || t.note.text !== t.note.saved)) this.index.set(t.note.rel, makeNote(t.note.path, t.note.rel, t.note.text));
    this.renderTree();
    this.renderTags();
    if (this.leftTab === 'search') this.runSearch();
    this.renderRight();
  }

  /** Back from another app: pick up notes changed outside (Obsidian, Explorer). */
  async onFocus() {
    if (!this.vault || !(this.active || this.embedded) || this.loading) return;
    const c = this.cur;
    await this.refresh();
    if (c && c === this.cur && c.text === c.saved) {
      try {
        const now = lf((await vapi().read(c.path)).text);
        if (now !== c.saved) {
          c.saved = c.text = now;
          this.setEditorTextKeep(now);
          this.renderReading();
        }
      } catch {
        // Deleted or moved outside the app.
        if (!this.entries.some(e => e.path === c.path)) await this.closeTab(this.tab, true);
      }
    }
  }

  /** A web clip was saved in a notes folder: list it. The open note and its unsaved text stay as they are. */
  async folderChanged(root: string) {
    if (this.vault?.path === root) await this.refresh();
  }

  private files() {
    const have = this.entries.filter(e => e.kind !== 'folder').map(e => e.rel);
    // Drawings that aren't files yet (written with the next save) count as there.
    for (const d of this.drawings.values()) if (d.isNew) have.push(d.rel);
    return have;
  }

  private resolve(target: string, from = this.cur?.rel ?? '') {
    return resolveLink(target, from, this.files());
  }

  private entry(rel: string) {
    return this.entries.find(e => e.rel === rel) ?? null;
  }

  // ================================================================== opening and saving

  /** Opens a note, or shows a picture or file: in its tab when it has one, else in this tab. False when it couldn't. */
  async openNote(path: string, opts: { line?: number; heading?: string; record?: boolean; newTab?: boolean } = {}): Promise<boolean> {
    const e = this.entries.find(x => x.path === path);
    if (!e || !this.vault) return false;
    if (e.kind === 'pdf') {
      this.host.openPdf(path);
      return true;
    }
    // The same note (a heading link): just scroll there.
    if (this.cur && this.cur.path === path) {
      const hd = opts.heading ? this.index.get(e.rel)?.headings.find(x => x.text.toLowerCase() === opts.heading!.toLowerCase()) : null;
      const line = hd ? hd.line : opts.line;
      if (line !== undefined) this.goToLine(line);
      return true;
    }
    await this.settleName();
    const was = this.tab?.path ?? '', there = this.tabs.find(t => t.path === path);
    if (there) {
      if (!(await this.showTab(there))) return false;
    } else {
      // Read first: when that fails, everything stays as it is.
      let raw = '';
      if (e.kind === 'note') {
        try {
          raw = (await vapi().read(path)).text;
        } catch (err: any) {
          toast('Can’t open this note: ' + (err?.message ?? err), 4000);
          return false;
        }
      }
      // A quick second click may have opened it meanwhile.
      const now = this.tabs.find(t => t.path === path);
      if (now) return this.showTab(now);
      // A note with changes keeps its tab, so nothing has to be asked now.
      if (!this.tab || ((opts.newTab || this.unsavedHere) && this.tab.path)) this.addTab(path);
      else Object.assign(this.tab, { path, note: null, state: null, scroll: 0, drawings: new Map() });
      this.fillTab(e, raw);
    }
    if (opts.record !== false && was && was !== path) {
      this.back.push(was);
      this.fwd = [];
    }
    this.updateNav();
    const hd = opts.heading ? this.index.get(e.rel)?.headings.find(x => x.text.toLowerCase() === opts.heading!.toLowerCase() || plainText(x.text).toLowerCase() === opts.heading!.toLowerCase()) : null;
    const line = hd ? hd.line : opts.line;
    if (line !== undefined) this.goToLine(line);
    return true;
  }

  /** Puts a file in the tab on screen, from its text on disk. */
  private fillTab(e: VaultEntry, raw: string) {
    const t = this.tab!;
    if (e.kind === 'note') {
      const text = lf(raw);
      t.note = { path: e.path, rel: e.rel, saved: text, text, crlf: raw.includes('\r\n') };
      this.index.set(e.rel, makeNote(e.path, e.rel, text, e.mtime));
      this.loading = true;
      this.setEditorText(text);
      this.loading = false;
    }
    this.showEntry(e);
  }

  /** The screen for the file of the tab in front. */
  private showEntry(e: VaultEntry) {
    localStorage.setItem('ink.notes.last.' + this.vault!.path, e.path);
    this.selectedDir = this.dirOf(e.rel);
    // Show its folder in the tree.
    const parts = e.rel.split('/');
    for (let i = 1; i < parts.length; i++) this.expanded.add(parts.slice(0, i).join('/'));
    if (this.cur) {
      this.ui.picture.hidden = true;
      this.showDoc(true);
      this.ui.title.value = noteName(e.rel);
      this.renderReading();
      this.updateCrumbs();
    } else this.showFile(e);
    this.renderTree();
    this.renderRight();
    this.updateNav();
    this.status('');
    this.updateDirty();
  }

  // ================================================================== tabs

  private makeTab(path: string): NoteTab {
    return { id: this.nextTab++, path, note: null, state: null, scroll: 0, drawings: new Map() };
  }

  /** A new tab beside the one on screen, brought to the front. */
  private addTab(path: string) {
    this.stash();
    const t = this.makeTab(path);
    this.tabs.splice(this.tab ? this.tabs.indexOf(this.tab) + 1 : this.tabs.length, 0, t);
    this.tab = t;
    return t;
  }

  /** Keeps the editor of the tab on screen: cursor, Undo and all. */
  private stash() {
    if (!this.tab?.note) return;
    this.tab.state = this.editor.state;
    this.tab.scroll = this.ui.doc.parentElement?.scrollTop ?? 0;
  }

  /** Brings a tab to the front. False when its file is gone. */
  private async showTab(t: NoteTab | undefined): Promise<boolean> {
    if (!t) return false;
    if (t === this.tab && (t.note || !t.path || !this.ui.picture.hidden)) return true;
    await this.settleName();
    const e = this.entries.find(x => x.path === t.path), dirty = this.dirty(t);
    let raw = '';
    if (t.path && !dirty) {
      try {
        if (!e) throw new Error('It isn’t in this folder any more.');
        if (e.kind === 'note') raw = (await vapi().read(t.path)).text;
      } catch (err: any) {
        toast(`Can’t open ${t.path.split(/[\\/]/).pop()!.replace(/\.md$/i, '')}: ${err?.message ?? err}`, 4000);
        this.dropTab(t);
        this.renderTabs();
        return false;
      }
    }
    if (t !== this.tab) this.stash();
    this.tab = t;
    if (!t.path) {
      this.ui.picture.hidden = true;
      this.showDoc(false);
      this.renderTree();
      this.updateDirty();
      return true;
    }
    // As it was left, when the file still says the same (or the note has changes of its own).
    if (t.note && t.state && (dirty || lf(raw) === t.note.saved)) {
      this.loading = true;
      this.editor.setState(t.state);
      this.loading = false;
      this.setEditorTextKeep(t.note.text);
      this.showEntry(e ?? { path: t.path, rel: t.note.rel, name: t.note.rel.split('/').pop()!, kind: 'note', mtime: 0, size: 0 });
      const box = this.ui.doc.parentElement!, to = t.scroll;
      box.scrollTop = to;
      // Lines that weren't drawn yet are measured first.
      requestAnimationFrame(() => { if (this.tab === t) box.scrollTop = to; });
    } else {
      Object.assign(t, { note: null, state: null, drawings: new Map() });
      this.fillTab(e!, raw);
    }
    if (this.mode === 'edit' && !this.ui.editorHost.hidden && document.activeElement?.closest('.tabbar')) this.editor.focus();
    return true;
  }

  /** Closes a tab. A note with changes asks first (not when `sure`: its file is gone). */
  private async closeTab(t: NoteTab | null | undefined, sure = false): Promise<boolean> {
    if (!t || (!sure && !(await this.askSave([t])))) return false;
    const i = this.tabs.indexOf(t), front = t === this.tab;
    this.dropTab(t);
    if (t.path) this.closed = [...this.closed.filter(p => p !== t.path), t.path].slice(-20);
    if (front && this.tabs.length) await this.showTab(this.tabs[Math.min(i, this.tabs.length - 1)]);
    else if (front) {
      this.ui.picture.hidden = true;
      this.showDoc(false);
      this.renderTree();
    }
    this.updateDirty();
    return true;
  }

  private dropTab(t: NoteTab) {
    this.tabs = this.tabs.filter(x => x !== t);
    if (this.tab === t) this.tab = null;
  }

  private async closeOthers(t: NoteTab | undefined) {
    if (!t) return;
    const rest = this.tabs.filter(x => x !== t);
    if (!(await this.askSave(rest))) return;
    await this.showTab(t);
    this.closed.push(...rest.map(x => x.path).filter(Boolean));
    this.tabs = [t];
    this.updateDirty();
  }

  private async reopenTab() {
    while (this.closed.length) {
      const p = this.closed.pop()!;
      if (this.entries.some(e => e.path === p)) return void (await this.openNote(p, { newTab: true }));
    }
  }

  /** The + button: an empty tab, where the next note opens. */
  private emptyTab() {
    const have = this.tabs.find(t => !t.path);
    if (!this.vault) return;
    if (have) return void this.showTab(have);
    this.addTab('');
    this.ui.picture.hidden = true;
    this.showDoc(false);
    this.renderTree();
    this.updateDirty();
  }

  private moveTab(id: number, before: number | null) {
    const t = this.tabs.find(x => x.id === id);
    if (!t || id === before) return;
    const rest = this.tabs.filter(x => x !== t), i = rest.findIndex(x => x.id === before);
    rest.splice(i < 0 ? rest.length : i, 0, t);
    this.tabs = rest;
    this.renderTabs();
  }

  private cycle(d: number) {
    if (this.tabs.length < 2) return;
    void this.showTab(this.tabs[(this.tabs.indexOf(this.tab!) + d + this.tabs.length) % this.tabs.length]);
  }

  private shownTabs = '';
  private renderTabs() {
    const items = this.vault ? this.tabs.map(t => ({ id: t.id, name: t.path ? (t.note ? noteName(t.note.rel) : t.path.split(/[\\/]/).pop()!.replace(/\.(md|markdown)$/i, '')) : 'New tab', path: t.path, dirty: this.dirty(t) })) : [];
    const now = JSON.stringify([items, this.tab?.id, this.embedded]);
    if (now === this.shownTabs) return;
    this.shownTabs = now;
    this.tabBar.render(items, this.tab?.id ?? -1);
    if (this.vault) localStorage.setItem('ink.notes.tabs.' + this.vault.path, JSON.stringify({ paths: this.tabs.map(t => t.path).filter(Boolean), at: this.tab?.path ?? '' }));
  }

  private setEditorText(text: string) {
    // A new note's history starts here: Undo can't bring back the previous note.
    this.openInEditor(text);
    const scroll = this.ui.doc.parentElement;
    if (scroll) scroll.scrollTop = 0;
  }

  private goToLine(line: number) {
    const doc = this.editor.state.doc;
    const l = doc.line(Math.min(Math.max(1, line + 1), doc.lines));
    this.editor.dispatch({ selection: EditorSelection.cursor(l.from), effects: EditorView.scrollIntoView(l.from, { y: 'start', yMargin: 40 }) });
    if (this.mode === 'edit') this.editor.focus();
  }

  private changed(text: string) {
    const c = this.cur;
    if (!c || this.loading) return;
    c.text = text;
    this.updateDirty();
  }

  /** Writes the open note to disk (Ctrl+S, the Save button). */
  async save(): Promise<boolean> {
    if (!this.cur) return true;
    if (!this.unsavedHere) {
      this.status('Saved');
      return true;
    }
    return this.saveTab(this.tab!);
  }

  private async saveTab(t: NoteTab): Promise<boolean> {
    const c = t.note;
    if (!c || !this.dirty(t)) return true;
    if (!(await this.saveDrawings(t))) return false;
    const text = c.text;
    const r = await vapi().write(c.path, c.crlf ? text.replace(/\n/g, '\r\n') : text);
    if (!r.ok) {
      toast(`Couldn’t save ${noteName(c.rel)}: ${r.error}`, 5000);
      this.updateDirty();
      return false;
    }
    c.saved = text;
    this.index.set(c.rel, makeNote(c.path, c.rel, text));
    this.renderTags();
    this.renderRight();
    this.updateDirty();
    if (c === this.cur) this.status('Saved');
    return true;
  }

  /** Before all notes go away (another folder, closing the window): asks about the ones with changes. False: Cancel. */
  confirmLeave(): Promise<boolean> {
    return this.askSave(this.tabs);
  }

  /** Asks to save the notes with changes among these tabs. False when the user chose Cancel, or saving failed. */
  private async askSave(tabs: NoteTab[]): Promise<boolean> {
    const list = tabs.filter(t => this.dirty(t));
    if (!list.length) return true;
    if (list.length === 1 && list[0] !== this.tab) await this.showTab(list[0]);
    const one = list.length === 1;
    const choice = await showDialog({
      title: one ? `Save changes to ${noteName(list[0].note!.rel)}?` : `Save changes to ${list.length} notes?`,
      body: h('div', { class: 'stack' }, one ? null : h('ul', { class: 'ask-list' }, ...list.map(t => h('li', {}, noteName(t.note!.rel)))),
        h('p', { class: 'msg' }, `Your changes to ${one ? 'this note' : 'these notes'} will be lost if you don’t save them.`)),
      actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'discard', label: 'Don’t save' }, { id: 'save', label: one ? 'Save' : 'Save all', primary: true }],
    });
    if (choice === 'save') {
      for (const t of list) if (!(await this.saveTab(t))) return false;
      return true;
    }
    if (choice !== 'discard') return false;
    // Don't save: the notes go back to what's on disk.
    for (const t of list) {
      const c = t.note!, drew = t.drawings.size > 0;
      c.text = c.saved;
      t.drawings.clear();
      if (t === this.tab) {
        // The boxes on screen go too: they are made again from the files.
        if (drew) this.setEditorTextKeep('');
        this.setEditorTextKeep(c.saved);
      } else t.state = null;
      this.index.set(c.rel, makeNote(c.path, c.rel, c.saved));
    }
    this.updateDirty();
    return true;
  }

  /** Has this tab's note changes that aren't on disk yet? */
  private dirty(t: NoteTab | null): boolean {
    return !!t?.note && (t.note.text !== t.note.saved || this.changedDrawings(t).length > 0);
  }

  /** True while any open note has changes that aren't on disk yet. */
  get unsaved() { return this.tabs.some(t => this.dirty(t)); }

  /** The notes with changes, by name. */
  get unsavedNames() { return this.tabs.filter(t => this.dirty(t)).map(t => noteName(t.note!.rel)); }

  async saveAll(): Promise<boolean> {
    for (const t of this.tabs) if (!(await this.saveTab(t))) return false;
    return true;
  }

  /** The same for the note on screen. */
  get unsavedHere() { return this.dirty(this.tab); }

  // ================================================================== drawings (handwriting in the note)

  /** Drawings in a note that aren't written yet. One that was taken out of the note doesn't count. */
  private changedDrawings(t: NoteTab): DrawingDoc[] {
    const c = t.note;
    return c ? [...t.drawings.values()].filter(d => d.dirty && c.text.includes(d.rel.split('/').pop()!)) : [];
  }

  /** The drawing an embed shows, or null when the .svg wasn't drawn in this app. */
  private async drawing(target: string): Promise<DrawingDoc | null> {
    const rel = this.resolve(target);
    if (!rel) return null;
    const have = this.drawings.get(rel), e = this.entry(rel);
    if (have && (have.dirty || !e || e.mtime === have.mtime)) return have;
    if (!e) return null;
    const bytes = await vapi().readBytes(e.path);
    const data = bytes && fromSvg(new TextDecoder().decode(bytes));
    // Two boxes may ask at once: they must share one drawing.
    const now = this.drawings.get(rel);
    if (now && now !== have) return now;
    if (!data) return null;
    const d = new DrawingDoc(rel, data, false, e.mtime);
    this.drawings.set(rel, d);
    d.on(() => this.updateDirty());
    return d;
  }

  /** Toolbar: adds an empty drawing box at the cursor and opens its tools. */
  addDrawing() {
    const c = this.cur;
    if (!c || !this.vault) return void toast('Open a note first');
    if (this.mode === 'read') this.toggleMode();
    const dir = this.dirOf(c.rel), t = new Date();
    const stem = `Drawing ${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}`;
    let name = stem + '.svg';
    for (let n = 1; this.resolve(name); n++) name = `${stem} ${n}.svg`;
    const d = new DrawingDoc((dir ? dir + '/' : '') + name, newDrawing(), true);
    d.startEditing = true;
    this.drawings.set(d.rel, d);
    d.on(() => this.updateDirty());
    // On a line of its own, with the cursor on the line after it.
    const { state } = this.editor, line = state.doc.lineAt(state.selection.main.head);
    const empty = !line.text.trim();
    const from = empty ? line.from : line.to, text = `${empty ? '' : '\n'}![[${name}]]\n`;
    this.editor.dispatch({ changes: { from, to: line.to, insert: text }, selection: EditorSelection.cursor(from + text.length), scrollIntoView: true });
  }

  /** Writes the note's new and changed drawings. */
  private async saveDrawings(t = this.tab!): Promise<boolean> {
    const list = this.changedDrawings(t);
    if (!list.length) return true;
    for (const d of list) {
      const r = await vapi().write(this.join(d.rel), toSvg(d.data));
      if (!r.ok) {
        toast('Couldn’t save the drawing: ' + r.error, 5000);
        return false;
      }
      d.markSaved(r.value);
    }
    await this.refresh();
    return true;
  }

  /** Shows whether the open note is saved: status text, Save button, a dot in the file list. */
  private updateDirty() {
    const on = this.unsavedHere;
    this.ui.saveBtn.disabled = !this.cur;
    this.ui.saveBtn.classList.toggle('attention', on);
    if (on) this.status('Not saved');
    else if (this.ui.status.textContent === 'Not saved') this.status('');
    for (const r of this.ui.tree.querySelectorAll('.nv-row.dirty')) r.classList.remove('dirty');
    for (const t of this.tabs) if (this.dirty(t)) this.ui.tree.querySelector(`.nv-row[data-rel="${CSS.escape(t.note!.rel)}"]`)?.classList.add('dirty');
    this.renderTabs();
    this.updateTitle();
    this.host.dirtyChanged();
  }

  private countTimer = 0;
  /** The word count follows typing a moment later, so a long note stays quick to type in. */
  private queueCount() {
    clearTimeout(this.countTimer);
    this.countTimer = setTimeout(() => this.showCount(), 150) as unknown as number;
  }

  /** Words in the note, or in the selected part of it. */
  private showCount() {
    const c = this.cur, el = this.ui.count;
    el.hidden = !c;
    if (!c) return;
    const { state } = this.editor, sel = this.mode === 'edit' ? state.selection.ranges.filter(r => !r.empty) : [];
    const all = countWords(c.text), part = sel.length ? countWords(sel.map(r => state.sliceDoc(r.from, r.to)).join('\n')) : null;
    el.textContent = countLabel(all, part);
    el.title = `${(part ?? all).chars.toLocaleString('en')} characters${part ? ' selected' : ''}`;
  }

  private status(t: string) {
    this.ui.status.textContent = t;
    this.ui.status.classList.toggle('warn', t === 'Not saved');
  }

  private formatQueued = false;
  /** Lights the toolbar buttons that are on where the cursor is: another click turns them off. */
  private syncFormat() {
    if (this.formatQueued) return;
    this.formatQueued = true;
    requestAnimationFrame(() => {
      this.formatQueued = false;
      const on = this.cur && this.mode === 'edit' ? formatAt(this.editor.state) : new Set<string>();
      for (const b of this.ui.format.querySelectorAll<HTMLElement>('[data-format]')) {
        const is = on.has(b.dataset.format!);
        b.classList.toggle('on', is);
        b.setAttribute('aria-pressed', String(is));
      }
    });
  }

  /** The formatting toolbar: shown while a note is open for editing. */
  private syncFormatBar() {
    this.ui.format.hidden = !this.cur || this.mode !== 'edit';
  }

  /**
   * A small formatting toolbar, like Obsidian's Editing Toolbar plugin but only the everyday tools:
   * headings, bold, italic, strikethrough, highlighter, text colour and size, lists, quote, code,
   * link, picture, clear formatting. It writes plain Markdown (and the inline HTML Obsidian shows
   * for colour and size), so the note looks the same in Obsidian.
   */
  private buildFormatBar(tb: (name: string, title: string, fn: (e: MouseEvent) => void, cls?: string) => HTMLButtonElement) {
    const ed = () => this.editor;
    const sep = () => h('span', { class: 'nf-sep' });
    const menuBtn = (name: string, title: string, items: () => MenuItem[]) => {
      const b = tb(name, title, () => showMenu(b, items()), 'nf-menu');
      b.append(icon('chevronDown', 11));
      return b;
    };
    const heading = menuBtn('fmtHeading', 'Heading', () => [
      { label: 'Normal text', icon: 'text', action: () => setHeading(ed(), 0) },
      ...[1, 2, 3, 4].map(n => ({ label: `Heading ${n}`, hint: '#'.repeat(n), action: () => setHeading(ed(), n) })),
    ]);
    const swatches = (title: string, list: [string, string][], pick: (v: string | null) => void, noneLabel: string) => (anchor: HTMLElement) => {
      if (onlyCloses(anchor)) return;
      const pop = h('div', { class: 'nf-pop', role: 'dialog', 'aria-label': title },
        h('div', { class: 'nf-swatches' }, ...list.map(([name, v]) => h('button', { type: 'button', class: 'nf-swatch', title: name, 'aria-label': name, style: { '--c': v }, onclick: () => { close(); pick(v); } }))),
        h('button', { type: 'button', class: 'nf-none', onclick: () => { close(); pick(null); } }, noneLabel));
      const close = () => { pop.remove(); document.removeEventListener('pointerdown', off, true); };
      pop.addEventListener('mousedown', e => e.preventDefault());
      const off = (e: Event) => { if (!pop.contains(e.target as Node)) { closedByPress(anchor, e); close(); } };
      document.body.append(pop);
      const r = anchor.getBoundingClientRect();
      pop.style.left = Math.min(r.left, innerWidth - pop.offsetWidth - 8) + 'px';
      pop.style.top = r.bottom + 4 + 'px';
      setTimeout(() => document.addEventListener('pointerdown', off, true));
    };
    const highlight = tb('highlighter', 'Highlight (Ctrl+Shift+H)', () => wrap(ed(), '=='), 'nf-hl');
    const hlColors = tb('chevronDown', 'Highlight colour', e => swatches('Highlight colour', HIGHLIGHTS, v => (v ? wrapStyle(ed(), 'mark', 'background', v) : wrapStyle(ed(), 'mark', 'background', null)), 'No colour')(e.currentTarget as HTMLElement), 'nf-caret');
    const color = tb('fmtColor', 'Text colour', e => swatches('Text colour', TEXT_COLORS, v => wrapStyle(ed(), 'span', 'color', v), 'Default colour')(e.currentTarget as HTMLElement), 'nf-menu');
    color.append(icon('chevronDown', 11));
    const size = menuBtn('fmtSize', 'Text size', () => SIZES.map(([label, v]) => ({ label, action: () => wrapStyle(ed(), 'span', 'font-size', v) })));
    // In a table: rows, columns and alignment. Elsewhere: pick a size, like Word.
    const table = tb('table', 'Table', () => (inTable(ed()) ? showMenu(table, [
      { label: 'Row below', icon: 'plus', hint: 'Enter', action: () => changeTable(ed(), 'rowBelow') },
      { label: 'Row above', action: () => changeTable(ed(), 'rowAbove') },
      { label: 'Column right', icon: 'plus', action: () => changeTable(ed(), 'colRight') },
      { label: 'Column left', action: () => changeTable(ed(), 'colLeft') },
      { separator: true },
      { label: 'Align left', icon: 'alignLeft', action: () => changeTable(ed(), 'left') },
      { label: 'Align centre', icon: 'alignCenter', action: () => changeTable(ed(), 'center') },
      { label: 'Align right', icon: 'alignRight', action: () => changeTable(ed(), 'right') },
      { separator: true },
      { label: 'Delete row', icon: 'trash', action: () => changeTable(ed(), 'deleteRow') },
      { label: 'Delete column', icon: 'trash', action: () => changeTable(ed(), 'deleteCol') },
    ]) : this.tableSize(table)), 'nf-menu');
    table.append(icon('chevronDown', 11));
    const bar = h('div', { class: 'nv-format', role: 'toolbar', 'aria-label': 'Formatting' },
      tb('undo', 'Undo (Ctrl+Z)', () => { undo(ed()); }),
      tb('redo', 'Redo (Ctrl+Y)', () => { redo(ed()); }),
      sep(),
      heading,
      sep(),
      tb('fmtBold', 'Bold (Ctrl+B)', () => wrap(ed(), '**')),
      tb('fmtItalic', 'Italic (Ctrl+I)', () => wrap(ed(), '*')),
      tb('underline', 'Underline (Ctrl+U)', () => wrap(ed(), '<u>', '</u>')),
      tb('fmtStrike', 'Strikethrough', () => wrap(ed(), '~~')),
      h('span', { class: 'nf-group' }, highlight, hlColors),
      color,
      size,
      sep(),
      tb('fmtList', 'Bulleted list', () => setLinePrefix(ed(), 'bullet')),
      tb('fmtNumbers', 'Numbered list', () => setLinePrefix(ed(), 'number')),
      tb('fmtTasks', 'Checklist', () => setLinePrefix(ed(), 'task')),
      tb('quote', 'Quote', () => setLinePrefix(ed(), 'quote')),
      tb('fmtCode', 'Code', () => wrap(ed(), '`')),
      table,
      sep(),
      tb('link', 'Link to a note ([[ ]])', () => this.linkSelection()),
      tb('fmtImage', 'Insert a picture', () => void this.insertPicture()),
      tb('equation', 'Equation', () => void this.insertEquation()),
      tb('brush', 'Handwriting: a box to write or draw in (Ctrl+Shift+D)', () => this.addDrawing()),
      tb('fmtClear', 'Clear formatting', () => clearFormatting(ed())),
    );
    for (const [title, name] of [['Heading', 'heading'], ['Bold', 'bold'], ['Italic', 'italic'], ['Underline', 'underline'], ['Strikethrough', 'strike'], ['Highlight (', 'highlight'], ['Bulleted', 'bullet'], ['Numbered', 'number'], ['Checklist', 'task'], ['Quote', 'quote'], ['Code', 'code']]) {
      bar.querySelector<HTMLElement>(`button[title^="${title}"]`)!.dataset.format = name;
    }
    bar.hidden = true;
    // Clicking a toolbar button must not take the cursor out of the note.
    bar.addEventListener('mousedown', e => { if ((e.target as HTMLElement).closest('button')) e.preventDefault(); });
    return bar;
  }

  /** A grid of squares: point at the size of the new table and click. */
  private tableSize(anchor: HTMLElement) {
    if (onlyCloses(anchor)) return;
    const COLS = 6, ROWS = 6;
    const label = h('div', { class: 'nf-none nt-label' }, 'Pick a size');
    const squares: HTMLElement[] = [];
    const grid = h('div', { class: 'nt-grid' });
    const pop = h('div', { class: 'nf-pop', role: 'dialog', 'aria-label': 'New table' }, grid, label);
    const close = () => { pop.remove(); document.removeEventListener('pointerdown', off, true); };
    const off = (e: Event) => { if (!pop.contains(e.target as Node)) { closedByPress(anchor, e); close(); } };
    for (let y = 1; y <= ROWS; y++) for (let x = 1; x <= COLS; x++) {
      const b = h('button', { type: 'button', title: `${x} columns, ${y} rows`, onclick: () => { close(); insertTable(this.editor, x, y); } });
      b.addEventListener('pointerenter', () => {
        squares.forEach((s, i) => s.classList.toggle('on', i % COLS < x && Math.floor(i / COLS) < y));
        label.textContent = `${x} × ${y}`;
      });
      squares.push(b);
      grid.append(b);
    }
    pop.addEventListener('mousedown', e => e.preventDefault());
    document.body.append(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.min(r.left, innerWidth - pop.offsetWidth - 8) + 'px';
    pop.style.top = r.bottom + 4 + 'px';
    setTimeout(() => document.addEventListener('pointerdown', off, true));
  }

  /** Link button: [[selection]], or [[ ]] with the cursor inside (the note list then opens). */
  private linkSelection() {
    const v = this.editor;
    const r = v.state.selection.main;
    if (r.empty) {
      v.dispatch({ changes: { from: r.from, insert: '[[]]' }, selection: { anchor: r.from + 2 } });
      v.focus();
      void import('@codemirror/autocomplete').then(m => m.startCompletion(v));
    } else wrap(v, '[[', ']]');
  }

  /** Picture button: copies a picture file next to the note and embeds it. */
  private async insertPicture() {
    if (!this.cur) return;
    const img = await window.ink.pickImage();
    if (!img) return;
    const ext = (img.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
    const text = await this.pasteImage(new File([img.bytes as BlobPart], 'picture.' + ext, { type: img.type }));
    if (text) insertPictures(this.editor, [text], undefined, inTable(this.editor));
  }

  /** Equation button: written as $…$ in a line, or $$…$$ on an empty one. */
  private async insertEquation() {
    const v = this.editor, was = v.state.selection.main;
    const eq = await equationDialog({ latex: v.state.sliceDoc(was.from, was.to).replace(/^\$+|\$+$/g, ''), color: '#1b1b1f', fontSize: 20 }, true);
    const tex = eq?.latex.trim().replace(/\s*\n\s*/g, ' ');
    if (!tex || !this.cur) return;
    const { from, to } = v.state.selection.main, line = v.state.doc.lineAt(from);
    const alone = !line.text.trim() || (from === line.from && to === line.to);
    const insert = alone ? `$$${tex}$$` : `$${tex}$`;
    v.dispatch({ changes: { from, to, insert }, selection: EditorSelection.cursor(from + insert.length), userEvent: 'input' });
    v.focus();
  }

  private showDoc(on: boolean) {
    this.syncFormatBar();
    this.ui.doc.hidden = !on;
    this.ui.empty.hidden = on;
    this.ui.title.hidden = !on;
    this.ui.editorHost.hidden = !on || this.mode === 'read';
    this.ui.reading.hidden = !on || this.mode === 'edit';
    this.showCount();
    if (!on) {
      this.ui.crumbs.replaceChildren();
      this.status('');
      this.renderRight();
    }
    this.updateNav();
  }

  /** A picture, sound, video or text file in the place of the note. Other files open in their own program. */
  private showFile(e: VaultEntry) {
    this.showCount();
    this.ui.format.hidden = true;
    this.ui.doc.hidden = false;
    this.ui.empty.hidden = true;
    this.ui.title.hidden = true;
    this.ui.editorHost.hidden = true;
    this.ui.reading.hidden = true;
    const box = this.ui.picture, ext = (/\.([^.]+)$/.exec(e.name)?.[1] ?? '').toLowerCase();
    box.hidden = false;
    clear(box);
    this.ui.crumbs.replaceChildren(h('span', {}, e.rel));
    if (e.kind === 'image') {
      const img = h('img', { alt: e.name });
      void this.imageUrl(e.rel).then(u => { if (u) img.src = u; });
      box.append(img);
      return;
    }
    const button = (label: string, name: string, run: () => void, cls = '') => h('button', { type: 'button', class: 'btn ' + cls, onclick: run }, icon(name, 16), label);
    const outside = OUTSIDE.test(e.name), text = TEXT_FILE.test(e.name) && e.size < 3 * 1024 * 1024, sound = SOUND.test(e.name);
    box.append(h('div', { class: 'nv-file' }, h('span', { class: 'nv-file-ext' }, ext || 'file'), h('span', { class: 'nv-file-name' }, e.name),
      outside ? button('Open', 'newWindow', () => void vapi().openOutside(e.path).then(r => { if (!r.ok) toast('Couldn’t open it: ' + r.error, 4000); }), 'primary') : null,
      button('Show in folder', 'folderOpen', () => void vapi().show(e.path))));
    if (!text && !sound) return;
    void vapi().readBytes(e.path).then(b => {
      if (!b || !box.contains(box.firstChild) || this.tab?.path !== e.path) return;
      if (text) return void box.append(h('pre', { class: 'nv-file-text' }, new TextDecoder().decode(b)));
      const url = URL.createObjectURL(new Blob([b as BlobPart])), video = /^(mp4|webm|mov)$/.test(ext);
      const player = h(video ? 'video' : 'audio', { controls: true, src: url, class: 'nv-file-play' });
      box.append(player);
    });
  }

  private updateTitle() {
    if (!this.active) return; // beside a PDF, the split's header shows the name (host.dirtyChanged)
    const n = this.cur ? noteName(this.cur.rel) : (this.tab?.path.split(/[\\/]/).pop() || this.vault?.name) ?? 'Notes';
    this.host.setTitle(this.unsavedHere ? '● ' + n : n);
  }

  private updateCrumbs() {
    const c = this.cur;
    if (!c) return;
    const parts = c.rel.split('/');
    this.ui.crumbs.replaceChildren(...parts.slice(0, -1).flatMap(p => [h('span', { class: 'dim' }, p), h('span', { class: 'sep' }, '/')]), h('span', {}, noteName(c.rel)));
  }

  private updateNav() {
    this.ui.backBtn.disabled = !this.back.length;
    this.ui.fwdBtn.disabled = !this.fwd.length;
  }

  async go(dir: -1 | 1) {
    const from = dir < 0 ? this.back : this.fwd, to = dir < 0 ? this.fwd : this.back;
    while (from.length) {
      const p = from.pop()!;
      if (!this.entries.some(e => e.path === p)) continue;
      const was = this.tab?.path;
      if (await this.openNote(p, { record: false })) {
        if (was) to.push(was);
      } else from.push(p);
      break;
    }
    this.updateNav();
  }

  // ================================================================== reading view

  toggleMode() {
    this.mode = this.mode === 'edit' ? 'read' : 'edit';
    this.ui.modeBtn.classList.toggle('on', this.mode === 'read');
    this.ui.modeBtn.replaceChildren(icon(this.mode === 'read' ? 'edit' : 'reading', 17));
    this.ui.modeBtn.title = this.mode === 'read' ? 'Edit (Ctrl+E)' : 'Reading view (Ctrl+E)';
    this.syncFormatBar();
    if (this.cur) {
      this.renderReading();
      this.showDoc(true);
      if (this.mode === 'edit') this.editor.focus();
    }
  }

  private renderReading() {
    if (this.mode !== 'read' || !this.cur) return;
    this.ui.reading.innerHTML = renderNote(this.cur.text, { exists: t => this.resolve(t) !== null });
    this.fill(this.ui.reading, this.cur.rel, 0);
  }

  /** Puts in what the rendered text only names: equations, pictures, the icons of callouts, and other notes. */
  private fill(root: HTMLElement, from: string, depth: number) {
    void fillMath(root);
    for (const el of root.querySelectorAll<HTMLElement>('.callout-ic:empty')) el.append(icon(el.dataset.icon!, 15));
    for (const img of root.querySelectorAll<HTMLImageElement>('img[data-embed]')) {
      void this.imageUrl(img.dataset.embed!).then(u => { if (u) img.src = u; else img.replaceWith(h('span', { class: 'md-missing' }, `Can’t find ${img.dataset.embed}`)); });
    }
    for (const el of root.querySelectorAll<HTMLElement>('.md-note[data-note]')) {
      void this.noteContent(el.dataset.note!, el.dataset.sub ?? '', from, depth + 1).then(c => { if (c) el.append(c); else el.replaceWith(h('span', { class: 'md-missing' }, `Can’t find ${el.dataset.note}`)); });
    }
  }

  /** A note (or its part under a heading) to show inside another one, or in the window over a link. Three deep at most: notes can embed each other. */
  private async noteContent(target: string, sub: string, from = this.cur?.rel ?? '', depth = 1): Promise<HTMLElement | null> {
    const rel = this.resolve(target, from), n = rel ? this.index.get(rel) : null;
    if (!rel || !n) return null;
    const text = rel === this.cur?.rel ? this.cur.text : n.text, part = partOf(text, sub.startsWith('^') ? '' : sub, n.headings);
    if (part === null) return null;
    const body = h('div', { class: 'md-note-body' });
    if (depth <= 3) {
      body.innerHTML = renderNote(part, { exists: t => this.resolve(t, rel) !== null });
      this.fill(body, rel, depth);
      // It is read here: ticking a box would change the other note.
      for (const c of body.querySelectorAll<HTMLInputElement>('.md-check')) c.disabled = true;
    }
    return h('div', {}, h('div', { class: 'md-note-head' }, h('a', { class: 'md-wikilink', 'data-target': target, 'data-sub': sub, title: 'Open this note' }, noteName(rel) + (sub ? ' › ' + sub : ''))), body);
  }

  /** The graph of all notes and the links between them. */
  private graph() {
    const files = this.files();
    const notes = [...this.index.values()].filter(n => !this.isTemplate(n.rel)).map(n => ({
      rel: n.rel, name: n.name, color: this.looks[n.rel]?.color ?? this.looks[this.dirOf(n.rel)]?.color,
      links: n.links.map(l => resolveLink(l.target, n.rel, files)).filter((r): r is string => !!r && r.endsWith('.md')),
    }));
    void showGraph(notes, this.cur?.rel ?? '', rel => { const e = this.entry(rel); if (e) void this.openNote(e.path); });
  }

  /** Pictures no note shows (left behind when a note was changed): pick which go to the Recycle Bin. */
  private async unusedPictures() {
    const files = this.files(), used = new Set<string>(), all = [...this.index.values()].map(n => (n.rel === this.cur?.rel ? { ...n, text: n.text + '\n' + this.cur.text } : n));
    for (const n of all) for (const l of n.links) { const r = resolveLink(l.target, n.rel, files); if (r) used.add(r); }
    // Also when only the file's name is somewhere in a note: better to keep one too many.
    const text = all.map(n => n.text).join('\n').toLowerCase(), named = (e: VaultEntry) => { const n = e.name.toLowerCase(); return text.includes(n) || text.includes(encodeURI(n)) || text.includes(encodeURIComponent(n)); };
    const spare = this.entries.filter(e => e.kind === 'image' && !used.has(e.rel) && !named(e));
    if (!spare.length) return void toast('Every picture in this notes folder is used in a note.');
    const rows = spare.map(e => {
      const box = h('input', { type: 'checkbox', checked: true }), img = h('img', { alt: '' });
      void this.imageUrl(e.rel).then(u => { if (u) img.src = u; });
      return { e, box, el: h('label', { class: 'unused-row', title: e.rel }, box, img, h('span', {}, e.name)) };
    });
    const id = await showDialog({
      title: spare.length === 1 ? 'One picture isn’t used' : `${spare.length} pictures aren’t used`, wide: true,
      body: h('div', { class: 'stack' }, h('p', { class: 'msg' }, 'No note shows these. The ticked ones go to the Recycle Bin, where you can get them back.'), h('div', { class: 'unused' }, ...rows.map(r => r.el))),
      actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Move to the Recycle Bin', primary: true }],
    });
    const go = id === 'ok' ? rows.filter(r => r.box.checked) : [];
    let n = 0;
    for (const r of go) if ((await vapi().trash(r.e.path)).ok) n++;
    if (!go.length) return;
    await this.refresh();
    toast(n === go.length ? `${n === 1 ? '1 picture' : `${n} pictures`} moved to the Recycle Bin` : `${n} of ${go.length} moved; the others couldn’t be`, 4000);
  }

  private readingClick(e: MouseEvent) {
    const el = e.target as HTMLElement;
    const check = el.closest('input.md-check') as HTMLInputElement | null;
    if (check && this.cur) {
      const text = toggleTask(this.cur.text, Number(check.dataset.task));
      this.setEditorTextKeep(text);
      this.changed(text);
      this.renderReading();
      return;
    }
    const wl = el.closest('.md-wikilink') as HTMLElement | null;
    if (wl) {
      e.preventDefault();
      void this.openLink(wl.dataset.target ?? '', wl.dataset.sub ?? '', e.ctrlKey);
      return;
    }
    // A footnote's number, and the arrow back.
    const fn = el.closest('a[href^="#fn"]') as HTMLAnchorElement | null;
    if (fn) {
      e.preventDefault();
      this.ui.reading.querySelector(`[id="${CSS.escape(fn.getAttribute('href')!.slice(1))}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    const web = el.closest('a[href]') as HTMLAnchorElement | null;
    if (web && isWebLink(web.href)) {
      e.preventDefault();
      window.open(web.href, '_blank'); // goes to the browser
      return;
    }
    const ml = el.closest('.md-mdlink') as HTMLElement | null;
    if (ml?.dataset.href) {
      e.preventDefault();
      const href = ml.dataset.href;
      const hash = href.indexOf('#');
      let target = hash >= 0 ? href.slice(0, hash) : href;
      try { target = decodeURIComponent(target); } catch {}
      void this.openLink(target, hash >= 0 ? href.slice(hash + 1) : '', e.ctrlKey);
      return;
    }
    const tag = el.closest('.md-tag') as HTMLElement | null;
    if (tag) this.searchFor('tag:' + tag.dataset.tag);
  }

  // ================================================================== links

  /** Opens what a link points at: a note (creating it when it doesn't exist yet), a PDF page, a picture. */
  async openLink(target: string, sub: string, newTab = false) {
    if (!this.vault) return;
    // A link to a PDF outside the vault: file:///C:/…/paper.pdf#page=3
    if (/^file:/i.test(target)) {
      try {
        const u = new URL(target + (sub ? '#' + sub : ''));
        let p = decodeURIComponent(u.pathname);
        if (/^\/[a-z]:\//i.test(p)) p = p.slice(1).replace(/\//g, '\\');
        if (/\.pdf$/i.test(p)) this.host.openPdf(p, sub);
      } catch {}
      return;
    }
    // [[#Heading]] inside the same note.
    if (!target && sub && this.cur) return void (await this.openNote(this.cur.path, { heading: sub, record: false }));
    const rel = this.resolve(target);
    if (rel) {
      const e = this.entry(rel)!;
      if (e.kind === 'pdf') return this.host.openPdf(e.path, sub);
      return void (await this.openNote(e.path, { newTab, heading: sub && !sub.startsWith('^') ? sub : undefined }));
    }
    if (/\.[a-z0-9]{2,5}$/i.test(target) && !/\.md$/i.test(target)) {
      toast(`Can’t find ${target} in this notes folder`);
      return;
    }
    // Like Obsidian: clicking a link to a note that doesn't exist yet creates it.
    const clean = target.replace(/\.md$/i, '');
    const dir = clean.includes('/') ? clean.slice(0, clean.lastIndexOf('/')) : this.conf?.newNote ? this.newNoteDir() : '';
    const r = await vapi().createNote(this.join(dir), clean.split('/').pop()!, '');
    if (!r.ok) return void toast('Couldn’t create the note: ' + r.error, 4000);
    await this.refresh();
    await this.openNote(r.value, { newTab });
  }

  private linkTargets() {
    const out: { insert: string; label: string; detail: string }[] = [];
    const files = this.files();
    for (const e of this.entries) {
      if (e.kind === 'folder' || e.kind === 'file') continue;
      const name = e.kind === 'note' ? noteName(e.rel) : e.rel.split('/').pop()!;
      // The shortest text that still finds this file.
      const insert = resolveLink(name, this.cur?.rel ?? '', files) === e.rel ? name : e.kind === 'note' ? e.rel.replace(/\.(md|markdown)$/i, '') : e.rel;
      out.push({ insert, label: name, detail: e.rel.includes('/') ? e.rel.slice(0, e.rel.lastIndexOf('/')) : '' });
    }
    return out;
  }

  private async imageUrl(target: string): Promise<string | null> {
    if (isPdfTarget(target)) return this.pdfUrl(target);
    const rel = this.resolve(target);
    // A drawing with changes shows as it is now, not as the file has it.
    const open = rel ? this.drawings.get(rel) : null;
    if (open?.dirty) {
      const old = this.urls.get(rel!);
      if (old) URL.revokeObjectURL(old);
      const url = URL.createObjectURL(new Blob([toSvg(open.data)], { type: 'image/svg+xml' }));
      this.urls.set(rel!, url);
      return url;
    }
    const e = rel ? this.entry(rel) : null;
    if (!e || e.kind !== 'image') return null;
    const key = e.path + '|' + e.mtime;
    const have = this.urls.get(key);
    if (have) return have;
    const bytes = await vapi().readBytes(e.path);
    if (!bytes) return null;
    const ext = e.name.split('.').pop()!.toLowerCase();
    const type = ext === 'svg' ? 'image/svg+xml' : ext === 'jpg' ? 'image/jpeg' : 'image/' + ext;
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
    this.urls.set(key, url);
    return url;
  }

  /** A page of a PDF in the notes folder, or a part of it, as a picture. */
  private async pdfUrl(target: string): Promise<string | null> {
    const { file, sub } = splitPdfTarget(target), rel = this.resolve(file), e = rel ? this.entry(rel) : null;
    if (!e || e.kind !== 'pdf') return null;
    const key = `${e.path}|${e.mtime}`, have = this.urls.get(key + '|' + sub);
    if (have) return have;
    const blob = await pdfPicture(key, () => vapi().readBytes(e.path), sub);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    this.urls.set(key + '|' + sub, url);
    return url;
  }

  private async pasteImage(file: File): Promise<string | null> {
    if (!this.cur || !this.vault) return null;
    const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    const d = new Date();
    const stem = `Pasted image ${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const r = await vapi().saveAttachment(this.join(this.pictureDir()), stem, ext, new Uint8Array(await file.arrayBuffer()));
    if (!r.ok) {
      toast('Couldn’t save the picture: ' + r.error, 4000);
      return null;
    }
    await this.refresh();
    const name = r.value.split(/[\\/]/).pop()!;
    return `![[${name}]]`;
  }

  /**
   * A link to a PDF, or a place in it (`page=3`, `page=3&selection=…`): `[[…]]` for one in the notes folder, a file
   * address for others. `plain` leaves out the label where the link says enough by itself.
   */
  pdfLink(p: { path: string; name: string }, sub: string, label = '', plain = false): string {
    const root = this.vault!.path, hash = sub ? '#' + sub : '', name = p.name.replace(/\.pdf$/i, '');
    if (p.path.toLowerCase().startsWith(root.toLowerCase() + (root.includes('\\') ? '\\' : '/'))) {
      const rel = p.path.slice(root.length + 1).replace(/\\/g, '/'), file = rel.split('/').pop()!;
      return `[[${this.resolve(file) === rel ? file : rel}${hash}${plain ? '' : '|' + (label || name)}]]`;
    }
    const url = 'file:///' + p.path.replace(/\\/g, '/').replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/').replace(/^([a-z])%3A/i, '$1:');
    // Round brackets would end the address of the link.
    return `[${(label || (sub ? `${name}, ${placeName(sub)}` : name)).replace(/[[\]]/g, '')}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29')}${hash})`;
  }

  /** The open note, for the PDF that quotes go from. */
  get openPath() { return this.cur?.path ?? ''; }

  has(path: string) { return this.entries.some(e => e.path === path && e.kind === 'note'); }

  /** Puts a block after the paragraph the cursor is in, with an empty line around it, and the cursor after it. */
  insertBlock(text: string) {
    if (!this.cur) return;
    if (this.mode === 'read') this.toggleMode();
    const doc = this.editor.state.doc, at = this.editor.state.selection.main.head;
    // A note that was just opened has its cursor at the top: go on at the end.
    const pos = at === 0 ? doc.length : doc.lineAt(at).to, before = doc.sliceString(Math.max(0, pos - 2), pos);
    const lead = !doc.sliceString(0, pos).trim() ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    // An empty line below it: words typed right under a quote would be part of the quote.
    const insert = lead + text + '\n\n';
    this.editor.dispatch({ changes: { from: pos, insert }, selection: { anchor: pos + insert.length }, effects: EditorView.scrollIntoView(pos + insert.length, { y: 'end', yMargin: 60 }) });
  }

  /** Inserts a link to the page of the PDF being read (Ctrl+Shift+L). */
  linkPdfPage() {
    const p = this.host.activePdf();
    if (!this.cur) return void toast('Open a note first');
    if (!p) return void toast('Open a PDF first: the link goes to the page you are reading');
    const text = this.pdfLink(p, `page=${p.page}`, '', true);
    if (this.mode === 'read') this.toggleMode();
    this.editor.dispatch(this.editor.state.replaceSelection(text));
    this.editor.focus();
  }

  // ================================================================== create, rename, move, delete

  private join(dir: string) {
    return dir ? this.vault!.path + sep(this.vault!.path) + dir.replace(/\//g, sep(this.vault!.path)) : this.vault!.path;
  }
  private dirOf(rel: string) {
    return rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  }

  /** The folder for a new note: as set in Obsidian, else the folder you are in. */
  private newNoteDir(): string {
    const w = this.conf?.newNote;
    if (w === 'root') return '';
    if (w === 'current') return this.cur ? this.dirOf(this.cur.rel) : '';
    if (w && this.entries.some(e => e.kind === 'folder' && e.rel.toLowerCase() === w.dir.toLowerCase())) return w.dir;
    return this.selectedDir;
  }

  /** The folder for a pasted picture: as set in Obsidian, else beside the note. */
  private pictureDir(): string {
    const here = this.dirOf(this.cur!.rel), a = this.conf?.attachments;
    if (!a || a === './') return here;
    if (a === '/') return '';
    return a.startsWith('./') ? (here ? here + '/' : '') + a.slice(2) : a;
  }

  /** Makes a note with this name (or a number after it) and opens it. */
  private async createAndOpen(name: string): Promise<boolean> {
    const r = await vapi().createNote(this.join(this.conf?.newNote ? this.newNoteDir() : ''), name.replace(/[\\/:*?"<>|#^[\]]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Notes', '');
    if (!r.ok) {
      toast('Couldn’t create the note: ' + r.error, 4000);
      return false;
    }
    await this.refresh();
    return this.openNote(r.value);
  }

  async newNote(dir = this.newNoteDir()) {
    if (!this.vault) return;
    const r = await vapi().createNote(this.join(dir), 'Untitled', '');
    if (!r.ok) return void toast('Couldn’t create the note: ' + r.error, 4000);
    await this.refresh();
    // In a tab of its own: the note you were reading stays.
    await this.openNote(r.value, { newTab: true });
    if (this.mode === 'read') this.toggleMode();
    // Like Obsidian: the name is selected, so typing names the note.
    this.ui.title.focus();
    this.ui.title.select();
  }

  async newFolder(dir = this.selectedDir) {
    if (!this.vault) return;
    const name = await promptDialog('New folder', 'Folder name', 'New folder', 'Create');
    if (name === null) return;
    const r = await vapi().createFolder(this.join(dir), name);
    if (!r.ok) return void toast('Couldn’t create the folder: ' + r.error, 4000);
    const rel = (dir ? dir + '/' : '') + r.value.split(/[\\/]/).pop();
    this.expanded.add(rel);
    if (dir) this.expanded.add(dir);
    this.selectedDir = rel;
    this.saveExpanded();
    await this.refresh();
  }

  /** Today's note: in the folder, with the name and template set for daily notes in Obsidian; else 2026-12-22. */
  async dailyNote() {
    if (!this.vault) return;
    const set = this.conf?.daily, parts = formatDate(new Date(), set?.format || 'YYYY-MM-DD').split('/').map(p => p.trim()).filter(Boolean);
    const name = parts.pop() ?? 'Today', dir = [set?.folder, ...parts].filter(Boolean).join('/');
    const have = this.entry((dir ? dir + '/' : '') + name + '.md')?.rel ?? (dir ? null : this.resolve(name));
    if (have) return void (await this.openNote(this.entry(have)!.path));
    // Without one set, a template called Daily is used.
    const own = set?.template ? this.resolve(set.template) : null;
    const daily = own ? this.entry(own) : this.entries.find(e => e.kind === 'note' && this.isTemplate(e.rel) && /^(daily|daily note|day)$/i.test(noteName(e.rel)));
    const text = daily ? fillTemplate(lf((await vapi().read(daily.path)).text), name) : '';
    const r = await vapi().createNote(this.join(dir), name, text);
    if (!r.ok) return void toast('Couldn’t create today’s note: ' + r.error, 4000);
    await this.refresh();
    await this.openNote(r.value);
  }

  /** Notes in a folder called Templates, or in the one set in Obsidian. */
  private isTemplate(rel: string): boolean {
    const dir = this.conf?.templates.toLowerCase();
    return isTemplate(rel) || (!!dir && rel.toLowerCase().startsWith(dir + '/'));
  }

  private renaming: Promise<void> = Promise.resolve();
  /** A name still being typed belongs to the note on screen: it is used before another one comes. */
  private async settleName() {
    if (document.activeElement === this.ui.title) this.ui.title.blur();
    await this.renaming;
  }

  private async renameCurrent(name: string) {
    const c = this.cur;
    if (!c) return;
    const clean = name.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!clean || clean === noteName(c.rel)) {
      this.ui.title.value = noteName(c.rel);
      return;
    }
    const dir = this.dirOf(c.rel);
    await this.move(c.rel, (dir ? dir + '/' : '') + clean + '.md');
  }

  /** Renames or moves a note, file or folder, and updates links to it in every note. */
  private async move(oldRel: string, newRel: string) {
    if (!this.vault || oldRel === newRel) return;
    const e = this.entry(oldRel);
    if (!e) return;
    const filesBefore = this.files();
    // Every file that moves (a folder takes its contents along).
    const moved = e.kind === 'folder'
      ? this.entries.filter(x => x.kind !== 'folder' && x.rel.startsWith(oldRel + '/')).map(x => [x.rel, newRel + x.rel.slice(oldRel.length)] as const)
      : [[oldRel, newRel] as const];
    const r = await vapi().move(e.path, this.join(newRel));
    if (!r.ok) {
      toast(r.error, 4000);
      if (this.cur && this.cur.rel === oldRel) this.ui.title.value = noteName(oldRel);
      return;
    }
    // Keep links working, like Obsidian's "Automatically update internal links".
    let changed = 0;
    const movedMap = new Map(moved);
    const fix = (text: string, rel: string) => {
      for (const [a, b] of moved) {
        // Links are resolved from the note's old place, against the files before the move.
        const next = relink(text, rel, a, b, filesBefore);
        if (next !== null) text = next;
      }
      return text;
    };
    for (const n of this.index.values()) {
      const fromNow = movedMap.get(n.rel) ?? n.rel;
      const open = this.openNoteAt(n.rel);
      // An open note: its file gets the new links, and so does its unsaved text, which stays unsaved.
      const disk = open ? open.saved : n.text;
      const text = fix(disk, n.rel);
      if (open) open.text = fix(open.text, n.rel);
      if (text !== disk) {
        const w = await vapi().write(this.join(fromNow), open?.crlf ? text.replace(/\n/g, '\r\n') : text);
        if (w.ok) changed++;
        if (open) open.saved = text;
      }
    }
    for (const t of this.tabs) {
      t.path = this.repath(t.path, moved);
      const now = t.note && movedMap.get(t.note.rel);
      if (now) Object.assign(t.note!, { rel: now, path: this.join(now) });
      for (const d of [...t.drawings.values()]) {
        const to = movedMap.get(d.rel) ?? (e.kind === 'folder' && d.rel.startsWith(oldRel + '/') ? newRel + d.rel.slice(oldRel.length) : null);
        if (!to) continue;
        t.drawings.delete(d.rel);
        d.rel = to;
        t.drawings.set(to, d);
      }
    }
    if (this.tab?.path) localStorage.setItem('ink.notes.last.' + this.vault.path, this.tab.path);
    this.closed = this.closed.map(p => this.repath(p, moved));
    if (Object.keys(this.looks).length) await this.saveLooks(moveLooks(this.looks, oldRel, newRel));
    this.back = this.back.map(p => this.repath(p, moved));
    this.fwd = this.fwd.map(p => this.repath(p, moved));
    if (e.kind === 'folder') {
      this.expanded = new Set([...this.expanded].map(x => (x === oldRel || x.startsWith(oldRel + '/') ? newRel + x.slice(oldRel.length) : x)));
      this.saveExpanded();
    }
    await this.refresh();
    if (this.cur) {
      this.setEditorTextKeep(this.cur.text);
      this.ui.title.value = noteName(this.cur.rel);
      this.updateCrumbs();
      this.renderReading();
    }
    this.updateDirty();
    if (changed) toast(`Updated links in ${changed === 1 ? '1 note' : changed + ' notes'}`);
  }

  /** The note with this path in the folder, when it is open in a tab. */
  private openNoteAt(rel: string): Current | null {
    return this.tabs.find(t => t.note?.rel === rel)?.note ?? null;
  }

  private repath(p: string, moved: readonly (readonly [string, string])[]) {
    for (const [a, b] of moved) if (p === this.join(a)) return this.join(b);
    return p;
  }

  /** Replaces the editor's text only if it differs (keeps the cursor otherwise). */
  private setEditorTextKeep(text: string) {
    if (this.editor.state.doc.toString() === text) return;
    const head = Math.min(this.editor.state.selection.main.head, text.length);
    this.loading = true;
    this.editor.dispatch({ changes: { from: 0, to: this.editor.state.doc.length, insert: text }, selection: EditorSelection.cursor(head) });
    this.loading = false;
  }

  private async moveInto(fromRel: string, dir: string) {
    const e = this.entry(fromRel);
    if (!e) return;
    const name = fromRel.split('/').pop()!;
    const to = (dir ? dir + '/' : '') + name;
    if (to === fromRel || (e.kind === 'folder' && (dir === fromRel || dir.startsWith(fromRel + '/')))) return;
    if (dir) this.expanded.add(dir);
    await this.move(fromRel, to);
  }

  private async renameEntry(e: VaultEntry) {
    const isNote = e.kind === 'note';
    const cur = isNote ? noteName(e.rel) : e.name;
    const name = await promptDialog(e.kind === 'folder' ? 'Rename folder' : isNote ? 'Rename note' : 'Rename file', 'Name', cur, 'Rename');
    if (name === null || !name.trim() || name.trim() === cur) return;
    const dir = this.dirOf(e.rel);
    await this.move(e.rel, (dir ? dir + '/' : '') + name.trim().replace(/[\\/:*?"<>|]/g, ' ') + (isNote ? '.md' : ''));
  }

  // ================================================================== export as PDF

  /** Saves the note, as it is on screen now, as a PDF. The note itself doesn't change. */
  async exportPdf() {
    const c = this.cur;
    if (!c || !this.vault) return;
    const name = noteName(c.rel);
    const target = await window.ink.saveAsDialog(this.join((this.dirOf(c.rel) ? this.dirOf(c.rel) + '/' : '') + name + '.pdf'), 'Export note as PDF');
    if (!target) return;
    const file = /\.pdf$/i.test(target) ? target : target + '.pdf';
    if (this.host.pdfOpen(file)) return void toast('That PDF is open in a tab. Close it first, or pick another name.', 5000);
    this.status('Exporting…');
    const picture = async (t: string): Promise<string | null> => {
      const url = await this.imageUrl(t);
      if (!url) return null;
      const blob = await (await fetch(url)).blob();
      return new Promise(res => { const f = new FileReader(); f.onload = () => res(f.result as string); f.onerror = () => res(null); f.readAsDataURL(blob); });
    };
    const r = await vapi().toPdf(await exportPage(c.text, name, picture, (target, sub) => {
      const rel = this.resolve(target), n = rel ? this.index.get(rel) : null;
      return n ? partOf(n.text, sub.startsWith('^') ? '' : sub, n.headings) : null;
    }), file);
    this.status('');
    this.updateDirty();
    if (!r.ok) return void toast('Couldn’t export the note: ' + r.error, 5000);
    toast(`Saved ${file.split(/[\\/]/).pop()}`, 6000, { label: 'Open', run: () => this.host.openPdf(file) });
    await this.refresh();
  }

  // ================================================================== merge and split

  /** Joins this note onto the end of another one; this one then goes to the Recycle Bin. */
  async mergeFlow() {
    const c = this.cur;
    if (!c || !(await this.askSave([this.tab!]))) return;
    await this.quickSwitcher(true, {
      title: `Merge “${noteName(c.rel)}” into…`,
      hint: 'Which note should it be added to?',
      except: c.rel,
      run: async e => this.mergeInto(c.rel, e.rel),
    });
  }

  private async mergeInto(srcRel: string, dstRel: string): Promise<boolean> {
    const src = this.entry(srcRel), dst = this.entry(dstRel);
    if (!src || !dst) return false;
    const a = noteName(srcRel), b = noteName(dstRel);
    if (this.tabs.some(t => t.note?.rel === dstRel && this.dirty(t))) {
      toast(`“${b}” is open with changes that aren’t saved. Save it first, then merge.`, 6000);
      return false;
    }
    if (!(await confirmDialog('Merge notes?', `The text of “${a}” goes to the end of “${b}”. “${a}” then moves to the Recycle Bin, and links to it will open “${b}”.`, 'Merge', false))) return false;
    try {
      const files = this.files();
      const [srcText, dstRaw] = [lf((await vapi().read(src.path)).text), (await vapi().read(dst.path)).text];
      const text = mergeText(lf(dstRaw), rebase(srcText, srcRel, dstRel, files), a);
      const point = (t: string, rel: string) => relink(t, rel, srcRel, dstRel, files) ?? t;
      const put = async (path: string, t: string, crlf: boolean) => {
        const w = await vapi().write(path, crlf ? t.replace(/\n/g, '\r\n') : t);
        if (!w.ok) throw new Error(w.error);
      };
      // The joined note is written first: if anything fails after that, nothing is lost.
      await put(dst.path, point(text, dstRel), dstRaw.includes('\r\n'));
      let changed = 0;
      for (const n of this.index.values()) {
        if (n.rel === srcRel || n.rel === dstRel) continue;
        const open = this.openNoteAt(n.rel), next = relink(open?.saved ?? n.text, n.rel, srcRel, dstRel, files);
        if (open) open.text = point(open.text, n.rel);
        if (next === null) continue;
        await put(n.path, next, open?.crlf ?? false);
        if (open) open.saved = next;
        changed++;
      }
      const t = await vapi().trash(src.path);
      if (t.ok) await this.saveLooks(dropLooks(this.looks, srcRel));
      for (const t of this.tabs.filter(t => t.path === src.path)) this.dropTab(t);
      await this.refresh();
      await this.openNote(dst.path, { record: false });
      this.goToLine(Math.max(0, this.index.get(dstRel)?.headings.findLast(x => x.text === a)?.line ?? 0));
      toast(t.ok ? `“${a}” is now part of “${b}”${changed ? `, and links in ${changed === 1 ? '1 note' : changed + ' notes'} were updated` : ''}` : `The notes are joined, but “${a}” couldn’t be moved to the Recycle Bin: ${t.error}`, 5000);
      return true;
    } catch (err: any) {
      toast('Couldn’t merge the notes: ' + (err?.message ?? err), 5000);
      await this.refresh();
      return false;
    }
  }

  /** What "Move to a new note" would move: the selection, or the section the cursor is in. */
  private movable(): { from: number; to: number; section: boolean } | null {
    if (!this.cur || this.mode !== 'edit') return null;
    const { state } = this.editor, r = state.selection.main;
    if (!r.empty && state.sliceDoc(r.from, r.to).trim()) return { from: r.from, to: r.to, section: false };
    const s = sectionAt(this.cur.text, r.head);
    return s && { ...s, section: true };
  }

  /** Moves the selection (or the section at the cursor) into a new note and leaves a link to it. */
  async splitFlow() {
    const c = this.cur, part = this.movable();
    if (!c || !part) return void toast('Select the text to move first, or put the cursor under a heading');
    const text = c.text.slice(part.from, part.to);
    const name = await promptDialog('Move to a new note', part.section ? 'Name of the new note for this section' : 'Name of the new note', nameFor(text) || 'New note', 'Move');
    if (name === null || this.cur !== c) return;
    // Drawings in the moved part must be files before the new note shows them.
    if (!(await this.saveDrawings())) return;
    const dir = this.dirOf(c.rel);
    const r = await vapi().createNote(this.join(dir), name, movedText(text, name));
    if (!r.ok) return void toast('Couldn’t create the note: ' + r.error, 4000);
    await this.refresh();
    const made = r.value.split(/[\\/]/).pop()!, rel = (dir ? dir + '/' : '') + made;
    const short = noteName(made), link = `[[${this.resolve(short) === rel ? short : rel.replace(/\.md$/i, '')}]]`;
    const endsLine = text.endsWith('\n');
    this.editor.dispatch({ changes: { from: part.from, to: part.to, insert: link + (endsLine ? (part.to < c.text.length ? '\n\n' : '\n') : '') }, selection: EditorSelection.cursor(part.from + link.length), userEvent: 'input' });
    toast(`Moved to “${short}”. Save this note to keep the change here too.`, 6000, { label: 'Open it', run: () => void this.openNote(r.value) });
  }

  private async trashEntry(e: VaultEntry) {
    const what = e.kind === 'folder' ? `the folder “${e.name}” and everything in it` : `“${e.kind === 'note' ? noteName(e.rel) : e.name}”`;
    const inside = this.tabs.filter(t => t.path === e.path || (e.kind === 'folder' && t.path.startsWith(e.path + sep(e.path)))), edited = inside.filter(t => this.dirty(t)).map(t => `“${noteName(t.note!.rel)}”`);
    const extra = edited.length ? ` Your unsaved changes to ${edited.join(' and ')} will be lost.` : '';
    if (!(await confirmDialog('Delete?', `Move ${what} to the Recycle Bin? You can restore it from there.${extra}`, 'Delete'))) return;
    const r = await vapi().trash(e.path);
    if (!r.ok) return void toast('Couldn’t delete: ' + r.error, 4000);
    await this.saveLooks(dropLooks(this.looks, e.rel));
    await this.refresh();
    for (const t of inside) await this.closeTab(t, true);
    this.updateDirty();
  }

  // ================================================================== file tree

  private saveExpanded() {
    if (this.vault) localStorage.setItem('ink.notes.expanded.' + this.vault.path, JSON.stringify([...this.expanded]));
  }

  renderTree() {
    const tree = this.ui.tree;
    const scroll = tree.scrollTop;
    clear(tree);
    if (!this.vault) return;
    // Folders first, then notes and files, each by name.
    const kids = new Map<string, VaultEntry[]>();
    for (const e of this.entries) {
      const d = this.dirOf(e.rel);
      if (!kids.has(d)) kids.set(d, []);
      kids.get(d)!.push(e);
    }
    const order = (a: VaultEntry, b: VaultEntry) =>
      Number(b.kind === 'folder') - Number(a.kind === 'folder') || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    const add = (dir: string, depth: number) => {
      for (const e of (kids.get(dir) ?? []).sort(order)) {
        const open = this.expanded.has(e.rel);
        const label = e.kind === 'note' ? noteName(e.rel) : e.name, look = this.looks[e.rel];
        const row = h('div', {
          class: 'nv-row ' + e.kind + (this.tab?.path === e.path ? ' active' : '') + (this.tabs.some(t => t.path === e.path && this.dirty(t)) ? ' dirty' : '') + (e.kind === 'folder' && this.selectedDir === e.rel ? ' selected' : ''),
          role: 'treeitem', tabindex: '0', draggable: 'true', title: e.rel,
          style: { '--depth': depth },
          'aria-expanded': e.kind === 'folder' ? String(open) : undefined,
          'data-rel': e.rel,
        },
          e.kind === 'folder' ? h('span', { class: 'nv-caret' + (open ? ' open' : '') }, icon('next', 13)) : h('span', { class: 'nv-caret' }),
          look ? h('span', { class: 'nv-look', style: { '--look': look.color ?? 'var(--text-2)' } }, icon(look.icon ?? (e.kind === 'folder' ? 'folder' : 'file'), 15)) : null,
          e.kind === 'pdf' && !look ? h('span', { class: 'nv-ext' }, 'PDF') : null,
          e.kind === 'image' && !look ? icon('image', 14) : null,
          h('span', { class: 'nv-label' }, label),
        );
        // As in a browser: Ctrl+click or the middle button opens it in a new tab.
        row.addEventListener('auxclick', ev => { if (ev.button === 1 && e.kind !== 'folder') { ev.preventDefault(); void this.openNote(e.path, { newTab: true }); } });
        row.addEventListener('mousedown', ev => { if (ev.button === 1) ev.preventDefault(); });
        row.addEventListener('click', ev => {
          if (e.kind === 'folder') {
            if (open) this.expanded.delete(e.rel);
            else this.expanded.add(e.rel);
            this.selectedDir = e.rel;
            this.saveExpanded();
            this.renderTree();
          } else void this.openNote(e.path, { newTab: ev.ctrlKey });
        });
        row.addEventListener('keydown', ev => { if (ev.key === 'Enter') row.click(); if (ev.key === 'F2') void this.renameEntry(e); if (ev.key === 'Delete') void this.trashEntry(e); });
        row.addEventListener('contextmenu', ev => {
          ev.preventDefault();
          this.entryMenu(e, { x: ev.clientX, y: ev.clientY });
        });
        row.addEventListener('dragstart', ev => { ev.dataTransfer?.setData('text/x-ink-note', e.rel); ev.dataTransfer!.effectAllowed = 'move'; });
        if (e.kind === 'folder') {
          row.addEventListener('dragover', ev => { ev.preventDefault(); row.classList.add('drop'); });
          row.addEventListener('dragleave', () => row.classList.remove('drop'));
          row.addEventListener('drop', ev => {
            ev.preventDefault();
            row.classList.remove('drop');
            const from = ev.dataTransfer?.getData('text/x-ink-note');
            if (from) void this.moveInto(from, e.rel);
          });
        }
        tree.append(row);
        if (e.kind === 'folder' && open) add(e.rel, depth + 1);
      }
    };
    add('', 0);
    if (!this.entries.length) tree.append(h('p', { class: 'nv-none' }, 'No notes yet. Make one with New note.'));
    tree.scrollTop = scroll;
  }

  private entryMenu(e: VaultEntry, at: { x: number; y: number }) {
    const items: MenuItem[] = [];
    if (e.kind === 'folder') {
      items.push(
        { label: 'New note here', icon: 'newNote', action: () => void this.newNote(e.rel) },
        { label: 'New folder here', icon: 'folderPlus', action: () => void this.newFolder(e.rel) },
        { separator: true },
      );
    } else if (e.kind === 'pdf') {
      items.push({ label: 'Open in Ink PDF', icon: 'file', action: () => this.host.openPdf(e.path) }, { separator: true });
    } else items.push({ label: 'Open in a new tab', icon: 'newWindow', hint: 'Ctrl+click', action: () => void this.openNote(e.path, { newTab: true }) }, { separator: true });
    items.push(
      { label: 'Rename…', icon: 'text', hint: 'F2', action: () => void this.renameEntry(e) },
      { label: 'Icon and colour…', icon: 'palette', action: () => this.pickLook(e, at) },
      { label: 'Show in folder', icon: 'folderOpen', action: () => void vapi().show(e.path) },
      { separator: true },
      { label: 'Delete', icon: 'trash', danger: true, hint: 'Del', action: () => void this.trashEntry(e) },
    );
    showMenu(at, items);
  }

  /** Icon and colour of a folder or note, shown in the list at once. */
  private pickLook(e: VaultEntry, at: { x: number; y: number }) {
    lookPicker(at, e.kind === 'note' ? noteName(e.rel) : e.name, this.looks[e.rel] ?? {}, e.kind === 'folder' ? 'folder' : 'file', l => {
      const next = { ...this.looks };
      if (l.icon || l.color) next[e.rel] = l;
      else delete next[e.rel];
      void this.saveLooks(next);
      this.renderTree();
    });
  }

  private looksSaving: Promise<unknown> = Promise.resolve();
  /** Keeps the icons and colours. Writes go one after another; nothing is written when nothing changed. */
  private saveLooks(next: Looks): Promise<unknown> {
    const same = JSON.stringify(next) === JSON.stringify(this.looks);
    this.looks = next;
    if (same || !this.vault) return this.looksSaving;
    const root = this.vault.path;
    return (this.looksSaving = this.looksSaving.then(async () => {
      const r = await vapi().writeLooks(root, next);
      if (!r.ok) toast('Couldn’t keep the icon: ' + r.error, 4000);
    }));
  }

  /** The notes folders there are, Obsidian's vaults among them, and what can be done with this one. */
  private async vaultMenu(anchor: HTMLElement) {
    const all = await vapi().recent(), here = this.vault?.path.toLowerCase();
    showMenu(anchor, [
      ...all.slice(0, 10).map((v): MenuItem => ({ label: v.name, checked: v.path.toLowerCase() === here ? true : undefined, icon: v.path.toLowerCase() === here ? undefined : 'notebook', hint: v.obsidian ? 'Obsidian' : undefined, action: () => void this.switchVault(v.path) })),
      { separator: true },
      { label: 'Open another notes folder…', icon: 'folderOpen', action: () => void this.pickVault() },
      { label: 'Show in folder', icon: 'folder', disabled: !this.vault, action: () => this.vault && void vapi().show(this.vault.path) },
      { label: 'Graph of notes', icon: 'graphView', disabled: !this.vault, action: () => this.graph() },
      { label: 'Find unused pictures…', icon: 'image', disabled: !this.vault, action: () => void this.unusedPictures() },
      { label: 'Reload notes', icon: 'redo', action: () => void this.refresh() },
      { separator: true },
      { label: 'Back to PDFs', icon: 'file', action: () => this.host.leave() },
    ]);
  }

  private async switchVault(path: string) {
    if (path.toLowerCase() === this.vault?.path.toLowerCase() || !(await this.confirmLeave())) return;
    const v = await vapi().openRecent(path);
    if (v) await this.open(v);
    else toast('That notes folder isn’t there any more');
  }

  async pickVault() {
    if (!(await this.confirmLeave())) return;
    const v = await vapi().pick();
    if (v) await this.open(v);
  }

  private noteMenu(anchor: HTMLElement) {
    showMenu(anchor, this.noteItems());
  }

  private noteItems(): MenuItem[] {
    const c = this.cur;
    const e = c ? this.entry(c.rel) : null;
    return [
      { label: 'Save', icon: 'save', hint: 'Ctrl+S', disabled: !c, action: () => void this.save() },
      { separator: true },
      { label: 'New note', icon: 'newNote', hint: 'Ctrl+N', action: () => void this.newNote() },
      { label: 'Find a note…', icon: 'search', hint: 'Ctrl+O', action: () => void this.quickSwitcher() },
      { label: 'Link to the PDF page you are reading', icon: 'link', hint: 'Ctrl+Shift+L', disabled: !c, action: () => this.linkPdfPage() },
      ...(this.embedded ? [] : [{ label: 'Show beside the PDF', icon: 'split', disabled: !c || !this.host.activePdf(), action: () => this.host.besidePdf() }]),
      { separator: true },
      { label: this.mode === 'read' ? 'Edit' : 'Reading view', icon: this.mode === 'read' ? 'edit' : 'reading', hint: 'Ctrl+E', disabled: !c, action: () => this.toggleMode() },
      { label: 'Rename…', icon: 'text', disabled: !e, action: () => e && void this.renameEntry(e) },
      { label: 'Export as PDF…', icon: 'toPdf', disabled: !c, action: () => void this.exportPdf() },
      { label: 'Merge into another note…', icon: 'merge', disabled: !c, action: () => void this.mergeFlow() },
      { label: this.movable()?.section ? 'Move this section to a new note…' : 'Move selection to a new note…', icon: 'moveOut', disabled: !this.movable(), action: () => void this.splitFlow() },
      { label: 'Show in folder', icon: 'folderOpen', disabled: !c, action: () => c && void vapi().show(c.path) },
      { separator: true },
      { label: 'Delete note', icon: 'trash', danger: true, disabled: !e, action: () => e && void this.trashEntry(e) },
    ];
  }

  /** What can be done here, for the command search. */
  commands(): Command[] {
    const v = this.editor, go = (label: string, icon: string, run: () => void, hint = '', words = ''): Command => ({ label, path: 'Notes', icon, hint, words, run });
    return [
      ...commandsIn(this.noteItems(), 'Notes'),
      go('Today’s note', 'calendar', () => void this.dailyNote(), '', 'daily journal'),
      ...(this.embedded ? [] : [
        go('New folder', 'folderPlus', () => void this.newFolder()), go('Search all notes', 'search', () => this.showLeft('search'), 'Ctrl+Shift+F'), go('Tags', 'tags', () => this.showLeft('tags')),
        go('Graph of notes', 'graphView', () => this.graph(), '', 'map network links'), go('Find unused pictures', 'image', () => void this.unusedPictures(), '', 'clean orphan attachments'),
        go('Open another notes folder', 'folderOpen', () => void this.pickVault(), '', 'vault switch obsidian'),
        go('New tab', 'plus', () => this.emptyTab(), 'Ctrl+T'), ...(this.tab ? [go('Close this tab', 'close', () => void this.closeTab(this.tab), 'Ctrl+W')] : []),
        ...(this.closed.length ? [go('Open the last closed note again', 'undo', () => void this.reopenTab(), 'Ctrl+Shift+T', 'reopen tab')] : []),
      ]),
      ...(this.cur && this.mode === 'edit' ? [
        go('Bold', 'fmtBold', () => wrap(v, '**'), 'Ctrl+B'), go('Italic', 'fmtItalic', () => wrap(v, '*'), 'Ctrl+I'), go('Underline', 'underline', () => wrap(v, '<u>', '</u>'), 'Ctrl+U'), go('Highlight', 'highlighter', () => wrap(v, '=='), 'Ctrl+Shift+H'),
        go('Heading 1', 'fmtHeading', () => setHeading(v, 1)), go('Heading 2', 'fmtHeading', () => setHeading(v, 2)), go('Heading 3', 'fmtHeading', () => setHeading(v, 3)),
        go('Checklist', 'fmtTasks', () => setLinePrefix(v, 'task'), '', 'todo task'), go('Table', 'table', () => insertTable(v, 3, 3), '', 'insert'),
        go('Equation', 'equation', () => this.slash('equation'), '', 'math latex'), go('Picture', 'fmtImage', () => this.slash('picture'), '', 'image insert'), go('Drawing', 'brush', () => this.slash('drawing'), 'Ctrl+Shift+D', 'handwriting pen'),
        go('Template', 'copy', () => this.slash('template'), '', 'insert'), go('Footnote', 'text', () => addFootnote(v)), go('Clear formatting', 'fmtClear', () => clearFormatting(v)),
      ] : []),
    ];
  }

  /** Picked in the / menu. */
  private slash(what: SlashAction) {
    if (what === 'picture') void this.insertPicture();
    else if (what === 'equation') void this.insertEquation();
    else if (what === 'drawing') this.addDrawing();
    else if (what === 'noteLink') this.linkSelection();
    else if (what === 'pdfPage') this.linkPdfPage();
    else void this.insertTemplate();
  }

  /** Puts a template into the note: any note in a folder called Templates, with its title, date and time filled in. */
  private async insertTemplate() {
    const all = this.entries.filter(e => e.kind === 'note' && this.isTemplate(e.rel)), cur = this.cur;
    if (!cur) return;
    if (!all.length) {
      return void toast('No templates yet. Notes in a folder called “Templates” can be put into other notes.', 8000, { label: 'Make one', run: () => void this.makeTemplate() });
    }
    const use = async (e: VaultEntry) => {
      const text = lf((await vapi().read(e.path)).text);
      if (this.cur !== cur) return false;
      put(this.editor, fillTemplate(text, noteName(cur.rel)));
      this.editor.focus();
      return true;
    };
    if (all.length === 1) return void (await use(all[0]));
    await this.quickSwitcher(true, { title: 'Put in which template?', hint: 'Find a template…', except: cur.rel, only: e => this.isTemplate(e.rel), run: use });
  }

  private async makeTemplate() {
    const folder = await vapi().createFolder(this.join(''), 'Templates');
    if (!folder.ok && !this.entries.some(e => e.kind === 'folder' && /^templates$/i.test(e.rel))) return void toast('Couldn’t make the folder: ' + folder.error, 4000);
    const r = await vapi().createNote(this.join('Templates'), 'Meeting', '# {{title}}\n\nDate: {{date}} at {{time}}\n\n## Who was there\n- \n\n## What we decided\n- \n\n## To do\n- [ ] \n');
    if (!r.ok) return void toast('Couldn’t create the template: ' + r.error, 4000);
    await this.refresh();
    await this.openNote(r.value);
    toast('Change this template as you like, and save it. Then use it in any note: type / and pick Template.', 9000);
  }

  // ================================================================== search and tags

  private showLeft(tab: 'files' | 'search' | 'tags') {
    this.leftTab = tab;
    for (const [k, b] of Object.entries(this.ui.tabs)) b.classList.toggle('on', k === tab);
    for (const [k, p] of Object.entries(this.ui.panels)) p.hidden = k !== tab;
    if (tab === 'search') {
      this.ui.searchBox.focus();
      this.ui.searchBox.select();
      this.runSearch();
    }
  }

  searchFor(q: string) {
    this.ui.searchBox.value = q;
    this.showLeft('search');
  }

  private runSearch() {
    const res = this.ui.results;
    clear(res);
    const q = this.ui.searchBox.value.trim();
    if (!q) return;
    const hits = search(q, [...this.index.values()]);
    res.append(h('div', { class: 'nv-count' }, hits.length === 1 ? '1 note' : `${hits.length} notes`));
    for (const hit of hits.slice(0, 200)) {
      const box = h('div', { class: 'nv-hit', tabindex: '0', role: 'button' }, h('div', { class: 'nv-hit-name' }, hit.note.name));
      box.addEventListener('click', () => void this.openNote(hit.note.path, { line: hit.lines[0]?.line }));
      for (const l of hit.lines.slice(0, 3)) {
        const line = h('div', { class: 'nv-hit-line' });
        let at = 0;
        // Show the part around the first match.
        let start = Math.max(0, (l.at[0]?.[0] ?? 0) - 40);
        // Start at a word, not in the middle of one.
        if (start > 0) start = Math.min(l.at[0][0], l.text.indexOf(' ', start) + 1 || start);
        if (start > 0) line.append('…');
        at = start;
        for (const [a, b] of l.at) {
          if (a < at) continue;
          line.append(l.text.slice(at, a), h('mark', {}, l.text.slice(a, b)));
          at = b;
        }
        line.append(l.text.slice(at, at + 120));
        line.addEventListener('click', ev => { ev.stopPropagation(); void this.openNote(hit.note.path, { line: l.line }); });
        box.append(line);
      }
      res.append(box);
    }
  }

  private renderTags() {
    const el = this.ui.tags;
    clear(el);
    const tags = tagCounts([...this.index.values()]);
    if (!tags.length) {
      el.append(h('p', { class: 'nv-none' }, 'No tags yet. Write #tag in a note.'));
      return;
    }
    for (const [t, n] of tags) {
      el.append(h('button', { type: 'button', class: 'nv-tagrow', onclick: () => this.searchFor('tag:#' + t) }, h('span', {}, '#' + t), h('span', { class: 'n' }, String(n))));
    }
  }

  // ================================================================== right panel

  private toggleRight() {
    this.rightOpen = !this.rightOpen;
    localStorage.setItem('ink.notes.right', this.rightOpen ? '1' : '0');
    this.ui.rightBtn.classList.toggle('on', this.rightOpen);
    this.el.classList.toggle('right-closed', !this.rightOpen);
    this.renderRight();
  }

  private renderRight() {
    const el = this.ui.right;
    clear(el);
    if (!this.rightOpen) return;
    const c = this.cur;
    const note = c ? this.index.get(c.rel) : null;
    if (!c || !note) {
      el.append(h('p', { class: 'nv-none' }, 'Open a note to see what links to it.'));
      return;
    }
    const files = this.files();
    const section = (title: string, count: number, body: Node[], open = true) => {
      const d = h('details', { class: 'nv-sec', open }, h('summary', {}, title, h('span', { class: 'n' }, String(count))), ...body);
      el.append(d);
    };
    const back = backlinks(c.rel, [...this.index.values()], files);
    section('Linked mentions', back.length, back.length ? back.map(b => this.mention(b.note, b.lines)) : [h('p', { class: 'nv-none' }, 'No notes link here yet.')]);
    const out = note.links.filter(l => l.target);
    const seen = new Set<string>();
    const outRows: Node[] = [];
    for (const l of out) {
      const rel = resolveLink(l.target, c.rel, files);
      const place = placeOf(l.sub), page = place.page || place.search ? placeName(l.sub) : '', key = (rel ?? l.target) + '#' + page;
      if (seen.has(key)) continue;
      seen.add(key);
      outRows.push(h('button', { type: 'button', class: 'nv-link' + (rel ? '' : ' missing'), onclick: () => void this.openLink(l.target, l.sub) },
        rel && /\.pdf$/i.test(rel) ? h('span', { class: 'nv-ext' }, 'PDF') : null,
        (rel ? (rel.endsWith('.md') ? noteName(rel) : rel.split('/').pop()) : l.target) + (page && ', ' + page)));
    }
    section('Outgoing links', outRows.length, outRows.length ? outRows : [h('p', { class: 'nv-none' }, 'This note links nowhere yet.')]);
    const unl = unlinkedMentions(note, [...this.index.values()]);
    section('Unlinked mentions', unl.length, unl.map(b => this.mention(b.note, b.lines)), false);
    if (note.headings.length) {
      section('Outline', note.headings.length, note.headings.map(hd => h('button', {
        type: 'button', class: 'nv-outline', style: { '--lvl': hd.level - 1 }, onclick: () => this.goToLine(hd.line),
      }, plainText(hd.text))));
    }
    if (note.tags.length) section('Tags', note.tags.length, [h('div', { class: 'nv-chips' }, ...note.tags.map(t => h('button', { type: 'button', class: 'md-tag', onclick: () => this.searchFor('tag:#' + t) }, '#' + t)))]);
  }

  private mention(n: NoteInfo, lines: string[]) {
    const box = h('div', { class: 'nv-hit', role: 'button', tabindex: '0' }, h('div', { class: 'nv-hit-name' }, n.name), ...lines.slice(0, 3).map(l => h('div', { class: 'nv-hit-line' }, l.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2'))));
    box.addEventListener('click', () => void this.openNote(n.path));
    return box;
  }

  // ================================================================== quick switcher

  /** Finds or creates a note by name. `notesOnly` leaves PDFs out. Resolves to whether a note was opened. */
  async quickSwitcher(notesOnly = this.embedded, pick?: { title: string; hint: string; except: string; only?: (e: VaultEntry) => boolean; run(e: VaultEntry): Promise<boolean> }, first?: { label: string; name: string }): Promise<boolean> {
    if (!this.vault) return false;
    const input = h('input', { type: 'text', class: 'field qs-in', placeholder: pick?.hint ?? 'Find or create a note…', spellcheck: false, autofocus: true });
    const list = h('div', { class: 'qs-list', role: 'listbox' });
    let sel = 0;
    let rows: { label: string; detail: string; run: () => Promise<boolean> }[] = [];
    let result: Promise<boolean> | null = null;
    const render = () => {
      const q = input.value.trim();
      const notes = this.entries.filter(e => e.kind === 'note' || (e.kind === 'pdf' && !notesOnly)).filter(e => e.rel !== pick?.except && (!pick?.only || pick.only(e)));
      const scored = notes
        .map(e => {
          if (!q) return { e, s: 0 };
          // The name counts most; a match only in the folder path ranks lower.
          const byName = fuzzyScore(q, e.kind === 'note' ? noteName(e.rel) : e.name), byPath = fuzzyScore(q, e.rel);
          return { e, s: byName >= 0 ? byName : byPath >= 0 ? byPath + 5 : Infinity };
        })
        .filter(x => Number.isFinite(x.s) && x.s >= 0)
        .sort((a, b) => a.s - b.s || b.e.mtime - a.e.mtime)
        .slice(0, 50);
      rows = scored.map(({ e }) => ({ label: e.kind === 'note' ? noteName(e.rel) : e.name, detail: this.dirOf(e.rel), run: () => (pick ? pick.run(e) : this.openNote(e.path)) }));
      if (q && !pick && !notes.some(e => noteName(e.rel).toLowerCase() === q.toLowerCase())) {
        rows.push({ label: `Create “${q}”`, detail: 'new note', run: async () => { const was = this.cur; await this.openLink(q, ''); return this.cur !== was; } });
      }
      // A new note for the PDF being read, above the ones there are.
      if (first && (!q || fuzzyScore(q, first.label) >= 0)) rows.unshift({ label: first.label, detail: 'new note', run: () => this.createAndOpen(first.name) });
      sel = Math.min(sel, Math.max(0, rows.length - 1));
      clear(list);
      rows.forEach((r, i) => {
        const b = h('div', { class: 'qs-row' + (i === sel ? ' on' : ''), role: 'option' }, h('span', {}, r.label), h('span', { class: 'dim' }, r.detail));
        b.addEventListener('mousedown', ev => { ev.preventDefault(); done(i); });
        list.append(b);
      });
      (list.children[sel] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' });
    };
    let close: () => void = () => {};
    const done = (i: number) => {
      const r = rows[i];
      result = r?.run() ?? null;
      close();
    };
    input.addEventListener('input', () => { sel = 0; render(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { sel = Math.min(rows.length - 1, sel + 1); render(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); render(); e.preventDefault(); }
      else if (e.key === 'Enter') { e.preventDefault(); done(sel); }
    });
    const shown = showDialog({ title: pick?.title ?? (first ? 'Add to which note?' : 'Find a note'), body: h('div', { class: 'qs' }, input, list), actions: [] });
    const dlg = input.closest('dialog') as HTMLDialogElement;
    dlg.classList.add('qs-dialog');
    close = () => (dlg.querySelector('header button.icon') as HTMLButtonElement | null)?.click();
    render();
    requestAnimationFrame(() => input.focus());
    await shown;
    return (await (result as Promise<boolean> | null)) ?? false;
  }

  // ================================================================== keys

  /** Keys while notes are shown. Returns true when handled. */
  onKey(e: KeyboardEvent): boolean {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (document.querySelector('dialog[open]')) return false;
    const run = (fn: () => void) => { e.preventDefault(); e.stopPropagation(); fn(); return true; };
    if (ctrl && e.shiftKey && k === 'f') return this.embedded ? false : run(() => this.showLeft('search'));
    if (ctrl && e.shiftKey && k === 'l') return run(() => this.linkPdfPage());
    if (ctrl && !e.shiftKey && k === 'n') return run(() => void this.newNote());
    if (ctrl && !e.shiftKey && (k === 'w' || k === 'f4') && this.tab && (!this.embedded || this.tabs.length > 1)) return run(() => void this.closeTab(this.tab));
    if (!this.embedded) {
      if (ctrl && e.key === 'Tab') return run(() => this.cycle(e.shiftKey ? -1 : 1));
      if (ctrl && k === 't') return run(() => (e.shiftKey ? void this.reopenTab() : this.emptyTab()));
    }
    if (ctrl && !e.shiftKey && k === 'u' && this.cur && this.mode === 'edit') return run(() => wrap(this.editor, '<u>', '</u>'));
    if (ctrl && !e.shiftKey && k === 'o') return run(() => void this.quickSwitcher());
    if (ctrl && !e.shiftKey && k === 'e') return run(() => this.toggleMode());
    if (ctrl && e.shiftKey && k === 'h' && this.cur && this.mode === 'edit') return run(() => wrap(this.editor, '=='));
    if (ctrl && e.shiftKey && k === 'd') return run(() => this.addDrawing());
    if (ctrl && !e.shiftKey && k === 's') return run(() => void this.save());
    if (e.altKey && e.key === 'ArrowLeft') return run(() => void this.go(-1));
    if (e.altKey && e.key === 'ArrowRight') return run(() => void this.go(1));
    return false;
  }
}

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function sep(root: string) {
  return root.includes('\\') ? '\\' : '/';
}
