// Bridge between the renderer and the main process. Only these calls are exposed.
import { contextBridge, ipcRenderer, webUtils } from 'electron';

type Res<T> = { ok: true; value: T } | { ok: false; error: string };
type VaultInfo = { path: string; name: string };
type VaultEntry = import('./vault').VaultEntry;

const api = {
  initial: () => ipcRenderer.invoke('app:initial'),
  /** Every picked file, or null when cancelled. */
  openDialog: () => ipcRenderer.invoke('file:open-dialog') as Promise<string[] | null>,
  readFile: (p: string) => ipcRenderer.invoke('file:read', p),
  openInNewWindow: (p: string) => ipcRenderer.invoke('file:open-in-new-window', p),
  /** Tells the main process the file opened, so it joins Recent and this window owns it. */
  opened: (p: string) => ipcRenderer.send('file:opened', p),
  save: (p: string, bytes: Uint8Array) => ipcRenderer.invoke('file:save', p, bytes),
  saveAsDialog: (suggested: string, title?: string) => ipcRenderer.invoke('file:save-as-dialog', suggested, title) as Promise<string | null>,
  write: (p: string, bytes: Uint8Array) => ipcRenderer.invoke('file:write', p, bytes),
  pickImage: () => ipcRenderer.invoke('file:pick-image'),
  /** Asks for one or more PDFs to add (merge); returns their names and bytes. */
  pickPdfs: (): Promise<{ path: string; name: string; bytes: Uint8Array }[]> => ipcRenderer.invoke('file:pick-pdfs'),
  /** Asks for a folder (split into one file per page). */
  pickFolder: (title: string): Promise<string | null> => ipcRenderer.invoke('file:pick-folder', title),
  /** Writes a new file without opening it. With `unique`, an existing file is never replaced: " (2)" is added. */
  writeCopy: (p: string, bytes: Uint8Array, unique = false): Promise<{ ok: boolean; path?: string; error?: string }> => ipcRenderer.invoke('file:write-copy', p, bytes, unique),
  recent: () => ipcRenderer.invoke('recent:list'),
  removeRecent: (p: string) => ipcRenderer.invoke('recent:remove', p),
  setDirty: (d: boolean) => ipcRenderer.send('win:set-dirty', d),
  setTitle: (t: string) => ipcRenderer.send('win:set-title', t),
  /** The files open in this window's tabs. */
  setFiles: (files: string[]) => ipcRenderer.send('win:set-files', files),
  toggleFullScreen: (): Promise<boolean> => ipcRenderer.invoke('win:toggle-fullscreen'),
  clipboardImage: (): Promise<{ bytes: Uint8Array; type: string } | null> => ipcRenderer.invoke('clipboard:image'),
  clipboardHasImage: (): Promise<boolean> => ipcRenderer.invoke('clipboard:has-image'),
  clearClipboard: (): Promise<void> => ipcRenderer.invoke('clipboard:clear'),
  /** Puts a PNG on the system clipboard (Copy area as picture). */
  copyImage: (png: Uint8Array): Promise<boolean> => ipcRenderer.invoke('clipboard:write-image', png),
  closeNow: () => ipcRenderer.send('win:close-now'),
  minimize: () => ipcRenderer.send('win:minimize'),
  /** Closes the window, asking about unsaved changes. */
  closeWindow: () => ipcRenderer.send('win:close'),
  /** Closes every window (Exit), each asking about unsaved changes. */
  quit: () => ipcRenderer.send('app:quit'),
  /** Opens a new window; with a spec, the window starts a new document. */
  newWindow: (newDoc?: unknown) => ipcRenderer.send('win:new', newDoc),
  setTheme: (t: string) => ipcRenderer.invoke('theme:set', t),
  showInFolder: (p: string) => ipcRenderer.invoke('shell:show-in-folder', p),
  /** Asks where to save, then writes the text there (the notes export). */
  exportText: (suggested: string, text: string): Promise<{ ok: boolean; path?: string; error?: string }> => ipcRenderer.invoke('file:export-text', suggested, text),
  print: (bytes: Uint8Array, title: string) => ipcRenderer.invoke('print:pdf', bytes, title),
  printJob: () => ipcRenderer.invoke('print:job'),
  printReady: (err?: string) => ipcRenderer.send('print:ready', err),
  pathForFile: (f: File) => webUtils.getPathForFile(f),
  /** Notes mode: vaults are plain folders of Markdown files (main checks every path is inside one). */
  vault: {
    pick: (): Promise<VaultInfo | null> => ipcRenderer.invoke('vault:pick'),
    create: (name: string): Promise<Res<VaultInfo | null>> => ipcRenderer.invoke('vault:create', name),
    openRecent: (p: string): Promise<VaultInfo | null> => ipcRenderer.invoke('vault:open-recent', p),
    /** Notes folders opened before, then Obsidian's vaults that weren't. */
    recent: (): Promise<{ path: string; name: string; dir: string; opened: number; obsidian: boolean }[]> => ipcRenderer.invoke('vault:recent'),
    removeRecent: (p: string) => ipcRenderer.invoke('vault:remove-recent', p),
    list: (root: string): Promise<VaultEntry[]> => ipcRenderer.invoke('vault:list', root),
    readNotes: (root: string): Promise<{ path: string; text: string; mtime: number }[]> => ipcRenderer.invoke('vault:read-notes', root),
    read: (p: string): Promise<{ text: string; mtime: number }> => ipcRenderer.invoke('note:read', p),
    write: (p: string, text: string): Promise<Res<number>> => ipcRenderer.invoke('note:write', p, text),
    createNote: (dir: string, name: string, text?: string): Promise<Res<string>> => ipcRenderer.invoke('note:create', dir, name, text ?? ''),
    createFolder: (dir: string, name: string): Promise<Res<string>> => ipcRenderer.invoke('folder:create', dir, name),
    move: (from: string, to: string): Promise<Res<string>> => ipcRenderer.invoke('entry:move', from, to),
    trash: (p: string): Promise<Res<boolean>> => ipcRenderer.invoke('entry:trash', p),
    readBytes: (p: string): Promise<Uint8Array | null> => ipcRenderer.invoke('vault:read-bytes', p),
    saveAttachment: (dir: string, stem: string, ext: string, bytes: Uint8Array): Promise<Res<string>> => ipcRenderer.invoke('vault:save-attachment', dir, stem, ext, bytes),
    /** Prints a finished note (a whole HTML page) into a PDF file. */
    toPdf: (html: string, target: string): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke('note:to-pdf', html, target),
    readLooks: (root: string): Promise<unknown> => ipcRenderer.invoke('vault:read-looks', root),
    writeLooks: (root: string, looks: unknown): Promise<Res<boolean>> => ipcRenderer.invoke('vault:write-looks', root, looks),
    show: (p: string) => ipcRenderer.invoke('vault:show', p),
    settings: (root: string): Promise<import('./obsidian').VaultSettings> => ipcRenderer.invoke('vault:settings', root),
    openOutside: (p: string): Promise<Res<boolean>> => ipcRenderer.invoke('vault:open-outside', p),
  },
  on: (channel: 'app:open-file' | 'app:close-request' | 'app:theme' | 'app:fullscreen' | 'vault:changed', fn: (...args: any[]) => void) => {
    const h = (_e: unknown, ...args: any[]) => fn(...args);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  },
};

contextBridge.exposeInMainWorld('ink', api);

export type InkApi = typeof api;
