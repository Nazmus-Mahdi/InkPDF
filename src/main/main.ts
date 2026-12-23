// Ink PDF main process: windows, file access, saving, recent files, printing.
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeTheme, net, Notification, protocol, screen, shell } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { saveErrorMessage, writeAtomic } from './fileio';
import { CLIP_SCHEME, clipArg, clipText, isClip, parseClipLink } from './clip';
import { saveClip, wireVault } from './vault';
import { notePage, wireNotePdf } from './notePdf';
import { keepOffscreen } from './offscreen';

declare const __DEV__: boolean;

const SCHEME = 'app';
const TITLEBAR_H = 44;

// codeCache: the compiled script is kept between starts, so the app starts sooner (tools/build.mjs puts a
// hash in the script's address, so an update never uses the old one).
protocol.registerSchemesAsPrivileged([
  { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } },
]);

// A copy run from the source (development, tests) has its own ID. With the same one, Windows takes the
// Start-menu shortcut Electron makes for its notifications for Ink PDF, and shows the app as "Electron".
app.setAppUserModelId(app.isPackaged ? 'app.inkpdf.reader' : 'app.inkpdf.reader.dev');
// Tests record from Chromium's fake microphone (a beep), and never ask for permission.
if (process.env.INK_PDF_FAKE_MIC) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}
// Tests don't put windows on the screen (set INK_PDF_SHOW to watch one).
if (process.env.INK_PDF_OFFSCREEN && !process.env.INK_PDF_SHOW) keepOffscreen();
// Tests run with their own settings folder.
if (process.env.INK_PDF_USER_DATA) app.setPath('userData', process.env.INK_PDF_USER_DATA);

// ---------------------------------------------------------------- persisted state

const userData = () => app.getPath('userData');
const statePath = () => path.join(userData(), 'state.json');

interface State {
  recent: { path: string; opened: number }[];
  bounds?: { x: number; y: number; width: number; height: number; maximized: boolean };
  theme?: 'system' | 'light' | 'dark';
}

let state: State = { recent: [] };

function loadState() {
  try {
    state = { recent: [], ...JSON.parse(fs.readFileSync(statePath(), 'utf8')) };
  } catch {
    state = { recent: [] };
  }
}

let saveStateTimer: NodeJS.Timeout | undefined;
function saveState() {
  clearTimeout(saveStateTimer);
  saveStateTimer = setTimeout(() => {
    fs.mkdirSync(userData(), { recursive: true });
    fs.writeFileSync(statePath(), JSON.stringify(state, null, 1));
  }, 200);
}

function addRecent(p: string) {
  state.recent = [{ path: p, opened: Date.now() }, ...state.recent.filter(r => r.path.toLowerCase() !== p.toLowerCase())].slice(0, 20);
  app.addRecentDocument(p);
  saveState();
}

// ---------------------------------------------------------------- windows

interface WinInfo {
  /** Files open in this window's tabs. */
  files: string[];
  /** True when any tab has unsaved changes. */
  dirty: boolean;
  forceClose: boolean;
  pendingOpen: string | null;
  /** A new-document request (from New PDF in another window). */
  pendingNew: unknown;
}
const wins = new Map<number, WinInfo>();
/** The window that had focus last: files opened from Explorer go there as a new tab. */
let lastFocused: number | null = null;

function themeColors() {
  const dark = nativeTheme.shouldUseDarkColors;
  return { color: '#00000000', symbolColor: dark ? '#ffffff' : '#1a1a1a', height: TITLEBAR_H };
}

function initialBounds() {
  const wa = screen.getPrimaryDisplay().workArea;
  const b = state.bounds;
  if (b && screen.getAllDisplays().some(d => {
    const a = d.workArea;
    return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80;
  })) return b;
  const width = Math.min(1360, Math.round(wa.width * 0.82));
  const height = Math.min(920, Math.round(wa.height * 0.88));
  return { x: wa.x + Math.round((wa.width - width) / 2), y: wa.y + Math.round((wa.height - height) / 2), width, height, maximized: false };
}

function createWindow(file: string | null, newDoc: unknown = null): BrowserWindow {
  const b = initialBounds();
  const offset = BrowserWindow.getAllWindows().length * 28;
  const win = new BrowserWindow({
    x: b.x + offset,
    y: b.y + offset,
    width: b.width,
    height: b.height,
    minWidth: 640,
    minHeight: 460,
    show: false,
    title: 'Ink PDF',
    icon: path.join(__dirname, 'icon.ico'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202020' : '#f3f3f3',
    backgroundMaterial: 'mica',
    titleBarStyle: 'hidden',
    titleBarOverlay: themeColors(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  const info: WinInfo = { files: [], dirty: false, forceClose: false, pendingOpen: file, pendingNew: newDoc };
  wins.set(win.webContents.id, info);
  if (b.maximized && offset === 0) win.maximize();

  win.webContents.setVisualZoomLevelLimits(1, 1);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('before-input-event', (e, input) => {
    // Developer tools only in dev builds
    if (__DEV__ && input.type === 'keyDown' && input.key === 'F12') {
      win.webContents.toggleDevTools();
      e.preventDefault();
    }
  });

  // Right-click: Cut, Copy and Paste in anything you type in, Copy on other selected text. The pages of a
  // PDF have their own menu (App.pageContext).
  win.webContents.on('context-menu', (_e, p) => {
    const items: Electron.MenuItemConstructorOptions[] = [];
    if (p.isEditable) {
      items.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste });
      // In a note, only the lines on screen would be selected: Ctrl+A does it right there.
      if (p.formControlType !== 'none') items.push({ type: 'separator' }, { role: 'selectAll' });
    } else if (p.selectionText.trim()) items.push({ role: 'copy' });
    if (p.mediaType === 'image' && p.hasImageContents) items.push(...(items.length ? [{ type: 'separator' as const }] : []), { label: 'Copy picture', click: () => win.webContents.copyImageAt(p.x, p.y) });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });

  win.once('ready-to-show', () => win.show());
  const wcId = win.webContents.id;
  win.on('focus', () => (lastFocused = wcId));
  // Full screen hides Windows' own minimize/close buttons: the window shows its own then.
  win.on('enter-full-screen', () => win.webContents.send('app:fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('app:fullscreen', false));
  win.on('close', e => {
    const i = wins.get(win.webContents.id);
    rememberBounds(win);
    if (!i || i.forceClose || !i.dirty) return;
    // The window asks about each tab with unsaved changes, then calls win:close-now.
    e.preventDefault();
    win.webContents.send('app:close-request');
  });
  win.on('closed', () => {
    wins.delete(wcId);
    if (lastFocused === wcId) lastFocused = null;
  });

  win.loadURL(`${SCHEME}://bundle/index.html`);
  return win;
}

function rememberBounds(win: BrowserWindow) {
  if (win.isDestroyed() || win.isMinimized()) return;
  const n = win.getNormalBounds();
  state.bounds = { ...n, maximized: win.isMaximized() };
  saveState();
}

function infoOf(e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
  return wins.get(e.sender.id);
}

function winOf(e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
  return BrowserWindow.fromWebContents(e.sender)!;
}

/**
 * Opens a file. A file that is already open is shown in its window; otherwise it opens as a new tab
 * in the window used last, or in a new window when there is none.
 */
function openPath(p: string) {
  const abs = path.resolve(p);
  const show = (w: BrowserWindow) => {
    w.webContents.send('app:open-file', abs);
    if (w.isMinimized()) w.restore();
    w.focus();
  };
  for (const w of BrowserWindow.getAllWindows()) {
    const i = wins.get(w.webContents.id);
    if (i?.files.some(f => f.toLowerCase() === abs.toLowerCase())) return show(w); // switches to its tab
  }
  const ready = BrowserWindow.getAllWindows().filter(w => {
    const i = wins.get(w.webContents.id);
    return i && !i.pendingOpen && !w.webContents.isLoading();
  });
  const target = ready.find(w => w.webContents.id === lastFocused) ?? ready[0];
  if (target) show(target);
  else createWindow(abs);
}

function pdfArg(argv: string[]): string | null {
  const a = argv.slice(app.isPackaged ? 1 : 2).find(x => !x.startsWith('-') && /\.pdf$/i.test(x));
  return a && fs.existsSync(a) ? path.resolve(a) : null;
}

// ---------------------------------------------------------------- web clips (clipper/, the Chrome extension)

/** The installed app opens inkpdf: links. A copy run from the source folder doesn't take them over, unless a test asks. */
function registerClipLinks() {
  if (app.isPackaged) {
    if (!app.isDefaultProtocolClient(CLIP_SCHEME)) app.setAsDefaultProtocolClient(CLIP_SCHEME);
  } else if (process.env.INK_PDF_CLIP_LINKS) {
    app.setAsDefaultProtocolClient(CLIP_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
  }
}

/** A Windows notification. Resolves when it is gone (or after 10 seconds), so the app can wait before it quits. */
function notify(title: string, body: string): Promise<void> {
  return new Promise(resolve => {
    if (!Notification.isSupported()) return resolve();
    const n = new Notification({ title, body });
    const t = setTimeout(resolve, 10000);
    const done = () => { clearTimeout(t); resolve(); };
    n.on('close', done);
    n.on('failed', done);
    n.on('click', done);
    n.show();
  });
}

let clipsRunning = 0;

/** Saves the clip a link speaks of, without opening or raising a window. Only a problem is announced. */
async function takeClip(link: string) {
  const clip = parseClipLink(link);
  clipsRunning++;
  try {
    if (!clip) return;
    // Another program can hold the clipboard for a moment, so look a few times.
    let text: string | null = null;
    for (let n = 0; n < 8 && text === null; n++) {
      if (n) await new Promise(r => setTimeout(r, 150));
      const t = await clipboard.readText().catch(() => '');
      if (isClip(clip, t)) text = clipText(t);
    }
    if (text === null) return await notify('The page wasn’t saved', 'The clipboard changed before Ink PDF could read the note. Clip the page again.');
    const saved = await saveClip(clip.name, text);
    if (!saved) return await notify('The page wasn’t saved', 'Open or create a notes folder in Ink PDF first, then clip the page again.');
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('vault:changed', saved.root);
  } catch (err: any) {
    await notify('The page wasn’t saved', err?.code ? saveErrorMessage(err) : String(err?.message ?? err));
  } finally {
    clipsRunning--;
    // Started only for this clip: close again, unless a window was opened meanwhile.
    if (!clipsRunning && !BrowserWindow.getAllWindows().length) app.quit();
  }
}

// ---------------------------------------------------------------- file helpers

// ---------------------------------------------------------------- IPC

function wireIpc() {
  wireVault(e => winOf(e) ?? undefined);
  ipcMain.handle('app:initial', e => {
    const i = infoOf(e);
    const p = i?.pendingOpen ?? null;
    const n = i?.pendingNew ?? null;
    if (i) {
      i.pendingOpen = null;
      i.pendingNew = null;
    }
    return { file: p, newDoc: n, theme: state.theme ?? 'system', dev: __DEV__ };
  });

  ipcMain.handle('file:open-dialog', async e => {
    const r = await dialog.showOpenDialog(winOf(e), {
      title: 'Open PDF',
      filters: [{ name: 'PDF documents', extensions: ['pdf'] }],
      properties: ['openFile', 'multiSelections'],
    });
    if (r.canceled || !r.filePaths.length) return null;
    // Every picked file opens in its own tab.
    return r.filePaths;
  });

  ipcMain.handle('file:read', async (_e, p: string) => {
    const bytes = await fsp.readFile(p);
    const st = await fsp.stat(p);
    // Recent learns the file only once it has opened ('file:opened'); the window's tab list comes from 'win:set-files'.
    return { path: p, name: path.basename(p), dir: path.dirname(p), size: st.size, bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) };
  });

  ipcMain.handle('file:open-in-new-window', (_e, p: string) => openPath(p));

  ipcMain.on('file:opened', (_e, p: string) => addRecent(p));

  ipcMain.handle('file:save', async (_e, p: string, bytes: Uint8Array) => {
    try {
      await writeAtomic(p, bytes);
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: saveErrorMessage(err) };
    }
  });

  ipcMain.handle('file:save-as-dialog', async (e, suggested: string, title?: string) => {
    const r = await dialog.showSaveDialog(winOf(e), {
      title: title || 'Save a copy',
      // A bare name (a new, untitled document) starts in Documents.
      defaultPath: path.isAbsolute(suggested) ? suggested : path.join(app.getPath('documents'), suggested),
      filters: [{ name: 'PDF document', extensions: ['pdf'] }],
    });
    return r.canceled || !r.filePath ? null : r.filePath;
  });

  ipcMain.handle('file:write', async (e, p: string, bytes: Uint8Array) => {
    try {
      await writeAtomic(p, bytes);
      addRecent(p);
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: saveErrorMessage(err) };
    }
  });

  ipcMain.handle('file:pick-image', async e => {
    const r = await dialog.showOpenDialog(winOf(e), {
      title: 'Insert image',
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
      properties: ['openFile'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const p = r.filePaths[0];
    const ext = path.extname(p).slice(1).toLowerCase();
    const type = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    return { type, bytes: new Uint8Array(await fsp.readFile(p)) };
  });

  ipcMain.handle('file:pick-pdfs', async e => {
    const r = await dialog.showOpenDialog(winOf(e), {
      title: 'Add pages from PDF',
      filters: [{ name: 'PDF documents', extensions: ['pdf'] }],
      properties: ['openFile', 'multiSelections'],
    });
    if (r.canceled) return [];
    const out = [];
    for (const p of r.filePaths) {
      const b = await fsp.readFile(p);
      out.push({ path: p, name: path.basename(p), bytes: new Uint8Array(b.buffer, b.byteOffset, b.byteLength) });
    }
    return out;
  });

  ipcMain.handle('file:pick-folder', async (e, title: string) => {
    const r = await dialog.showOpenDialog(winOf(e), { title, properties: ['openDirectory', 'createDirectory'] });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  });

  // A new file from Extract pages. It does not become this window's file or join Recent.
  ipcMain.handle('file:write-copy', async (_e, p: string, bytes: Uint8Array, unique: boolean) => {
    try {
      if (!unique) {
        await fsp.writeFile(p, bytes);
        return { ok: true, path: p };
      }
      const ext = path.extname(p), stem = p.slice(0, p.length - ext.length);
      for (let n = 1; n < 1000; n++) {
        const target = n === 1 ? p : `${stem} (${n})${ext}`;
        try {
          await fsp.writeFile(target, bytes, { flag: 'wx' });
          return { ok: true, path: target };
        } catch (err: any) {
          if (err?.code !== 'EEXIST') throw err;
        }
      }
      return { ok: false, error: 'Too many files with this name.' };
    } catch (err: any) {
      return { ok: false, error: String(err?.message ?? err) };
    }
  });

  ipcMain.handle('recent:list', async () => {
    const out = [];
    for (const r of state.recent) {
      try {
        const st = await fsp.stat(r.path);
        out.push({ path: r.path, name: path.basename(r.path), dir: path.dirname(r.path), opened: r.opened, size: st.size });
      } catch {
        // missing files are hidden, not removed (they may be on a drive that is not connected)
      }
    }
    return out.slice(0, 12);
  });

  ipcMain.handle('recent:remove', (_e, p: string) => {
    state.recent = state.recent.filter(r => r.path !== p);
    saveState();
  });

  ipcMain.handle('file:export-text', async (e, suggested: string, text: string) => {
    const r = await dialog.showSaveDialog(winOf(e), {
      title: 'Export notes',
      defaultPath: path.isAbsolute(suggested) ? suggested : path.join(app.getPath('documents'), suggested),
      filters: [{ name: 'Markdown', extensions: ['md'] }, { name: 'Text', extensions: ['txt'] }],
    });
    if (r.canceled || !r.filePath) return { ok: false };
    try {
      await fsp.writeFile(r.filePath, text, 'utf8');
      return { ok: true, path: r.filePath };
    } catch (err: any) {
      return { ok: false, error: String(err?.message ?? err) };
    }
  });

  ipcMain.on('win:set-dirty', (e, dirty: boolean) => {
    const i = infoOf(e);
    if (i) i.dirty = dirty;
    winOf(e)?.setDocumentEdited(dirty);
  });

  ipcMain.on('win:set-title', (e, title: string) => winOf(e)?.setTitle(title));

  ipcMain.on('win:set-files', (e, files: string[]) => {
    const i = infoOf(e);
    if (i && Array.isArray(files)) i.files = files.filter(f => typeof f === 'string');
  });

  ipcMain.on('win:close-now', e => {
    const i = infoOf(e);
    if (i) i.forceClose = true;
    winOf(e)?.close();
  });

  ipcMain.on('win:new', (_e, newDoc?: unknown) => createWindow(null, newDoc ?? null));
  ipcMain.on('win:minimize', e => winOf(e)?.minimize());
  // Close asks about unsaved changes first (the 'close' handler above).
  ipcMain.on('win:close', e => winOf(e)?.close());
  // Exit: close every window; each one asks about its own unsaved changes.
  ipcMain.on('app:quit', () => { for (const w of BrowserWindow.getAllWindows()) w.close(); });

  ipcMain.handle('win:toggle-fullscreen', e => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w) w.setFullScreen(!w.isFullScreen());
  return w?.isFullScreen() ?? false;
});
// Images copied in other apps (screenshots, browsers, Office). Electron 45 clipboard API.
async function clipboardImageItem() {
  try {
    for (const item of await clipboard.read()) {
      const type = item.types.find(t => t.startsWith('image/'));
      if (type) return { item, type };
    }
  } catch {
    // Unreadable clipboard formats count as no picture.
  }
  return null;
}
ipcMain.handle('clipboard:image', async () => {
  const found = await clipboardImageItem();
  if (!found) return null;
  const blob = (await found.item.getType(found.type)) as Blob;
  return { bytes: new Uint8Array(await blob.arrayBuffer()), type: found.type };
});
ipcMain.handle('clipboard:has-image', async () => !!(await clipboardImageItem()));
// Copying annotations clears the system clipboard so an older picture there doesn't win on paste.
ipcMain.handle('clipboard:clear', () => clipboard.clear());
ipcMain.handle('clipboard:write-image', async (_e, png: Uint8Array) => {
  try {
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]);
    return true;
  } catch {
    return false;
  }
});
ipcMain.handle('theme:set', (e, t: 'system' | 'light' | 'dark') => {
    state.theme = t;
    saveState();
    nativeTheme.themeSource = t;
    for (const w of BrowserWindow.getAllWindows()) {
      w.setTitleBarOverlay(themeColors());
      if (w.webContents.id !== e.sender.id) w.webContents.send('app:theme', t);
    }
  });

  ipcMain.handle('shell:show-in-folder', (_e, p: string) => shell.showItemInFolder(p));

  ipcMain.handle('print:pdf', async (e, bytes: Uint8Array, title: string) => {
    const owner = winOf(e);
    const pw = new BrowserWindow({
      show: false,
      parent: owner,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
    });
    const pwId = pw.webContents.id;
    printJobs.set(pwId, bytes);
    return new Promise<{ ok: boolean; error?: string }>(resolve => {
      let done = false;
      const finish = (r: { ok: boolean; error?: string }) => {
        if (done) return;
        done = true;
        ipcMain.removeListener('print:ready', onReady);
        printJobs.delete(pwId);
        if (!pw.isDestroyed()) pw.destroy();
        resolve(r);
      };
      // If the print page cannot load or crashes, say so instead of waiting for ever.
      pw.webContents.once('render-process-gone', (_ev, d) => finish({ ok: false, error: `The print page stopped (${d.reason}).` }));
      pw.webContents.once('did-fail-load', (_ev, _code, desc) => finish({ ok: false, error: desc || 'The print page did not load.' }));
      const onReady = (ev: Electron.IpcMainEvent, err?: string) => {
        if (ev.sender.id !== pwId || done) return;
        ipcMain.removeListener('print:ready', onReady);
        if (err) {
          finish({ ok: false, error: err });
          return;
        }
        pw.webContents.print({ silent: false, printBackground: true, header: title }, (ok, reason) => {
          finish(ok || reason === 'Print job canceled' || reason === 'cancelled' ? { ok: true } : { ok: false, error: reason });
        });
      };
      ipcMain.on('print:ready', onReady);
      pw.loadURL(`${SCHEME}://bundle/print.html`).catch(err => finish({ ok: false, error: String(err?.message ?? err) }));
    });
  });
  ipcMain.handle('print:job', e => printJobs.get(e.sender.id) ?? null);
}

const printJobs = new Map<number, Uint8Array>();

// ---------------------------------------------------------------- app lifecycle

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const link = clipArg(argv);
    if (link) return void takeClip(link);
    const p = pdfArg(argv);
    if (p) openPath(p);
    else createWindow(null);
  });

  app.whenReady().then(() => {
    loadState();
    nativeTheme.themeSource = state.theme ?? 'system';
    Menu.setApplicationMenu(null);
    const distDir = __dirname;
    protocol.handle(SCHEME, req => {
      const { host, pathname } = new URL(req.url);
      if (host !== 'bundle') return new Response('Not found', { status: 404 });
      const note = notePage(pathname);
      if (note) return note;
      const file = path.resolve(distDir, decodeURIComponent(pathname).replace(/^\/+/, ''));
      const rel = path.relative(distDir, file);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return new Response('Forbidden', { status: 403 });
      return net.fetch(pathToFileURL(file).toString());
    });
    wireIpc();
    wireNotePdf(SCHEME);
    nativeTheme.on('updated', () => {
      for (const w of BrowserWindow.getAllWindows()) w.setTitleBarOverlay(themeColors());
    });
    registerClipLinks();
    const link = clipArg(process.argv);
    if (link) void takeClip(link);
    else createWindow(pdfArg(process.argv));
  });

  app.on('window-all-closed', () => app.quit());
}
