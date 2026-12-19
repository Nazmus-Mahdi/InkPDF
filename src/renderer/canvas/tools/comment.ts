// Sticky-note comments: click the page to pin a small note icon and type a comment.
// Saved as standard PDF Text annotations (the "sticky notes" of Acrobat and Edge), so other
// readers show the icon and open the text in a popup.
import { Path } from 'fabric';
import type { Surface as Board } from '../surface';
import { toolSettings } from '../settings';
import type { Tool } from '../tool';

/** A speech bubble in a 20 × 21 box, with two text lines inside. */
const BUBBLE = 'M3 0 H17 Q20 0 20 3 V13 Q20 16 17 16 H9 L4 21 V16 H3 Q0 16 0 13 V3 Q0 0 3 0 Z M5 5.5 H15 M5 10 H12';

export const COMMENT_COLORS = ['#ffd335', '#7ee081', '#6cc4ff', '#ff8ac6', '#ffb347'];

/** The note icon for a comment, with its tip at (x, y). */
export function makeComment(x: number, y: number, note: string, color = toolSettings.comment.color): Path {
  const p = new Path(BUBBLE, {
    left: x - 4,
    top: y - 21,
    originX: 'left',
    originY: 'top',
    fill: color,
    stroke: '#3b3b3b',
    strokeWidth: 0.9,
    strokeLineJoin: 'round',
    strokeLineCap: 'round',
    kind: 'comment',
    note,
  } as any);
  // A note keeps its size, like the sticky notes of other readers.
  p.set({ hasControls: false, lockScalingX: true, lockScalingY: true, lockRotation: true });
  return p;
}

export class CommentTool implements Tool {
  readonly name = 'comment' as const;
  fabricInput = false;
  cursor = 'copy';

  constructor(private board: Board) {}

  activate() {}
  deactivate() {}

  private at: { x: number; y: number } | null = null;

  down(_e: PointerEvent, p: { x: number; y: number }) {
    this.at = { x: p.x, y: p.y };
  }

  // The editor opens after the click has finished: opened earlier, the click would land on
  // the dialog's backdrop and close it again.
  up() {
    const p = this.at;
    this.at = null;
    if (!p) return;
    const o = makeComment(p.x, p.y, '');
    this.board.canvas.add(o);
    this.board.commit();
    setTimeout(() => this.board.editNew?.(o), 60);
  }
}
