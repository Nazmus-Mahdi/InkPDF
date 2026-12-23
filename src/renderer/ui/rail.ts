// The annotation rail: a floating tool column at the right edge that stays hidden while you read.
// It slides in when the pointer rests near the right edge, or with the Annotate button, or with a
// tool shortcut. Clicking the active tool again opens its options. A small bar floats above any
// selection with the actions that apply to it.
import type { FabricObject } from 'fabric';
import type { Annotations } from '../canvas/annotations';
import { COMMENT_COLORS } from '../canvas/tools/comment';
import { LASER_SIZE, LASER_TIME, laserPreview } from '../canvas/laserTrail';
import { HIGHLIGHT_COLORS, INK_COLORS, LASER_COLORS, LINE_COLORS, saveToolSettings, toolSettings, type DashStyle, type ShapeKind } from '../canvas/settings';
import type { ToolName } from '../canvas/tool';
import { clear, h, icon } from './dom';
import { closedByPress, onlyCloses } from './overlay';
import { MAX_FAVS } from '../canvas/settings';
import { formatScale, measureHook } from '../canvas/tools/measure';

export interface RailActions {
  equation(): void;
  graph(): void;
  image(anchor: HTMLElement): void;
  signature(anchor: HTMLElement): void;
  edit(o: FabricObject): void;
  /** Plays the recording of an object (a voice note, or ink written while recording). */
  play(o: FabricObject): void;
  /** Starts or stops recording audio notes. */
  record(): void;
  recording(): boolean;
  done(): void;
  activate(tool: ToolName): void;
  /** Measure: set the scale from a line of known length, or type it. */
  measureScale(how: 'line' | 'type' | 'paper'): void;
  /** The laser's colour or time changed. */
  laserChanged(): void;
}

const TOOLS: { name: ToolName; icon: string; label: string; key: string }[] = [
  { name: 'select', icon: 'select', label: 'Select', key: 'V' },
  { name: 'pen', icon: 'pen', label: 'Pen', key: 'P' },
  { name: 'highlighter', icon: 'highlighter', label: 'Highlighter', key: 'H' },
  { name: 'eraser', icon: 'eraser', label: 'Eraser', key: 'E' },
  { name: 'shape', icon: 'shape', label: 'Shapes', key: 'S' },
  { name: 'text', icon: 'text', label: 'Text', key: 'T' },
  { name: 'laser', icon: 'laser', label: 'Laser pointer', key: 'K' },
  { name: 'snip', icon: 'snip', label: 'Copy area as picture', key: 'C' },
  { name: 'comment', icon: 'comment', label: 'Comment', key: 'N' },
  { name: 'voice', icon: 'mic', label: 'Voice note', key: 'O' },
  { name: 'measure', icon: 'measure', label: 'Measure', key: 'M' },
];

const SHAPES: { kind: ShapeKind; icon: string; label: string }[] = [
  { kind: 'line', icon: 'line', label: 'Line' },
  { kind: 'arrow', icon: 'arrow', label: 'Arrow' },
  { kind: 'arrow2', icon: 'arrow2', label: 'Arrow at both ends' },
  { kind: 'rect', icon: 'rect', label: 'Rectangle' },
  { kind: 'ellipse', icon: 'ellipse', label: 'Ellipse' },
  { kind: 'triangle', icon: 'triangle', label: 'Triangle' },
];

const DASHES: [DashStyle, string][] = [['solid', 'Solid line'], ['dash', 'Dashed line'], ['dot', 'Dotted line']];

type RailState = 'hidden' | 'peek' | 'active';

/** Two clicks this close together (ms) are a double-click: it opens the options. A later click turns the tool off. */
const DOUBLE_MS = 250;

export class Rail {
  readonly el: HTMLDivElement;
  readonly flyout: HTMLDivElement;
  readonly selbar: HTMLDivElement;
  private buttons = new Map<ToolName, HTMLButtonElement>();
  private quick = new Map<ToolName, HTMLButtonElement>();
  /** Next to the active tool on the rail: its options. */
  private optTab: HTMLButtonElement;
  private clicked = { name: '' as ToolName | '', at: 0 };
  private doneBtn: HTMLButtonElement;
  private undoBtn: HTMLButtonElement;
  private redoBtn: HTMLButtonElement;
  private state: RailState = 'hidden';
  private hideTimer: number | undefined;
  private showTimer: number | undefined;
  private flyoutFor: ToolName | null = null;
  /** Where the options flyout hangs: next to the rail (null) or under a title-bar button. */
  private flyoutAnchor: HTMLElement | null = null;
  enabled = false;
  /** Annotating from the title-bar quick tools: the rail stays out of the way (hover still shows it). */
  quiet = false;

  constructor(private stage: HTMLElement, private ann: Annotations, private actions: RailActions) {
    this.el = h('div', { class: 'rail', role: 'toolbar', 'aria-label': 'Annotation tools', 'aria-orientation': 'vertical' });
    this.flyout = h('div', { class: 'flyout', role: 'dialog', 'aria-label': 'Tool options' });
    this.selbar = h('div', { class: 'selbar', role: 'toolbar', 'aria-label': 'Selection' });

    const done = (this.doneBtn = this.rbtn('check', 'Done (Esc)', () => actions.done(), 'done'));
    this.el.append(done, h('div', { class: 'rsep' }));
    for (const t of TOOLS) {
      const b = this.rbtn(t.icon, `${t.label} (${t.key})`, () => this.onTool(t.name), 'tool');
      b.dataset.tool = t.name;
      if (t.name !== 'select' && t.name !== 'eraser') b.append(h('span', { class: 'ind' }));
      this.buttons.set(t.name, b);
      this.el.append(b);
    }
    const imgBtn: HTMLButtonElement = this.rbtn('image', 'Image (from file or clipboard)', () => actions.image(imgBtn));
    const sigBtn: HTMLButtonElement = this.rbtn('signature', 'Signature', () => actions.signature(sigBtn));
    sigBtn.dataset.action = 'signature';
    const recBtn = this.rbtn('audio', 'Record audio notes: what you write is linked to the recording (Ctrl+Shift+R)', () => actions.record());
    recBtn.dataset.action = 'record';
    this.el.append(
      h('div', { class: 'rsep' }),
      this.rbtn('equation', 'Equation (Ctrl+E)', () => actions.equation()),
      this.rbtn('graph', 'Graph (Ctrl+Shift+G)', () => actions.graph()),
      imgBtn,
      sigBtn,
      recBtn,
      h('div', { class: 'rsep' }),
    );
    this.undoBtn = this.rbtn('undo', 'Undo (Ctrl+Z)', () => void ann.undo());
    this.redoBtn = this.rbtn('redo', 'Redo (Ctrl+Y)', () => void ann.redo());
    this.el.append(this.undoBtn, this.redoBtn);
    this.el.addEventListener('contextmenu', e => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-tool]');
      if (!b) return;
      e.preventDefault();
      this.actions.activate(b.dataset.tool as ToolName);
      this.openFlyout(b.dataset.tool as ToolName);
    });

    this.optTab = h('button', { type: 'button', class: 'opt-tab', 'aria-label': 'Tool options', onclick: () => this.openFlyout(this.ann.toolName) }, icon('options', 15));
    this.optTab.hidden = true;
    this.optTab.addEventListener('pointerenter', () => clearTimeout(this.hideTimer));
    this.el.addEventListener('scroll', () => this.placeOptTab(), { passive: true });
    // Its place is only right once the rail has slid in.
    this.el.addEventListener('transitionend', () => this.placeOptTab());
    window.addEventListener('resize', this.onResize);
    stage.append(this.el, this.optTab, this.flyout, this.selbar);
    this.setState('hidden');
    this.flyout.hidden = true;
    this.selbar.hidden = true;

    ann.on('tool', () => this.refresh());
    ann.on('history', () => this.refreshHistory());
    ann.on('selection', () => this.renderSelbar());
    ann.on('mode', (on: boolean) => {
      // Turned off by its own button: the rail stays under the pointer, ready for the next pick, and goes when you leave.
      this.setState(on ? (this.quiet ? 'hidden' : 'active') : this.state === 'active' ? (this.el.matches(':hover') ? 'peek' : 'hidden') : this.state);
      if (!on) {
        this.closeFlyout();
        this.quiet = false;
      }
      this.refresh();
    });

    // Reveal near the right edge (but not over the scrollbar), hide after the pointer leaves.
    stage.addEventListener('pointermove', e => this.onStageMove(e));
    stage.addEventListener('pointerleave', () => this.scheduleHide());
    this.el.addEventListener('pointerenter', () => clearTimeout(this.hideTimer));
    this.flyout.addEventListener('pointerenter', () => clearTimeout(this.hideTimer));
    document.addEventListener('pointerdown', this.onDocPointer, true);
    this.refresh();
    this.refreshHistory();
  }

  private onDocPointer = (e: PointerEvent) => {
    if (this.flyout.hidden) return;
    const t = e.target as Node;
    if (!this.flyout.contains(t) && !this.el.contains(t) && !(t as HTMLElement).closest?.('.menu, .qpair, .opt-tab')) this.closeFlyout();
  };

  private onResize = () => this.placeOptTab();

  /** Stops listening to the page (the rail of a closed tab). */
  dispose() {
    document.removeEventListener('pointerdown', this.onDocPointer, true);
    window.removeEventListener('resize', this.onResize);
    clearTimeout(this.hideTimer);
    clearTimeout(this.showTimer);
  }

  /** Title-bar shortcuts for the most used tools, each with a small arrow for its options. Same behaviour as the rail buttons. */
  quickButtons(names: ToolName[]) {
    return names.map(n => {
      const t = TOOLS.find(x => x.name === n)!;
      const b = h('button', { type: 'button', class: 'qt', 'aria-label': t.label, 'aria-pressed': 'false', onclick: () => this.onQuick(n) }, icon(t.icon, 18));
      b.dataset.tool = n;
      if (n !== 'eraser') b.append(h('span', { class: 'ind' }));
      b.addEventListener('contextmenu', e => {
        e.preventDefault();
        if (!this.ann.annotating) this.quiet = true;
        this.actions.activate(n);
        this.openFlyout(n, b);
      });
      this.quick.set(n, b);
      this.refresh();
      const more = h('button', { type: 'button', class: 'qm', title: `${t.label} options`, 'aria-label': `${t.label} options`, onclick: () => {
        if (this.flyoutFor === n && this.flyoutAnchor === b) return this.closeFlyout();
        if (!this.ann.annotating) this.quiet = true;
        if (!this.isOn(n)) this.actions.activate(n);
        this.openFlyout(n, b);
      } }, icon('chevronDown', 11));
      more.dataset.tool = n;
      return h('span', { class: 'qpair' }, b, more);
    });
  }

  private rbtn(name: string, title: string, onClick: () => void, cls = '') {
    return h('button', { class: 'rbtn ' + cls, type: 'button', title, 'aria-label': title, onclick: onClick }, icon(name, 18));
  }

  // ---------------------------------------------------------------- visibility

  private setState(s: RailState) {
    this.state = s;
    this.el.dataset.state = s;
    this.stage.classList.toggle('rail-open', s !== 'hidden');
    this.placeOptTab();
  }

  /** The options button beside the active tool (hidden while the options are open, or the rail is away). */
  private placeOptTab() {
    const tab = this.optTab;
    if (!tab) return; // still being built
    const b = this.buttons.get(this.ann.toolName);
    tab.hidden = true;
    if (!b || !this.ann.annotating || this.state === 'hidden' || !this.flyout.hidden) return;
    const sr = this.stage.getBoundingClientRect(), br = b.getBoundingClientRect(), rr = this.el.getBoundingClientRect();
    if (!rr.width || br.top < rr.top - 8 || br.bottom > rr.bottom + 8) return; // the tool is scrolled out of the rail
    tab.title = `${TOOLS.find(t => t.name === this.ann.toolName)!.label} options`;
    tab.style.top = Math.round(br.top - sr.top + (br.height - 30) / 2) + 'px';
    tab.style.right = Math.round(sr.right - rr.left + 6) + 'px';
    tab.hidden = false;
  }

  get isActive() {
    return this.state === 'active';
  }

  show() {
    if (!this.enabled) return;
    clearTimeout(this.hideTimer);
    if (this.state === 'hidden') this.setState('peek');
  }

  private onStageMove(e: PointerEvent) {
    if (!this.enabled || this.state === 'active' || e.pointerType === 'touch') return;
    // With a note in the other half, the tools belong to the PDF: its right edge is where the note starts.
    const note = this.stage.querySelector(':scope > .split-half.has-note');
    const right = note ? note.getBoundingClientRect().left : this.stage.getBoundingClientRect().right;
    const scrollbar = 14;
    const near = e.clientX > right - 84 && e.clientX < right - scrollbar;
    const overRail = this.el.contains(e.target as Node) || this.optTab.contains(e.target as Node);
    if (near || overRail) {
      clearTimeout(this.hideTimer);
      if (this.state === 'hidden' && !this.showTimer) {
        this.showTimer = setTimeout(() => {
          this.showTimer = undefined;
          this.show();
        }, 160) as unknown as number;
      }
    } else {
      clearTimeout(this.showTimer);
      this.showTimer = undefined;
      if (this.state === 'peek') this.scheduleHide();
    }
  }

  private scheduleHide() {
    clearTimeout(this.showTimer);
    this.showTimer = undefined;
    if (this.state !== 'peek' || !this.flyout.hidden) return;
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (this.state === 'peek') this.setState('hidden');
    }, 700) as unknown as number;
  }

  // ---------------------------------------------------------------- tools

  private isOn(name: ToolName) {
    return this.ann.annotating && this.ann.toolName === name;
  }

  /** Whether this click is the second of a double-click on the same tool. */
  private isDouble(name: ToolName) {
    const now = performance.now(), double = this.clicked.name === name && now - this.clicked.at < DOUBLE_MS;
    this.clicked = { name: double ? '' : name, at: now };
    return double;
  }

  /** A click turns a tool on, another turns it off again. Its options: the button beside it, right-click, or a double-click. */
  private onTool(name: ToolName) {
    if (this.isDouble(name)) {
      if (!this.isOn(name)) this.actions.activate(name);
      this.showFull();
      return this.openFlyout(name);
    }
    if (this.isOn(name)) return this.actions.done();
    const wasOpen = !!this.flyoutFor;
    this.actions.activate(name);
    this.showFull(); // a tool picked on the rail keeps the rail open
    if (wasOpen) this.openFlyout(name);
  }

  /** Title-bar quick tool: draw without the rail; another click turns it off. */
  private onQuick(name: ToolName) {
    const b = this.quick.get(name)!;
    if (this.isDouble(name)) {
      if (!this.ann.annotating) this.quiet = true;
      if (!this.isOn(name)) this.actions.activate(name);
      return this.openFlyout(name, b);
    }
    if (this.isOn(name)) return this.actions.done();
    const wasOpen = !!this.flyoutFor;
    if (!this.ann.annotating) this.quiet = true;
    this.actions.activate(name);
    if (wasOpen) this.openFlyout(name, b);
  }

  /** Shows the full rail (Annotate button, or a tool picked on the rail). */
  showFull() {
    this.quiet = false;
    if (this.ann.annotating) this.setState('active');
  }

  refresh() {
    for (const [name, b] of [...this.buttons, ...this.quick]) {
      const on = this.isOn(name), t = TOOLS.find(x => x.name === name)!;
      b.classList.toggle('on', on);
      b.title = `${t.label} (${t.key})${on ? ': click again to turn it off' : ''}`;
      b.setAttribute('aria-pressed', String(on));
      const ind = b.querySelector<HTMLElement>('.ind');
      if (ind) ind.style.setProperty('--c', toolColor(name));
    }
    this.doneBtn.disabled = !this.ann.annotating;
    if (this.flyoutFor && this.flyoutFor !== this.ann.toolName) this.closeFlyout();
    this.placeOptTab();
  }

  private refreshHistory() {
    this.undoBtn.disabled = !this.ann.canUndo;
    this.redoBtn.disabled = !this.ann.canRedo;
  }

  // ---------------------------------------------------------------- tool options flyout

  openFlyout(name: ToolName, anchor: HTMLElement | null = null) {
    this.flyoutFor = name;
    this.flyoutAnchor = anchor;
    this.renderFlyout();
    this.flyout.hidden = false;
    this.placeOptTab();
    this.positionFlyout();
  }

  /** Draws the open options again (after a setting changed elsewhere). */
  rerenderFlyout() {
    if (this.flyoutFor) this.renderFlyout();
  }

  get optionsOpen() { return !!this.flyoutFor; }

  closeFlyout() {
    this.flyoutFor = null;
    this.flyoutAnchor = null;
    this.flyout.hidden = true;
    this.placeOptTab();
  }

  private positionFlyout() {
    if (this.flyoutAnchor) {
      // Under the title-bar button, kept inside the stage.
      const sr = this.stage.getBoundingClientRect();
      const ar = this.flyoutAnchor.getBoundingClientRect();
      const fw = this.flyout.offsetWidth;
      const left = Math.max(8, Math.min(ar.left + ar.width / 2 - fw / 2 - sr.left, sr.width - fw - 8));
      this.flyout.style.top = '8px';
      this.flyout.style.left = left + 'px';
      this.flyout.style.right = 'auto';
      this.flyout.classList.add('from-top');
      return;
    }
    this.flyout.style.left = 'auto';
    this.flyout.classList.remove('from-top');
    const b = this.buttons.get(this.flyoutFor!);
    if (!b) return;
    const sr = this.stage.getBoundingClientRect();
    const br = b.getBoundingClientRect();
    const rr = this.el.getBoundingClientRect();
    const fh = this.flyout.offsetHeight;
    let top = br.top - sr.top - 10;
    top = Math.max(10, Math.min(top, sr.height - fh - 10));
    this.flyout.style.top = top + 'px';
    this.flyout.style.right = sr.right - rr.left + 10 + 'px';
  }

  private renderFlyout() {
    const el = this.flyout;
    clear(el);
    const name = this.flyoutFor!;
    const rerender = () => {
      saveToolSettings();
      if (name === 'pen' || name === 'highlighter' || name === 'laser') this.ann.setTool(name); // re-applies the tinted cursor
      this.renderFlyout();
      this.positionFlyout();
      this.refresh();
    };
    const title = TOOLS.find(t => t.name === name)?.label ?? '';
    el.append(h('div', { class: 'fly-title' }, title));
    switch (name) {
      case 'pen': {
        const s = toolSettings.pen;
        el.append(
          section('Colour', colorGrid(INK_COLORS, s.color, c => { s.color = c; rerender(); })),
          section('Thickness', slider(0.5, 16, 0.5, s.size, v => { s.size = v; saveToolSettings(); }, v => v.toFixed(1) + ' pt', s.color)),
          switchRow('Hold to make shapes', s.hold, v => { s.hold = v; saveToolSettings(); }),
          switchRow('Scribble to erase', s.scribble, v => { s.scribble = v; saveToolSettings(); }),
          switchRow('Circle to select', s.circle, v => { s.circle = v; saveToolSettings(); }),
          section('Favourites', penFavourites(rerender)),
        );
        break;
      }
      case 'highlighter': {
        const s = toolSettings.highlighter;
        el.append(
          section('Colour', colorGrid(HIGHLIGHT_COLORS, s.color, c => { s.color = c; rerender(); })),
          section('Thickness', slider(4, 40, 1, s.size, v => { s.size = v; saveToolSettings(); }, v => v + ' pt', s.color)),
          section('Opacity', slider(0.15, 0.8, 0.05, s.opacity, v => { s.opacity = v; saveToolSettings(); }, v => Math.round(v * 100) + '%')),
          switchRow('Hold to straighten', s.hold, v => { s.hold = v; saveToolSettings(); }),
        );
        break;
      }
      case 'eraser': {
        const s = toolSettings.eraser;
        el.append(
          section('Mode', segmented([
            { label: 'Partial', on: s.mode === 'partial', set: () => { s.mode = 'partial'; rerender(); } },
            { label: 'Whole stroke', on: s.mode === 'stroke', set: () => { s.mode = 'stroke'; rerender(); } },
          ])),
          section('Size', slider(6, 80, 1, s.size, v => { s.size = v; saveToolSettings(); }, v => v + ' px')),
        );
        break;
      }
      case 'shape': {
        const s = toolSettings.shape;
        const kinds = h('div', { class: 'kinds' });
        for (const k of SHAPES) {
          kinds.append(h('button', { type: 'button', class: 'kind' + (s.kind === k.kind ? ' on' : ''), title: k.label, 'aria-label': k.label, onclick: () => { s.kind = k.kind; rerender(); } }, icon(k.icon, 18)));
        }
        el.append(
          section('Shape', kinds),
          section('Colour', colorGrid(INK_COLORS, s.color, c => { s.color = c; rerender(); })),
          section('Line width', slider(0.5, 12, 0.5, s.size, v => { s.size = v; saveToolSettings(); }, v => v.toFixed(1) + ' pt')),
          section('Line style', h('div', { class: 'kinds dashes' }, ...DASHES.map(([id, label]) => h('button', {
            type: 'button', class: 'kind' + (s.dash === id ? ' on' : ''), title: label, 'aria-label': label, onclick: () => { s.dash = id; rerender(); },
          }, h('span', { class: 'line-style ' + id }))))),
          switchRow('Fill shape', s.fill, v => { s.fill = v; saveToolSettings(); }),
          switchRow('Snap to corners', s.snap, v => { s.snap = v; saveToolSettings(); }),
        );
        break;
      }
      case 'comment': {
        const s = toolSettings.comment;
        el.append(
          section('Colour', colorGrid(COMMENT_COLORS, s.color, c => { s.color = c; rerender(); })),
          h('div', { class: 'fly-note' }, 'Click the page to add a comment. Click a comment to read it, with this tool or any other.'),
        );
        break;
      }
      case 'voice': {
        el.append(h('div', { class: 'fly-note' }, 'Click the page to record a voice note there. Click a voice note to play it; click again to pause.'));
        break;
      }
      case 'laser': {
        const s = toolSettings.laser;
        el.append(
          laserPreview(() => s),
          section('Colour', colorGrid(LASER_COLORS, s.color, c => { s.color = c; rerender(); this.actions.laserChanged(); })),
          section('Fades after', slider(LASER_TIME.min, LASER_TIME.max, LASER_TIME.step, s.time, v => { s.time = v; saveToolSettings(); this.actions.laserChanged(); }, v => v.toFixed(1) + ' s')),
          section('Thickness', slider(LASER_SIZE.min, LASER_SIZE.max, LASER_SIZE.step, s.size, v => { s.size = v; saveToolSettings(); this.ann.setTool('laser'); }, v => v + ' px')),
          switchRow('Wait until I stop drawing', s.wait, v => { s.wait = v; saveToolSettings(); this.actions.laserChanged(); }),
          h('div', { class: 'fly-note' }, 'Press and move to point. Nothing is saved on the page.'),
        );
        break;
      }
      case 'measure': {
        const s = toolSettings.measure;
        const modes = h('div', { class: 'chips' });
        for (const [m, label] of [['distance', 'Distance'], ['area', 'Area']] as const) {
          modes.append(h('button', { type: 'button', class: 'chip' + (s.mode === m ? ' on' : ''), onclick: () => { s.mode = m; rerender(); } }, label));
        }
        const scale = measureHook.scale();
        el.append(
          section('Measure', modes),
          section('Colour', colorGrid(INK_COLORS, s.color, c => { s.color = c; rerender(); })),
          section('Scale', h('div', { class: 'scale-row' },
            h('span', { class: 'scale-now' }, `${formatScale(scale)} · ${scale.unit}`),
            h('button', { type: 'button', class: 'chip', onclick: () => this.actions.measureScale('line') }, 'From a line…'),
            h('button', { type: 'button', class: 'chip', onclick: () => this.actions.measureScale('type') }, 'Type it…'),
          )),
          h('div', { class: 'fly-note' }, s.mode === 'area'
            ? 'Click each corner. Double-click, or click the first corner, to close the area.'
            : 'Drag along what you want to measure. Hold Shift for steps of 15°.'),
        );
        break;
      }
      case 'snip': {
        const s = toolSettings.snip;
        el.append(
          switchRow('Include my annotations', s.annotations, v => { s.annotations = v; saveToolSettings(); }),
          h('div', { class: 'fly-note' }, 'Drag a box over the page. It goes to the clipboard as a sharp picture; paste it in Word, OneNote, an email or a chat.'),
        );
        break;
      }
      case 'text': {
        const s = toolSettings.text;
        const sizes = h('div', { class: 'chips' });
        for (const n of [10, 12, 14, 16, 20, 24, 32]) {
          sizes.append(h('button', { type: 'button', class: 'chip' + (s.size === n ? ' on' : ''), onclick: () => { s.size = n; rerender(); } }, String(n)));
        }
        el.append(section('Colour', colorGrid(INK_COLORS, s.color, c => { s.color = c; rerender(); })), section('Size', sizes));
        break;
      }
      case 'select': {
        const s = toolSettings.select;
        el.append(
          section('Mode', segmented([
            { label: 'Box', on: !s.lasso, set: () => { s.lasso = false; this.ann.applySelectMode(); rerender(); } },
            { label: 'Lasso', on: s.lasso, set: () => { s.lasso = true; this.ann.applySelectMode(); rerender(); } },
          ])),
          switchRow('Snap to objects', s.snap, v => { s.snap = v; saveToolSettings(); this.ann.applySelectMode(); }),
        );
        break;
      }
    }
  }

  // ---------------------------------------------------------------- selection bar

  renderSelbar() {
    const bar = this.selbar;
    const layer = this.ann.active;
    const sel = this.ann.selection;
    const editing = (layer?.canvas.getActiveObject() as any)?.isEditing;
    if (!layer || !sel.length || !this.ann.annotating || editing) {
      bar.hidden = true;
      return;
    }
    clear(bar);
    const single = sel.length === 1 ? sel[0] : null;
    if (single && (single.kind === 'equation' || single.kind === 'graph' || single.kind === 'comment')) {
      bar.append(h('button', { type: 'button', class: 'sb text', onclick: () => this.actions.edit(single) }, icon('edit', 16), h('span', {}, 'Edit')), h('div', { class: 'vsep' }));
    }
    if (single?.audio) {
      bar.append(h('button', { type: 'button', class: 'sb text', onclick: () => this.actions.play(single) }, icon('play', 16), h('span', {}, single.kind === 'voice' ? 'Play' : 'Play from here')), h('div', { class: 'vsep' }));
    }
    const recolorable = sel.filter(o => ['ink', 'shape', 'text', 'highlight', 'texthl'].includes(o.kind ?? ''));
    if (recolorable.length) {
      const cur = colorOf(recolorable[0]);
      const hl = recolorable.every(o => o.kind === 'highlight' || o.kind === 'texthl');
      const thin = hl && recolorable.every(o => o.mark);
      const btn = h('button', { type: 'button', class: 'sb', title: 'Colour', 'aria-label': 'Colour' }, h('span', { class: 'cdot', style: { '--c': cur } as any }));
      btn.addEventListener('click', () => palettePopover(btn, thin ? LINE_COLORS : hl ? HIGHLIGHT_COLORS : INK_COLORS, cur, c => this.ann.recolor(c)));
      bar.append(btn, h('div', { class: 'vsep' }));
    }
    if (sel.every(o => o.kind === 'text')) {
      bar.append(
        h('button', { type: 'button', class: 'sb text-size', title: 'Smaller text', 'aria-label': 'Smaller text', onclick: () => this.ann.resizeText(-1) }, 'A−'),
        h('button', { type: 'button', class: 'sb text-size larger', title: 'Larger text', 'aria-label': 'Larger text', onclick: () => this.ann.resizeText(1) }, 'A+'),
        h('div', { class: 'vsep' }));
    }
    const locked = sel.every(o => o.locked);
    bar.append(
      this.sb('copy', 'Duplicate (Ctrl+D)', () => void this.ann.duplicate()),
      this.sb('forward', 'Bring forward (Ctrl+])', () => this.ann.reorder('forward')),
      this.sb('backward', 'Send backward (Ctrl+[)', () => this.ann.reorder('backward')),
      this.sb(locked ? 'unlock' : 'lock', locked ? 'Unlock' : 'Lock', () => this.ann.toggleLock(), locked ? 'on' : ''),
      h('div', { class: 'vsep' }),
      this.sb('trash', 'Delete (Del)', () => this.ann.deleteSelection(), 'danger'),
    );
    bar.hidden = false;
    this.positionSelbar();
  }

  positionSelbar() {
    if (this.selbar.hidden) return;
    const r = this.ann.active?.selectionClientRect();
    if (!r) {
      this.selbar.hidden = true;
      return;
    }
    const sr = this.stage.getBoundingClientRect();
    const bw = this.selbar.offsetWidth, bh = this.selbar.offsetHeight;
    let x = r.left + r.width / 2 - bw / 2 - sr.left;
    let y = r.top - sr.top - bh - 14;
    if (y < 8) y = r.bottom - sr.top + 14;
    x = Math.max(8, Math.min(x, sr.width - bw - 72));
    y = Math.max(8, Math.min(y, sr.height - bh - 8));
    this.selbar.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  private sb(name: string, title: string, onClick: () => void, cls = '') {
    return h('button', { type: 'button', class: 'sb ' + cls, title, 'aria-label': title, onclick: onClick }, icon(name, 16));
  }
}

// ---------------------------------------------------------------- small controls

function toolColor(name: ToolName) {
  switch (name) {
    case 'pen': return toolSettings.pen.color;
    case 'highlighter': return toolSettings.highlighter.color;
    case 'shape': return toolSettings.shape.color;
    case 'text': return toolSettings.text.color;
    case 'laser': return toolSettings.laser.color;
    case 'comment': return toolSettings.comment.color;
    case 'measure': return toolSettings.measure.color;
    default: return 'transparent';
  }
}

function colorOf(o: FabricObject): string {
  const c = (o.kind === 'shape' ? o.stroke : o.fill) as string;
  return typeof c === 'string' ? c.slice(0, 7) : '#000000';
}

function section(label: string, ...content: Node[]) {
  return h('div', { class: 'fly-sec' }, h('div', { class: 'fly-lbl' }, label), ...content);
}

function colorGrid(colors: string[], current: string, set: (c: string) => void) {
  const g = h('div', { class: 'swatches', role: 'radiogroup' });
  const cur = current.toLowerCase();
  for (const c of colors) {
    g.append(h('button', {
      type: 'button',
      class: 'swatch' + (c.toLowerCase() === cur ? ' on' : ''),
      style: { '--c': c } as any,
      title: c,
      'aria-label': c,
      role: 'radio',
      'aria-checked': String(c.toLowerCase() === cur),
      onclick: () => set(c),
    }));
  }
  const custom = !colors.some(c => c.toLowerCase() === cur);
  const input = h('input', { type: 'color', value: current.slice(0, 7), title: 'Custom colour', 'aria-label': 'Custom colour', class: 'swatch custom' + (custom ? ' on' : '') });
  if (custom) input.style.setProperty('--c', current);
  input.addEventListener('change', () => set(input.value));
  g.append(input);
  return g;
}

function slider(min: number, max: number, step: number, value: number, set: (v: number) => void, fmt: (v: number) => string, dotColor?: string) {
  const out = h('span', { class: 'val' }, fmt(value));
  const input = h('input', { type: 'range', min, max, step, value });
  const pct = () => ((Number(input.value) - min) / (max - min)) * 100 + '%';
  input.style.setProperty('--p', pct());
  const dot = dotColor ? h('span', { class: 'size-dot', style: { '--c': dotColor } as any }) : null;
  const sizeDot = () => {
    if (!dot) return;
    const s = Math.max(2, Math.min(22, Number(input.value) * 1.2));
    dot.style.width = dot.style.height = s + 'px';
  };
  sizeDot();
  input.addEventListener('input', () => {
    out.textContent = fmt(Number(input.value));
    input.style.setProperty('--p', pct());
    sizeDot();
    set(Number(input.value));
  });
  return h('div', { class: 'slider' }, input, dot ? h('span', { class: 'dot-box' }, dot) : null, out);
}

function segmented(items: { label: string; on: boolean; set: () => void }[]) {
  const g = h('div', { class: 'segmented', role: 'radiogroup' });
  for (const it of items) g.append(h('button', { type: 'button', class: it.on ? 'on' : '', role: 'radio', 'aria-checked': String(it.on), onclick: it.set }, it.label));
  return g;
}

function switchRow(label: string, on: boolean, set: (v: boolean) => void) {
  const input = h('input', { type: 'checkbox', role: 'switch', checked: on });
  input.addEventListener('change', () => set(input.checked));
  return h('label', { class: 'switch-row' }, h('span', {}, label), h('span', { class: 'switch' }, input, h('span', { class: 'track' })));
}

export function palettePopover(anchor: HTMLElement, colors: string[], current: string, set: (c: string) => void) {
  if (onlyCloses(anchor)) return;
  document.querySelector('.pop-palette')?.remove();
  const pop = h('div', { class: 'menu pop-palette' });
  pop.append(colorGrid(colors, current, c => {
    pop.remove();
    set(c);
  }));
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(6, Math.min(r.left + r.width / 2 - pop.offsetWidth / 2, innerWidth - pop.offsetWidth - 6)) + 'px';
  pop.style.top = (r.bottom + 8 + pop.offsetHeight > innerHeight ? r.top - pop.offsetHeight - 8 : r.bottom + 8) + 'px';
  setTimeout(() => {
    const off = (e: Event) => {
      if (!pop.contains(e.target as Node)) {
        closedByPress(anchor, e);
        pop.remove();
        document.removeEventListener('pointerdown', off, true);
      }
    };
    document.addEventListener('pointerdown', off, true);
  });
}

/** Favourite pens: click one to use it, right-click to remove it, + saves the current pen. */
function penFavourites(rerender: () => void) {
  const s = toolSettings.pen;
  const row = h('div', { class: 'favs', role: 'group', 'aria-label': 'Favourite pens' });
  s.favs.forEach((f, i) => {
    const on = f.color.toLowerCase() === s.color.toLowerCase() && f.size === s.size;
    const dot = Math.max(4, Math.min(18, 3 + f.size * 1.6));
    const b = h('button', {
      type: 'button',
      class: 'fav' + (on ? ' on' : ''),
      title: `${i + 1}: ${f.size} pt (key ${i + 1}). Right-click to remove.`,
      'aria-label': `Favourite pen ${i + 1}`,
      onclick: () => { s.color = f.color; s.size = f.size; rerender(); },
    }, h('span', { class: 'fav-dot', style: { background: f.color, width: dot + 'px', height: dot + 'px' } }), h('span', { class: 'fav-n' }, String(i + 1)));
    b.addEventListener('contextmenu', e => {
      e.preventDefault();
      s.favs.splice(i, 1);
      rerender();
    });
    row.append(b);
  });
  const dup = s.favs.some(f => f.color.toLowerCase() === s.color.toLowerCase() && f.size === s.size);
  if (s.favs.length < MAX_FAVS) {
    row.append(h('button', {
      type: 'button',
      class: 'fav add',
      title: dup ? 'This pen is already a favourite' : 'Save this pen as a favourite',
      'aria-label': 'Save this pen as a favourite',
      disabled: dup,
      onclick: () => { s.favs.push({ color: s.color, size: s.size }); rerender(); },
    }, '+'));
  }
  return row;
}
