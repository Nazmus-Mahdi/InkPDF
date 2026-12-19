// A whole page as a PNG picture, with or without the annotations (Save pages as pictures).
import { FabricImage, StaticCanvas, util, type FabricObject } from 'fabric';
import type { PDFPageProxy } from 'pdfjs-dist';

/** Pictures larger than this many pixels are made at a lower resolution. */
const MAX_PX = 40e6;

/**
 * Renders one page at `dpi`. `objects` are the page's annotations as stored (scene units are
 * points of the page as shown, the same as pdf.js's viewport at scale 1).
 */
export async function pagePng(page: PDFPageProxy, objects: string[] | undefined, dpi: number): Promise<Uint8Array> {
  const vp1 = page.getViewport({ scale: 1 });
  let k = dpi / 72;
  k = Math.min(k, Math.sqrt(MAX_PX / (vp1.width * vp1.height)));
  const vp = page.getViewport({ scale: k });
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(vp.width));
  out.height = Math.max(1, Math.round(vp.height));
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);
  await page.render({ canvasContext: ctx, canvas: out, viewport: vp }).promise;
  let pic = out;
  let sc: StaticCanvas | null = null;
  if (objects?.length) {
    // The page goes under the annotations as the background, so highlighters multiply with
    // the text below them, as on screen.
    pic = document.createElement('canvas');
    sc = new StaticCanvas(pic, { width: out.width, height: out.height, enableRetinaScaling: false, renderOnAddRemove: false });
    sc.backgroundImage = new FabricImage(out, { left: 0, top: 0, originX: 'left', originY: 'top' });
    sc.backgroundVpt = false;
    sc.setViewportTransform([k, 0, 0, k, 0, 0]);
    const objs = await util.enlivenObjects<FabricObject>(objects.map(s => JSON.parse(s)));
    for (const o of objs) sc.add(o);
    sc.renderAll();
  }
  const blob = await new Promise<Blob | null>(res => pic.toBlob(res, 'image/png'));
  void sc?.dispose();
  if (!blob) throw new Error('The picture could not be made.');
  return new Uint8Array(await blob.arrayBuffer());
}
