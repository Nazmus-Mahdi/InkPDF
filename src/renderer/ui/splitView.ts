// Split view, like Zotero's and Word's: a second PDF view on the right, so a figure, a table, the
// references or another paper can stay in view while you read on the left. You choose what goes
// there: the same PDF or another open one (pick it in the empty half, or click its tab). The right
// side is for reading: it shows that PDF's annotations and follows every change made to them, but
// you draw, select and edit on the left (or in that PDF's own tab). It can also hold a note, with
// the whole notes editor, to read and write side by side.
import { Annotations } from '../canvas/annotations';
import { DocViewer } from '../pdf/viewer';
import { clear, h, icon } from './dom';
import { showMenu } from './overlay';

export interface SplitSource {
  /** Identifies the tab the PDF comes from. */
  id: number;
  name: string;
  view: DocViewer;
  ann: Annotations;
  /** The document's password, if it has one. */
  password(): string | undefined;
}

export interface SplitChoice {
  source: SplitSource;
  /** "This PDF" (the tab the split belongs to). */
  same: boolean;
}

export interface SplitHost {
  /** The PDFs that can be shown on the right (open tabs with pages). */
  choices(): SplitChoice[];
  /** Asks for another PDF to open and returns it as a source, or null. */
  openOther(): Promise<SplitSource | null>;
  /** Asks which note to show and puts the notes editor into this element. False when nothing was picked. */
  showNote(into: HTMLElement): Promise<boolean>;
  /** The open note's name, for the header. */
  noteName(): string;
  /** The note leaves this half (another pick, or the split closes). */
  noteGone(): void;
  close(): void;
}

export class SplitView {
  /** The right half: a small header and the scrolling second view. */
  readonly half: HTMLDivElement;
  readonly container: HTMLDivElement;
  readonly view: DocViewer;
  readonly ann: Annotations;
  /** What the right side shows; null while it waits for a pick. */
  src: SplitSource | null = null;
  /** True while a note is shown here (`src` is null then). */
  note = false;
  /** Holds the notes editor while a note is shown. */
  readonly noteHost: HTMLElement;
  private head: HTMLElement;
  private picker: HTMLElement;
  private mirrored = new Map<number, string>();
  private timer = 0;
  private offs: (() => void)[] = [];
  private loading: Promise<void> | null = null;

  constructor(private pane: HTMLElement, private host: SplitHost) {
    this.container = h('div', { class: 'doc-scroll split-view', tabindex: '0', 'aria-label': 'Second view' }, h('div', { class: 'pdfViewer' })) as HTMLDivElement;
    this.head = h('div', { class: 'split-head' });
    this.picker = h('div', { class: 'split-pick' });
    this.noteHost = h('div', { class: 'split-note' });
    this.half = h('div', { class: 'split-half' }, this.head, this.container, this.noteHost, this.picker) as HTMLDivElement;
    pane.append(this.half);
    pane.classList.add('split');
    this.view = new DocViewer(this.container, this.container.querySelector('.pdfViewer') as HTMLDivElement);
    this.ann = new Annotations(this.view);
    this.view.keepFit(() => !!this.src);
    this.pick();
  }

  get open() {
    return this.half.isConnected;
  }

  /** True while the right half waits for you to choose a PDF. */
  get picking() {
    return this.open && !this.src && !this.note;
  }

  /** Empties the right half and shows the choices. */
  pick() {
    this.detach();
    this.dropNote();
    this.src = null;
    this.view.close();
    this.ann.reset({});
    this.half.classList.add('picking');
    this.renderHead();
    clear(this.picker);
    const list = h('div', { class: 'split-pick-list' });
    for (const c of this.host.choices()) {
      list.append(h('button', { type: 'button', class: 'split-pick-row', onclick: () => void this.show(c.source) },
        icon('file', 18),
        h('span', { class: 'sp-name' }, c.source.name),
        c.same ? h('span', { class: 'sp-tag' }, 'This PDF') : null,
      ));
    }
    list.append(
      h('button', { type: 'button', class: 'split-pick-row other', onclick: () => void this.openOther() }, icon('folderOpen', 18), h('span', { class: 'sp-name' }, 'Open another PDF…')),
      h('button', { type: 'button', class: 'split-pick-row note', onclick: () => void this.showNote() }, icon('notebook', 18), h('span', { class: 'sp-name' }, 'A note…')),
    );
    this.picker.append(
      h('div', { class: 'split-pick-card' },
        h('div', { class: 'split-pick-ico' }, icon('split', 26)),
        h('h3', {}, 'What should this half show?'),
        h('p', {}, 'Pick a PDF or a note, or click one of the tabs above.'),
        list,
      ),
    );
  }

  private async openOther() {
    const s = await this.host.openOther();
    if (s && this.open) await this.show(s);
  }

  /** Asks for a note and shows it here. Nothing changes when none is picked. */
  async showNote() {
    if ((await this.host.showNote(this.noteHost)) && this.open) this.holdNote();
  }

  /** Shows the note that is open already (the caller puts the editor in `noteHost`). */
  holdNote() {
    this.detach();
    this.src = null;
    this.view.close();
    this.ann.reset({});
    this.note = true;
    this.half.classList.remove('picking');
    this.half.classList.add('has-note');
    clear(this.picker);
    this.renderHead();
  }

  private dropNote() {
    if (!this.note) return;
    this.note = false;
    this.half.classList.remove('has-note');
    this.host.noteGone();
  }

  /** The note's name or saved state changed. */
  noteChanged() {
    if (this.note) this.renderHead();
  }

  /** Shows a PDF in the right half (the same one as on the left, or another open one). */
  async show(src: SplitSource, page = src.view.page) {
    this.detach();
    this.dropNote();
    this.src = src;
    this.half.classList.remove('picking');
    clear(this.picker);
    this.renderHead();
    this.offs.push(src.ann.on('change', () => this.queueMirror()));
    // That PDF was reloaded (pages added, moved, turned…): load it again.
    const reload = () => void this.load(this.view.page);
    src.view.eventBus.on('pagesinit', reload);
    this.offs.push(() => src.view.eventBus.off('pagesinit', reload));
    await this.load(page);
  }

  private renderHead() {
    const s = this.src;
    clear(this.head);
    this.head.append(
      h('button', { type: 'button', class: 'split-name', title: 'Show something else here', disabled: !s && !this.note, onclick: (e: MouseEvent) => this.changeMenu(e.currentTarget as HTMLElement) },
        icon(this.note ? 'notebook' : 'file', 14), h('span', {}, s ? s.name : this.note ? this.host.noteName() : 'Choose a PDF or a note'), s || this.note ? icon('chevronDown', 13) : null),
      h('button', { type: 'button', class: 'split-close', title: 'Close split view (Ctrl+\\)', 'aria-label': 'Close split view', onclick: () => this.host.close() }, icon('close', 15)),
    );
  }

  private changeMenu(anchor: HTMLElement) {
    showMenu(anchor, [
      { label: this.note ? 'Another note…' : 'A note…', icon: 'notebook', action: () => void this.showNote() },
      { separator: true },
      ...this.host.choices().map(c => ({
        label: c.source.name + (c.same ? ' (this PDF)' : ''),
        icon: 'file',
        checked: this.src?.id === c.source.id ? true : undefined,
        action: () => void this.show(c.source),
      })),
      { separator: true },
      { label: 'Open another PDF…', icon: 'folderOpen', action: () => void this.openOther() },
    ]);
  }

  /** Loads the source document, at a page (1-based). */
  load(page = this.src?.view.page ?? 1): Promise<void> {
    const src = this.src;
    const run = async () => {
      // The same bytes that PDF's tab shows (without this app's annotations, which come from the snapshot).
      const doc = src?.view.doc;
      if (!src || !doc || this.src !== src) return;
      const bytes = await doc.getData();
      const pages = Object.fromEntries(src.ann.snapshot());
      this.ann.reset(pages);
      this.mirrored = new Map(Object.entries(pages).map(([k, v]) => [Number(k), JSON.stringify(v)]));
      await this.view.open(bytes, src.password());
      if (!this.open) return;
      this.view.setScale('page-width');
      // Fit again once the half has its final width (the picker was there a moment ago).
      requestAnimationFrame(() => { if (this.open) this.view.setScale('page-width'); });
      this.view.page = Math.min(Math.max(1, page), this.view.pageCount);
    };
    this.loading = (this.loading ?? Promise.resolve()).then(run, run);
    return this.loading;
  }

  /** The PDF shown on the right was closed: wait for a new pick. */
  sourceGone(id: number) {
    if (this.src?.id === id) this.pick();
  }

  close() {
    this.detach();
    this.dropNote();
    this.half.remove();
    this.pane.classList.remove('split');
    // Let page loads that are under way finish before the document goes away; pdf.js
    // reports an error for each one it has to drop.
    setTimeout(() => {
      this.view.close();
      this.ann.reset();
    }, 1000);
  }

  private detach() {
    for (const off of this.offs) off();
    this.offs = [];
    clearTimeout(this.timer);
  }

  private queueMirror() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.mirror(), 250) as unknown as number;
  }

  /** Copies the source's annotations to the pages that changed. */
  private async mirror() {
    const src = this.src;
    if (!this.open || !src || !this.view.doc) return;
    await this.loading;
    const now = src.ann.snapshot();
    const pages = new Set([...now.keys(), ...this.mirrored.keys()]);
    for (const i of pages) {
      const list = now.get(i) ?? [];
      const key = JSON.stringify(list);
      if ((this.mirrored.get(i) ?? '[]') === key) continue;
      this.mirrored.set(i, key);
      const l = await this.ann.ensureLayer(i);
      await l?.restore(list);
    }
  }
}
