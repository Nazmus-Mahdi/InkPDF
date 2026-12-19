// When a page is turned by a quarter turn, its scene (PDF points in the page's own upright
// view) turns with it, so annotations are turned the same way to stay on the same words.
import { util, type FabricObject, type TMat2D } from 'fabric';

/**
 * Turns serialized objects with their page. `w` and `h` are the page's scene size before the turn.
 * Clockwise, a point (x, y) moves to (h − y, x); counterclockwise to (y, w − x).
 */
export async function rotateObjects(list: string[], dir: 1 | -1, w: number, h: number): Promise<string[]> {
  if (!list.length) return [];
  const objs = await util.enlivenObjects<FabricObject>(list.map(s => JSON.parse(s)));
  const m: TMat2D = dir > 0 ? [0, 1, -1, 0, h, 0] : [0, -1, 1, 0, 0, w];
  return objs.map(o => {
    util.addTransformToObject(o, m);
    o.setCoords();
    return JSON.stringify(o.toObject());
  });
}
