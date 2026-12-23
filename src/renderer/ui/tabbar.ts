// The tab strip under the title bar: one tab per open document. It shows only while two or more
// documents are open, so a single PDF keeps the clean reading layout. Notes have one of their own.
import { clear, h, icon } from './dom';
import { showMenu } from './overlay';

export interface TabItem {
  id: number;
  name: string;
  /** Full path, shown as the tooltip. Empty for untitled documents. */
  path: string;
  dirty: boolean;
}

export interface TabBarActions {
  select(id: number): void;
  close(id: number): void;
  closeOthers(id: number): void;
  /** Opens the tab closed last again. */
  reopen: () => void;
  canReopen: () => boolean;
  showInFolder(id: number): void;
  open(): void;
  /** Dragged to another place: in front of the tab `before`, or to the end. Without it tabs can't be dragged. */
  move?(id: number, before: number | null): void;
}

const DRAG = 'text/x-ink-tab';

export class TabBar {
  readonly el: HTMLElement;
  private list: HTMLElement;

  private items: TabItem[] = [];

  constructor(private actions: TabBarActions, private opts = { add: 'Open a PDF in a new tab (Ctrl+O)', label: 'Open documents', min: () => 2 }) {
    this.list = h('div', { class: 'tab-list', role: 'tablist', 'aria-label': opts.label });
    const add = h('button', { type: 'button', class: 'tab-new', title: opts.add, 'aria-label': opts.add.replace(/ \(.*/, ''), onclick: () => actions.open() }, icon('plus', 16));
    this.el = h('div', { class: 'tabbar' }, this.list, add);
    // The wheel scrolls a long row of tabs sideways.
    this.list.addEventListener('wheel', e => {
      if (!e.deltaY || this.list.scrollWidth <= this.list.clientWidth) return;
      e.preventDefault();
      this.list.scrollLeft += e.deltaY;
    }, { passive: false });
    this.el.hidden = true;
  }

  render(items: TabItem[], active: number) {
    this.el.hidden = items.length < this.opts.min();
    const same = items.length === this.items.length && items.every((it, i) => it.id === this.items[i].id) && this.list.childElementCount === items.length;
    this.items = items;
    if (same) items.forEach((it, i) => this.update(this.list.children[i] as HTMLElement, it, it.id === active));
    else {
      clear(this.list);
      for (const it of items) this.list.append(this.make(it, it.id === active));
    }
    if (!this.el.hidden) this.list.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private update(tab: HTMLElement, it: TabItem, on: boolean) {
    tab.classList.toggle('on', on);
    tab.classList.toggle('dirty', it.dirty);
    tab.tabIndex = on ? 0 : -1;
    tab.setAttribute('aria-selected', String(on));
    tab.title = it.path || it.name;
    tab.querySelector('.tab-name')!.textContent = it.name;
    tab.querySelector('.tab-dot')!.setAttribute('aria-label', it.dirty ? 'Edited' : '');
    tab.querySelector('.tab-x')!.setAttribute('aria-label', `Close ${it.name}`);
  }

  private make(it: TabItem, on: boolean): HTMLElement {
    const tab = h('div', {
      class: 'tab' + (on ? ' on' : '') + (it.dirty ? ' dirty' : ''),
      role: 'tab',
      tabindex: on ? '0' : '-1',
      'aria-selected': String(on),
      'data-tab': String(it.id),
      title: it.path || it.name,
    },
      h('span', { class: 'tab-name' }, it.name),
      h('span', { class: 'tab-dot', 'aria-label': it.dirty ? 'Edited' : '' }),
      h('button', {
        type: 'button',
        class: 'tab-x',
        title: 'Close tab (Ctrl+W)',
        'aria-label': `Close ${it.name}`,
        onclick: (e: MouseEvent) => {
          e.stopPropagation();
          this.actions.close(it.id);
        },
      }, icon('close', 14)),
    );
    tab.addEventListener('pointerdown', e => {
      if (e.button === 0 && !(e.target as HTMLElement).closest('.tab-x')) this.actions.select(it.id);
    });
    // Middle click closes, like in a browser.
    tab.addEventListener('auxclick', e => {
      if (e.button !== 1) return;
      e.preventDefault();
      this.actions.close(it.id);
    });
    tab.addEventListener('mousedown', e => {
      if (e.button === 1) e.preventDefault(); // no autoscroll
    });
    tab.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this.actions.select(it.id);
      }
    });
    tab.addEventListener('contextmenu', e => {
      e.preventDefault();
      showMenu({ x: e.clientX, y: e.clientY }, [
        { label: 'Close tab', icon: 'close', hint: 'Ctrl+W', action: () => this.actions.close(it.id) },
        { label: 'Close other tabs', disabled: this.items.length < 2, action: () => this.actions.closeOthers(it.id) },
        { label: 'Open closed tab again', icon: 'undo', hint: 'Ctrl+Shift+T', disabled: !this.actions.canReopen(), action: () => this.actions.reopen() },
        { separator: true },
        { label: 'Show in folder', icon: 'folderOpen', disabled: !this.items.find(x => x.id === it.id)?.path, action: () => this.actions.showInFolder(it.id) },
      ]);
    });
    if (this.actions.move) this.dragging(tab, it.id);
    return tab;
  }

  private dragging(tab: HTMLElement, id: number) {
    tab.draggable = true;
    const half = (e: DragEvent) => { const r = tab.getBoundingClientRect(); return e.clientX > r.left + r.width / 2; };
    const clean = () => tab.classList.remove('drop-left', 'drop-right');
    tab.addEventListener('dragstart', e => { e.dataTransfer!.setData(DRAG, String(id)); e.dataTransfer!.effectAllowed = 'move'; });
    tab.addEventListener('dragover', e => {
      if (!e.dataTransfer?.types.includes(DRAG)) return;
      e.preventDefault();
      clean();
      tab.classList.add(half(e) ? 'drop-right' : 'drop-left');
    });
    tab.addEventListener('dragleave', clean);
    tab.addEventListener('drop', e => {
      const from = Number(e.dataTransfer?.getData(DRAG));
      clean();
      if (!from) return;
      e.preventDefault();
      e.stopPropagation();
      const next = this.items[this.items.findIndex(x => x.id === id) + 1]?.id ?? null;
      this.actions.move!(from, half(e) ? next : id);
    });
  }
}
