// Shared by the end-to-end tests of notes features: starts the real app on a temporary notes folder.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { removeWork } from './cleanup.mjs';

// The windows stay off the screen and never take the focus. INK_PDF_SHOW=1 shows them.
process.env.INK_PDF_OFFSCREEN ??= '1';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const out = path.join(root, 'test-output');
fs.mkdirSync(out, { recursive: true });
export const shots = process.env.INK_SHOTS || out;

export function suite(name) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), `inkpdf-${name}-`));
  const results = [];
  return {
    work,
    check(label, ok, detail = '') {
      results.push({ name: label, ok: !!ok, detail });
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail && !ok ? '  — ' + detail : ''}`);
    },
    async finish() {
      fs.writeFileSync(path.join(out, `${name}-results.json`), JSON.stringify(results, null, 1));
      const failed = results.filter(x => !x.ok).length;
      console.log(`\n${results.length - failed}/${results.length} passed`);
      await removeWork(work);
      process.exit(failed ? 1 : 0);
    },
  };
}

export const read = p => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
export async function waitFor(fn, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return true;
    await new Promise(r => setTimeout(r, 80));
  }
  return false;
}

export async function launch(work, args = []) {
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [path.join(root, 'dist', 'main.js'), ...args],
    env: { ...process.env, INK_PDF_USER_DATA: path.join(work, 'userdata') },
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', e => errors.push(e.message));
  win.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w.isMaximized()) w.unmaximize();
    w.setContentSize(1280, 820);
  });
  await win.setViewportSize({ width: 1280, height: 820 });
  await win.waitForFunction(() => window.__app, null, { timeout: 20000 });
  await win.waitForTimeout(500);
  return { app, win, errors, quit: () => app.evaluate(({ app }) => app.exit(0)).catch(() => {}) };
}

/** Makes a notes folder with these files and opens it. */
export async function openVault(r, dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  await r.app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, dir);
  await r.win.locator('.start-opt', { hasText: 'Open notes' }).click();
  await r.win.waitForSelector('.nv-row', { timeout: 10000 });
}

export const openNote = async (w, name) => {
  await w.locator('.nv-row', { hasText: name }).first().click();
  await w.waitForFunction(n => document.querySelector('.nv-row.active .nv-label')?.textContent === n, name, { timeout: 5000 });
  await w.waitForTimeout(150);
};
