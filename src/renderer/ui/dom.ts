import {
  createElement,
  type IconNode,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpToLine,
  ClipboardPaste,
  FilePlus,
  FileMinus,
  Infinity as InfinityIcon,
  FileImage,
  Fullscreen,
  MoveVertical,
  RotateCcwSquare,
  RotateCwSquare,
  BookOpen,
  Bookmark as BookmarkIcon,
  BringToFront,
  CaseSensitive,
  ChartSpline,
  Blinds,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Clock,
  Quote,
  Columns2,
  Copy,
  CornerDownLeft,
  ScanSearch,
  Download,
  Ellipsis,
  Eye,
  EyeOff,
  Eraser,
  ArrowLeft,
  FilePlus2,
  FileText,
  FolderOpen,
  Hand,
  MessageSquareText,
  RulerDimensionLine,
  Hash,
  Highlighter,
  Image,
  Signature,
  Info,
  ScanLine,
  Keyboard,
  Ruler as RulerIcon,
  Lasso,
  Laser,
  Scissors,
  ListTree,
  Lock,
  LockOpen,
  Magnet,
  Minus,
  MousePointer2,
  MoveHorizontal,
  PanelLeft,
  Pen,
  PenLine,
  Plus,
  Printer,
  Presentation,
  Redo2,
  Save,
  Search,
  SendToBack,
  Shapes,
  Sigma,
  Slash,
  Square,
  Stamp,
  SquarePen,
  SunMoon,
  Trash2,
  Triangle,
  Type,
  Undo2,
  WholeWord,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide';

const ICONS: Record<string, IconNode> = {
  newPdf: FilePlus,
  pageAdd: FilePlus,
  pageRemove: FileMinus,
  canvas: InfinityIcon,
  back: ArrowDownToLine,
  arrow: ArrowRight,
  front: ArrowUpToLine,
  book: BookOpen,
  bookmark: BookmarkIcon,
  forward: BringToFront,
  caseSensitive: CaseSensitive,
  graph: ChartSpline,
  cover: Blinds,
  check: Check,
  chevronDown: ChevronDown,
  prev: ChevronLeft,
  next: ChevronRight,
  chevronUp: ChevronUp,
  ellipse: Circle,
  clock: Clock,
  quote: Quote,
  twoPage: Columns2,
  copy: Copy,
  export: Download,
  more: Ellipsis,
  eye: Eye,
  eyeOff: EyeOff,
  eraser: Eraser,
  backArrow: ArrowLeft,
  newWindow: FilePlus2,
  file: FileText,
  folderOpen: FolderOpen,
  hand: Hand,
  comment: MessageSquareText,
  measure: RulerDimensionLine,
  pageNumbers: Hash,
  highlighter: Highlighter,
  image: Image,
  signature: Signature,
  info: Info,
  focus: ScanLine,
  keyboard: Keyboard,
  ruler: RulerIcon,
  lasso: Lasso,
  laser: Laser,
  snip: Scissors,
  outline: ListTree,
  lock: Lock,
  unlock: LockOpen,
  magnet: Magnet,
  minus: Minus,
  select: MousePointer2,
  fitWidth: MoveHorizontal,
  sidebar: PanelLeft,
  pen: Pen,
  annotate: PenLine,
  plus: Plus,
  print: Printer,
  present: Presentation,
  redo: Redo2,
  rotateLeft: RotateCcwSquare,
  rotateRight: RotateCwSquare,
  save: Save,
  fitPage: MoveVertical,
  fullscreen: Fullscreen,
  paste: ClipboardPaste,
  imageFile: FileImage,
  search: Search,
  backward: SendToBack,
  shape: Shapes,
  equation: Sigma,
  line: Slash,
  rect: Square,
  stamp: Stamp,
  edit: SquarePen,
  theme: SunMoon,
  trash: Trash2,
  triangle: Triangle,
  text: Type,
  undo: Undo2,
  wholeWord: WholeWord,
  newline: CornerDownLeft,
  zoombox: ScanSearch,
  close: X,
  zoomIn: ZoomIn,
  zoomOut: ZoomOut,
};

export function icon(name: string, size = 16): SVGElement {
  const el = createElement(ICONS[name] ?? ICONS.more);
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('stroke-width', '1.6');
  el.setAttribute('aria-hidden', 'true');
  return el;
}

type Attrs = Record<string, any>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Node | string | null | undefined | false)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') {
      for (const [p, val] of Object.entries(v)) {
        if (p.startsWith('--')) el.style.setProperty(p, String(val));
        else (el.style as any)[p] = val;
      }
    }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && typeof v !== 'string') (el as any)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** Square icon button with a tooltip. */
export function iconButton(name: string, title: string, onClick: (e: MouseEvent) => void, cls = ''): HTMLButtonElement {
  return h('button', { class: 'icon ' + cls, title, 'aria-label': title, type: 'button', onclick: onClick }, icon(name));
}

export function clear(el: Element) {
  while (el.firstChild) el.firstChild.remove();
}
