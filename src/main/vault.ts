// Notes mode, main side: a vault is a plain folder of Markdown files, like Obsidian's, so the
// same folder opens in Obsidian too. The renderer can only touch files inside a vault the user
// picked or created in this run (or one on the recent-vaults list): every path is checked here.
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { writeAtomic, saveErrorMessage } from './fileio';
import { obsidianVaults, vaultSettings } from './obsidian';

export interface VaultEntry {
  /** Absolute path. */
  path: string;
  /** Path inside the vault, with forward slashes. */
  rel: string;
  name: string;
  kind: 'folder' | 'note' | 'pdf' | 'image' | 'file';
  mtime: number;
  size: number;
}

/** Folders the renderer may read and write in. */
const roots = new Set<string>();
const MAX_ENTRIES = 20000;
const MAX_NOTE_BYTES = 8 * 1024 * 1024;
const recentFile = () => path.join(app.getPath('userData'), 'vaults.json');

const norm = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));

/** The vault root that holds this path, or null. */
function rootOf(p: string): string | null {
  const n = norm(p);
  for (const r of roots) {
    const nr = norm(r);
    if (n === nr || n.startsWith(nr.endsWith(path.sep) ? nr : nr + path.sep)) return r;
  }
  return null;
}

function inside(p: unknown): string {
  if (typeof p !== 'string' || !p) throw new Error('No path');
  const abs = path.resolve(p);
  if (!rootOf(abs)) throw new Error('That file is outside the open notes folder.');
  return abs;
}

function kindOf(name: string): VaultEntry['kind'] {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.md' || ext === '.markdown') return 'note';
  if (ext === '.pdf') return 'pdf';
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'].includes(ext)) return 'image';
  return 'file';
}

/** Folders that are never listed: Obsidian's settings, version control, and the like. */
const hidden = (name: string) => name.startsWith('.') || name === 'node_modules';

async function list(root: string): Promise<VaultEntry[]> {
  const out: VaultEntry[] = [];
  const walk = async (dir: string) => {
    let items: fs.Dirent[];
    try {
      items = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const d of items) {
      if (out.length >= MAX_ENTRIES || hidden(d.name)) continue;
      const p = path.join(dir, d.name);
      const rel = path.relative(root, p).split(path.sep).join('/');
      if (d.isDirectory()) {
        let st: fs.Stats | null = null;
        try { st = await fsp.stat(p); } catch {}
        out.push({ path: p, rel, name: d.name, kind: 'folder', mtime: st?.mtimeMs ?? 0, size: 0 });
        await walk(p);
      } else if (d.isFile()) {
        let st: fs.Stats | null = null;
        try { st = await fsp.stat(p); } catch { continue; }
        out.push({ path: p, rel, name: d.name, kind: kindOf(d.name), mtime: st.mtimeMs, size: st.size });
      }
    }
  };
  await walk(root);
  return out;
}

/** `hidden`: taken off the list by the user (one of Obsidian's vaults would come back otherwise). */
type Recent = { path: string; opened: number; hidden?: boolean };
function readRecent(): Recent[] {
  try {
    const v = JSON.parse(fs.readFileSync(recentFile(), 'utf8'));
    return Array.isArray(v) ? v.filter(x => typeof x?.path === 'string') : [];
  } catch {
    return [];
  }
}
function writeRecent(list: Recent[]) {
  try {
    fs.mkdirSync(path.dirname(recentFile()), { recursive: true });
    fs.writeFileSync(recentFile(), JSON.stringify(list.slice(0, 12)));
  } catch {}
}
function addRecentVault(p: string) {
  const list = readRecent().filter(r => norm(r.path) !== norm(p));
  list.unshift({ path: p, opened: Date.now() });
  writeRecent(list);
}

/** Makes `dir/name.ext` unique by adding " 1", " 2"… like Obsidian ("Untitled 1.md"). */
async function uniquePath(dir: string, stem: string, ext: string): Promise<string> {
  for (let n = 0; n < 10000; n++) {
    const p = path.join(dir, (n ? `${stem} ${n}` : stem) + ext);
    try {
      await fsp.access(p);
    } catch {
      return p;
    }
  }
  throw new Error('Too many files with this name.');
}

/** Characters Windows (and Obsidian links) don't allow in a file name. */
export function cleanName(name: string): string {
  return name.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 180);
}

/** Files that open in their own program: documents, sounds and videos. */
const OPENS = new Set('.docx .doc .odt .rtf .xlsx .xls .ods .csv .tsv .pptx .ppt .odp .epub .txt .mp3 .m4a .wav .ogg .flac .mp4 .mkv .mov .webm .avi .tif .tiff .heic .dwg .kml .kmz'.split(' '));
const CLIP_FOLDER = 'clippings';
const LOOKS_FILE = '.ink-pdf.json';

/**
 * Saves a web clip as a new note in the "clippings" folder of the notes folder opened last. Never
 * replaces a note: a second clip of the same page becomes "Title 1.md". Null when there is no notes folder.
 */
export async function saveClip(name: string, text: string): Promise<{ root: string; path: string } | null> {
  if (Buffer.byteLength(text) > MAX_NOTE_BYTES) throw new Error('This page is too big for a note (over 8 MB).');
  let root: string | null = null;
  for (const r of readRecent()) {
    if (r.hidden) continue;
    try {
      if ((await fsp.stat(r.path)).isDirectory()) { root = r.path; break; }
    } catch {}
  }
  if (!root) return null;
  // A folder already there is used whatever its letter case ("Clippings", as Obsidian's clipper makes it).
  const have = (await fsp.readdir(root, { withFileTypes: true })).find(d => d.isDirectory() && d.name.toLowerCase() === CLIP_FOLDER);
  const dir = path.join(root, have?.name ?? CLIP_FOLDER);
  await fsp.mkdir(dir, { recursive: true });
  // Shorter than other notes' names (a page title can be long, and Windows paths end at 260), cut between
  // whole characters. Windows keeps names like "con" for devices, and drops dots at the end of a name.
  let stem = [...cleanName(name)].slice(0, 100).join('').replace(/^[. ]+|[. ]+$/g, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem)) stem = '_' + stem;
  for (;;) {
    const p = await uniquePath(dir, stem || 'Untitled', '.md');
    try {
      await fsp.writeFile(p, text, { flag: 'wx' });
      return { root, path: p };
    } catch (err: any) {
      if (err?.code !== 'EEXIST') throw err; // another clip took the name just now: try the next one
    }
  }
}

const WELCOME = `# Welcome

This folder is your notes vault. Every note is a plain Markdown file, so Obsidian and any text editor can open it too.

- Make a note with **New note** (Ctrl+N), or link to one that doesn't exist yet, like [[My first idea]], and click the link.
- Type \`[[\` to link to another note. Each note lists the notes that link to it under **Linked mentions**.
- Add tags like #reading or #todo, and find notes with **Search** (Ctrl+Shift+F) or jump with **Quick switcher** (Ctrl+O).
- Link a PDF page with [[paper.pdf#page=4]]: clicking it opens the PDF in Ink PDF at that page.

- [ ] Try a checklist
`;

export function wireVault(winOf: (e: Electron.IpcMainInvokeEvent) => BrowserWindow | undefined) {
  const ok = async <T>(fn: () => Promise<T>) => {
    try {
      return { ok: true as const, value: await fn() };
    } catch (err: any) {
      return { ok: false as const, error: err?.code ? saveErrorMessage(err) : String(err?.message ?? err) };
    }
  };

  const openVault = (p: string) => {
    roots.add(path.resolve(p));
    addRecentVault(path.resolve(p));
    return { path: path.resolve(p), name: path.basename(p) };
  };

  ipcMain.handle('vault:pick', async e => {
    const r = await dialog.showOpenDialog(winOf(e)!, { title: 'Open notes folder (vault)', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    return openVault(r.filePaths[0]);
  });

  ipcMain.handle('vault:create', async (e, name: string) => ok(async () => {
    const r = await dialog.showOpenDialog(winOf(e)!, {
      title: 'Where should the new notes folder go?',
      defaultPath: app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Create notes here',
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const stem = cleanName(name) || 'My notes';
    const dir = await uniquePath(r.filePaths[0], stem, '');
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, 'Welcome.md'), WELCOME, { flag: 'wx' });
    return openVault(dir);
  }));

  /** Opens a vault from the list (only those, so the renderer can't pick any folder). */
  ipcMain.handle('vault:open-recent', async (_e, p: string) => {
    const known = [...readRecent(), ...(await obsidianVaults())].find(r => norm(r.path) === norm(p));
    if (!known) return null;
    try {
      if (!(await fsp.stat(known.path)).isDirectory()) return null;
    } catch {
      return null;
    }
    return openVault(known.path);
  });

  ipcMain.handle('vault:recent', async () => {
    const out = [], mine = readRecent();
    const row = (r: Recent, obsidian: boolean) => ({ path: r.path, name: path.basename(r.path), dir: path.dirname(r.path), opened: r.opened, obsidian });
    for (const r of mine) {
      if (r.hidden) continue;
      try {
        if ((await fsp.stat(r.path)).isDirectory()) out.push(row(r, false));
      } catch {}
    }
    // Obsidian's vaults that weren't opened here yet.
    for (const v of await obsidianVaults()) if (!mine.some(r => norm(r.path) === norm(v.path))) out.push(row(v, true));
    return out;
  });

  ipcMain.handle('vault:remove-recent', async (_e, p: string) => {
    const rest = readRecent().filter(r => norm(r.path) !== norm(p)), known = (await obsidianVaults()).find(v => norm(v.path) === norm(p));
    writeRecent(known ? [...rest, { path: known.path, opened: 0, hidden: true }] : rest);
  });

  /** How Obsidian is set up in this vault. */
  ipcMain.handle('vault:settings', async (_e, root: string) => vaultSettings(inside(root)));

  ipcMain.handle('vault:list', async (_e, root: string) => list(inside(root)));

  /** Every note's text, for search, links and tags. */
  ipcMain.handle('vault:read-notes', async (_e, root: string) => {
    const all = await list(inside(root));
    const out: { path: string; text: string; mtime: number }[] = [];
    await Promise.all(all.filter(x => x.kind === 'note' && x.size <= MAX_NOTE_BYTES).map(async x => {
      try {
        out.push({ path: x.path, text: await fsp.readFile(x.path, 'utf8'), mtime: x.mtime });
      } catch {}
    }));
    return out;
  });

  ipcMain.handle('note:read', async (_e, p: string) => {
    const f = inside(p);
    const st = await fsp.stat(f);
    if (st.size > MAX_NOTE_BYTES) throw new Error('This note is too big to open (over 8 MB).');
    return { text: await fsp.readFile(f, 'utf8'), mtime: st.mtimeMs };
  });

  ipcMain.handle('note:write', (_e, p: string, text: string) => ok(async () => {
    const f = inside(p);
    await writeAtomic(f, new TextEncoder().encode(text));
    return (await fsp.stat(f)).mtimeMs;
  }));

  ipcMain.handle('note:create', (_e, dir: string, name: string, text = '') => ok(async () => {
    const d = inside(dir);
    await fsp.mkdir(d, { recursive: true });
    const p = await uniquePath(d, cleanName(name) || 'Untitled', '.md');
    await fsp.writeFile(p, text, { flag: 'wx' });
    return p;
  }));

  ipcMain.handle('folder:create', (_e, dir: string, name: string) => ok(async () => {
    const p = await uniquePath(inside(dir), cleanName(name) || 'New folder', '');
    await fsp.mkdir(p);
    return p;
  }));

  /** Rename or move. Never replaces an existing file. */
  ipcMain.handle('entry:move', (_e, from: string, to: string) => ok(async () => {
    const a = inside(from), b = inside(to);
    if (a === b) return b;
    if (norm(b).startsWith(norm(a) + path.sep)) throw new Error('A folder can\'t go inside itself.');
    // A rename that only changes letter case is allowed (Windows sees the same file).
    const sameFile = norm(a) === norm(b);
    if (!sameFile) {
      try {
        await fsp.access(b);
        throw Object.assign(new Error('There is already a file with that name.'), { exists: true });
      } catch (err: any) {
        if (err?.exists) throw err;
      }
    }
    await fsp.mkdir(path.dirname(b), { recursive: true });
    await fsp.rename(a, b);
    return b;
  }));

  /** Moves a note or folder to the Recycle Bin (it can be restored from there). */
  ipcMain.handle('entry:trash', (_e, p: string) => ok(async () => {
    const f = inside(p);
    if (roots.has(f)) throw new Error('The notes folder itself can\'t be deleted from here.');
    await shell.trashItem(f);
    return true;
  }));

  /** A picture inside the vault, for embeds (![[picture.png]]). */
  ipcMain.handle('vault:read-bytes', async (_e, p: string) => {
    const f = inside(p);
    const st = await fsp.stat(f);
    if (st.size > 40 * 1024 * 1024) return null;
    const b = await fsp.readFile(f);
    return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  });

  /** Saves a pasted or dropped picture next to the note (Obsidian's default "same folder"). */
  ipcMain.handle('vault:save-attachment', (_e, dir: string, stem: string, ext: string, bytes: Uint8Array) => ok(async () => {
    // The folder for pictures may not be there yet.
    await fsp.mkdir(inside(dir), { recursive: true });
    const p = await uniquePath(inside(dir), cleanName(stem) || 'Pasted image', '.' + ext.replace(/[^a-z0-9]/gi, '').slice(0, 5));
    await fsp.writeFile(p, bytes, { flag: 'wx' });
    return p;
  }));

  /** Icons and colours of folders and notes: one hidden file in the notes folder. */
  ipcMain.handle('vault:read-looks', async (_e, root: string) => {
    try {
      return JSON.parse(await fsp.readFile(path.join(inside(root), LOOKS_FILE), 'utf8'));
    } catch {
      return null;
    }
  });
  ipcMain.handle('vault:write-looks', (_e, root: string, looks: unknown) => ok(async () => {
    await writeAtomic(path.join(inside(root), LOOKS_FILE), new TextEncoder().encode(JSON.stringify({ about: 'Icons and colours picked in Ink PDF', looks }, null, 1)));
    return true;
  }));

  ipcMain.handle('vault:show', (_e, p: string) => shell.showItemInFolder(inside(p)));

  /** Opens a Word, Excel, sound or video file in its own program. Never one that Windows would run. */
  ipcMain.handle('vault:open-outside', async (_e, p: string) => ok(async () => {
    const f = inside(p);
    if (!OPENS.has(path.extname(f).toLowerCase())) throw new Error('This kind of file can only be shown in its folder.');
    const err = await shell.openPath(f);
    if (err) throw new Error(err);
    return true;
  }));
}
