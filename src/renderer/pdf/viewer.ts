// The reading view: pdf.js PDFViewer with text selection, links, forms and search.
import { pdfjsLib, PDF_DATA } from './pdfjs';
import { EventBus, LinkTarget, PDFFindController, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs';
import 'pdfjs-dist/web/pdf_viewer.css';
import { selectedPlace } from './places';
import { fitAgain } from './textFit';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Jumps } from '../ui/jumps';

export type ScaleValue = 'auto' | 'page-width' | 'page-fit' | 'page-actual' | number;

export class DocViewer {
  readonly eventBus = new EventBus();
  readonly linkService: PDFLinkService;
  readonly findController: PDFFindController;
  readonly viewer: PDFViewer;
  doc: PDFDocumentProxy | null = null;
  /** Back and forward after following a link (Alt+← / Alt+→). */
  readonly jumps: Jumps;
  private task: ReturnType<typeof pdfjsLib.getDocument> | null = null;

  constructor(readonly container: HTMLDivElement, viewerEl: HTMLDivElement) {
    this.linkService = new PDFLinkService({ eventBus: this.eventBus, externalLinkTarget: LinkTarget.BLANK, externalLinkRel: 'noopener noreferrer' });
    this.findController = new PDFFindController({ eventBus: this.eventBus, linkService: this.linkService, updateMatchesCountOnProgress: true });
    this.viewer = new PDFViewer({
      container,
      viewer: viewerEl,
      eventBus: this.eventBus,
      linkService: this.linkService,
      findController: this.findController,
      textLayerMode: 1,
      annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS,
      annotationEditorMode: pdfjsLib.AnnotationEditorType.DISABLE,
      removePageBorders: false,
      // The icons of comments made in other readers (annotation-note.svg…).
      imageResourcesPath: 'vendor/pdfjs/images/',
      enablePrintAutoRotate: false,
    } as any);
    this.linkService.setViewer(this.viewer);
    this.jumps = new Jumps(this);
    this.linkService.setHistory(this.jumps);
    container.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    // Find writes its marks into the lines of text.
    this.eventBus.on('textlayerrendered', ({ source }: any) => fitAgain(source.div));
    this.eventBus.on('updatetextlayermatches', ({ pageIndex }: any) => fitAgain((pageIndex >= 0 && this.pageView(pageIndex)?.div) || container));
  }

  /** Opens a document. Throws pdfjsLib.PasswordException when a password is needed. */
  async open(data: Uint8Array, password?: string) {
    this.close();
    this.task = pdfjsLib.getDocument({ data, password, ...PDF_DATA, enableHWA: true } as any);
    const doc = await this.task.promise;
    this.doc = doc;
    // pdf.js ignores a scale set before its pages are laid out, which left the
    // internal scale at 0 (zoom-in then jumped to 10%). Set it on 'pagesinit'.
    const ready = new Promise<void>(res => this.eventBus.on('pagesinit', () => res(), { once: true }));
    this.jumps.reset();
    this.viewer.setDocument(doc);
    this.linkService.setDocument(doc, null);
    await ready;
    // Split view can be closed while it loads: there is nothing to scroll then.
    if (this.container.isConnected) this.viewer.currentScaleValue = 'auto';
    return doc;
  }

  close() {
    if (!this.doc && !this.task) return;
    this.viewer.setDocument(null as any);
    this.jumps.reset();
    this.linkService.setDocument(null, null);
    this.task?.destroy();
    this.task = null;
    this.doc = null;
  }

  get pageCount() {
    return this.doc?.numPages ?? 0;
  }

  get page() {
    return this.viewer.currentPageNumber;
  }

  set page(n: number) {
    if (this.doc) this.viewer.currentPageNumber = Math.max(1, Math.min(this.pageCount, n));
  }

  get scale() {
    return this.viewer.currentScale;
  }

  get scaleValue() {
    return this.viewer.currentScaleValue;
  }

  setScale(v: ScaleValue) {
    this.viewer.currentScaleValue = String(v);
  }

  zoomIn() {
    this.viewer.increaseScale();
  }

  zoomOut() {
    this.viewer.decreaseScale();
  }

  rotate(delta: number) {
    this.viewer.pagesRotation = (this.viewer.pagesRotation + delta + 360) % 360;
  }

  /**
   * Fits the pages again when the space for them changes (the window is put at half a screen, the sidebar
   * opens). A zoom you picked yourself stays.
   */
  keepFit(when: () => boolean) {
    let w = 0, hgt = 0, timer = 0;
    new ResizeObserver(() => {
      const c = this.container;
      // The outer size: a scrollbar that comes or goes must not start this again.
      if (!c.offsetWidth || (c.offsetWidth === w && c.offsetHeight === hgt)) return;
      const first = !w;
      w = c.offsetWidth;
      hgt = c.offsetHeight;
      if (first) return;
      clearTimeout(timer);
      this.fitting = true;
      timer = setTimeout(() => {
        this.fitting = false;
        const v = this.scaleValue;
        if (this.doc && c.offsetWidth && when() && v && !Number.isFinite(Number(v))) this.setScale(v as ScaleValue);
      }, 60) as unknown as number;
    }).observe(this.container);
  }

  private fitting = false;

  /** Waits until the page has its size again, after a sidebar or another half was opened beside it. */
  async settled() {
    const frame = () => new Promise(r => requestAnimationFrame(r));
    await frame();
    await frame();
    while (this.fitting) await frame();
  }

  get spread() {
    return this.viewer.spreadMode;
  }

  set spread(mode: number) {
    this.viewer.spreadMode = mode;
  }

  /** Where the selected words are, for links to them and for reading aloud from there. */
  selectedPlace() {
    return selectedPlace(this, window.getSelection());
  }

  pageView(i: number): any {
    return this.viewer.getPageView(i);
  }

  find(query: string, opts: { again?: boolean; previous?: boolean; caseSensitive?: boolean; entireWord?: boolean } = {}) {
    this.eventBus.dispatch('find', {
      source: this,
      type: opts.again ? 'again' : '',
      query,
      caseSensitive: !!opts.caseSensitive,
      entireWord: !!opts.entireWord,
      highlightAll: true,
      findPrevious: !!opts.previous,
      matchDiacritics: false,
    });
  }

  closeFind() {
    this.eventBus.dispatch('findbarclose', { source: this });
  }

  private onWheel(e: WheelEvent) {
    if (!(e.ctrlKey || e.metaKey) || !this.doc) return;
    e.preventDefault();
    const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    const factor = Math.exp(-px * 0.0025);
    this.viewer.updateScale({ drawingDelay: 300, scaleFactor: factor, origin: [e.clientX, e.clientY] });
  }
}
