// The small icons pinned to a page: comments and voice notes. One click opens or plays them,
// while reading and with every tool that isn't for removing or measuring.
import type { FabricObject } from 'fabric';
import type { ToolName } from './tool';

type Point = { x: number; y: number };
interface Layer { readonly zoom: number; readonly canvas: { getObjects(): FabricObject[] } }

export const isIcon = (o: FabricObject) => o.kind === 'comment' || o.kind === 'voice';

/** With these tools a press on an icon belongs to the tool (erase it, copy it, measure from it). */
export const KEEPS_PRESS = new Set<ToolName>(['eraser', 'snip', 'measure', 'laser']);

/** The comment or voice note under a scene point, the topmost first. */
export function iconAt(l: Layer, p: Point): FabricObject | null {
  const tol = 3 / l.zoom, list = l.canvas.getObjects();
  for (let i = list.length - 1; i >= 0; i--) {
    const o = list[i];
    if (!isIcon(o) || o.visible === false) continue;
    const r = o.getBoundingRect();
    if (p.x >= r.left - tol && p.x <= r.left + r.width + tol && p.y >= r.top - tol && p.y <= r.top + r.height + tol) return o;
  }
  return null;
}

/** The tooltip of an icon. */
export function iconTip(o: FabricObject): string {
  if (o.kind === 'voice') return `Voice note${o.note ? ` (${o.note})` : ''}. Click to play or pause.`;
  const t = (o.note ?? '').trim();
  return t.length > 300 ? t.slice(0, 300) + '…' : t || 'Comment';
}
