// What Obsidian on this PC knows: its vaults, and the settings inside a vault that this app follows too, so
// changing from Obsidian needs no setting up. Everything here is only read, never changed.
import { app } from 'electron';
import fsp from 'node:fs/promises';
import path from 'node:path';

export interface VaultSettings {
  /** Where new notes go: the vault's top folder, the folder of the open note, or this folder. Null: not set. */
  newNote: 'root' | 'current' | { dir: string } | null;
  /** Where pasted pictures go: '/' the top folder, './' beside the note, './x' a folder there, 'x' this folder. Null: not set. */
  attachments: string | null;
  daily: { folder: string; format: string; template: string } | null;
  /** The folder of note templates. */
  templates: string;
  /** The files open in Obsidian's tabs, and the one in front. */
  open: string[];
  active: string;
  /** The files opened last, newest first. */
  recent: string[];
}

/** Obsidian's own folder. Tests use one of their own, or none, never this PC's. */
const home = () => process.env.INK_PDF_OBSIDIAN ?? (process.env.INK_PDF_USER_DATA ? '' : path.join(app.getPath('appData'), 'obsidian'));

async function json(file: string): Promise<any> {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
/** A folder or file inside the vault, with forward slashes; '' for anything that points out of it. */
const within = (v: unknown) => {
  const t = text(v).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return /^[a-z]:|(^|\/)\.\.(\/|$)/i.test(t) ? '' : t;
};

/** The vaults of Obsidian that are still there, the one used last first. */
export async function obsidianVaults(): Promise<{ path: string; opened: number }[]> {
  if (!home()) return [];
  const list = (await json(path.join(home(), 'obsidian.json')))?.vaults, out: { path: string; opened: number }[] = [];
  for (const v of Object.values<any>(list && typeof list === 'object' ? list : {})) {
    if (!text(v?.path)) continue;
    try {
      if ((await fsp.stat(v.path)).isDirectory()) out.push({ path: path.resolve(v.path), opened: Number(v.ts) || 0 });
    } catch {}
  }
  return out.sort((a, b) => b.opened - a.opened);
}

export async function vaultSettings(root: string): Promise<VaultSettings> {
  const at = (name: string) => json(path.join(root, '.obsidian', name));
  const [conf, daily, templates, workspace] = await Promise.all([at('app.json'), at('daily-notes.json'), at('templates.json'), at('workspace.json')]);
  const where = text(conf?.newFileLocation), dir = within(conf?.newFileFolderPath);
  const open: string[] = [];
  let active = '';
  const walk = (n: any) => {
    const file = within(n?.state?.state?.file);
    if (n?.type === 'leaf' && file) {
      if (!open.includes(file)) open.push(file);
      if (n.id && n.id === workspace.active) active = file;
    }
    if (Array.isArray(n?.children)) n.children.forEach(walk);
  };
  walk(workspace?.main);
  const pics = text(conf?.attachmentFolderPath).replace(/\\/g, '/');
  return {
    newNote: where === 'root' || where === 'current' ? where : where === 'folder' && dir ? { dir } : null,
    attachments: !pics ? null : pics === '/' ? '/' : /^\.\/?$/.test(pics) ? './' : pics.startsWith('./') ? (within(pics.slice(2)) ? './' + within(pics.slice(2)) : './') : within(pics) || null,
    daily: daily ? { folder: within(daily.folder), format: text(daily.format), template: within(daily.template) } : null,
    templates: within(templates?.folder),
    open, active,
    recent: Array.isArray(workspace?.lastOpenFiles) ? workspace.lastOpenFiles.map(within).filter(Boolean) : [],
  };
}
