// Export a note as PDF: the finished note (HTML made by the notes view) is loaded in a hidden window
// that runs no scripts, and Chromium prints it to a PDF with real, selectable text.
import { BrowserWindow, ipcMain } from 'electron';
import { randomUUID } from 'node:crypto';
import { saveErrorMessage, writeAtomic } from './fileio';

const jobs = new Map<string, string>();
const PREFIX = '/note-export/';
const CSP = "default-src 'none'; img-src data: https:; style-src 'unsafe-inline'";

/** The page for a running export, asked for by the app's own protocol handler. Null for other addresses. */
export function notePage(pathname: string): Response | null {
  if (!pathname.startsWith(PREFIX)) return null;
  const html = jobs.get(pathname.slice(PREFIX.length));
  return html === undefined
    ? new Response('Not found', { status: 404 })
    : new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP } });
}

export function wireNotePdf(scheme: string) {
  ipcMain.handle('note:to-pdf', async (_e, html: string, target: string) => {
    if (typeof html !== 'string' || typeof target !== 'string' || !/\.pdf$/i.test(target)) return { ok: false, error: 'Not a PDF file name.' };
    const id = randomUUID();
    jobs.set(id, html);
    const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
    try {
      // Links in the note must not take this window anywhere.
      w.webContents.on('will-navigate', e => e.preventDefault());
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      // A picture from a website that never answers must not hold the export for ever.
      const loaded = w.loadURL(`${scheme}://bundle${PREFIX}${id}`);
      await Promise.race([loaded, new Promise(r => setTimeout(r, 20000))]);
      const pdf = await w.webContents.printToPDF({
        pageSize: 'A4',
        printBackground: true,
        margins: { top: 0.8, bottom: 0.8, left: 0.85, right: 0.85 },
        generateTaggedPDF: true,
        generateDocumentOutline: true,
      });
      await writeAtomic(target, pdf);
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: saveErrorMessage(err) };
    } finally {
      jobs.delete(id);
      if (!w.isDestroyed()) w.destroy();
    }
  });
}
