// Select tool: Fabric box selection, or a free-hand lasso drawn on empty space.
import { ActiveSelection, Point, type FabricObject, type TPointerEventInfo } from 'fabric';
import type { Surface as Board } from '../surface';
import { toolSettings } from '../settings';
import type { Tool } from '../tool';
import { inkScenePoints } from './ink';

type P = { x: number; y: number };

export class SelectTool implements Tool {
  readonly name = 'select' as const;
  fabricInput = true;
  cursor = 'default';
  private lasso: P[] | null = null;
  private off: (() => void)[] = [];

  constructor(private board: Board) {}

  activate(b: Board) {
    const c = b.canvas;
    this.applyMode();
    this.off = [
      c.on('mouse:down', e => this.onDown(e)),
      c.on('mouse:move', e => this.onMove(e)),
      c.on('mouse:up', () => this.onUp()),
    ];
  }

  deactivate(b: Board) {
    this.off.forEach(f => f());
    this.off = [];
    this.lasso = null;
    b.clearTop();
  }

  applyMode() {
    this.board.canvas.selection = !toolSettings.select.lasso;
  }

  private onDown(e: TPointerEventInfo) {
    if (!toolSettings.select.lasso || e.target) return;
    const p = e.scenePoint;
    this.lasso = [{ x: p.x, y: p.y }];
  }

  private onMove(e: TPointerEventInfo) {
    if (!this.lasso) return;
    const p = e.scenePoint;
    this.lasso.push({ x: p.x, y: p.y });
    const ctx = this.board.topContext();
    const z = this.board.zoom;
    ctx.beginPath();
    this.lasso.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
    ctx.closePath();
    ctx.fillStyle = 'rgba(15,108,189,0.07)';
    ctx.fill();
    ctx.setLineDash([5 / z, 4 / z]);
    ctx.lineWidth = 1.2 / z;
    ctx.strokeStyle = '#0f6cbd';
    ctx.stroke();
    ctx.restore();
  }

  private onUp() {
    const poly = this.lasso;
    this.lasso = null;
    if (!poly) return;
    this.board.clearTop();
    if (poly.length < 3) return;
    const c = this.board.canvas;
    const hits = c.getObjects().filter(o => o.selectable !== false && inPolygon(o, poly));
    c.discardActiveObject();
    if (hits.length === 1) c.setActiveObject(hits[0]);
    else if (hits.length > 1) c.setActiveObject(new ActiveSelection(hits, { canvas: c }));
    c.requestRenderAll();
  }
}

export function inPolygon(o: FabricObject, poly: P[]): boolean {
  const s = inkScenePoints(o);
  if (s) {
    // A stroke is selected when most of its points are inside the lasso.
    let inside = 0;
    for (const p of s.pts) if (pointInPolygon(p[0], p[1], poly)) inside++;
    return inside / s.pts.length >= 0.5;
  }
  const c = o.getCenterPoint();
  if (pointInPolygon(c.x, c.y, poly)) return true;
  const corners = o.getCoords();
  return corners.filter((q: Point) => pointInPolygon(q.x, q.y, poly)).length >= 2;
}

function pointInPolygon(x: number, y: number, poly: P[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
