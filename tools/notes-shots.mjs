// README pictures of notes mode, from a small demo vault (on Linux: xvfb-run -a node tools/notes-shots.mjs).
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url'; import { createRequire } from 'node:module';

// The windows stay off the screen and never take the focus. INK_PDF_SHOW=1 shows them.
process.env.INK_PDF_OFFSCREEN ??= '1';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'docs', 'images');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'inkpdf-shots-'));
const v = path.join(work, 'Thesis notes');
const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(v, rel)), { recursive: true }); fs.writeFileSync(path.join(v, rel), text); };
put('Welcome.md', '# Welcome\n\nStart with [[Research plan]].\n');
put('Research plan.md', `---
tags: [thesis]
---
Goal: map **extreme rainfall** across Bangladesh and see how return levels change. #thesis

## Data
- Daily rainfall from [[BMD stations]]
- Satellite check against [[GPM IMERG]]
- Method notes in [[Frequency analysis]]

## This week
- [x] Clean station records
- [ ] Fit GEV at each station #todo
- [ ] Draw isopluvial maps

> Key figure: the trend map on [[paper.pdf#page=3|Rahman 2021, page 3]].
`);
put('Methods/Frequency analysis.md', '# Frequency analysis\n\nAnnual maxima, then a GEV fit per station. Compare with [[Research plan]].\n\n## Return levels\n2, 10, 50 and 100 years. #method\n');
put('Methods/GPM IMERG.md', '# GPM IMERG\n\nHalf-hourly satellite rainfall, 0.1°. Used in [[Research plan]] as a check. #data\n');
put('Data/BMD stations.md', '# BMD stations\n\n35 stations, 1981–2023. See [[Research plan]]. #data\n');
put('Lecture notes.md', `## Week 3: rainfall extremes

==Return period== is the average time between events at least this big. <span style="color: #e03131">Exam topic!</span>

- GEV fits **annual maxima**; *POT* fits peaks over a threshold
- <mark style="background: #c3fae8">Gumbel</mark> is GEV with shape = 0
- <span style="font-size: 1.3em">T = 1 / P(exceedance)</span>

- [x] Read chapter 4
- [ ] Try the fit in R #todo
`);
put('Daily/2026-12-22.md', '# 2026-12-22\n\nMet supervisor about the [[Research plan]]. #meeting\n');
fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), path.join(v, 'paper.pdf'));

const app = await electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: [path.join(root, 'dist', 'main.js')], env: { ...process.env, INK_PDF_USER_DATA: path.join(work, 'ud') } });
const w = await app.firstWindow();
await app.evaluate(({ BrowserWindow }) => { const x = BrowserWindow.getAllWindows()[0]; if (x.isMaximized()) x.unmaximize(); x.setContentSize(1280, 800); });
await w.setViewportSize({ width: 1280, height: 800 });
await w.waitForFunction(() => window.__app, null, { timeout: 20000 });
await w.addStyleTag({ content: ':root { --font: "Inter", sans-serif !important; --font-display: "Inter Display", "Inter", sans-serif !important; }' });
await w.waitForTimeout(600);
await w.screenshot({ path: path.join(outDir, 'start-screen.png') });
await app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, v);
await w.locator('.start-opt', { hasText: 'Open notes' }).click();
await w.waitForSelector('.nv-row', { timeout: 10000 });
await w.locator('.nv-row', { hasText: 'Research plan' }).click();
for (const f of ['Methods', 'Data']) await w.locator('.nv-row.folder', { hasText: f }).click();
await w.waitForTimeout(800);
await w.screenshot({ path: path.join(outDir, 'notes.png') });
await w.keyboard.press('Control+Shift+f');
await w.keyboard.type('#data');
await w.waitForTimeout(500);
await w.screenshot({ path: path.join(outDir, 'notes-search.png') });
await w.locator('.nv-tabs button[title="Files"]').click();
await w.keyboard.press('Control+o');
await w.keyboard.type('freq');
await w.waitForTimeout(400);
await w.screenshot({ path: path.join(outDir, 'notes-switcher.png') });
await w.keyboard.press('Escape');
await w.locator('.nv-row', { hasText: 'Lecture notes' }).click();
await w.waitForTimeout(500);
await w.locator('.nv-editor .cm-line').nth(2).click();
await w.keyboard.press('End');
await w.keyboard.press('Shift+Home');
await w.locator('.nv-format button[title="Text colour"]').click();
// Unfocused, every line shows finished (the marks show only on the line being edited).
await w.evaluate(() => document.activeElement?.blur());
await w.waitForTimeout(300);
await w.screenshot({ path: path.join(outDir, 'notes-toolbar.png') });
await w.keyboard.press('Escape');
await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
fs.rmSync(work, { recursive: true, force: true });
console.log('pictures in docs/images');
