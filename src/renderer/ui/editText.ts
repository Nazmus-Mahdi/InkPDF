// "Edit text in the PDF": every line of the pages on screen gets a thin frame; clicking one puts the
// line in a text box at the same place and size. Enter keeps the change, Esc drops it. The work in
// the file itself is in pdf/textEdit.ts; the app gives `apply`, which changes the document in memory
// (nothing is written to disk before Save).
import { PDFDocument } from '@cantoo/pdf-lib';
import type { DocViewer } from '../pdf/viewer';
import { changeLine, readPage, TextEditError, type EditResult, type PageText, type TextLine } from '../pdf/textEdit';
import { h, icon } from './dom';
import { toast } from './overlay';

export interface EditTextHost {
  stage: HTMLElement;
  view: () => DocViewer;
  /** The document's bytes now, and its password. */
  source: () => { base: Uint8Array; password?: string } | null;
  /** Runs `edit` on the document and shows the result. Resolves to a function that takes it back, or null when nothing changed. */
  apply: (edit: (doc: PDFDocument) => void) => Promise<(() => Promise<boolean>) | null>;
  onStop: () => void;
}

const WHY: Record<string, string> = {
  font: 'This line uses a kind of font that can’t be edited here.',
  letters: 'This PDF doesn’t say which letters this line is made of, so it can’t be edited.',
  vertical: 'Text written from top to bottom can’t be edited here.',
  script: 'Bangla, Arabic and other joined scripts can’t be edited in a PDF. Other text on the page can.',
  double: 'This line is drawn twice in the PDF, so it can’t be edited safely.',
};
const HELP = 'Click a line of text to change it';

interface Open { page: number; line: TextLine; box: HTMLElement; input: HTMLInputElement }

export class EditText {
  on = false;
  private bar: HTMLDivElement;
  private msg: HTMLElement;
  private undoBtn: HTMLButtonElement;
  private doc: PDFDocument | null = null;
  private docFor: Uint8Array | null = null;
  private loading: Promise<PDFDocument | null> | null = null;
  private pages = new Map<number, PageText | null>();
  private view: DocViewer | null = null;
  private edit: Open | null = null;
  private working = false;
  private undos: (() => Promise<boolean>)[] = [];
  /** A line to open as soon as its page is drawn again. */
  private next: { page: number; line: TextLine } | null = null;

  constructor(private host: EditTextHost) {
    this.msg = h('span', { class: 'et-msg', role: 'status' }, HELP);
    this.undoBtn = h('button', { type: 'button', class: 'btn', title: 'Undo the last change (Ctrl+Z)', disabled: true, onclick: () => void this.undo() }, icon('undo', 16), h('span', {}, 'Undo')) as HTMLButtonElement;
    this.bar = h('div', { class: 'acrylic et-bar', role: 'toolbar', 'aria-label': 'Edit text' },
      icon('textEdit', 18), this.msg, this.undoBtn,
      h('button', { type: 'button', class: 'btn primary', title: 'Stop editing text (Esc)', onclick: () => void this.done() }, 'Done')) as HTMLDivElement;
    this.bar.hidden = true;
    host.stage.append(this.bar);
  }

  start() {
    if (this.on || !this.host.source()) return;
    this.on = true;
    this.view = this.host.view();
    this.undos = [];
    this.undoBtn.disabled = true;
    this.bar.hidden = false;
    this.host.stage.classList.add('editing-text');
    this.view.eventBus.on('pagerendered', this.rendered);
    this.view.eventBus.on('pagechanging', this.tell);
    this.drawAll();
  }

  /** Leaves the mode at once; a line being typed is dropped. */
  stop() {
    if (!this.on) return;
    this.on = false;
    this.close();
    this.view!.eventBus.off('pagerendered', this.rendered);
    this.view!.eventBus.off('pagechanging', this.tell);
    this.view!.container.querySelectorAll('.et-layer').forEach(e => e.remove());
    this.view = null;
    this.bar.hidden = true;
    this.host.stage.classList.remove('editing-text');
    this.doc = this.docFor = this.loading = null;
    this.pages.clear();
    this.undos = [];
    this.next = null;
    this.host.onStop();
  }

  /** The Done button: keeps the line being typed first. */
  async done() {
    if (this.edit && !(await this.commit())) return;
    this.stop();
  }

  /** True when the key was for this mode. */
  onKey(e: KeyboardEvent): boolean {
    if (!this.on) return false;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (this.edit) {
      if (e.isComposing) return false;
      if (e.key === 'Enter') { void this.commit(); return true; }
      if (e.key === 'Escape') { this.close(); return true; }
      // Ctrl+S must save what is being typed too: the app asks for commit() first.
      return false;
    }
    if (e.key === 'Escape') { this.stop(); return true; }
    if (ctrl && !e.shiftKey && k === 'z') { void this.undo(); return true; }
    return false;
  }

  async undo() {
    if (this.working) return;
    if (this.edit) return this.close();
    const back = this.undos.pop();
    this.undoBtn.disabled = !this.undos.length;
    if (!back) return;
    this.working = true;
    try {
      if (!(await back())) this.undos = []; // the document changed in another way since
      this.undoBtn.disabled = !this.undos.length;
    } finally {
      this.working = false;
    }
    if (this.on) this.drawAll();
  }

  // ---------------------------------------------------------------- lines on the page

  private load(): Promise<PDFDocument | null> {
    const src = this.host.source();
    if (!src) return Promise.resolve(null);
    if (this.docFor === src.base) return this.loading ?? Promise.resolve(this.doc);
    this.docFor = src.base;
    this.pages.clear();
    this.doc = null;
    const p = PDFDocument.load(src.base, { updateMetadata: false, ignoreEncryption: true, password: src.password } as any).then(
      d => { if (this.docFor === src.base) this.doc = d; return d; },
      () => null,
    ).finally(() => { if (this.loading === p) this.loading = null; });
    return (this.loading = p);
  }

  private text(i: number): PageText | null {
    if (!this.doc) return null;
    let t = this.pages.get(i);
    if (t === undefined) {
      try { t = readPage(this.doc, i); } catch { t = null; }
      this.pages.set(i, t);
    }
    return t;
  }

  private rendered = (e: any) => { if (!e.cssTransform) void this.draw(e.pageNumber - 1); };

  private drawAll() {
    if (!this.view) return;
    for (let i = 0; i < this.view.pageCount; i++) if (this.view.pageView(i)?.renderingState === 3) void this.draw(i);
    void this.load().then(() => this.tell());
  }

  private tell = () => {
    if (!this.on || !this.doc) return;
    const lines = this.text(this.view!.page - 1)?.lines ?? [];
    this.msg.textContent = lines.some(l => !l.problem) ? HELP
      : lines.length ? 'The text on this page can’t be edited' : 'No text to edit on this page (it may be a scan)';
  };

  private async draw(i: number) {
    const view = this.view!;
    await this.load();
    if (!this.on || this.view !== view) return;
    const pv = view.pageView(i), lines = this.text(i)?.lines;
    if (!pv?.div || !lines) return;
    pv.div.querySelector(':scope > .et-layer')?.remove();
    const layer = h('div', { class: 'et-layer' });
    for (const l of lines) {
      const el = h('button', { type: 'button', class: 'et-line' + (l.problem ? ' no' : ''), tabindex: l.problem ? '-1' : '0', 'aria-label': (l.problem ? 'Can’t be edited: ' : 'Edit: ') + l.text, onclick: () => void this.click(i, l) });
      this.place(el, i, l);
      layer.append(el);
    }
    // Clicking beside the lines finishes the one being typed.
    layer.addEventListener('pointerdown', e => { if (e.target === layer && this.edit) void this.commit(); });
    pv.div.append(layer);
    const { next } = this;
    if (next?.page === i) {
      this.next = null;
      if (!this.edit) this.open(i, next.line);
    }
    // Zooming draws the page again: keep the line being typed.
    if (this.edit?.page === i && !this.edit.box.isConnected) this.open(i, this.edit.line, this.edit.input.value);
  }

  /** Puts an element over a line: its left edge on the start of the baseline, turned the same way. */
  private place(el: HTMLElement, i: number, l: TextLine) {
    const vp = this.view!.pageView(i).viewport;
    const [x, y] = vp.convertToViewportPoint(l.x, l.y);
    const [x2, y2] = vp.convertToViewportPoint(l.x + l.dx, l.y + l.dy);
    const s = Math.hypot(x2 - x, y2 - y), up = 0.86 * l.size * s, down = 0.26 * l.size * s;
    el.style.cssText = `left:${x}px;top:${y - up}px;width:${Math.max(4, l.length * s)}px;height:${up + down}px;transform-origin:0 ${up}px;transform:rotate(${Math.atan2(y2 - y, x2 - x)}rad)`;
    return { scale: s, up, down };
  }

  // ---------------------------------------------------------------- typing

  private async click(i: number, l: TextLine) {
    if (this.working) return;
    if (this.edit) {
      if (this.edit.page === i && this.edit.line === l) return;
      const { edit } = this;
      if (!(await this.commit())) return;
      // The page was read again: find the same line in it.
      const now = this.text(i)?.lines ?? [];
      const same = now.filter(x => x.text === l.text && Math.hypot(x.x - l.x, x.y - l.y) < 1)[0];
      if (!same || !this.on || edit === this.edit) return;
      l = same;
    }
    if (l.problem) return toast(WHY[l.problem] ?? WHY.font, 5000);
    if (this.view!.pageView(i).div.querySelector(':scope > .et-layer')) this.open(i, l);
    else this.next = { page: i, line: l };
  }

  private open(i: number, l: TextLine, value = l.text) {
    const layer = this.view!.pageView(i).div.querySelector(':scope > .et-layer');
    if (!layer) return;
    const input = h('input', { type: 'text', class: 'et-input', spellcheck: 'true', 'aria-label': 'Text of this line', value }) as HTMLInputElement;
    const box = h('div', { class: 'et-box' }, input);
    const { scale } = this.place(box, i, l);
    const st = l.style;
    const family = st.mono ? '"Courier New", Courier, monospace' : st.serif ? '"Times New Roman", Times, serif' : 'Arial, Helvetica, sans-serif';
    const font = (px: number) => `${st.italic ? 'italic ' : ''}${st.bold ? 'bold ' : ''}${px}px ${family}`;
    const ctx = document.createElement('canvas').getContext('2d')!;
    // The box shows a similar font: make the line about as wide as it is on the page.
    let px = l.size * scale;
    ctx.font = font(px);
    const w = ctx.measureText(l.text).width;
    if (w > 0) px *= Math.max(0.8, Math.min(1.15, (l.length * scale) / w));
    input.style.font = font(px);
    input.style.color = st.color;
    // White letters on a dark ground would vanish on the box's white.
    const n = parseInt(st.color.slice(1), 16), light = (n >> 16) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11;
    if (light > 190) box.classList.add('dark');
    const fit = () => {
      ctx.font = font(px);
      box.style.width = Math.max(l.length * scale, ctx.measureText(input.value).width + 4) + 8 + 'px';
    };
    input.addEventListener('input', fit);
    fit();
    // Clicking away (not switching to another window) keeps the change.
    input.addEventListener('blur', () => setTimeout(() => { if (this.edit?.input === input && document.hasFocus() && !document.activeElement?.closest('.et-bar, .et-line, dialog, .menu')) void this.commit(); }, 0));
    layer.append(box);
    layer.classList.add('typing');
    this.edit = { page: i, line: l, box, input };
    this.msg.textContent = 'Enter keeps the change · Esc cancels';
    input.focus();
    if (value === l.text) input.select();
  }

  /** Drops the line being typed. */
  close() {
    const e = this.edit;
    if (!e) return;
    this.edit = null;
    e.box.parentElement?.classList.remove('typing');
    e.box.remove();
    this.view?.container.focus({ preventScroll: true });
    this.tell();
  }

  /** Writes the line being typed into the document. False when it couldn't (the box stays open). */
  async commit(): Promise<boolean> {
    const e = this.edit;
    if (!e) return true;
    if (this.working) return false;
    const now = e.input.value, { page, line } = e;
    if (now === line.text) { this.close(); return true; }
    this.working = true;
    e.input.readOnly = true;
    let result: EditResult | null = null;
    let made: PDFDocument | null = null;
    try {
      const back = await this.host.apply(doc => { result = changeLine(doc, page, line.index, line.text, now); made = doc; });
      if (!back) throw new TextEditError('verify');
      this.undos.push(back);
      this.undoBtn.disabled = false;
      this.edit = null;
      if (!this.on) return true;
      // The changed document is already in memory: no need to read the file's bytes again.
      this.doc = made;
      this.docFor = this.host.source()?.base ?? null;
      this.loading = null;
      this.pages.clear();
      this.drawAll();
      this.view!.container.focus({ preventScroll: true });
      const r = result as EditResult | null;
      if (r?.tooLong) toast('Changed. The line is now longer than its space: check that it doesn’t run into something.', 6000);
      else if (r?.otherFont) toast(`Changed. This PDF’s font doesn’t have every letter you typed, so “${short(r.otherFont)}” uses a similar one.`, 6000);
      return true;
    } catch (err) {
      e.input.readOnly = false;
      e.input.focus();
      toast(reason(err), 6000);
      return false;
    } finally {
      this.working = false;
    }
  }

  /** The lines of a page (0-based), for tests. */
  async lines(i: number) {
    await this.load();
    return (this.text(i)?.lines ?? []).map(l => ({ text: l.text, problem: l.problem }));
  }
}

const short = (s: string) => (s.length > 30 ? s.slice(0, 29) + '…' : s);

function reason(err: unknown): string {
  if (err instanceof TextEditError) {
    if (err.reason === 'problem') return WHY[err.detail] ?? WHY.font;
    if (err.reason === 'script') return WHY.script;
    if (err.reason === 'missing') return `The PDF’s font and the usual ones don’t have: ${err.detail}`;
  }
  return 'This line couldn’t be changed safely, so nothing was changed.';
}
