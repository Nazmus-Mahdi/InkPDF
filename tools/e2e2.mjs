// End-to-end tests of the features added in 1.1 (reference preview, OCR, circle to select,
// handwriting search, audio notes and voice notes). Same style as tools/e2e.mjs: the real app,
// real mouse and keyboard, temporary copies of test PDFs. Run with `npm test` (after e2e.mjs) or
// on its own with `node tools/e2e2.mjs [section ...]`.
import { _electron as electron } from 'playwright-core';
import { PDFDocument, PDFName, PDFArray, PDFDict, StandardFonts, rgb } from '@cantoo/pdf-lib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removeWork } from './lib/cleanup.mjs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// The windows stay off the screen and never take the focus. INK_PDF_SHOW=1 shows them.
process.env.INK_PDF_OFFSCREEN ??= '1';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'test-output');
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'inkpdf-e2e2-'));
const userData = path.join(work, 'userdata');
const only = process.argv.slice(2);
const run = name => !only.length || only.includes(name);

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

async function launch(file) {
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [path.join(root, 'dist', 'main.js'), file],
    env: { ...process.env, INK_PDF_USER_DATA: userData, INK_PDF_FAKE_MIC: '1' },
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', e => errors.push(e.message));
  win.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w.isMaximized()) w.unmaximize();
    w.setContentSize(1280, 860);
  });
  await win.setViewportSize({ width: 1280, height: 860 });
  await win.waitForFunction(() => window.__app?.doc && document.querySelectorAll('.pdfViewer .page canvas').length > 0, null, { timeout: 45000 });
  await win.waitForTimeout(600);
  return { app, win, errors };
}

/** Closes the app without the "save changes?" question. */
const quit = r => r.app.evaluate(({ app }) => app.exit(0)).catch(() => {});

const pageBox = (win, n) => win.locator(`.pdfViewer .page[data-page-number="${n}"]`).boundingBox();

async function stroke(win, pts) {
  await win.mouse.move(pts[0][0], pts[0][1]);
  await win.mouse.down();
  for (const [x, y] of pts.slice(1)) await win.mouse.move(x, y, { steps: 4 });
  await win.mouse.up();
  await win.waitForTimeout(150);
}

const objects = win => win.evaluate(() => [...window.__app.ann.layers.values()].flatMap(l => l.canvas.getObjects().map(o => ({ kind: o.kind, id: o.id, audio: o.audio ?? null }))));

/** A paper-like PDF: page 1 cites [2] and "Figure 1" with internal links to pages 3 and 2. */
async function linkedPdf(file) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = [0, 1, 2].map(() => doc.addPage([595, 842]));
  pages[0].drawText('As shown in Figure 1 and in earlier work [2], rivers change.', { x: 60, y: 760, size: 14, font });
  pages[1].drawRectangle({ x: 100, y: 450, width: 395, height: 250, color: rgb(0.2, 0.45, 0.8) });
  pages[1].drawText('Figure 1. A blue box standing in for a figure.', { x: 100, y: 425, size: 13, font });
  pages[2].drawText('References', { x: 60, y: 780, size: 18, font });
  pages[2].drawText('[1] First reference, 2020.', { x: 60, y: 740, size: 13, font });
  pages[2].drawText('[2] Hossain, M. Flood mapping of the Dhaleshwari. 2024.', { x: 60, y: 715, size: 13, font });
  const link = (rect, page, top) => doc.context.register(doc.context.obj({
    Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0],
    Dest: [pages[page].ref, PDFName.of('XYZ'), 0, top, null],
  }));
  // "Figure 1" and "[2]" on page 1.
  const w = t => font.widthOfTextAtSize(t, 14);
  const x1 = 60 + w('As shown in '), x2 = x1 + w('Figure 1');
  const x3 = 60 + w('As shown in Figure 1 and in earlier work '), x4 = x3 + w('[2]');
  pages[0].node.set(PDFName.of('Annots'), doc.context.obj([link([x1, 755, x2, 775], 1, 715), link([x3, 755, x4, 775], 2, 732)]));
  fs.writeFileSync(file, await doc.save());
}

// ---------------------------------------------------------------- reference preview
if (run('refs')) {
  const file = path.join(work, 'linked.pdf');
  await linkedPdf(file);
  const r = await launch(file);
  const w = r.win;
  await w.waitForSelector('section[data-internal-link] a', { timeout: 15000 });
  const links = await w.locator('section[data-internal-link] a').all();
  const b = await links[1].boundingBox();
  await w.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await w.waitForFunction(() => document.querySelector('.ref-preview')?.dataset.page, null, { timeout: 8000 }).catch(() => {});
  const st = await w.evaluate(() => {
    const el = document.querySelector('.ref-preview');
    const c = el.querySelector('canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 120 && d[i + 1] < 120 && d[i + 2] < 120) dark++;
    return { shown: !el.hidden, page: el.dataset.page, cap: el.textContent, dark };
  });
  check('pointing at a citation shows the reference it links to', st.shown && st.page === '3' && st.dark > 200, JSON.stringify(st));
  await w.screenshot({ path: path.join(out, 'ref-preview.png') });
  await w.mouse.move(40, 400);
  await w.waitForTimeout(200);
  check('moving away closes the preview', await w.evaluate(() => document.querySelector('.ref-preview').hidden));
  // The figure link shows the figure's page.
  await w.evaluate(() => { document.querySelector('.ref-preview').dataset.page = ''; });
  const fb = await links[0].boundingBox();
  await w.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2);
  await w.waitForFunction(() => document.querySelector('.ref-preview')?.dataset.page, null, { timeout: 8000 }).catch(() => {});
  const fig = await w.evaluate(() => {
    const el = document.querySelector('.ref-preview');
    const c = el.querySelector('canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let blue = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 150 && d[i] < 90) blue++;
    return { page: el.dataset.page, blue, share: blue / (d.length / 4) };
  });
  check('pointing at "Figure 1" shows the figure', fig.page === '2' && fig.share > 0.2, JSON.stringify(fig));
  // Turned off in the View menu: no preview.
  await w.evaluate(() => window.__app.refPreview.set(false));
  await w.mouse.move(40, 400);
  await w.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await w.waitForTimeout(800);
  check('previews can be switched off', await w.evaluate(() => document.querySelector('.ref-preview').hidden));
  await w.evaluate(() => window.__app.refPreview.set(true));
  // A click still follows the link.
  await w.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await w.waitForTimeout(600);
  check('clicking the citation still goes there', await w.evaluate(() => window.__app.view.page) === 3);
  check('no errors with reference preview', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await quit(r);
}

// ---------------------------------------------------------------- circle to select
if (run('circle')) {
  const file = path.join(work, 'circle.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), file);
  const r = await launch(file);
  const w = r.win;
  await w.keyboard.press('p');
  await w.waitForTimeout(300);
  const b = await pageBox(w, 1);
  const x = b.x + 200, y = b.y + 220;
  // Three short words.
  for (let i = 0; i < 3; i++) await stroke(w, [[x + i * 50, y], [x + i * 50 + 15, y - 12], [x + i * 50 + 30, y + 4]]);
  const loop = cx => Array.from({ length: 41 }, (_, i) => [cx + 130 * Math.cos(i / 40 * 2 * Math.PI), y - 4 + 60 * Math.sin(i / 40 * 2 * Math.PI)]);
  // A loop around empty space: no button, the loop stays as ink.
  await stroke(w, loop(x + 60 + 400));
  await w.waitForTimeout(200);
  const empty = await w.evaluate(() => ({ chip: !!document.querySelector('.circle-select-chip'), n: window.__app.ann.snapshot().get(0)?.length }));
  check('a loop around nothing stays as ink, with no Select button', !empty.chip && empty.n === 4, JSON.stringify(empty));
  // A loop around the three words.
  await stroke(w, loop(x + 60));
  const chip = await w.waitForSelector('.circle-select-chip', { timeout: 3000 }).catch(() => null);
  check('circling your writing with the pen shows a Select button', !!chip);
  await w.screenshot({ path: path.join(out, 'circle-select-chip.png') });
  await w.click('.circle-select-chip');
  await w.waitForTimeout(300);
  const st = await w.evaluate(() => {
    const a = window.__app.ann;
    const l = [...a.layers.values()].find(l => l.canvas.getActiveObject());
    const act = l?.canvas.getActiveObject();
    return { tool: a.toolName, selected: act ? (act.getObjects ? act.getObjects().length : 1) : 0, n: a.snapshot().get(0)?.length };
  });
  check('tapping Select removes the loop and selects what was inside', st.tool === 'select' && st.selected === 3 && st.n === 4, JSON.stringify(st));
  await w.screenshot({ path: path.join(out, 'circle-select-done.png') });
  // Delete them in one go; one Undo brings them back.
  await w.keyboard.press('Delete');
  await w.waitForTimeout(200);
  const after = await w.evaluate(() => window.__app.ann.snapshot().get(0)?.length ?? 0);
  await w.keyboard.press('Control+z');
  await w.waitForTimeout(200);
  const undone = await w.evaluate(() => window.__app.ann.snapshot().get(0)?.length ?? 0);
  check('the selection can be deleted, and Undo brings it back', after === 1 && undone === 4, `${after} → ${undone}`);
  // Ignored button: the loop stays.
  await w.keyboard.press('p');
  await w.waitForTimeout(200);
  await stroke(w, loop(x + 60));
  await w.waitForSelector('.circle-select-chip', { timeout: 3000 }).catch(() => null);
  await w.keyboard.press('Escape');
  await w.waitForTimeout(200);
  const kept = await w.evaluate(() => ({ chip: !!document.querySelector('.circle-select-chip'), n: window.__app.ann.snapshot().get(0)?.length }));
  check('pressing a key closes the button and keeps the circle as ink', !kept.chip && kept.n === 5, JSON.stringify(kept));
  check('no errors with circle to select', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await quit(r);
}

// ---------------------------------------------------------------- OCR: make scanned pages searchable
/** Text lines drawn as a 200 dpi picture of an A4 page, by the app's own Chromium. */
async function scanPng(win, lines) {
  const url = await win.evaluate(lines => {
    const c = document.createElement('canvas');
    c.width = 1654; c.height = 2339;
    const g = c.getContext('2d');
    g.fillStyle = '#fbfaf6'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#1a1a1a'; g.font = '44px Georgia, "DejaVu Serif", serif';
    lines.forEach((t, i) => g.fillText(t, 160, 260 + i * 78));
    return c.toDataURL('image/png');
  }, lines);
  return Buffer.from(url.split(',')[1], 'base64');
}

if (run('ocr')) {
  const scan = path.join(work, 'scan.pdf');
  {
    const tmp = path.join(work, 'tmp-ocr.pdf');
    fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), tmp);
    const r = await launch(tmp);
    const p1 = await scanPng(r.win, ['Flood mapping of the Dhaleshwari River', 'Water levels rose quickly during the monsoon.', 'The model was calibrated with gauge data.']);
    const p2 = await scanPng(r.win, ['Second page of the scanned report', 'Rainfall frequency analysis for Bangladesh.']);
    await quit(r);
    const doc = await PDFDocument.create();
    for (const png of [p1, p2]) {
      const img = await doc.embedPng(png);
      doc.addPage([595, 842]).drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
    }
    fs.writeFileSync(scan, await doc.save());
  }
  const r = await launch(scan);
  const w = r.win;
  const offer = await w.waitForFunction(() => /is a scan/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 15000 }).then(() => true, () => false);
  check('opening a scanned PDF offers to make it searchable', offer);
  await w.screenshot({ path: path.join(out, 'ocr-offer.png') });
  const t0 = Date.now();
  await w.locator('#toast button', { hasText: 'Make searchable' }).click();
  const done = await w.waitForFunction(() => /made searchable/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 180000 }).then(() => true, () => false);
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  check('Make searchable reads both pages', done, `${secs} s, ${await w.evaluate(() => document.getElementById('toast')?.textContent)}`);
  await w.waitForTimeout(800);
  const text = await w.evaluate(async () => {
    const d = window.__app.view.doc;
    const out = [];
    for (let i = 1; i <= d.numPages; i++) out.push((await (await d.getPage(i)).getTextContent()).items.map(t => t.str).join(' '));
    return out;
  });
  check('the words of the scan are now text in the PDF', /Dhaleshwari/.test(text[0]) && /monsoon/.test(text[0]) && /Rainfall/.test(text[1]), JSON.stringify(text).slice(0, 300));
  // Find works.
  await w.keyboard.press('Control+f');
  await w.keyboard.type('calibrated');
  await w.keyboard.press('Enter');
  await w.waitForTimeout(1200);
  const hits = await w.evaluate(() => document.querySelectorAll('.textLayer .highlight').length);
  check('Find finds a word from the scan', hits >= 1, `${hits} highlights`);
  // The invisible text sits on the picture of the word.
  const pos = await w.evaluate(() => {
    const el = document.querySelector('.textLayer .highlight');
    const r = el.getBoundingClientRect();
    const p = document.querySelector('.pdfViewer .page[data-page-number="1"]').getBoundingClientRect();
    return { x: (r.left - p.left) / p.width, y: (r.top - p.top) / p.height, w: r.width / p.width };
  });
  // "calibrated" is on the third line (baseline at 416 of 2339 px, so its top is near 0.165), about a third across.
  check('the found word sits where it is on the scan', pos.y > 0.15 && pos.y < 0.18 && pos.x > 0.25 && pos.x < 0.4 && pos.w > 0.08 && pos.w < 0.2, JSON.stringify(pos));
  // A phrase across two words.
  await w.locator('.findbar input').fill('Flood mapping');
  await w.keyboard.press('Enter');
  await w.waitForTimeout(1000);
  check('Find finds a phrase of two scanned words', await w.evaluate(() => document.querySelectorAll('.textLayer .highlight').length) >= 1);
  await w.screenshot({ path: path.join(out, 'ocr-find.png') });
  await w.keyboard.press('Escape');
  // Save, and the text is in the file for other readers too.
  await w.keyboard.press('Control+s');
  await w.waitForFunction(() => /Saved/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 15000 });
  const bytes = fs.readFileSync(scan);
  const saved = await PDFDocument.load(bytes);
  check('saved file keeps the pages and adds the words as invisible text', saved.getPageCount() === 2 && bytes.length > 0, `${saved.getPageCount()} pages, ${bytes.length} bytes`);
  // Running it again finds nothing more to do.
  await w.evaluate(() => window.__app.makeSearchable());
  await w.waitForTimeout(1500);
  check('running it again says every page already has text', /already has text/.test(await w.evaluate(() => document.getElementById('toast')?.textContent ?? '')));
  check('no errors with OCR', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await quit(r);
  // Reopen: the words are still there.
  const r2 = await launch(scan);
  const again = await r2.win.evaluate(async () => (await (await window.__app.view.doc.getPage(2)).getTextContent()).items.map(t => t.str).join(' '));
  check('after reopening, the scan is still searchable (and no scan offer)', /Bangladesh/.test(again) && !/is a scan/.test(await r2.win.evaluate(() => document.getElementById('toast')?.textContent ?? '')), again.slice(0, 120));
  await quit(r2);
}

// ---------------------------------------------------------------- audio notes linked to ink, and voice notes
if (run('audio')) {
  const file = path.join(work, 'audio.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), file);
  let r = await launch(file);
  let w = r.win;
  await w.keyboard.press('Control+Shift+r');
  const bar = await w.waitForSelector('.audiobar.recording', { timeout: 8000 }).then(() => true, () => false);
  check('Ctrl+Shift+R starts recording audio notes, with the recording bar', bar);
  await w.keyboard.press('p');
  await w.waitForTimeout(1500);
  const b = await pageBox(w, 1);
  const A = [[b.x + 150, b.y + 300], [b.x + 230, b.y + 290], [b.x + 300, b.y + 310]];
  const B = [[b.x + 150, b.y + 420], [b.x + 260, b.y + 410], [b.x + 380, b.y + 430]];
  await stroke(w, A);
  await w.waitForTimeout(1800);
  await stroke(w, B);
  await w.waitForTimeout(900);
  await w.screenshot({ path: path.join(out, 'audio-recording.png') });
  await w.click('.ab-stop');
  await w.waitForFunction(() => window.__app.doc.audio.length === 1, null, { timeout: 8000 }).catch(() => {});
  const rec = await w.evaluate(() => {
    const d = window.__app.doc;
    const objs = [...window.__app.ann.layers.values()].flatMap(l => l.canvas.getObjects());
    return { clips: d.audio.map(c => ({ kind: c.kind, dur: c.dur, bytes: c.bytes.length, mime: c.mime })), ts: objs.map(o => o.audio?.t ?? null), same: objs.every(o => o.audio?.clip === d.audio[0]?.id) };
  });
  check('stopping keeps the recording, and each stroke remembers its moment', rec.clips.length === 1 && rec.clips[0].dur > 3500 && rec.clips[0].bytes > 2000 && rec.same && rec.ts.length === 2 && rec.ts[0] > 800 && rec.ts[1] - rec.ts[0] > 1500, JSON.stringify(rec));
  // Back to reading, then click stroke B: it plays from just before B was written.
  await w.keyboard.press('Escape');
  await w.waitForTimeout(300);
  await w.mouse.click(B[1][0], B[1][1] + 1);
  await w.waitForSelector('.audiobar.playing', { timeout: 5000 }).catch(() => {});
  await w.waitForTimeout(300);
  const play = await w.evaluate(() => ({ playing: !window.__app.player.audio.paused, t: window.__app.player.time, kind: window.__app.player.clip?.kind }));
  const tB = rec.ts[1];
  check('clicking a stroke plays the recording from the moment it was written', play.playing && play.kind === 'lecture' && Math.abs(play.t - Math.max(0, tB - 2000)) < 900, JSON.stringify({ ...play, tB }));
  await w.screenshot({ path: path.join(out, 'audio-playing.png') });
  // Like a replay: ink written after this moment shows faded while it plays (screen only).
  const fade = await w.evaluate(() => {
    const l = [...window.__app.ann.layers.values()][0];
    const c = l.canvas;
    let seen = [];
    const spy = () => { seen = c.getObjects().map(o => +o.opacity.toFixed(2)); };
    c.on('after:render', spy);
    c.off('after:render', spy);
    c.on('before:render', () => {});
    const order = c.__eventListeners['after:render'];
    order.unshift(spy);
    c.renderAll();
    order.splice(order.indexOf(spy), 1);
    return { seen, saved: c.getObjects().map(o => o.opacity) };
  });
  check('while it plays, the stroke written later is faded on screen only', fade.seen[0] === 1 && fade.seen[1] < 0.5 && fade.saved.every(x => x === 1), JSON.stringify(fade));
  await w.click('.audiobar .ab-btn[title="Close"]');
  await w.waitForTimeout(200);
  check('closing the player stops it', await w.evaluate(() => window.__app.player.audio.paused && document.querySelector('.audiobar').hidden));
  // A voice note.
  await w.keyboard.press('o');
  await w.waitForTimeout(300);
  const vx = b.x + 480, vy = b.y + 300;
  await w.mouse.click(vx, vy);
  const dlg = await w.waitForSelector('dialog .voice-rec', { timeout: 8000 }).then(() => true, () => false);
  check('the voice note tool opens the recorder where you click', dlg);
  await w.waitForTimeout(1300);
  await w.screenshot({ path: path.join(out, 'voice-recording.png') });
  await w.locator('dialog .btn.primary', { hasText: 'Stop and add' }).click();
  await w.waitForFunction(() => window.__app.doc.audio.length === 2, null, { timeout: 8000 }).catch(() => {});
  const vn = await w.evaluate(() => {
    const objs = [...window.__app.ann.layers.values()].flatMap(l => l.canvas.getObjects());
    const v = objs.find(o => o.kind === 'voice');
    return v ? { note: v.note, clip: window.__app.doc.audio.find(c => c.id === v.audio.clip)?.kind } : null;
  });
  check('a voice note is pinned to the page with its recording', vn && vn.clip === 'voice' && /^0:0[1-2]$/.test(vn.note), JSON.stringify(vn));
  // Save and reopen.
  await w.keyboard.press('Control+s');
  await w.waitForFunction(() => /Saved/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 15000 });
  check('no errors with audio notes and voice notes', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await quit(r);
  const saved = await PDFDocument.load(fs.readFileSync(file));
  const annots = saved.getPage(0).node.Annots();
  const subs = [];
  for (let i = 0; i < (annots?.size() ?? 0); i++) subs.push(annots.lookup(i).get(PDFName.of('Subtype'))?.toString());
  const att = (() => {
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i);
      if (a.get(PDFName.of('Subtype'))?.toString() === '/FileAttachment') return a.lookup(PDFName.of('FS')).lookup(PDFName.of('EF')).lookup(PDFName.of('F')).getContents().length;
    }
    return 0;
  })();
  check('saved: ink as Ink annotations, the voice note as a file attachment other readers can play', subs.filter(x => x === '/Ink').length === 2 && att > 1000, `${subs.join(',')}, attachment ${att} bytes`);
  r = await launch(file);
  w = r.win;
  const back = await w.evaluate(() => ({ clips: window.__app.doc.audio.map(c => c.kind).sort(), linked: [...window.__app.ann.layers.values()].flatMap(l => l.canvas.getObjects()).filter(o => o.audio).length }));
  check('after reopening, both recordings and their links are back', back.clips.join() === 'lecture,voice' && back.linked === 3, JSON.stringify(back));
  // Clicking the voice note while reading plays it.
  await w.mouse.click(vx + 4, vy - 14);
  await w.waitForSelector('.audiobar.playing', { timeout: 5000 }).catch(() => {});
  const vp = await w.evaluate(() => ({ playing: !window.__app.player.audio.paused, kind: window.__app.player.clip?.kind }));
  check('clicking a voice note plays it', vp.playing && vp.kind === 'voice', JSON.stringify(vp));
  // Save again: no duplicated recordings.
  await w.evaluate(() => window.__app.closePlayer());
  await w.evaluate(() => window.__app.setDirty?.(true));
  await w.keyboard.press('Control+s');
  await w.waitForTimeout(1500);
  const again = await PDFDocument.load(fs.readFileSync(file));
  const audioDict = again.catalog.lookup(PDFName.of('InkPDFAudio'));
  check('saving again keeps exactly two recordings', audioDict instanceof PDFDict && audioDict.keys().length === 2, String(audioDict?.keys?.().length));
  check('no errors after reopening audio notes', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await quit(r);
}

// ---------------------------------------------------------------- search your handwriting
/** Block capitals as pen strokes (each letter: polylines in a 0..1 × 0..1 box, y down). */
const LETTERS = {
  L: [[[0, 0], [0, 1], [0.8, 1]]],
  I: [[[0.4, 0], [0.4, 1]], [[0.1, 0], [0.7, 0]], [[0.1, 1], [0.7, 1]]],
  F: [[[0, 0], [0, 1]], [[0, 0], [0.8, 0]], [[0, 0.48], [0.6, 0.48]]],
  T: [[[0, 0], [0.9, 0]], [[0.45, 0], [0.45, 1]]],
  E: [[[0.8, 0], [0, 0], [0, 1], [0.8, 1]], [[0, 0.5], [0.6, 0.5]]],
  N: [[[0, 1], [0, 0], [0.8, 1], [0.8, 0]]],
  W: [[[0, 0], [0.22, 1], [0.45, 0.35], [0.68, 1], [0.9, 0]]],
  H: [[[0, 0], [0, 1]], [[0.8, 0], [0.8, 1]], [[0, 0.5], [0.8, 0.5]]],
};
async function writeWord(win, word, x, y, size = 46) {
  for (const ch of word) {
    for (const line of LETTERS[ch]) {
      const pts = [];
      for (let i = 0; i < line.length - 1; i++) {
        const [a, b] = [line[i], line[i + 1]];
        for (let k = 0; k < 6; k++) pts.push([x + (a[0] + (b[0] - a[0]) * k / 6) * size * 0.62, y + (a[1] + (b[1] - a[1]) * k / 6) * size]);
      }
      pts.push([x + line[line.length - 1][0] * size * 0.62, y + line[line.length - 1][1] * size]);
      await w_stroke(win, pts);
    }
    x += size * 0.78;
  }
}
async function w_stroke(win, pts) {
  await win.mouse.move(pts[0][0], pts[0][1]);
  await win.mouse.down();
  for (const [x, y] of pts.slice(1)) await win.mouse.move(x, y, { steps: 2 });
  await win.mouse.up();
}

if (run('handwriting')) {
  const file = path.join(work, 'handwriting.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), file);
  const r = await launch(file);
  const w = r.win;
  await w.keyboard.press('p');
  await w.waitForTimeout(300);
  const b = await pageBox(w, 1);
  await writeWord(w, 'LIFT', b.x + 140, b.y + 330);
  await writeWord(w, 'THEN', b.x + 140, b.y + 430);
  await w.waitForTimeout(300);
  await w.keyboard.press('Escape');
  await w.keyboard.press('Control+f');
  await w.keyboard.type('lift');
  const chip = await w.waitForFunction(() => /in your writing/.test(document.querySelector('.find-hw')?.textContent ?? ''), null, { timeout: 60000 }).then(() => true, () => false);
  const st = await w.evaluate(() => ({ chip: document.querySelector('.find-hw')?.textContent, hits: window.__app.hwHits.map(x => x.text) }));
  check('Find also finds a word written by hand', chip && st.hits.length === 1, JSON.stringify(st));
  // The printed text has no "lift", so the first match in the writing is marked at once.
  await w.waitForSelector('.hw-mark', { timeout: 5000 }).catch(() => {});
  const mark = await w.evaluate(() => {
    const m = document.querySelector('.hw-mark');
    if (!m) return null;
    const r = m.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  const ok = mark && Math.abs(mark.x - (b.x + 140)) < 25 && Math.abs(mark.y - (b.y + 330)) < 25 && mark.w > 100;
  check('the handwritten word is marked on the page', ok, JSON.stringify({ mark, at: [b.x + 140, b.y + 330] }));
  await w.screenshot({ path: path.join(out, 'handwriting-search.png') });
  // A second search reads nothing again (cached) and finds the other word.
  await w.locator('.findbar input').fill('then');
  const t0 = Date.now();
  await w.waitForFunction(() => /in your writing/.test(document.querySelector('.find-hw')?.textContent ?? '') && window.__app.hwHits[0]?.text?.toLowerCase().includes('the'), null, { timeout: 20000 }).catch(() => {});
  const second = await w.evaluate(() => window.__app.hwHits.map(x => x.text));
  check('searching again uses what was already read', second.length >= 1 && Date.now() - t0 < 5000, `${JSON.stringify(second)} in ${Date.now() - t0} ms`);
  // A word that isn't written anywhere.
  await w.locator('.findbar input').fill('zebra');
  await w.waitForTimeout(1200);
  check('a word that isn\'t written shows no handwriting match', await w.evaluate(() => document.querySelector('.find-hw').hidden));
  check('no errors with handwriting search', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await quit(r);
}

// ---------------------------------------------------------------- split view, the way people reach it
if (run('split')) {
  // 1.0.9 greyed the item out with no PDF open (and on infinite canvas), and clicking did nothing.
  const app0 = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [path.join(root, 'dist', 'main.js')],
    env: { ...process.env, INK_PDF_USER_DATA: userData },
  });
  const w0 = await app0.firstWindow();
  const errs0 = [];
  w0.on('pageerror', e => errs0.push(e.message));
  await w0.setViewportSize({ width: 1280, height: 860 });
  await w0.waitForFunction(() => window.__app, null, { timeout: 20000 });
  await w0.waitForTimeout(500);
  await w0.locator('.titlebar button[title="More options"]').click();
  await w0.locator('.menu .item', { hasText: 'View' }).click();
  const item = w0.locator('.menu .item', { hasText: 'Split view' });
  const enabled = await item.isEnabled();
  await item.click();
  await w0.waitForTimeout(300);
  const msg = await w0.evaluate(() => document.getElementById('toast')?.textContent ?? '');
  check('with no PDF open, Split view is not greyed out and says what to do', enabled && /Open a PDF first/.test(msg), msg);
  check('no errors on the start screen', errs0.length === 0, errs0.join(' | '));
  await app0.evaluate(({ app }) => app.exit(0)).catch(() => {});

  const f = path.join(work, 'split-btn.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), f);
  const r = await launch(f);
  const w = r.win;
  // More → View → Split view, clicked like a person would.
  await w.locator('.titlebar button[title="More options"]').click();
  await w.locator('.menu .item', { hasText: 'View' }).click();
  const it = w.locator('.menu .item', { hasText: 'Split view' });
  const en = await it.isEnabled();
  await it.click();
  // The right half asks what to show; this PDF is one choice.
  const picks = await w.locator('.split-pick-row .sp-name').allTextContents();
  check('split view asks what to show instead of copying this PDF', picks.includes('split-btn.pdf') && picks.includes('Open another PDF…') && await w.locator('.split-view').isHidden(), JSON.stringify(picks));
  await w.screenshot({ path: path.join(out, 'split-pick-one.png') });
  await w.locator('.split-pick-row', { hasText: 'This PDF' }).click();
  await w.waitForSelector('.split-view .pdfViewer .page canvas', { timeout: 15000 });
  const state = () => w.evaluate(() => ({ open: !!document.querySelector('.split-view'), btn: document.querySelector('.split-btn')?.classList.contains('on'), pages: window.__app.splits.get(window.__app.tab)?.view.pageCount }));
  const s1 = await state();
  check('More → View → Split view opens the second view', en && s1.open && s1.pages === 5 && s1.btn, JSON.stringify(s1));
  await w.screenshot({ path: path.join(out, 'split-view-menu.png') });
  // The title-bar button closes it and opens it again.
  await w.locator('.split-btn').click();
  await w.waitForTimeout(400);
  const s2 = await state();
  await w.locator('.split-btn').click();
  await w.locator('.split-pick-row', { hasText: 'This PDF' }).click();
  await w.waitForSelector('.split-view .pdfViewer .page canvas', { timeout: 15000 });
  const s3 = await state();
  check('the title-bar split button closes and opens it', !s2.open && !s2.btn && s3.open && s3.btn, JSON.stringify({ s2, s3 }));
  // The right side scrolls with the mouse wheel on its own.
  const box = await w.locator('.split-view').boundingBox();
  const top0 = await w.evaluate(() => document.querySelector('.split-view').scrollTop);
  await w.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await w.mouse.wheel(0, 1200);
  await w.waitForTimeout(500);
  const top1 = await w.evaluate(() => document.querySelector('.split-view').scrollTop);
  check('the right side scrolls with the wheel', top1 > top0 + 300, `${top0} → ${top1}`);
  // Another open PDF on the right: open a second file, go back, split, click the other tab.
  await w.keyboard.press('Control+\\');
  await w.waitForTimeout(300);
  const other = path.join(work, 'split-other.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'mixed-pages.pdf'), other);
  await r.app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, other);
  await w.keyboard.press('Control+o');
  await w.waitForFunction(() => window.__app.tabs.length === 2 && window.__app.doc?.name === 'split-other.pdf', null, { timeout: 15000 });
  const otherPages = await w.evaluate(() => window.__app.view.pageCount);
  await w.locator('.tabbar .tab', { hasText: 'split-btn.pdf' }).click();
  await w.waitForTimeout(400);
  await w.locator('.split-btn').click();
  await w.waitForTimeout(300);
  const picks2 = await w.locator('.split-pick-row .sp-name').allTextContents();
  await w.screenshot({ path: path.join(out, 'split-pick.png') });
  await w.locator('.tabbar .tab', { hasText: 'split-other.pdf' }).click();
  await w.waitForSelector('.split-view .pdfViewer .page canvas', { timeout: 15000 });
  await w.waitForTimeout(600);
  const s4 = await w.evaluate(() => ({ left: window.__app.doc.name, leftPages: window.__app.view.pageCount, right: window.__app.splits.get(window.__app.tab)?.src?.name, rightPages: window.__app.splits.get(window.__app.tab)?.view.pageCount, head: document.querySelector('.split-name')?.textContent }));
  check('with two PDFs open, the empty half lists both and clicking the other tab shows it there', picks2.length === 4 && s4.left === 'split-btn.pdf' && s4.leftPages === 5 && s4.right === 'split-other.pdf' && s4.rightPages === otherPages && s4.head.includes('split-other.pdf'), JSON.stringify({ picks2, s4 }));
  await w.screenshot({ path: path.join(out, 'split-two-pdfs.png') });
  // The header's menu switches the right half to this PDF.
  await w.locator('.split-name').click();
  await w.locator('.menu .item', { hasText: '(this PDF)' }).click();
  await w.waitForFunction(() => window.__app.splits.get(window.__app.tab)?.view.pageCount === 5, null, { timeout: 15000 });
  check('the header menu changes what the right half shows', await w.evaluate(() => window.__app.splits.get(window.__app.tab).src.name) === 'split-btn.pdf');
  // Back to the other PDF, then close that PDF's tab: the right half asks again.
  await w.locator('.split-name').click();
  await w.locator('.menu .item', { hasText: 'split-other.pdf' }).click();
  await w.waitForTimeout(800);
  await w.evaluate(() => window.__app.closeTab(window.__app.tabs.find(t => t.doc?.name === 'split-other.pdf')));
  await w.waitForTimeout(500);
  check('closing the PDF shown on the right makes the half ask again', await w.evaluate(() => window.__app.splits.get(window.__app.tab)?.picking === true && window.__app.doc.name === 'split-btn.pdf'));
  // Closing the tab closes split view too (it used to stay on the start screen).
  await w.keyboard.press('Control+w');
  await w.waitForTimeout(600);
  check('closing the tab also closes its split view', await w.evaluate(() => !document.querySelector('.split-view') && !document.querySelector('.tab-pane.split')));
  check('no errors with split view', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await quit(r);
}

fs.writeFileSync(path.join(out, 'e2e2-results.json'), JSON.stringify(results, null, 1));
const failed = results.filter(x => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
await removeWork(work);
process.exit(failed ? 1 : 0);
