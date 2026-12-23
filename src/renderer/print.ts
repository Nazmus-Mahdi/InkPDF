// Print window: renders each page of the annotated document as an image (about 200 dpi),
// one image per printed sheet, then tells the main process to open the print dialog.
import { pngOf } from './pdf/png';
import { pdfjsLib, PDF_DATA } from './pdf/pdfjs';

const api = (window as any).ink;
const DPI = 200;

async function run() {
  const bytes: Uint8Array | null = await api.printJob();
  if (!bytes) throw new Error('Nothing to print.');
  const doc = await pdfjsLib.getDocument({ data: bytes, ...PDF_DATA } as any).promise;
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: DPI / 72 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    await page.render({ canvas, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE_STORAGE, intent: 'print' } as any).promise;
    const blob = (await pngOf(canvas))!;
    const img = new Image();
    img.src = URL.createObjectURL(blob);
    await img.decode();
    const div = document.createElement('div');
    div.className = 'pg';
    div.append(img);
    document.body.append(div);
    page.cleanup();
  }
  await doc.loadingTask.destroy();
}

run().then(() => api.printReady(), err => api.printReady(String(err?.message ?? err)));
