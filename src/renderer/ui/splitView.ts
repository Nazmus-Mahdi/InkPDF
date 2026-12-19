// Split view, like Zotero's and Word's: the same PDF a second time, side by side, so a figure,
// a table or the references can stay in view on the right while you read on the left.
// The right side is for reading: it shows your annotations (and follows every change you
// make on the left), but you draw, select and edit on the left only.
import { Annotations } from '../canvas/annotations';
import { DocViewer } from '../pdf/viewer';
import { h } from './dom';

export interface SplitSource {
  view: DocViewer;
  ann: Annotations;
  /** The document's password, if it has one. */
  password(): string | undefined;
}

export class SplitView {
  readonly container: HTMLDivElement;
  readonly view: DocViewer;
  readonly ann: Annotations;
  private mirrored = new Map<number, string>();
  private timer = 0;
  private offs: (() => void)[] = [];
  private loading: Promise<void> | null = null;

  constructor(private pane: HTMLElement, private src: SplitSource) {
    this.container = h('div', { class: 'doc-scroll split-view', tabindex: '0', 'aria-label': 'Second view of this PDF' }, h('div', { class: 'pdfViewer' })) as HTMLDivElement;
    pane.append(this.container);
    pane.classList.add('split');
    this.view = new DocViewer(this.container, this.container.querySelector('.pdfViewer') as HTMLDivElement);
    this.ann = new Annotations(this.view);
    this.offs.push(src.ann.on('change', () => this.queueMirror()));
    // The left side's document was reloaded (pages added, moved, turned…): load it again.
    const reload = () => void this.load(this.view.page);
    src.view.eventBus.on('pagesinit', reload);
    this.offs.push(() => src.view.eventBus.off('pagesinit', reload));
  }

  get open() {
    return this.container.isConnected;
  }

  /** Loads the document, at a page (1-based). */
  load(page = this.src.view.page): Promise<void> {
    const run = async () => {
      // The same bytes the left side shows (without this app's annotations, which come from the snapshot).
      const doc = this.src.view.doc;
      if (!doc) return;
      const bytes = await doc.getData();
      const pages = Object.fromEntries(this.src.ann.snapshot());
      this.ann.reset(pages);
      this.mirrored = new Map(Object.entries(pages).map(([k, v]) => [Number(k), JSON.stringify(v)]));
      await this.view.open(bytes, this.src.password());
      this.view.setScale('page-width');
      this.view.page = Math.min(page, this.view.pageCount);
    };
    this.loading = (this.loading ?? Promise.resolve()).then(run, run);
    return this.loading;
  }

  close() {
    for (const off of this.offs) off();
    this.offs = [];
    clearTimeout(this.timer);
    this.container.remove();
    this.pane.classList.remove('split');
    // Let page loads that are under way finish before the document goes away; pdf.js
    // reports an error for each one it has to drop.
    setTimeout(() => {
      this.view.close();
      this.ann.reset();
    }, 1000);
  }

  private queueMirror() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.mirror(), 250) as unknown as number;
  }

  /** Copies the left side's annotations to the pages that changed. */
  private async mirror() {
    if (!this.open || !this.view.doc) return;
    await this.loading;
    const now = this.src.ann.snapshot();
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
