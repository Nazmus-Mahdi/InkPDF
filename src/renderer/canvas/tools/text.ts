// Text tool: click empty space to start a text box; click a text box to edit it.
import { Textbox, type TPointerEventInfo } from 'fabric';
import type { Surface as Board } from '../surface';
import { toolSettings } from '../settings';
import type { Tool } from '../tool';

export const TEXT_FONT = '"Segoe UI", system-ui, sans-serif';

export class TextTool implements Tool {
  readonly name = 'text' as const;
  fabricInput = true;
  cursor = 'text';
  private off: (() => void)[] = [];

  constructor(private board: Board) {}

  /** The press that ends typing in a text box only does that: it doesn't start another box. */
  private wasTyping = false;

  activate(b: Board) {
    this.off = [
      b.canvas.on('mouse:down:before', () => { this.wasTyping = !!(b.canvas.getActiveObject() as Textbox | undefined)?.isEditing; }),
      b.canvas.on('mouse:down', e => this.onDown(e)),
    ];
  }

  deactivate(b: Board) {
    this.off.forEach(f => f());
    this.off = [];
    const a = b.canvas.getActiveObject() as Textbox | undefined;
    if (a?.isEditing) a.exitEditing();
  }

  private onDown(e: TPointerEventInfo) {
    const c = this.board.canvas;
    if (e.target) return;
    if (this.wasTyping) {
      // Fabric may have ended the typing already.
      const active = c.getActiveObject() as Textbox | undefined;
      if (active?.isEditing) active.exitEditing();
      c.discardActiveObject();
      c.requestRenderAll();
      return;
    }
    const p = e.scenePoint;
    const t = new Textbox('', {
      left: p.x,
      top: p.y - toolSettings.text.size * 0.6,
      originX: 'left',
      originY: 'top',
      width: Math.max(160, 240 / this.board.zoom),
      fontSize: toolSettings.text.size,
      fill: toolSettings.text.color,
      fontFamily: TEXT_FONT,
      lineHeight: 1.25,
      kind: 'text',
    } as any);
    c.add(t);
    c.setActiveObject(t);
    t.enterEditing();
    c.requestRenderAll();
  }
}

export class HandTool implements Tool {
  readonly name = 'hand' as const;
  fabricInput = false;
  cursor = 'grab';
  activate() {}
  deactivate() {}
}
