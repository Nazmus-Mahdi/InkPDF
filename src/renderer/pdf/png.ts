// A canvas as a PNG, without waiting. `toBlob` puts the work off until the window is idle, which takes seconds when
// it is busy, minimized or behind others; a picture in a note, a copied area or a save must not depend on that.

/** Above this many pixels the window would stop for too long: then the browser may take its time. */
const AT_ONCE = 9e6;

export async function pngOf(canvas: HTMLCanvasElement): Promise<Blob | null> {
  if (canvas.width * canvas.height > AT_ONCE) return new Promise(res => canvas.toBlob(res, 'image/png'));
  const url = canvas.toDataURL('image/png'), head = 'data:image/png;base64,';
  if (!url.startsWith(head)) return null;
  const text = atob(url.slice(head.length)), bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return new Blob([bytes], { type: 'image/png' });
}
