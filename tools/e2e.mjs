// End-to-end test of the real app with real mouse and keyboard input.
// Works on temporary copies of the test PDFs; never touches the originals.
import { _electron as electron, chromium } from 'playwright-core';
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFRef, PDFStream, PDFRawStream, PDFHexString, decodePDFRawStream } from '@cantoo/pdf-lib';
const PDFHexStr = t => PDFHexString.fromText(t);
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removeWork } from './lib/cleanup.mjs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'test-output');
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'inkpdf-e2e-'));
const userData = path.join(work, 'userdata');
const five = path.join(work, 'five-pages.pdf');
const mixed = path.join(work, 'mixed-pages.pdf');
fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), five);
fs.copyFileSync(path.join(root, 'test-fixtures', 'mixed-pages.pdf'), mixed);

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

/**
 * Sizes the real window, not only the page. The title bar reserves room for the window buttons from
 * the real window's size, so a page sized bigger than a small real window (the CI screen is
 * 1024x768) squeezes the left of the title bar under the page box.
 */
async function sizeWindow(app, win) {
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    if (w.isMaximized()) w.unmaximize();
    w.setContentSize(1280, 860);
  });
  await win.setViewportSize({ width: 1280, height: 860 });
}

async function launch(file) {
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [path.join(root, 'dist', 'main.js'), file],
    env: { ...process.env, INK_PDF_USER_DATA: userData },
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', e => errors.push(e.message));
  win.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await sizeWindow(app, win);
  await win.waitForFunction(() => window.__app?.doc && document.querySelectorAll('.pdfViewer .page canvas').length > 0, null, { timeout: 45000 });
  await win.waitForTimeout(600);
  return { app, win, errors };
}

/** Objects in a saved file that nothing points to: hidden data that only makes the file bigger. */
async function leftovers(file) {
  const ctx = (await PDFDocument.load(fs.readFileSync(file), { updateMetadata: false })).context;
  const seen = new Set();
  const stack = [ctx.trailerInfo.Root, ctx.trailerInfo.Info, ctx.trailerInfo.Encrypt].filter(Boolean);
  while (stack.length) {
    const o = stack.pop();
    if (o instanceof PDFRef) {
      if (seen.has(o.tag)) continue;
      seen.add(o.tag);
      const t = ctx.lookup(o);
      if (t) stack.push(t);
    } else if (o instanceof PDFDict) for (const [, v] of o.entries()) stack.push(v);
    else if (o instanceof PDFArray) for (let i = 0; i < o.size(); i++) stack.push(o.get(i));
    else if (o instanceof PDFStream) stack.push(o.dict);
  }
  return ctx.enumerateIndirectObjects().filter(([ref]) => !seen.has(ref.tag)).length;
}
const savedToast = win => win.waitForFunction(() => /Saved/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 15000 });

const counts = win => win.evaluate(() => Object.fromEntries([...window.__app.ann.snapshot()].map(([k, v]) => [k, v.length])));
const kinds = (win, page) => win.evaluate(p => (window.__app.ann.snapshot().get(p) ?? []).map(s => JSON.parse(s).kind), page);
const pageBox = (win, n) => win.locator(`.pdfViewer .page[data-page-number="${n}"]`).boundingBox();

async function stroke(win, pts) {
  await win.mouse.move(pts[0][0], pts[0][1]);
  await win.mouse.down();
  for (const [x, y] of pts.slice(1)) await win.mouse.move(x, y, { steps: 4 });
  await win.mouse.up();
  await win.waitForTimeout(120);
}

// ---------------------------------------------------------------- ruler
{
  const rulerFile = path.join(work, 'ruler.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), rulerFile);
  const r0 = await launch(rulerFile);
  const rw = r0.win;
  await rw.keyboard.press('r');
  await rw.waitForTimeout(300);
  const st = await rw.evaluate(() => ({ tool: window.__app.ann.toolName, on: window.__app.ann.annotating, shown: !!document.querySelector('.ruler')?.offsetParent }));
  check('R shows the ruler and starts the pen', st.on && st.tool === 'pen' && st.shown, JSON.stringify(st));
  const box = await rw.locator('.ruler').boundingBox();
  const lastInk = () => rw.evaluate(() => { const all = [...window.__app.ann.layers.values()].flatMap(l => l.canvas.getObjects()); const o = all[all.length - 1]; const p = o.ink.pts; const pts = []; for (let i = 0; i < p.length; i += 3) pts.push([p[i], p[i + 1]]); return pts; });
  const offLine = pts => { const [a, b] = [pts[0], pts[pts.length - 1]]; const len = Math.hypot(b[0] - a[0], b[1] - a[1]); let w = 0; for (const q of pts) w = Math.max(w, Math.abs((b[0] - a[0]) * (a[1] - q[1]) - (a[0] - q[0]) * (b[1] - a[1])) / len); return { w, len, ang: Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI }; };
  // A wobbly stroke just above the ruler's top edge.
  const y0 = box.y - 10;
  await stroke(rw, Array.from({ length: 10 }, (_, i) => [box.x + 80 + i * 45, y0 + (i % 2 ? -7 : 5)]));
  const f1 = offLine(await lastInk());
  check('a stroke beside the ruler is drawn straight along its edge', f1.w < 0.01 && Math.abs(f1.ang) < 0.5 && f1.len > 200, JSON.stringify(f1));
  // Turn it to 30° with the handle and Shift (15° steps), then draw again.
  const hb = await rw.locator('.ruler-handle').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await rw.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await rw.mouse.down();
  await rw.keyboard.down('Shift');
  const r = 360, a = 31 * Math.PI / 180;
  await rw.mouse.move(cx + r * Math.cos(a), cy + r * Math.sin(a), { steps: 8 });
  await rw.mouse.up();
  await rw.keyboard.up('Shift');
  await rw.waitForTimeout(200);
  const label = await rw.locator('.ruler-angle').textContent();
  // A point just outside the top edge, near the centre, along the turned ruler.
  const t = 30 * Math.PI / 180, nx = -Math.sin(t), ny = Math.cos(t), ux = Math.cos(t), uy = Math.sin(t);
  const ex = cx - (box.height / 2 + 10) * nx, ey = cy - (box.height / 2 + 10) * ny;
  await stroke(rw, Array.from({ length: 8 }, (_, i) => [ex + (i - 3) * 40 * ux + (i % 2 ? 6 : -4), ey + (i - 3) * 40 * uy]));
  const f2 = offLine(await lastInk());
  const zoomAng = f2.ang; // the page is not turned, so scene angles equal screen angles
  check('the ruler turns in 15° steps with Shift, and strokes follow the new angle', label === '30°' && f2.w < 0.01 && Math.abs(zoomAng - 30) < 0.5, JSON.stringify({ label, ...f2 }));
  // Far from the ruler, the pen draws freely.
  const pb = await pageBox(rw, 1);
  await stroke(rw, [[pb.x + 100, pb.y + 100], [pb.x + 150, pb.y + 130], [pb.x + 200, pb.y + 100], [pb.x + 250, pb.y + 140]]);
  check('away from the ruler the pen draws freely', offLine(await lastInk()).w > 5);
  // Drag the ruler body to move it.
  await rw.mouse.move(cx, cy + 4);
  await rw.mouse.down();
  await rw.mouse.move(cx + 60, cy + 120, { steps: 5 });
  await rw.mouse.up();
  const box2 = await rw.locator('.ruler-ticks').boundingBox();
  await rw.screenshot({ path: path.join(out, '48-ruler.png') });
  await rw.keyboard.press('r');
  await rw.waitForTimeout(200);
  const hidden = await rw.evaluate(() => !document.querySelector('.ruler')?.offsetParent);
  check('the ruler can be dragged, and R hides it again', Math.abs(box2.y + box2.height / 2 - (cy + 116)) < 6 && hidden, JSON.stringify({ moved: box2.y + box2.height / 2 - cy, hidden }));
  check('no errors with the ruler', r0.errors.length === 0, r0.errors.slice(0, 3).join(' | '));
  await rw.keyboard.press('Control+s');
  await rw.waitForTimeout(1200);
  await r0.app.close();
}

// ---------------------------------------------------------------- tabs: several PDFs in one window (fresh copies, nothing is saved)
{
  const { app, win, errors } = await launch(five);
  const stubOpen = (a, files) => a.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f }); }, files);
  const tabState = () => win.evaluate(() => ({
    tabs: [...document.querySelectorAll('.tabbar .tab')].map(t => ({ name: t.querySelector('.tab-name').textContent, on: t.classList.contains('on'), dirty: t.classList.contains('dirty') })),
    bar: !document.querySelector('.tabbar').hidden,
    name: document.querySelector('.docname').textContent,
    pages: window.__app.view.pageCount,
    edited: document.querySelector('.docstate').classList.contains('on'),
    panes: [...document.querySelectorAll('.tab-pane')].filter(p => !p.hidden).length,
  }));
  const fivePages = await win.evaluate(() => window.__app.view.pageCount);
  const annTotal = () => win.evaluate(() => [...window.__app.ann.snapshot().values()].flat().length);
  const fiveObjs0 = await annTotal();
  check('one document shows no tab bar', !(await tabState()).bar);
  await stubOpen(app, [mixed]);
  await win.keyboard.press('Control+o');
  await win.waitForFunction(() => document.querySelectorAll('.tabbar .tab').length === 2 && window.__app.doc?.name === 'mixed-pages.pdf' && document.querySelectorAll('.tab-pane:not([hidden]) .page canvas').length > 0, null, { timeout: 15000 });
  await win.waitForTimeout(500);
  let ts = await tabState();
  const mixedPages = ts.pages;
  const mixedObjs0 = await annTotal();
  check('Ctrl+O opens a second PDF in a new tab', ts.bar && ts.tabs.length === 2 && ts.tabs[1].on && ts.name === 'mixed-pages.pdf' && ts.panes === 1 && (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1, JSON.stringify(ts));
  await win.screenshot({ path: path.join(out, '17-tabs.png') });
  await win.keyboard.press('p');
  { const bx = await win.locator('.tab-pane:not([hidden]) .page[data-page-number="1"]').boundingBox(); await stroke(win, [[bx.x + 60, bx.y + 60], [bx.x + 160, bx.y + 120]]); }
  await win.keyboard.press('Escape');
  ts = await tabState();
  check('drawing marks only its own tab as edited', ts.edited && ts.tabs[1].dirty && !ts.tabs[0].dirty, JSON.stringify(ts.tabs));
  await win.keyboard.press('Control+Tab');
  await win.waitForTimeout(400);
  ts = await tabState();
  const fiveObjs = await annTotal();
  check('Ctrl+Tab switches to the other tab with its own pages and annotations', ts.tabs[0].on && ts.name === 'five-pages.pdf' && ts.pages === fivePages && !ts.edited && fiveObjs === fiveObjs0 && ts.panes === 1, `${ts.name}: ${ts.pages} pages, ${fiveObjs} annotations`);
  await win.locator('.tabbar .tab').nth(1).click();
  await win.waitForTimeout(400);
  ts = await tabState();
  check('clicking a tab shows its document again, still edited', ts.tabs[1].on && ts.name === 'mixed-pages.pdf' && ts.pages === mixedPages && ts.edited && (await annTotal()) === mixedObjs0 + 1, JSON.stringify(ts));
  await stubOpen(app, [five]);
  await win.keyboard.press('Control+o');
  await win.waitForTimeout(800);
  ts = await tabState();
  check('opening a PDF that is already open switches to its tab', ts.tabs.length === 2 && ts.tabs[0].on && ts.name === 'five-pages.pdf', JSON.stringify(ts.tabs));
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
  await win.waitForSelector('dialog[open]', { timeout: 5000 });
  const closeAsk = await win.locator('dialog[open] h2').textContent();
  await win.locator('dialog[open] button:has-text("Cancel")').click();
  await win.waitForTimeout(300);
  check('closing the window asks about the edited tab, and Cancel keeps it open', closeAsk === 'Save changes to mixed-pages.pdf?' && (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1 && (await tabState()).name === 'mixed-pages.pdf', closeAsk);
  await win.locator('.tabbar .tab.on .tab-x').click();
  await win.waitForSelector('dialog[open]', { timeout: 5000 });
  await win.locator('dialog[open] button:has-text("Don’t save")').click();
  await win.waitForTimeout(400);
  ts = await tabState();
  const mixedSize = fs.statSync(mixed).size;
  check('closing an edited tab asks first; Don’t save closes it and hides the tab bar', ts.tabs.length === 1 && !ts.bar && ts.name === 'five-pages.pdf' && ts.panes === 1 && fs.statSync(mixed).size === mixedSize, JSON.stringify(ts));
  await app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('app:open-file', p), mixed);
  await win.waitForFunction(() => document.querySelectorAll('.tabbar .tab').length === 2 && window.__app.doc?.name === 'mixed-pages.pdf', null, { timeout: 15000 });
  check('a PDF opened from Explorer joins the window as a new tab', (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1);
  await win.keyboard.press('Control+Shift+n');
  await win.locator('dialog .card-opt[data-id="pages"]').click();
  await win.locator('dialog button:has-text("Create")').click();
  await win.waitForFunction(() => document.querySelectorAll('.tabbar .tab').length === 3 && window.__app.doc?.name === 'Untitled', null, { timeout: 10000 });
  check('New PDF opens in a new tab', (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1, JSON.stringify((await tabState()).tabs));
  for (let i = 0; i < 3; i++) {
    await win.keyboard.press('Control+w');
    await win.waitForTimeout(400);
  }
  ts = await tabState();
  check('Ctrl+W closes tabs; the last one goes back to the start screen', ts.tabs.length === 1 && !ts.bar && (await win.evaluate(() => !window.__app.doc && document.getElementById('app').classList.contains('no-doc') && !document.querySelector('.start').hidden)) && (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1);
  check('no errors with tabs', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
}

// ---------------------------------------------------------------- reading focus
{
  const fFile = path.join(work, 'focus.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), fFile);
  const f0 = await launch(fFile);
  const fw = f0.win;
  const shades = () => fw.evaluate(() => { const st = document.querySelector('.stage').getBoundingClientRect(); const [t, b] = [...document.querySelectorAll('.focus-shade')]; const tr = t.getBoundingClientRect(), br = b.getBoundingClientRect(); return { on: !t.hidden && !b.hidden, gapTop: tr.bottom - st.top, gapBottom: br.top - st.top }; });
  await fw.keyboard.press('f');
  await fw.waitForTimeout(150);
  const st = await fw.evaluate(() => document.querySelector('.stage').getBoundingClientRect().top);
  await fw.mouse.move(600, 400);
  await fw.waitForTimeout(150);
  const s1 = await shades();
  check('F dims the page except a band of three lines around the pointer', s1.on && Math.abs((s1.gapTop + s1.gapBottom) / 2 - (400 - st)) < 2 && Math.abs(s1.gapBottom - s1.gapTop - 78) < 2, JSON.stringify(s1));
  await fw.screenshot({ path: path.join(out, '49-reading-focus.png') });
  await fw.locator('button[title="More options"]').click();
  await fw.locator('.menu .item', { hasText: 'View' }).click();
  await fw.locator('.menu .item', { hasText: 'Reading focus' }).click();
  await fw.locator('.menu .item', { hasText: 'One line' }).click();
  await fw.mouse.move(600, 420);
  await fw.waitForTimeout(150);
  const s2 = await shades();
  check('More → Reading focus picks one line', s2.on && Math.abs(s2.gapBottom - s2.gapTop - 34) < 2, JSON.stringify(s2));
  // Text under the band can still be selected: the shades let the pointer through.
  const through = await fw.evaluate(() => getComputedStyle(document.querySelector('.focus-shade')).pointerEvents);
  await fw.keyboard.press('f');
  await fw.waitForTimeout(150);
  const s3 = await shades();
  const saved = await fw.evaluate(() => localStorage.getItem('ink.focusLine'));
  check('F turns it off; the size is remembered and nothing blocks the page', !s3.on && saved === '1' && through === 'none' && !(await fw.locator('.docstate.on').count()), JSON.stringify({ s3, saved, through }));
  check('no errors with reading focus', f0.errors.length === 0, f0.errors.slice(0, 3).join(' | '));
  await fw.evaluate(() => localStorage.removeItem('ink.focusLine'));
  await f0.app.close();
}

// ---------------------------------------------------------------- session 1: annotate and save
let { app, win, errors } = await launch(five);
check('opens a PDF in reading mode', !(await win.evaluate(() => document.getElementById('app').classList.contains('annotating'))), `pages=${await win.locator('.pdfViewer .page').count()}`);
check('text layer present (selectable text)', (await win.locator('.page[data-page-number="1"] .textLayer span').count()) > 0);
check('rail hidden while reading', (await win.locator('.rail').getAttribute('data-state')) === 'hidden');

// Find
await win.keyboard.press('Control+f');
await win.keyboard.type('gamma');
await win.waitForTimeout(800);
const findText = await win.locator('.find-count').textContent();
check('find in document', /of\s+\d+/.test(findText ?? ''), findText);
await win.screenshot({ path: path.join(out, '01-find.png') });
await win.keyboard.press('Escape');

// Title-bar view buttons, clicked with the mouse
const viewState = () => win.evaluate(() => ({ scale: window.__app.view.scale, val: window.__app.view.scaleValue, rot: window.__app.view.viewer.pagesRotation }));
const clickTitle = async sel => { const bx = await win.locator(sel).first().boundingBox(); await win.mouse.click(bx.x + bx.width / 2, bx.y + bx.height / 2); await win.waitForTimeout(450); };
const v0 = await viewState();
await clickTitle('button[title="Zoom in (Ctrl++)"]');
const v1 = await viewState();
check('zoom-in button enlarges the page', v1.scale > v0.scale, `${Math.round(v0.scale * 100)}% → ${Math.round(v1.scale * 100)}%`);
await clickTitle('button[title="Zoom out (Ctrl+−)"]');
const v2 = await viewState();
check('zoom-out button shrinks it again', v2.scale < v1.scale, `${Math.round(v1.scale * 100)}% → ${Math.round(v2.scale * 100)}%`);
await clickTitle('.tb-center button[title="Fit to page"]');
const v3 = await viewState();
const fitTitle = await win.locator('.tb-center button[title^="Fit to"]').getAttribute('title');
check('fit button fits the page, then offers fit to width', v3.val === 'page-fit' && fitTitle === 'Fit to width', `${v3.val}, button now: ${fitTitle}`);
await clickTitle('.tb-center button[title="Fit to width"]');
check('fit button fits the width', (await viewState()).val === 'page-width');
await clickTitle('button[title="Rotate page clockwise"]');
const v4 = await viewState();
await clickTitle('button[title="Rotate page clockwise"]');
await clickTitle('button[title="Rotate page clockwise"]');
await clickTitle('button[title="Rotate page clockwise"]');
check('rotate button turns the page', v4.rot === 90 && (await viewState()).rot === 0, `rotation after one click: ${v4.rot}°`);
await win.evaluate(() => window.__app.view.setScale('auto'));
await win.waitForTimeout(500);

// Full screen (F11)
await win.keyboard.press('F11');
await win.waitForTimeout(900);
const fsOn = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
await win.keyboard.press('F11');
await win.waitForTimeout(900);
const fsOff = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
check('F11 toggles full screen', fsOn && !fsOff);
await sizeWindow(app, win);
await win.waitForTimeout(400);

// About box: opens from the title-bar logo, shows the package.json version and the developer's links
{
  const want = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  await app.evaluate(({ shell }) => { globalThis.__opened = []; shell.openExternal = async u => { globalThis.__opened.push(u); }; });
  await win.locator('.titlebar .logo').click();
  await win.locator('dialog .about-links').waitFor({ timeout: 5000 });
  const about = await win.evaluate(() => {
    const d = document.querySelector('dialog');
    return { text: d.textContent, links: [...d.querySelectorAll('.about-links a')].map(a => a.href) };
  });
  check('the title-bar logo opens About, with the version from package.json', about.text.includes(`Ink PDF ${want} — a clean PDF reader with annotation tools that stay out of the way.`), about.text);
  check('About says who developed it and lists GitHub, LinkedIn and Facebook, without the old saving note',
    about.text.includes('Developed by Nazmus Sakib Mahdi') && !/standard annotations/.test(about.text)
    && JSON.stringify(about.links) === JSON.stringify(['https://github.com/Nazmus-Mahdi', 'https://www.linkedin.com/in/nazmus-sakib-mahdi-b11112363/', 'https://www.facebook.com/nazmus.sakib.mahdi/']), JSON.stringify(about.links));
  check('About shows the names as clickable words, not the addresses',
    about.text.includes('Find me on GitHub, LinkedIn and Facebook.') && !/github\.com|linkedin\.com|facebook\.com/.test(about.text), about.text);
  await win.locator('dialog .about-links a', { hasText: 'linkedin' }).click();
  await win.waitForTimeout(500);
  const opened = await app.evaluate(() => globalThis.__opened);
  const urlNow = await win.evaluate(() => location.href);
  check('clicking a link in About opens it in the browser, and the app stays put', opened.length === 1 && opened[0] === 'https://www.linkedin.com/in/nazmus-sakib-mahdi-b11112363/' && urlNow.startsWith('app://'), JSON.stringify(opened) + ' ' + urlNow);
  await win.locator('dialog .btn.primary', { hasText: 'Close' }).click();
  await win.waitForTimeout(300);
}

// Quick tools in the title bar
await win.locator('.quick .qt[data-tool="highlighter"]').click();
await win.waitForTimeout(250);
const q1 = await win.evaluate(() => ({ on: window.__app.ann.annotating, tool: window.__app.ann.toolName, pressed: document.querySelector('.qt[data-tool="highlighter"]').classList.contains('on'), rail: document.querySelector('.rail').dataset.state }));
check('quick tools keep the side rail hidden', q1.rail === 'hidden', q1.rail);
await win.locator('.quick .qt[data-tool="eraser"]').click();
const q2 = await win.evaluate(() => window.__app.ann.toolName);
await win.locator('.quick .qt[data-tool="pen"]').click();
const q3 = await win.evaluate(() => window.__app.ann.toolName);
check('title-bar pen, highlighter and eraser buttons pick the tool', q1.on && q1.tool === 'highlighter' && q1.pressed && q2 === 'eraser' && q3 === 'pen', JSON.stringify([q1, q2, q3]));
await win.locator('.quick .qt[data-tool="pen"]').click();
await win.waitForTimeout(250);
const fly = await win.locator('.flyout').boundingBox();
const penBtn = await win.locator('.quick .qt[data-tool="pen"]').boundingBox();
check('clicking the active title-bar tool opens its options under the button', !!fly && fly.y < 90 && Math.abs(fly.x + fly.width / 2 - (penBtn.x + penBtn.width / 2)) < fly.width / 2 + 2 && (await win.locator('.rail').getAttribute('data-state')) === 'hidden', JSON.stringify(fly));
await win.screenshot({ path: path.join(out, '01b-quick-tools.png') });
await win.keyboard.press('Escape');
await win.keyboard.press('Escape');
await win.waitForTimeout(200);

// Hover the right edge: the rail peeks
await win.mouse.move(1200, 420);
await win.mouse.move(1232, 430, { steps: 5 });
await win.waitForTimeout(700);
check('rail appears on right-edge hover', (await win.locator('.rail').getAttribute('data-state')) === 'peek');
await win.screenshot({ path: path.join(out, '02-rail-peek.png') });
await win.mouse.move(600, 400, { steps: 5 });
await win.waitForTimeout(1200);
check('rail hides again when the pointer leaves', (await win.locator('.rail').getAttribute('data-state')) === 'hidden');

// Pen
let b = await pageBox(win, 1);
await win.keyboard.press('p');
check('P enters annotate mode with the pen', await win.evaluate(() => window.__app.ann.annotating && window.__app.ann.toolName === 'pen'));
await stroke(win, [[b.x + 120, b.y + 320], [b.x + 170, b.y + 290], [b.x + 220, b.y + 330], [b.x + 270, b.y + 290], [b.x + 320, b.y + 330]]);
// Highlighter over the text line
await win.keyboard.press('h');
await stroke(win, [[b.x + 80, b.y + 155], [b.x + 300, b.y + 156], [b.x + 495, b.y + 156]]);
// Rectangle
await win.keyboard.press('s');
await win.evaluate(() => { window.__app.ann.setTool('shape'); });
await stroke(win, [[b.x + 380, b.y + 280], [b.x + 520, b.y + 360]]);
// Text
await win.keyboard.press('t');
await win.mouse.click(b.x + 120, b.y + 420);
await win.keyboard.type('Check this step');
await win.keyboard.press('Escape');
await win.waitForTimeout(150);
await win.keyboard.press('v');
let k = await kinds(win, 0);
check('pen, highlighter, shape and text create objects on page 1', ['ink', 'highlight', 'shape', 'text'].every(x => k.includes(x)), k.join(','));

// Equation and graph through their dialogs
await win.keyboard.press('Control+e');
await win.locator('dialog textarea').fill('\\sigma^2 = \\frac{1}{N}\\sum_{i=1}^{N}(x_i-\\mu)^2');
await win.waitForTimeout(900);
await win.screenshot({ path: path.join(out, '03-equation-dialog.png') });
await win.locator('dialog .btn.primary').click();
await win.waitForTimeout(500);
await win.keyboard.press('Control+Shift+g');
await win.waitForTimeout(600);
await win.screenshot({ path: path.join(out, '04-graph-dialog.png') });
await win.locator('dialog .btn.primary').click();
await win.waitForTimeout(600);
k = await kinds(win, 0);
check('equation and graph insert on the current page', k.includes('equation') && k.includes('graph'), k.join(','));
check('inserted item is selected with a selection bar', await win.locator('.selbar').isVisible());
await win.screenshot({ path: path.join(out, '05-selection-bar.png') });

// Tool flyout
await win.keyboard.press('Escape');
await win.keyboard.press('p');
await win.locator('.rbtn[data-tool="pen"]').click();
await win.waitForTimeout(300);
check('clicking the active tool opens its options', await win.locator('.flyout').isVisible());
await win.screenshot({ path: path.join(out, '06-pen-options.png') });
await win.locator('.flyout .swatch').nth(2).click();
await win.waitForTimeout(100);
const penColor = await win.evaluate(() => JSON.parse(localStorage.getItem('ink.toolSettings') ?? '{}')?.pen?.color ?? null);
await win.waitForTimeout(400);
check('choosing a colour updates the pen', (await win.evaluate(() => document.querySelector('.rbtn[data-tool="pen"] .ind').style.getPropertyValue('--c'))) === '#c4314b', String(penColor));
await win.mouse.click(700, 760);
await win.waitForTimeout(150);

// Undo / redo
const before = (await counts(win))[0];
await win.keyboard.press('Control+z');
await win.waitForTimeout(250);
const afterUndo = (await counts(win))[0] ?? 0;
await win.keyboard.press('Control+y');
await win.waitForTimeout(250);
const afterRedo = (await counts(win))[0];
check('undo and redo', afterUndo === before - 1 && afterRedo === before, `${before} → ${afterUndo} → ${afterRedo}`);

// Partial eraser splits a stroke (on empty page 2)
await win.evaluate(() => { window.__app.view.page = 2; });
// Wait for page 2 to be drawn with its annotation layer (slow test machines take a while).
await win.waitForFunction(() => window.__app.ann.layers.has(1) && document.querySelector('.pdfViewer .page[data-page-number="2"] canvas'), null, { timeout: 15000 });
await win.waitForTimeout(600);
await win.keyboard.press('p');
b = await pageBox(win, 2);
await stroke(win, [[b.x + 120, b.y + 520], [b.x + 260, b.y + 520], [b.x + 400, b.y + 520]]);
const inkBefore = (await kinds(win, 1)).filter(x => x === 'ink').length;
await win.keyboard.press('e');
await stroke(win, [[b.x + 260, b.y + 495], [b.x + 261, b.y + 545]]);
const inkAfter = (await kinds(win, 1)).filter(x => x === 'ink').length;
check('partial eraser splits a stroke in two', inkAfter === inkBefore + 1, `${inkBefore} → ${inkAfter}`);

// Cursors
await win.keyboard.press('p');
const curPen = await win.evaluate(() => window.__app.ann.layers.get(0).canvas.upperCanvasEl.style.cursor);
await win.keyboard.press('h');
const curHl = await win.evaluate(() => window.__app.ann.layers.get(0).canvas.upperCanvasEl.style.cursor);
check('pen and highlighter show their own cursors', curPen.includes('data:image/svg') && curHl.includes('data:image/svg') && curPen !== curHl, curPen.slice(0, 40));

// Corner snapping: a line drawn near two corners of a rectangle lands exactly on them (page 4)
await win.evaluate(() => { window.__app.view.page = 4; });
await win.waitForTimeout(700);
b = await pageBox(win, 4);
await win.keyboard.press('s');
await win.evaluate(() => { window.__app.ann.setTool('shape'); });
await win.evaluate(() => { window.__inkSettings.shape.kind = 'rect'; });
await stroke(win, [[b.x + 150, b.y + 150], [b.x + 350, b.y + 300]]);
await win.evaluate(() => { window.__inkSettings.shape.kind = 'line'; });
// Start 6 px off the top-left corner, end 7 px off the bottom-right corner
await win.mouse.move(b.x + 144, b.y + 155);
await win.waitForTimeout(100);
const ringShown = await win.evaluate(() => { const l = window.__app.ann.layers.get(3); const c = l.canvas.upperCanvasEl; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
await stroke(win, [[b.x + 144, b.y + 155], [b.x + 250, b.y + 230], [b.x + 356, b.y + 294]]);
const snap = await win.evaluate(() => {
  const objs = window.__app.ann.layers.get(3).canvas.getObjects();
  const rect = objs.find(o => o.type === 'rect');
  const line = objs.at(-1);
  const m = line.calcTransformMatrix();
  const pts = line.path.slice(0, 2).map(c => { const x = c[1] - line.pathOffset.x, y = c[2] - line.pathOffset.y; return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }; });
  // Corners of the rectangle's outline (centre of its stroke), where snapping aims.
  const rm = rect.calcTransformMatrix(), hw = rect.width / 2, hh = rect.height / 2;
  const r = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({ x: rm[0] * x + rm[2] * y + rm[4], y: rm[1] * x + rm[3] * y + rm[5] }));
  const d = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  return { start: d(pts[0], r[0]), end: d(pts[1], r[2]), type: line.type };
});
check('line ends snap onto rectangle corners', ringShown > 0 && snap.start < 0.01 && snap.end < 0.01, `ring px=${ringShown}, off by ${snap.start.toFixed(3)} / ${snap.end.toFixed(3)} pt`);
await win.evaluate(() => { window.__inkSettings.shape.snap = false; });
await stroke(win, [[b.x + 144, b.y + 400], [b.x + 300, b.y + 400]]);
await stroke(win, [[b.x + 146, b.y + 405], [b.x + 250, b.y + 480]]);
const noSnap = await win.evaluate(() => { const o = window.__app.ann.layers.get(3).canvas.getObjects().at(-1); return o.path[0][1] !== undefined; });
await win.evaluate(() => { window.__inkSettings.shape.snap = true; window.__inkSettings.shape.kind = 'rect'; });
check('snapping can be switched off', noSnap);

// Paste a picture from the system clipboard (as after a screenshot), in reading mode
await win.keyboard.press('Escape');
await win.keyboard.press('Escape');
await win.evaluate(() => window.__app.setAnnotating(false));
// The test borrows the system clipboard; keep the user's text and put it back afterwards.
const savedClipText = await app.evaluate(async ({ clipboard }) => clipboard.readText().catch(() => ''));
await app.evaluate(async ({ clipboard, ClipboardItem, nativeImage }, icon) => {
  const png = new Uint8Array(nativeImage.createFromPath(icon).resize({ width: 120 }).toPNG());
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
}, path.join(root, 'build', 'icon.png'));
const before4 = (await counts(win))[3] ?? 0;
await win.locator('.doc-scroll').focus();
await win.keyboard.press('Control+v');
await win.waitForTimeout(800);
const after4 = await win.evaluate(p => ({ n: (window.__app.ann.snapshot().get(window.__app.view.page - 1) ?? []).length, kinds: (window.__app.ann.snapshot().get(window.__app.view.page - 1) ?? []).map(s => JSON.parse(s).kind), on: window.__app.ann.annotating }), 3);
check('Ctrl+V pastes a copied picture, even while reading', after4.on && after4.kinds.includes('image') && after4.n === before4 + 1, `objects ${before4} → ${after4.n}`);
// Image button menu: Paste from clipboard
await win.mouse.move(1232, 430, { steps: 4 });
await win.locator('.rail button[title^="Image"]').click();
await win.waitForTimeout(300);
const menuItems = await win.locator('.menu .item .ml').allTextContents();
await win.screenshot({ path: path.join(out, '06b-image-menu.png') });
await win.locator('.menu .item', { hasText: 'Paste from clipboard' }).click();
await win.waitForTimeout(800);
const after4b = await win.evaluate(() => (window.__app.ann.snapshot().get(3) ?? []).length);
check('image button offers file, clipboard or a stamp, and pastes', menuItems.join('|') === 'From file…|Paste from clipboard|Stamp' && after4b === after4.n + 1, menuItems.join(' | '));
await app.evaluate(async ({ clipboard }, t) => { if (t) await clipboard.writeText(t); else clipboard.clear(); }, savedClipText);
await win.keyboard.press('Escape');

// Page 3 and zoom
await win.evaluate(() => { window.__app.view.page = 3; });
await win.waitForTimeout(700);
b = await pageBox(win, 3);
await win.keyboard.press('p');
await stroke(win, [[b.x + 150, b.y + 200], [b.x + 300, b.y + 260], [b.x + 450, b.y + 200]]);
check('drawing on page 3 lands on page 3', ((await counts(win))[2] ?? 0) === 1, JSON.stringify(await counts(win)));
await win.keyboard.press('Control+=');
await win.keyboard.press('Control+=');
await win.waitForTimeout(900);
const geo = await win.evaluate(() => {
  const l = window.__app.ann.layers.get(2);
  const page = document.querySelector('.page[data-page-number="3"] .canvasWrapper').getBoundingClientRect();
  const lay = l.el.getBoundingClientRect();
  return { dw: Math.abs(page.width - lay.width), dh: Math.abs(page.height - lay.height), dx: Math.abs(page.left - lay.left), dy: Math.abs(page.top - lay.top), attached: l.el.isConnected };
});
check('annotation layer follows zoom exactly', geo.attached && geo.dw < 1.5 && geo.dh < 1.5 && geo.dx < 1.5 && geo.dy < 1.5, JSON.stringify(geo));
await win.screenshot({ path: path.join(out, '07-zoomed-page3.png') });
await win.keyboard.press('Control+0');
await win.waitForTimeout(500);

// Save
const totalBefore = Object.values(await counts(win)).reduce((a, c) => a + c, 0);
const sizeBefore = fs.statSync(five).size;
check('title shows unsaved state', ((await win.locator('.docstate').textContent()) ?? '').includes('Edited'));
await win.keyboard.press('Escape');
await win.keyboard.press('Escape');
await win.keyboard.press('Control+s');
await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
const sizeAfter = fs.statSync(five).size;
check('Ctrl+S writes into the same file', sizeAfter !== sizeBefore, `${sizeBefore} → ${sizeAfter} bytes`);
const extraFiles = fs.readdirSync(path.dirname(five)).filter(f => /\.tmp$|\(before /i.test(f));
check('saving keeps no older versions or temporary files', !fs.existsSync(path.join(userData, 'Backups')) && extraFiles.length === 0, extraFiles.join(', '));
check('no errors in session 1', errors.length === 0, errors.slice(0, 3).join(' | '));
await win.emulateMedia({ colorScheme: 'dark' });
await win.waitForTimeout(300);
await win.screenshot({ path: path.join(out, '08-dark.png') });
await app.close();
// ---------------------------------------------------------------- turn one page (saved)
{
  const tFile = path.join(work, 'turn-page.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), tFile);
  let t0 = await launch(tFile);
  let tw = t0.win;
  await tw.evaluate(() => { window.__app.view.page = 2; });
  await tw.waitForTimeout(600);
  // Underline the page title.
  const title = async w => w.locator('.page[data-page-number="2"] .textLayer span:not(:empty)').first().boundingBox();
  const t1 = await title(tw);
  await tw.keyboard.press('p');
  await stroke(tw, [[t1.x + 5, t1.y + t1.height * 0.6], [t1.x + t1.width - 5, t1.y + t1.height * 0.6]]);
  await tw.keyboard.press('Escape');
  await tw.keyboard.press('Escape');
  // How much of the ink lies over the title, as a share of the ink's box (1 = all of it).
  const over = w => w.evaluate(() => {
    const l = window.__app.ann.layers.get(1);
    const o = l.canvas.getObjects()[0];
    const r = o.getBoundingRect();
    const a = l.toClient(r.left, r.top), b = l.toClient(r.left + r.width, r.top + r.height);
    const ink = { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
    const t = document.querySelector('.page[data-page-number="2"] .textLayer span:not(:empty)').getBoundingClientRect();
    const w = Math.max(0, Math.min(ink.x1, t.right) - Math.max(ink.x0, t.left)), h = Math.max(0, Math.min(ink.y1, t.bottom) - Math.max(ink.y0, t.top));
    return Math.round((w * h) / ((ink.x1 - ink.x0) * (ink.y1 - ink.y0)) * 100) / 100;
  });
  const before = await over(tw);
  await tw.locator('button[title="Pages and contents"]').click();
  await tw.waitForTimeout(800);
  await tw.locator('.thumb').nth(1).click({ button: 'right' });
  await tw.locator('.menu .item', { hasText: 'Turn page right' }).click();
  await tw.waitForFunction(() => { const r = document.querySelector('.page[data-page-number="2"]')?.getBoundingClientRect(); return !!r && r.width > r.height; }, null, { timeout: 15000 });
  await tw.waitForTimeout(1000);
  const after = await over(tw);
  check('Turn page right turns that page only, and its ink stays on the same words', before > 0.6 && after > 0.6 && (await tw.evaluate(() => window.__app.view.viewer.pagesRotation)) === 0, JSON.stringify({ before, after }));
  await tw.screenshot({ path: path.join(out, '57-turned-page.png') });
  await tw.keyboard.press('Control+s');
  await savedToast(tw);
  check('no errors turning a page', t0.errors.length === 0, t0.errors.slice(0, 3).join(' | '));
  await t0.app.close();
  const td = await PDFDocument.load(fs.readFileSync(tFile));
  const rot = td.getPages().map(p => p.getRotation().angle).join();
  t0 = await launch(tFile);
  tw = t0.win;
  await tw.evaluate(() => { window.__app.view.page = 2; });
  await tw.waitForTimeout(900);
  const reopened = await over(tw);
  await tw.locator('button[title="Pages and contents"]').click();
  await tw.waitForTimeout(800);
  await tw.locator('.thumb').nth(1).click({ button: 'right' });
  await tw.locator('.menu .item', { hasText: 'Turn page left' }).click();
  await tw.waitForFunction(() => { const r = document.querySelector('.page[data-page-number="2"]')?.getBoundingClientRect(); return !!r && r.height > r.width; }, null, { timeout: 15000 });
  await tw.waitForTimeout(1000);
  const back = await over(tw);
  check('saved turned (only page 2), reopened with the ink in place, and Turn page left turns it back', rot === '0,90,0,0,0' && reopened > 0.6 && back > 0.6, JSON.stringify({ rot, reopened, back }));
  await tw.keyboard.press('Control+s');
  await savedToast(tw);
  await t0.app.close();
}


// ---------------------------------------------------------------- sticky-note comments
{
  const cmFile = path.join(work, 'comments.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), cmFile);
  const s1 = { app, win, errors };
  ({ app, win, errors } = await launch(cmFile));
  const comments = () => win.evaluate(() => (window.__app.ann.snapshot().get(0) ?? []).map(x => JSON.parse(x)).filter(o => o.kind === 'comment').map(o => ({ note: o.note, fill: o.fill })));
  const b = await pageBox(win, 1);
  await win.keyboard.press('n');
  await win.waitForTimeout(200);
  check('N picks the comment tool', await win.evaluate(() => window.__app.ann.toolName === 'comment'));
  await win.mouse.click(b.x + 520, b.y + 180);
  await win.locator('dialog textarea').waitFor({ timeout: 3000 });
  await win.keyboard.type('Check this formula');
  await win.screenshot({ path: path.join(out, '46-comment-editor.png') });
  await win.locator('dialog .btn.primary', { hasText: 'Save' }).click();
  await win.waitForTimeout(300);
  const c1 = await comments();
  check('clicking the page pins a comment with its text', c1.length === 1 && c1[0].note === 'Check this formula', JSON.stringify(c1));
  // Cancel on a new comment leaves nothing behind.
  await win.mouse.click(b.x + 520, b.y + 420);
  await win.locator('dialog textarea').waitFor({ timeout: 3000 });
  await win.locator('dialog .btn', { hasText: 'Cancel' }).click();
  await win.waitForTimeout(300);
  check('cancelling a new comment leaves nothing behind', (await comments()).length === 1);
  // Double-click to edit: new text and colour.
  await win.keyboard.press('v');
  await win.waitForTimeout(150);
  await win.mouse.dblclick(b.x + 522, b.y + 170);
  await win.locator('dialog textarea').waitFor({ timeout: 3000 });
  await win.locator('dialog textarea').fill('Check this formula again');
  await win.locator('dialog .swatch').nth(2).click();
  await win.locator('dialog .btn.primary', { hasText: 'Save' }).click();
  await win.waitForTimeout(300);
  const c2 = await comments();
  check('double-clicking a comment edits its text and colour', c2.length === 1 && c2[0].note === 'Check this formula again' && c2[0].fill === '#6cc4ff', JSON.stringify(c2));
  await win.screenshot({ path: path.join(out, '47-comment.png') });
  const notes = await win.evaluate(async () => (await window.__app.notes()).map(n => `${n.label}: ${n.text}`));
  check('comments show in the notes list with their text', notes.includes('Comment: Check this formula again'), notes.join(' | '));
  await win.keyboard.press('Control+s');
  await win.waitForTimeout(1500);
  check('no errors with comments', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
  {
    const d = await PDFDocument.load(fs.readFileSync(cmFile));
    const annots = d.getPage(0).node.Annots();
    const texts = [];
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const a = annots.lookup(i);
      if (a.get(PDFName.of('Subtype'))?.toString() === '/Text') texts.push(`${a.lookup(PDFName.of('Contents')).decodeText()}|${a.get(PDFName.of('Name'))}|${a.has(PDFName.of('AP'))}`);
    }
    check('a comment saves as a standard sticky note other readers show', texts.length === 1 && texts[0] === 'Check this formula again|/Comment|true', texts.join(', '));
  }
  ({ app, win, errors } = await launch(cmFile));
  await win.waitForTimeout(500);
  const back = await comments();
  const dup = await win.locator('.page[data-page-number="1"] .annotationLayer section').count();
  check('reopening restores the comment as editable, shown once', back.length === 1 && back[0].note === 'Check this formula again' && dup === 0, JSON.stringify({ back, dup }));
  // Delete from the editor.
  await win.keyboard.press('v');
  await win.waitForTimeout(150);
  await win.mouse.dblclick(b.x + 522, b.y + 170);
  await win.locator('dialog .btn', { hasText: 'Delete' }).click();
  await win.waitForTimeout(300);
  check('a comment can be deleted from its editor', (await comments()).length === 0);
  await win.keyboard.press('Control+s');
  await win.waitForTimeout(1200);
  await app.close();
  ({ app, win, errors } = s1);
}

// ---------------------------------------------------------------- inspect the saved file
const saved = await PDFDocument.load(fs.readFileSync(five));
const perPage = saved.getPages().map(p => {
  const annots = p.node.Annots();
  const list = [];
  for (let i = 0; i < (annots?.size() ?? 0); i++) {
    const d = annots.lookup(i);
    if (d instanceof PDFDict && d.has(PDFName.of('InkPDF'))) list.push(d.get(PDFName.of('Subtype')).toString().slice(1));
  }
  return list;
});
const subtypes = perPage.flat();
check('saved file has standard annotations', subtypes.length === totalBefore, `page1: ${perPage[0].join(',')}; page3: ${perPage[2].join(',')}`);
const data = saved.catalog.lookup(PDFName.of('InkPDFData'));
const payload = data instanceof PDFRawStream ? JSON.parse(new TextDecoder().decode(decodePDFRawStream(data).decode())) : null;
check('saved file keeps the editable data', !!payload && Object.values(payload.pages).flat().length === totalBefore);
const text = (await import('node:child_process')).execSync; void text;

// ---------------------------------------------------------------- duplicate a page
{
  const dFile = path.join(work, 'duplicate.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), dFile);
  const d0 = await launch(dFile);
  const dw = d0.win;
  const texts = () => dw.evaluate(async () => { const doc = window.__app.view.doc; const out = []; for (let i = 1; i <= doc.numPages; i++) out.push((await (await doc.getPage(i)).getTextContent()).items[0].str.replace('Fixture page ', '')); return out.join(''); });
  const ids = p => dw.evaluate(p => (window.__app.ann.snapshot().get(p) ?? []).map(s => JSON.parse(s).id), p);
  await dw.evaluate(() => { window.__app.view.page = 2; });
  await dw.waitForTimeout(500);
  await dw.keyboard.press('p');
  const pb = await pageBox(dw, 2);
  await stroke(dw, [[pb.x + 120, pb.y + 300], [pb.x + 260, pb.y + 330]]);
  await dw.keyboard.press('Escape');
  await dw.keyboard.press('Escape');
  await dw.locator('button[title="More options"]').click();
  await dw.locator('.menu .item', { hasText: /^Pages/ }).click();
  await dw.locator('.menu .item', { hasText: 'Duplicate this page' }).click();
  await dw.waitForFunction(() => window.__app.view.pageCount === 6, null, { timeout: 15000 });
  await dw.waitForTimeout(800);
  const order = await texts();
  const [a, b] = [await ids(1), await ids(2)];
  check('Duplicate this page adds a copy right after it, with its annotations as new objects', order === '122345' && a.length === 1 && b.length === 1 && a[0] !== b[0] && (await dw.evaluate(() => window.__app.view.page)) === 3, JSON.stringify({ order, a, b }));
  // The page menu in the sidebar offers it too; Undo takes it back.
  await dw.locator('button[title="Pages and contents"]').click();
  await dw.waitForTimeout(800);
  await dw.locator('.thumb').nth(4).click({ button: 'right' });
  await dw.locator('.menu .item', { hasText: 'Duplicate page' }).click();
  await dw.waitForFunction(() => window.__app.view.pageCount === 7, null, { timeout: 15000 });
  const order2 = await texts();
  await dw.locator('#toast button', { hasText: 'Undo' }).click();
  await dw.waitForFunction(() => window.__app.view.pageCount === 6, null, { timeout: 15000 });
  check('the page menu duplicates a page too, and Undo takes it back', order2 === '1223445' && (await texts()) === '122345', order2);
  await dw.keyboard.press('Control+s');
  await savedToast(dw);
  check('no errors when duplicating pages', d0.errors.length === 0, d0.errors.slice(0, 3).join(' | '));
  await d0.app.close();
  const before = fs.statSync(path.join(root, 'test-fixtures', 'five-pages.pdf')).size, after = fs.statSync(dFile).size;
  const sd = await PDFDocument.load(fs.readFileSync(dFile));
  const n = sd.getPageCount();
  const shared = String(sd.getPages()[1].node.get(PDFName.of('Contents'))) === String(sd.getPages()[2].node.get(PDFName.of('Contents')));
  const r = await launch(dFile);
  const back = await r.win.evaluate(() => [1, 2].map(p => (window.__app.ann.snapshot().get(p) ?? []).length));
  await r.app.close();
  check('saved with 6 pages; the copy shares the page content, and both pages keep their ink', n === 6 && shared && back.join() === '1,1' && after - before < 20000, JSON.stringify({ n, shared, back, grew: after - before }));
}

// ---------------------------------------------------------------- reorder pages: drag a thumbnail
{
  const file = path.join(work, 'reorder.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), file);
  // Page order as the reader shows it: the first words of each page's text.
  const order = async w => w.evaluate(async () => {
    const doc = window.__app.view.doc;
    const out = [];
    for (let i = 1; i <= doc.numPages; i++) out.push((await (await doc.getPage(i)).getTextContent()).items[0].str.replace('Fixture page ', ''));
    return out.join('');
  });
  const fileOrder = async f => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(f)), verbosity: 0 });
    const d = await task.promise;
    const out = [];
    for (let i = 1; i <= d.numPages; i++) out.push((await (await d.getPage(i)).getTextContent()).items[0].str.replace('Fixture page ', ''));
    await task.destroy();
    return out.join('');
  };
  let { app, win, errors } = await launch(file);
  // One stroke on page 1, two on page 2: the counts show where each page's annotations went.
  await win.keyboard.press('p');
  let pb = await pageBox(win, 1);
  await stroke(win, [[pb.x + 100, pb.y + 300], [pb.x + 200, pb.y + 340]]);
  await win.evaluate(() => { window.__app.view.page = 2; });
  await win.waitForTimeout(600);
  pb = await pageBox(win, 2);
  await stroke(win, [[pb.x + 100, pb.y + 300], [pb.x + 200, pb.y + 340]]);
  await stroke(win, [[pb.x + 100, pb.y + 400], [pb.x + 200, pb.y + 440]]);
  await win.keyboard.press('Escape');
  await win.locator('button[title="Pages and contents"]').click();
  await win.waitForTimeout(800);
  // Drag the first thumbnail below the third.
  const t0 = await win.locator('.thumb').nth(0).boundingBox(), t2 = await win.locator('.thumb').nth(2).boundingBox();
  await win.mouse.move(t0.x + t0.width / 2, t0.y + t0.height / 2);
  await win.mouse.down();
  await win.mouse.move(t0.x + t0.width / 2, t0.y + t0.height / 2 + 20, { steps: 4 });
  await win.mouse.move(t2.x + t2.width / 2, t2.y + t2.height * 0.8, { steps: 12 });
  await win.waitForTimeout(150);
  const line = await win.locator('.drop-line').isVisible();
  await win.screenshot({ path: path.join(out, '20-drag-page.png') });
  await win.mouse.up();
  await win.waitForFunction(() => /moved/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 10000 });
  await win.waitForTimeout(400);
  const o1 = await order(win), c1 = await counts(win);
  const thumbN = await win.locator('.thumb.on .thumb-n').textContent();
  check('dragging a page thumbnail moves the page, with a drop line while dragging', line && o1 === '23145' && thumbN === '3', `${o1}, now on thumb ${thumbN}`);
  check('annotations move with the dragged pages', JSON.stringify(c1) === JSON.stringify({ 0: 2, 2: 1 }), JSON.stringify(c1));
  await win.screenshot({ path: path.join(out, '21-page-moved.png') });
  await win.locator('#toast button:has-text("Undo")').click();
  await win.waitForTimeout(1200);
  check('undo puts the page and its annotations back', (await order(win)) === '12345' && JSON.stringify(await counts(win)) === JSON.stringify({ 0: 1, 1: 2 }), `${await order(win)} ${JSON.stringify(await counts(win))}`);
  // A short click is still a click: it goes to the page and moves nothing.
  await win.locator('.thumb').nth(3).click();
  await win.waitForTimeout(500);
  check('clicking a thumbnail still just goes to that page', (await win.evaluate(() => window.__app.view.page)) === 4 && (await order(win)) === '12345');
  // Right-click menu: Move page down, then the last page up.
  await win.locator('.thumb').nth(0).click({ button: 'right' });
  await win.locator('.menu .item', { hasText: 'Move page down' }).click();
  await win.waitForFunction(() => /moved/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 10000 });
  await win.waitForTimeout(600);
  const upDisabled = await (async () => {
    await win.locator('.thumb').nth(0).click({ button: 'right' });
    const d = await win.locator('.menu .item', { hasText: 'Move page up' }).evaluate(el => el.disabled || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('disabled'));
    await win.keyboard.press('Escape');
    return d;
  })();
  await win.locator('.thumb').nth(4).click({ button: 'right' });
  await win.locator('.menu .item', { hasText: 'Move page up' }).click();
  await win.waitForFunction(() => window.__app.view.page === 4 && /moved/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 10000 });
  await win.waitForTimeout(600);
  const o2 = await order(win), c2 = await counts(win);
  check('Move page up / down in the page menu', o2 === '21354' && upDisabled && JSON.stringify(c2) === JSON.stringify({ 0: 2, 1: 1 }), `${o2} ${JSON.stringify(c2)} first-page up disabled: ${upDisabled}`);
  await win.keyboard.press('Control+s');
  await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
  check('no errors reordering pages', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
  const d = await PDFDocument.load(fs.readFileSync(file));
  const ann = d.getPages().map(p => p.node.Annots()?.size() ?? 0).join();
  check('saved file has the new page order and annotations on the right pages', (await fileOrder(file)) === '21354' && ann === '2,1,0,0,0', `${await fileOrder(file)} annots=${ann}`);
  ({ app, win, errors } = await launch(file));
  check('reopened file keeps the order and annotations', (await order(win)) === '21354' && JSON.stringify(await counts(win)) === JSON.stringify({ 0: 2, 1: 1 }), JSON.stringify(await counts(win)));
  await app.close();

  // A page turned by /Rotate and a cropped page keep their look when moved.
  const mfile = path.join(work, 'reorder-mixed.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'mixed-pages.pdf'), mfile);
  ({ app, win, errors } = await launch(mfile));
  await win.locator('button[title="Pages and contents"]').click();
  await win.waitForTimeout(800);
  for (const n of [2, 1]) { // page 3 (turned) up twice, to the front
    await win.locator('.thumb').nth(n).click({ button: 'right' });
    await win.locator('.menu .item', { hasText: 'Move page up' }).click();
    await win.waitForFunction(k => window.__app.view.page === k, n, { timeout: 10000 });
    await win.waitForTimeout(500);
  }
  await win.keyboard.press('Control+s');
  await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
  await app.close();
  const md = await PDFDocument.load(fs.readFileSync(mfile));
  const looks = md.getPages().map(p => `${p.getRotation().angle}/${Math.round(p.getCropBox().x)}`).join(' ');
  check('moved pages keep their rotation and crop box', looks === '90/0 0/0 0/0 0/50' && errors.length === 0, looks);
}

// ---------------------------------------------------------------- save a smaller copy
{
  const { pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = await import('@cantoo/pdf-lib');
  const stubSave2 = (a, target) => a.evaluate(({ dialog }, t) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: t }); }, target);
  // A test PDF with a big photo-like picture (noisy gradient, 2400 × 1600, stored without loss).
  const bigFile = path.join(work, 'big-picture.pdf');
  {
    const d = await PDFDocument.load(fs.readFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf')));
    const W = 2400, H = 1600, px = new Uint8Array(W * H * 3);
    let seed = 7;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const n = (seed >> 16) % 24, i = (y * W + x) * 3;
      px[i] = (x / W) * 220 + n; px[i + 1] = (y / H) * 200 + n; px[i + 2] = 120 + n;
    }
    const ref = d.context.register(d.context.flateStream(px, { Type: 'XObject', Subtype: 'Image', Width: W, Height: H, ColorSpace: 'DeviceRGB', BitsPerComponent: 8 }));
    const page = d.getPage(0);
    const nm = page.node.newXObject('BigPic', ref);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(300, 0, 0, 200, 150, 250), drawObject(nm), popGraphicsState());
    fs.writeFileSync(bigFile, await d.save({ useObjectStreams: false }));
  }
  const bigSize = fs.statSync(bigFile).size;
  const copyFile = path.join(work, 'big-picture (smaller).pdf');
  ({ app, win, errors } = await launch(bigFile));
  const b = await pageBox(win, 1);
  await win.keyboard.press('p');
  await stroke(win, [[b.x + 100, b.y + 700], [b.x + 200, b.y + 730], [b.x + 300, b.y + 700]]);
  await win.keyboard.press('Escape');
  await stubSave2(app, copyFile);
  await win.locator('button[title="More options"]').click();
  await win.locator('.menu .item', { hasText: 'Save a smaller copy…' }).click();
  await win.locator('dialog .radio-row', { hasText: 'Smallest' }).click();
  await win.screenshot({ path: path.join(out, '45-smaller-copy.png') });
  await win.locator('dialog .btn.primary', { hasText: 'Make copy' }).click();
  await win.locator('#toast', { hasText: 'Saved a smaller copy' }).waitFor({ timeout: 30000 });
  const msg = await win.locator('#toast').textContent();
  const copySize = fs.existsSync(copyFile) ? fs.statSync(copyFile).size : 0;
  check('Save a smaller copy writes a much smaller file', copySize > 0 && copySize < bigSize * 0.4, `${bigSize} → ${copySize} bytes; "${msg}"`);
  check('the open file is not changed', fs.statSync(bigFile).size === bigSize && (await win.locator('.docname').textContent()) === 'big-picture.pdf');
  {
    const d = await PDFDocument.load(fs.readFileSync(copyFile));
    const imgs = d.context.enumerateIndirectObjects().map(([, o]) => o).filter(o => o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype'))?.toString() === '/Image' && !o.dict.has(PDFName.of('SMask')));
    const big = imgs.map(o => `${o.dict.get(PDFName.of('Width'))}x${o.dict.get(PDFName.of('Height'))} ${o.dict.get(PDFName.of('Filter'))}`);
    const ink = d.getPage(0).node.Annots()?.size() ?? 0;
    check('its picture is scaled down to JPEG, pages and notes are kept', d.getPageCount() === 5 && big.includes('1400x933 /DCTDecode') && ink === 1, `${big.join(', ')}; annots=${ink}`);
  }
  // A PDF without big pictures: nothing to gain, no copy.
  await win.keyboard.press('Control+s');
  await win.waitForTimeout(1200);
  await app.close();
  ({ app, win, errors } = await launch(copyFile));
  await win.waitForTimeout(500);
  check('the smaller copy opens with its notes still editable', ((await counts(win))[0] ?? 0) === 1, JSON.stringify(await counts(win)));
  await stubSave2(app, path.join(work, 'should-not-exist.pdf'));
  await win.locator('button[title="More options"]').click();
  await win.locator('.menu .item', { hasText: 'Save a smaller copy…' }).click();
  await win.locator('dialog .btn.primary', { hasText: 'Make copy' }).click();
  await win.locator('#toast', { hasText: 'already compact' }).waitFor({ timeout: 30000 });
  check('a PDF that is already compact gets no copy', !fs.existsSync(path.join(work, 'should-not-exist.pdf')));
  check('no errors making smaller copies', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
}

// ---------------------------------------------------------------- session 2: reopen
({ app, win, errors } = await launch(five));
await win.waitForTimeout(800);
const reopened = Object.values(await counts(win)).reduce((a, c) => a + c, 0);
check('reopening restores editable annotations', reopened === totalBefore, `${reopened} of ${totalBefore}`);
const pdfjsAnnots = await win.locator('.page[data-page-number="1"] .annotationLayer section').count();
check('no duplicate copies drawn by the reader', pdfjsAnnots === 0, `pdf.js annotation elements on page 1: ${pdfjsAnnots}`);
check('reopened file is clean (not edited)', !(await win.locator('.docstate.on').count()));
await win.screenshot({ path: path.join(out, '09-reopened.png') });

// Notes list: every annotation with its page, type, colour and text; click to jump; export.
{
  await win.locator('.more, [aria-label="More options"]').first().click();
  await win.locator('.menu .item', { hasText: 'Notes' }).click();
  await win.locator('.menu .item', { hasText: 'Notes list' }).click();
  await win.waitForSelector('.notes .note', { timeout: 10000 });
  const listed = await win.evaluate(() => ({
    count: document.querySelector('.notes-count').textContent,
    pages: [...document.querySelectorAll('.notes-page')].map(e => e.textContent),
    items: [...document.querySelectorAll('.note')].map(e => [e.querySelector('.note-label').textContent, e.querySelector('.note-text')?.textContent ?? '']),
  }));
  await win.screenshot({ path: path.join(out, '09b-notes-list.png') });
  const has = (label, text = '') => listed.items.some(([l, t]) => l === label && t.includes(text));
  check('notes list shows every annotation by page, with type and text', listed.count === `${totalBefore} notes` && listed.items.length === totalBefore && listed.pages.join() === 'Page 1,Page 2,Page 3,Page 4'
    && has('Text box', 'Check this step') && has('Equation', '\\sigma^2') && has('Graph', 'y = ') && has('Rectangle') && has('Highlighter') && has('Image'), JSON.stringify(listed));
  // Click a note: the page scrolls to it and it is marked.
  await win.evaluate(() => { window.__app.view.page = 4; });
  await win.waitForTimeout(500);
  await win.locator('.note', { hasText: 'Check this step' }).click();
  await win.waitForTimeout(400);
  const jump = await win.evaluate(() => {
    const f = document.querySelector('.page[data-page-number="1"] .note-flash')?.getBoundingClientRect();
    const c = document.querySelector('.doc-scroll').getBoundingClientRect();
    return { page: window.__app.view.page, flash: !!f, inView: !!f && f.top >= c.top && f.bottom <= c.bottom };
  });
  check('clicking a note scrolls to it and marks it', jump.page === 1 && jump.flash && jump.inView, JSON.stringify(jump));
  // The list follows changes: a highlighter stroke over the text line shows up with the words it covers.
  const tl = await win.locator('.page[data-page-number="1"] .textLayer span:not(:empty)').nth(1).boundingBox();
  await win.keyboard.press('h');
  await stroke(win, [[tl.x + 2, tl.y + tl.height / 2], [tl.x + tl.width * 0.5, tl.y + tl.height / 2 + 1]]);
  await win.waitForTimeout(600);
  const live = await win.evaluate(() => ({ count: document.querySelector('.notes-count').textContent, texts: [...document.querySelectorAll('.note')].map(e => e.querySelector('.note-text')?.textContent ?? '') }));
  check('the list updates and shows the words under a highlighter stroke', live.count === `${totalBefore + 1} notes` && live.texts.some(t => t.startsWith('Selectable text line')), JSON.stringify(live));
  // Search and filter the list: rows are hidden in place, and pages with nothing left lose their heading.
  {
    const shownNow = () => win.evaluate(() => ({
      count: document.querySelector('.notes-count').textContent,
      labels: [...document.querySelectorAll('.note')].filter(e => !e.hidden).map(e => e.querySelector('.note-label').textContent),
      pages: [...document.querySelectorAll('.notes-page')].filter(e => !e.hidden).map(e => e.textContent),
    }));
    await win.locator('.notes-search').fill('selectable');
    const f1 = await shownNow();
    check('the notes search keeps only the notes that match', f1.labels.join() === 'Highlighter' && f1.count === `1 of ${totalBefore + 1}` && f1.pages.join() === 'Page 1', JSON.stringify(f1));
    await win.locator('.notes-search').fill('');
    await win.locator('.notes-kind').selectOption('shape');
    const f2 = await shownNow();
    const shapes = ['Rectangle', 'Ellipse', 'Triangle', 'Line', 'Arrow'];
    check('the type filter shows one kind of note', f2.labels.length > 0 && f2.labels.every(l => shapes.includes(l)) && f2.count === `${f2.labels.length} of ${totalBefore + 1}`, JSON.stringify(f2));
    await win.locator('.notes-kind').selectOption('all');
    check('All shows every note again', (await shownNow()).labels.length === totalBefore + 1);
  }
  // Export as Markdown
  const md = path.join(work, 'notes.md');
  await app.evaluate(({ dialog }, t) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: t }); }, md);
  await win.locator('.notes-head button', { hasText: 'Export' }).click();
  await win.waitForFunction(() => /Notes saved/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 10000 });
  const mdText = fs.existsSync(md) ? fs.readFileSync(md, 'utf8') : '';
  fs.writeFileSync(path.join(out, 'notes-export.md'), mdText);
  const bullets = mdText.split('\n').filter(l => l.startsWith('- **')).length;
  check('notes export as Markdown, grouped by page', mdText.startsWith('# Notes: five-pages.pdf') && mdText.includes('## Page 4') && mdText.includes('- **Text box** (black): Check this step') && /- \*\*Equation\*\*.*: `\\sigma\^2/.test(mdText) && /- \*\*Highlighter\*\* \(yellow\): “Selectable text line/.test(mdText) && bullets === totalBefore + 1, `${bullets} items`);
  await win.keyboard.press('Control+z');
  await win.keyboard.press('Escape');
  await win.locator('button[title="Pages and contents"]').click();
  await win.waitForTimeout(400);
}
// Second save must not duplicate annotations
await win.keyboard.press('p');
b = await pageBox(win, 1);
await stroke(win, [[b.x + 450, b.y + 450], [b.x + 520, b.y + 480]]);
await win.keyboard.press('Control+s');
await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
check('no errors in session 2', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
const saved2 = await PDFDocument.load(fs.readFileSync(five));
const n2 = saved2.getPages().reduce((s, p) => s + (p.node.Annots()?.size() ?? 0), 0);
check('saving again does not duplicate annotations', n2 === totalBefore + 1, `${n2} annotations`);
const left2 = await leftovers(five);
check('saving again leaves no hidden leftovers in the file', left2 === 0, `${left2} unused objects`);
// Open and save once more without changes: the file must not grow.
const sizeSaved2 = fs.statSync(five).size;
({ app, win, errors } = await launch(five));
await win.keyboard.press('Control+s');
await savedToast(win);
await app.close();
const sizeSaved3 = fs.statSync(five).size;
check('open and save again keeps the same file size', Math.abs(sizeSaved3 - sizeSaved2) < sizeSaved2 * 0.01, `${sizeSaved2} → ${sizeSaved3} bytes`);

// ---------------------------------------------------------------- back after following a link
{
  // A copy of the five-page fixture with a link on page 1 that jumps to page 4.
  const jFile = path.join(work, 'links.pdf');
  const jd = await PDFDocument.load(fs.readFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf')));
  const p4 = jd.getPages()[3].ref;
  const link = jd.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [100, 560, 320, 620], Border: [0, 0, 0], Dest: [p4, PDFName.of('XYZ'), null, null, null] });
  jd.getPages()[0].node.set(PDFName.of('Annots'), jd.context.obj([jd.context.register(link)]));
  fs.writeFileSync(jFile, await jd.save());
  const j0 = await launch(jFile);
  const jw = j0.win;
  const where = () => jw.evaluate(() => ({ page: window.__app.view.page, top: Math.round(window.__app.view.container.scrollTop), chip: !document.querySelector('.jump-chip')?.hidden && document.querySelector('.jump-chip')?.isConnected ? document.querySelector('.jump-back').textContent : '' }));
  await jw.evaluate(() => { window.__app.view.container.scrollTop = 120; });
  await jw.waitForTimeout(400);
  const start = await where();
  const pb = await pageBox(jw, 1);
  const k = pb.width / 595.28;
  await jw.mouse.click(pb.x + 210 * k, pb.y + (841.89 - 590) * k);
  await jw.waitForTimeout(700);
  const jumped = await where();
  check('following a link shows "Back to page 1"', jumped.page === 4 && jumped.chip === 'Back to page 1', JSON.stringify({ start, jumped }));
  await jw.screenshot({ path: path.join(out, '54-back-after-link.png') });
  await jw.keyboard.press('Alt+ArrowLeft');
  await jw.waitForTimeout(500);
  const back = await where();
  check('Alt+← goes back to the same spot', back.page === 1 && Math.abs(back.top - start.top) <= 3 && back.chip === '', JSON.stringify(back));
  await jw.keyboard.press('Alt+ArrowRight');
  await jw.waitForTimeout(500);
  const fwd = await where();
  check('Alt+→ goes forward to the link target again', fwd.page === 4 && fwd.chip === 'Back to page 1', JSON.stringify(fwd));
  await jw.locator('.jump-back').click();
  await jw.waitForTimeout(500);
  const viaChip = await where();
  check('the Back button goes back too', viaChip.page === 1 && Math.abs(viaChip.top - start.top) <= 3, JSON.stringify(viaChip));
  await jw.mouse.click(pb.x + 210 * k, pb.y + (841.89 - 590) * k);
  await jw.waitForTimeout(600);
  await jw.locator('.jump-close').click();
  const hidden = await where();
  await jw.keyboard.press('Alt+ArrowLeft');
  await jw.waitForTimeout(500);
  const afterHide = await where();
  check('× hides the button; Alt+← still works', hidden.chip === '' && afterHide.page === 1, JSON.stringify({ hidden, afterHide }));
  check('no errors with back after links', j0.errors.length === 0, j0.errors.slice(0, 3).join(' | '));
  await j0.app.close();
}

// ---------------------------------------------------------------- text boxes are saved as real text
{
  const tbFile = path.join(work, 'text-boxes.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), tbFile);
  ({ app, win, errors } = await launch(tbFile));
  b = await pageBox(win, 1);
  const typeBox = async (x, y, lines) => {
    await win.keyboard.press('t');
    await win.mouse.click(b.x + x, b.y + y);
    for (let i = 0; i < lines.length; i++) {
      if (i) await win.keyboard.press('Enter');
      await win.keyboard.type(lines[i]);
    }
    await win.keyboard.press('Escape');
    await win.waitForTimeout(150);
  };
  await typeBox(100, 220, ['Real text, café 42']);
  await typeBox(100, 330, ['Line one', 'Line two']);
  await typeBox(100, 450, ['বাংলা লেখা']);
  await typeBox(380, 560, ['Turned text']);
  // Turn the last box by 30° and make it bigger, as a user can with its handles.
  await win.evaluate(() => {
    const t = window.__app.ann.layers.get(0).canvas.getObjects().filter(o => o.kind === 'text').at(-1);
    t.rotate(30);
    t.set({ scaleX: 1.5, scaleY: 1.5 });
    t.setCoords();
    window.__app.ann.layers.get(0).canvas.fire('object:modified', { target: t });
  });
  await win.keyboard.press('v');
  // Where each box's first line is on the page, in PDF points (y up), as the app lays it out.
  const expect = await win.evaluate(async () => {
    const t = await window.__app.ann.baseTransform(0); // user -> scene
    const det = t[0] * t[3] - t[1] * t[2];
    const inv = [t[3] / det, -t[1] / det, -t[2] / det, t[0] / det, (t[2] * t[5] - t[3] * t[4]) / det, (t[1] * t[4] - t[0] * t[5]) / det];
    const toUser = (x, y) => [inv[0] * x + inv[2] * y + inv[4], inv[1] * x + inv[3] * y + inv[5]];
    const k = Math.sqrt(Math.abs(det)); // scene units per point
    return window.__app.ann.layers.get(0).canvas.getObjects().filter(o => o.kind === 'text').map(o => {
      const m = o.calcTransformMatrix();
      const loc = (x, y) => toUser(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
      const top = o._getTopOffset(), left = o._getLeftOffset();
      const h0 = o.getHeightOfLine(0);
      return { text: o.text, angle: o.angle, left: loc(left, top)[0], top: loc(left, top)[1], bottom: loc(left, top + h0)[1], width: o.getLineWidth(0) * (o.scaleX ?? 1) / k };
    });
  });
  await win.keyboard.press('Control+s');
  await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
  check('no errors while saving text boxes', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();

  const tdoc = await PDFDocument.load(fs.readFileSync(tbFile));
  const annots = tdoc.getPages()[0].node.Annots();
  const found = [];
  for (let i = 0; i < (annots?.size() ?? 0); i++) {
    const d = annots.lookup(i);
    if (!(d instanceof PDFDict) || !d.has(PDFName.of('InkPDF'))) continue;
    const ap = d.lookup(PDFName.of('AP')).lookup(PDFName.of('N'));
    const content = new TextDecoder('latin1').decode(decodePDFRawStream(ap).decode());
    found.push({
      subtype: d.get(PDFName.of('Subtype')).toString(),
      contents: d.lookup(PDFName.of('Contents'))?.decodeText?.() ?? null,
      da: d.lookup(PDFName.of('DA'))?.decodeText?.() ?? '',
      vector: /\bTj\b/.test(content) && !/\bDo\b/.test(content),
      picture: /\bDo\b/.test(content),
    });
  }
  const want = ['Real text, café 42', 'Line one\nLine two', 'বাংলা লেখা', 'Turned text'];
  check('each text box is saved as a FreeText annotation holding its text',
    found.length === 4 && found.every(f => f.subtype === '/FreeText' && /\/Helv [\d.]+ Tf/.test(f.da)) && want.every(w => found.some(f => f.contents === w)),
    JSON.stringify(found.map(f => [f.subtype, f.contents])));
  const byText = w => found.find(f => f.contents === w);
  check('Latin text is drawn as real text; text Helvetica can’t show keeps a picture',
    byText(want[0])?.vector && byText(want[1])?.vector && byText(want[3])?.vector && byText(want[2])?.picture,
    JSON.stringify(found.map(f => [f.contents, f.vector ? 'text' : f.picture ? 'picture' : '?'])));

  // Draw the page the way another reader would (pdf.js with annotations) and find the dark text pixels.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = await import('@napi-rs/canvas');
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(tbFile)), disableFontFace: true, verbosity: 0 }).promise;
  const pg = await pdf.getPage(1);
  const S = 3;
  const vp = pg.getViewport({ scale: S });
  const cnv = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  await pg.render({ canvas: cnv, canvasContext: cnv.getContext('2d'), viewport: vp, annotationMode: pdfjs.AnnotationMode.ENABLE }).promise;
  const img = cnv.getContext('2d').getImageData(0, 0, cnv.width, cnv.height);
  // The same page without annotations, so only the text boxes' pixels count.
  const cnv0 = createCanvas(cnv.width, cnv.height);
  await pg.render({ canvas: cnv0, canvasContext: cnv0.getContext('2d'), viewport: vp, annotationMode: pdfjs.AnnotationMode.DISABLE }).promise;
  const img0 = cnv0.getContext('2d').getImageData(0, 0, cnv.width, cnv.height);
  fs.writeFileSync(path.join(out, '26-text-boxes-other-reader.png'), await cnv.encode('png'));
  const [, , , pageTop] = pg.view;
  // Dark pixels inside a box given in PDF points.
  const ink = (x0, y0, x1, y1) => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, n = 0;
    for (let py = Math.max(0, Math.floor((pageTop - y1) * S)); py < Math.min(img.height, Math.ceil((pageTop - y0) * S)); py++) {
      for (let px = Math.max(0, Math.floor(x0 * S)); px < Math.min(img.width, Math.ceil(x1 * S)); px++) {
        const o = (py * img.width + px) * 4;
        const d = Math.abs(img.data[o] - img0.data[o]) + Math.abs(img.data[o + 1] - img0.data[o + 1]) + Math.abs(img.data[o + 2] - img0.data[o + 2]);
        if (d > 150) {
          n++;
          minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py);
        }
      }
    }
    return { n, left: minX / S, right: (maxX + 1) / S, top: pageTop - minY / S, bottom: pageTop - (maxY + 1) / S };
  };
  const pos = expect.filter(e => !e.angle && e.text !== want[2]).map(e => {
    const got = ink(e.left - 30, e.bottom - 30, e.left + e.width + 60, e.top + 30);
    return { text: e.text, n: got.n, dx: +(got.left - e.left).toFixed(1), dTop: +(e.top - got.top).toFixed(1), dBottom: +(got.bottom - e.bottom).toFixed(1), w: +((got.right - got.left) / e.width).toFixed(2) };
  });
  check('another reader shows the text where the app shows it, about the same size',
    pos.length === 2 && pos.every(p => p.n > 50 && Math.abs(p.dx) < 2 && p.dTop > -1 && p.dTop < 8 && p.w > 0.8 && p.w <= 1.02),
    JSON.stringify(pos));
  const turned = expect.find(e => e.angle);
  check('a turned, enlarged text box is drawn turned', turned && ink(turned.left - 10, turned.top - 120, turned.left + 220, turned.top + 10).n > 50, JSON.stringify(turned));
  await pdf.loadingTask.destroy();

  // Reopen: the boxes come back as editable text (once each), and the file is not marked edited.
  ({ app, win, errors } = await launch(tbFile));
  const back = await win.evaluate(() => (window.__app.ann.snapshot().get(0) ?? []).map(s => JSON.parse(s)).filter(o => o.kind === 'text').map(o => o.text));
  const drawn = await win.locator('.page[data-page-number="1"] .annotationLayer section').count();
  await win.screenshot({ path: path.join(out, '27-text-boxes-reopened.png') });
  check('reopened, the text boxes are editable again, with no second copy', want.every(w => back.includes(w)) && back.length === 4 && drawn === 0, `${back.join(' | ')}; reader copies: ${drawn}`);
  await app.close();

  // A file saved by an older Ink PDF (text boxes as picture stamps) still opens with editable text boxes.
  const oldDoc = await PDFDocument.load(fs.readFileSync(tbFile));
  const ctx = oldDoc.context;
  const p1 = oldDoc.getPages()[0];
  const list = p1.node.Annots();
  for (let i = 0; i < list.size(); i++) {
    const d = list.lookup(i);
    if (d instanceof PDFDict && d.get(PDFName.of('Subtype'))?.toString() === '/FreeText') {
      for (const key of ['Contents', 'DA', 'DS', 'RC', 'Q', 'BS']) d.delete(PDFName.of(key));
      d.set(PDFName.of('Subtype'), PDFName.of('Stamp'));
      d.set(PDFName.of('Name'), PDFName.of('TextNote'));
    }
  }
  // Older versions also stored the editable data one byte per character (pdf-lib's string handling).
  const dataRef = oldDoc.catalog.get(PDFName.of('InkPDFData'));
  const json = new TextDecoder().decode(decodePDFRawStream(oldDoc.catalog.lookup(PDFName.of('InkPDFData'))).decode());
  ctx.assign(dataRef, ctx.flateStream(json));
  const oldFile = path.join(work, 'old-text-boxes.pdf');
  fs.writeFileSync(oldFile, await oldDoc.save({ useObjectStreams: false }));
  ({ app, win, errors } = await launch(oldFile));
  const oldBack = await win.evaluate(() => (window.__app.ann.snapshot().get(0) ?? []).map(s => JSON.parse(s)).filter(o => o.kind === 'text').map(o => o.text));
  const oldDrawn = await win.locator('.page[data-page-number="1"] .annotationLayer section').count();
  await win.keyboard.press('Control+s');
  await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 }).catch(() => {});
  // Its Bangla box was already damaged by the older version (high bytes dropped); the rest must be exact.
  check('a file with old picture-style text boxes opens with them editable', [want[0], want[1], want[3]].every(w => oldBack.includes(w)) && oldBack.length === 4 && oldDrawn === 0 && errors.length === 0, `${oldBack.join(' | ')}; reader copies: ${oldDrawn}`);
  await app.close();
}

// ---------------------------------------------------------------- zoom box: write big, the ink lands small
{
  const zFile = path.join(work, 'zoombox.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), zFile);
  const z0 = await launch(zFile);
  const zw = z0.win;
  const zb = () => zw.evaluate(() => { const z = window.__app.zb; const f = document.querySelector('.zb-frame').getBoundingClientRect(); return { on: z?.on, box: z?.box && { ...z.box }, mag: z?.mag, share: z?.share, size: z?.size, frame: { w: f.width, h: f.height } }; });
  const inkPixels = () => zw.evaluate(() => { const c = document.querySelector('.zb-ink'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return n; });
  await zw.keyboard.press('z');
  await zw.waitForTimeout(700);
  const s0 = await zb();
  const strip = await zw.locator('.zb-live').boundingBox();
  check('Z opens the zoom box with a frame on the page', s0.on && s0.box?.page === 0 && strip && strip.height > 100 && s0.frame.w > 20 && await zw.locator('.zoombox').isVisible(), JSON.stringify(s0));
  // A 150 px stroke in the strip, at 3x, lands as a 50 pt stroke inside the box.
  await stroke(zw, [[strip.x + 60, strip.y + 90], [strip.x + 130, strip.y + 70], [strip.x + 210, strip.y + 100]]);
  await zw.waitForTimeout(300);
  const ink1 = await zw.evaluate(() => { const l = window.__app.ann.layers.get(0); const o = l.canvas.getObjects().at(-1); const xs = o.ink.pts.filter((_, i) => i % 3 === 0), ys = o.ink.pts.filter((_, i) => i % 3 === 1); return { n: l.canvas.getObjects().length, kind: o.kind, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs) }; });
  const b0 = s0.box;
  check('a stroke in the strip lands small inside the box on the page', ink1.n === 1 && ink1.kind === 'ink' && Math.abs(ink1.w - 150 / s0.mag) < 2 && Math.abs(ink1.x - (b0.x + 60 / s0.mag)) < 2 && Math.abs(ink1.y - (b0.y + 70 / s0.mag)) < 2, JSON.stringify({ ink1, b0, mag: s0.mag }));
  check('the strip shows the ink that is in the box', (await inkPixels()) > 200);
  check('writing switches to annotating with the pen', await zw.evaluate(() => window.__app.ann.annotating && window.__app.ann.toolName === 'pen'));
  // Writing near the right end moves the box on along the line.
  await stroke(zw, [[strip.x + strip.width * 0.6, strip.y + 90], [strip.x + strip.width * 0.9, strip.y + 80]]);
  await zw.waitForTimeout(400);
  const s1 = await zb();
  await zw.screenshot({ path: path.join(out, '50-zoom-box.png') });
  check('writing near the right end moves the box on', s1.box.x > b0.x + s0.size.w * 0.4 && Math.abs(s1.box.y - b0.y) < 0.01, JSON.stringify({ before: b0, after: s1.box }));
  await zw.locator('.zoombox button[title="New line"]').click();
  await zw.waitForTimeout(400);
  const s2 = await zb();
  check('New line goes back to the left edge, one line down', Math.abs(s2.box.x - b0.margin) < 0.01 && Math.abs(s2.box.y - (b0.y + s0.size.h * 0.75)) < 0.01, JSON.stringify(s2.box));
  await zw.locator('.zoombox button[title="Move the box back"]').click();
  await zw.waitForTimeout(200);
  await zw.locator('.zoombox button[title="Bigger writing"]').click();
  await zw.waitForTimeout(300);
  const s3 = await zb();
  check('Bigger writing makes the box smaller on the page and is remembered', s3.mag > s0.mag && s3.size.w < s0.size.w && await zw.evaluate(() => localStorage.getItem('ink.zoomBox')) === String(s3.share), JSON.stringify({ mag: s3.mag, share: s3.share, w: s3.size.w }));
  // Undo removes the strip's ink too.
  await zw.keyboard.press('Control+z');
  await zw.keyboard.press('Control+z');
  await zw.waitForTimeout(300);
  await zw.evaluate(() => window.__app.zb.moveTo(0, window.__app.zb.box.margin, window.__app.zb.box.y - window.__app.zb.size.h * 0.75));
  await zw.waitForTimeout(500);
  check('undo takes the strokes off the page and the strip', (await counts(zw))[0] === undefined && (await inkPixels()) === 0, JSON.stringify(await counts(zw)));
  // The grip moves the box.
  const grip = await zw.locator('.zb-grip').boundingBox();
  const g0 = (await zb()).box;
  await zw.mouse.move(grip.x + 7, grip.y + 7);
  await zw.mouse.down();
  await zw.mouse.move(grip.x + 87, grip.y + 47, { steps: 6 });
  await zw.mouse.up();
  await zw.waitForTimeout(300);
  const g1 = (await zb()).box;
  const zoom = await zw.evaluate(() => window.__app.ann.layers.get(0).zoom);
  check('dragging the grip moves the box', Math.abs(g1.x - g0.x - 80 / zoom) < 3 && Math.abs(g1.y - g0.y - 40 / zoom) < 3, JSON.stringify({ g0, g1, zoom }));
  await zw.keyboard.press('z');
  await zw.waitForTimeout(200);
  check('Z closes the zoom box', !(await zb()).on && !(await zw.locator('.zoombox').isVisible()));
  check('no errors with the zoom box', z0.errors.length === 0, z0.errors.slice(0, 3).join(' | '));
  await zw.keyboard.press('Control+s');
  await zw.waitForTimeout(800);
  await z0.app.close();
}

// ---------------------------------------------------------------- mixed page sizes, rotation, crop box
({ app, win, errors } = await launch(mixed));
await win.keyboard.press('p');
for (const n of [1, 2, 3, 4]) {
  await win.evaluate(p => { window.__app.view.page = p; }, n);
  await win.waitForTimeout(600);
  b = await pageBox(win, n);
  // A frame 20 pt inside the visible page edges, in screen space
  const z = await win.evaluate(p => window.__app.ann.layers.get(p - 1)?.zoom ?? window.__app.view.scale * 96 / 72, n);
  const m = 20 * z + 9;
  await win.keyboard.press('s');
  await stroke(win, [[b.x + m, b.y + m], [b.x + b.width - m, b.y + b.height - m]]);
}
await win.keyboard.press('Control+s');
await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
check('no errors on mixed pages', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
// Each rectangle must sit 20 pt inside the visible (crop) box in PDF user space.
const mdoc = await PDFDocument.load(fs.readFileSync(mixed));
const frames = mdoc.getPages().map(p => {
  const a = p.node.Annots();
  const d = a?.lookup(0);
  const r = d?.lookup(PDFName.of('Rect'))?.asArray().map(x => x.asNumber());
  const cb = p.getCropBox();
  if (!r) return null;
  const sw = 2 / 2 + 1; // half stroke + padding added to Rect (Square and Polygon alike)
  return [r[0] + sw - cb.x, r[1] + sw - cb.y, cb.x + cb.width - (r[2] - sw), cb.y + cb.height - (r[3] - sw)].map(v => Math.round(v));
});
check('rectangles align on rotated and cropped pages', frames.every(f => f && f.every(v => Math.abs(v - 20) <= 2)), JSON.stringify(frames));

// ---------------------------------------------------------------- stamps: Approved, Draft, your own
{
  const sFile = path.join(work, 'stamps.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), sFile);
  let s0 = await launch(sFile);
  let sw = s0.win;
  await sw.evaluate(() => localStorage.removeItem('ink.stamps'));
  const stampsOn = (w, page = 0) => w.evaluate(p => (window.__app.ann.snapshot().get(p) ?? []).map(s => JSON.parse(s)).filter(o => o.kind === 'image').map(o => decodeURIComponent(o.src)), page);
  await sw.locator('button[title="More options"]').click();
  await sw.locator('.menu .item', { hasText: 'Add to page' }).click();
  await sw.locator('.menu .item', { hasText: /^Stamp$/ }).click();
  await sw.locator('.menu .item', { hasText: /^Approved$/ }).click();
  await sw.waitForTimeout(500);
  const a1 = await stampsOn(sw);
  const sel = await sw.evaluate(() => window.__app.ann.selection.length);
  const mode = await sw.evaluate(() => document.getElementById('app').classList.contains('annotating') && window.__app.ann.toolName === 'select');
  check('More → Stamp → Approved places a stamp on the page, selected', a1.length === 1 && a1[0].includes('data-ink-stamp="Approved"') && a1[0].includes('>APPROVED<') && sel === 1 && mode, a1.map(s => s.slice(0, 60)).join(' | '));
  // From the rail's picture button: a stamp with today's date.
  await sw.keyboard.press('Escape');
  await sw.locator('.rail button[title^="Image"]').click();
  await sw.locator('.menu .item', { hasText: /^Stamp$/ }).click();
  await sw.locator('.menu .item', { hasText: 'Reviewed + date' }).click();
  await sw.waitForTimeout(500);
  const today = await sw.evaluate(() => new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }));
  const a2 = await stampsOn(sw);
  check('the picture button offers stamps too; Reviewed carries today\'s date', a2.length === 2 && a2[1].includes('>REVIEWED<') && a2[1].includes(`>${today}<`), today);
  // Your own stamp, remembered for next time.
  await sw.keyboard.press('Escape');
  await sw.locator('.rail button[title^="Image"]').click();
  await sw.locator('.menu .item', { hasText: /^Stamp$/ }).click();
  await sw.locator('.menu .item', { hasText: 'Make a stamp' }).click();
  await sw.locator('dialog input.field').fill('Paid in full');
  await sw.locator('dialog .swatch[title="Red"]').click();
  await sw.locator('dialog input[type="checkbox"]').uncheck();
  const prevOk = await sw.locator('dialog .stamp-preview').evaluate(img => decodeURIComponent(img.src).includes('PAID IN FULL') && img.naturalWidth > 0);
  await sw.screenshot({ path: path.join(out, '51-make-a-stamp.png') });
  await sw.locator('dialog button', { hasText: 'Place stamp' }).click();
  await sw.waitForTimeout(500);
  const a3 = await stampsOn(sw);
  const mine = await sw.evaluate(() => JSON.parse(localStorage.getItem('ink.stamps') ?? '[]'));
  check('Make a stamp places your own stamp and remembers it', prevOk && a3.length === 3 && a3[2].includes('>PAID IN FULL<') && a3[2].includes('#c4314b') && !a3[2].includes(today) && mine.length === 1 && mine[0].text === 'Paid in full' && !mine[0].date, JSON.stringify(mine));
  await sw.keyboard.press('Escape');
  await sw.locator('button[title="More options"]').click();
  await sw.locator('.menu .item', { hasText: 'Add to page' }).click();
  await sw.locator('.menu .item', { hasText: /^Stamp$/ }).click();
  const listed = await sw.locator('.menu .item', { hasText: /^Paid in full$/ }).count();
  await sw.keyboard.press('Escape');
  const ys = await sw.evaluate(() => window.__app.ann.layers.get(0).canvas.getObjects().map(o => Math.round(o.getCenterPoint().y)));
  check('your stamp is listed in the Stamp menu; new stamps stack instead of covering each other', listed === 1 && new Set(ys).size === 3, ys.join());
  await sw.screenshot({ path: path.join(out, '52-stamps.png') });
  check('no errors with stamps', s0.errors.length === 0, s0.errors.slice(0, 3).join(' | '));
  await sw.keyboard.press('Control+s');
  await savedToast(sw);
  await s0.app.close();
  // Saved as PDF Stamp annotations with their standard names.
  const sd = await PDFDocument.load(fs.readFileSync(sFile));
  const an = sd.getPages()[0].node.Annots();
  const names = [];
  for (let i = 0; i < (an?.size() ?? 0); i++) {
    const d = an.lookup(i);
    if (d instanceof PDFDict && d.get(PDFName.of('Subtype'))?.toString() === '/Stamp') names.push(d.get(PDFName.of('Name')).toString().slice(1));
  }
  check('saved as Stamp annotations named Approved, Reviewed and Paidinfull', names.join() === 'Approved,Reviewed,Paidinfull', names.join());
  s0 = await launch(sFile);
  const back = await stampsOn(s0.win);
  check('stamps come back editable after reopening', back.length === 3 && back[0].includes('data-ink-stamp="Approved"'), String(back.length));
  await s0.app.close();
}

// ---------------------------------------------------------------- highlight selected text
// Drags across the page text with the mouse, as a reader would, from one text span to another.
async function selectText(win, n, from, to = from, { fromX = 0, vertical = false } = {}) {
  await win.evaluate(p => { window.__app.view.page = p; }, n);
  await win.waitForTimeout(600);
  const spans = win.locator(`.page[data-page-number="${n}"] .textLayer span:not(:empty)`);
  const a = await spans.nth(from).boundingBox(), z = await spans.nth(to).boundingBox();
  if (vertical) {
    await win.mouse.move(a.x + a.width / 2, a.y + 1);
    await win.mouse.down();
    await win.mouse.move(z.x + z.width / 2, z.y + z.height - 1, { steps: 10 });
  } else {
    await win.mouse.move(a.x + 1 + fromX, a.y + a.height / 2);
    await win.mouse.down();
    await win.mouse.move(z.x + z.width - 1, z.y + z.height / 2, { steps: 10 });
  }
  await win.mouse.up();
  await win.waitForTimeout(300);
  return win.evaluate(() => window.getSelection().toString());
}
// Clean copy: the text bar copies the selection as running text, or as a quote with its page.
{
  const cFile = path.join(work, 'clean-copy.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), cFile);
  const c0 = await launch(cFile);
  const cw = c0.win;
  const clip = () => c0.app.evaluate(({ clipboard }) => clipboard.readText());
  await c0.app.evaluate(({ clipboard }) => clipboard.writeText(''));
  const raw = await selectText(cw, 2, 0, 1);
  await cw.locator('.textbar button[aria-label="Copy as running text"]').click();
  await cw.waitForTimeout(300);
  const plain = await clip();
  check('the text bar copies the selection as running text', raw.includes('\n') && plain === 'Fixture page 2 Selectable text line for the export check: alpha beta gamma.', JSON.stringify({ raw, plain }));
  await cw.locator('.textbar button[aria-label="Copy as a quote"]').click();
  await cw.waitForTimeout(300);
  const quoted = await clip();
  check('and as a quote with its page number', quoted === '“Fixture page 2 Selectable text line for the export check: alpha beta gamma.” (p. 2)', quoted);
  await c0.app.evaluate(({ clipboard }) => clipboard.writeText(''));
  await cw.keyboard.press('Control+Shift+C');
  await cw.waitForTimeout(300);
  check('Ctrl+Shift+C copies as running text too', (await clip()) === plain);
  check('no errors with clean copy', c0.errors.length === 0, c0.errors.slice(0, 3).join(' | '));
  await c0.app.close();
}
const hlObjects = (win, page) => win.evaluate(p => (window.__app.ann.snapshot().get(p) ?? []).map(s => JSON.parse(s)).filter(o => o.kind === 'texthl').map(o => ({ rects: o.path.filter(c => c[0] === 'M').length, fill: o.fill, left: o.left, top: o.top })), page);
// Study covers: the text bar's Cover hides the words; a click while reading peeks through it.
{
  const vFile = path.join(work, 'covers.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), vFile);
  let v0 = await launch(vFile);
  let vw = v0.win;
  await selectText(vw, 1, 1);
  await vw.locator('.textbar button[aria-label="Cover"]').click();
  await vw.waitForTimeout(400);
  const cov = await vw.evaluate(() => (window.__app.ann.snapshot().get(0) ?? []).map(s => JSON.parse(s)).filter(o => o.kind === 'texthl').map(o => ({ fill: o.fill, op: o.opacity, gco: o.globalCompositeOperation })));
  // The colour drawn in the middle of the cover, on the annotation layer.
  const centre = () => vw.evaluate(() => {
    const l = window.__app.ann.layers.get(0);
    const o = l.canvas.getObjects().find(x => x.kind === 'texthl');
    const r = o.getBoundingRect();
    const p = l.toClient(r.left + r.width * 0.3, r.top + r.height / 2);
    const c = l.canvas.lowerCanvasEl, cr = c.getBoundingClientRect(), k = c.width / cr.width;
    const d = c.getContext('2d').getImageData(Math.round((p.x - cr.left) * k), Math.round((p.y - cr.top) * k), 1, 1).data;
    return { a: d[3], click: p };
  });
  const c1 = await centre();
  check('Cover hides the selected words with a solid cover', cov.length === 1 && cov[0].fill === '#c9b27c' && cov[0].op === 1 && cov[0].gco === 'source-over' && c1.a === 255, JSON.stringify({ cov, a: c1.a }));
  await vw.screenshot({ path: path.join(out, '56-study-cover.png') });
  await vw.mouse.click(c1.click.x, c1.click.y);
  await vw.waitForTimeout(300);
  const c2 = await centre();
  const still = await vw.evaluate(() => JSON.parse(window.__app.ann.snapshot().get(0)[0]).opacity);
  check('a click on the cover while reading peeks through it (screen only)', c2.a < 80 && still === 1, JSON.stringify({ a: c2.a, still }));
  await vw.mouse.click(c1.click.x, c1.click.y);
  await vw.waitForTimeout(300);
  check('another click covers the words again', (await centre()).a === 255);
  await vw.mouse.click(c1.click.x, c1.click.y);
  await vw.keyboard.press('Control+s');
  await savedToast(vw);
  check('no errors with covers', v0.errors.length === 0, v0.errors.slice(0, 3).join(' | '));
  await v0.app.close();
  const vd = await PDFDocument.load(fs.readFileSync(vFile));
  const an = vd.getPages()[0].node.Annots().lookup(0);
  const gs = an.lookup(PDFName.of('AP')).lookup(PDFName.of('N')).dict.lookup(PDFName.of('Resources')).lookup(PDFName.of('ExtGState')).lookup(PDFName.of('GS0'));
  check('saved covered, as a solid Highlight, even though it was being peeked at', an.get(PDFName.of('Subtype')).toString() === '/Highlight' && gs.get(PDFName.of('BM')).toString() === '/Normal' && gs.get(PDFName.of('ca')).asNumber() === 1);
}
// Highlight boxes of a saved file in PDF user space, by page: [x0, y0, x1, y1] per box, plus the raw QuadPoints.
function savedHighlights(doc) {
  return doc.getPages().map(p => {
    const out = [];
    const annots = p.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const d = annots.lookup(i);
      if (!(d instanceof PDFDict) || d.get(PDFName.of('Subtype'))?.toString() !== '/Highlight') continue;
      const q = d.lookup(PDFName.of('QuadPoints')).asArray().map(x => x.asNumber());
      const boxes = [];
      for (let k = 0; k < q.length; k += 8) {
        const xs = [q[k], q[k + 2], q[k + 4], q[k + 6]], ys = [q[k + 1], q[k + 3], q[k + 5], q[k + 7]];
        boxes.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
      }
      const ap = d.lookup(PDFName.of('AP'))?.lookup(PDFName.of('N'));
      const gs = ap?.dict.lookup(PDFName.of('Resources'))?.lookup(PDFName.of('ExtGState'))?.lookup(PDFName.of('GS0'));
      out.push({ q, boxes, c: d.lookup(PDFName.of('C')).asArray().map(x => x.asNumber()), mark: d.has(PDFName.of('InkPDF')), blend: gs?.get(PDFName.of('BM'))?.toString() });
    }
    return out;
  });
}
// Does a box cover a text line? Text item: baseline (x, y), font size s, width w, in user space.
const covers = (b, [x, y, s, w]) => Math.abs(b[0] - x) < 2 && Math.abs(b[2] - (x + w)) < 2 && b[1] < y && b[3] > y + 0.5 * s && b[3] - b[1] < 1.6 * s;

const hlFile = path.join(work, 'highlight.pdf');
fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), hlFile);
({ app, win, errors } = await launch(hlFile));
// Two lines on page 1: from inside the title to the end of the text line.
const sel1 = await selectText(win, 1, 0, 1, { fromX: 100 });
const bar1 = await win.locator('.textbar').isVisible();
await win.screenshot({ path: path.join(out, '17-text-selected.png') });
check('selecting text shows the Highlight bar', bar1 && sel1.includes('page 1') && sel1.includes('gamma.'), JSON.stringify(sel1));
await win.locator('.textbar .hl-color[data-color="#7ee081"]').click();
await win.waitForTimeout(300);
let hl = await hlObjects(win, 0);
const hlState = await win.evaluate(() => ({ annotating: window.__app.ann.annotating, sel: window.getSelection().toString(), bar: !document.querySelector('.textbar').hidden }));
await win.screenshot({ path: path.join(out, '18-text-highlighted.png') });
check('Highlight marks the selected lines in the chosen colour, and stays in reading mode', hl.length === 1 && hl[0].rects === 2 && hl[0].fill === '#7ee081' && !hlState.annotating && !hlState.sel && !hlState.bar, JSON.stringify({ hl, hlState }));
// The bar sits right over the text: the highlight's screen box matches the selected line.
const fit = await win.evaluate(() => {
  const l = window.__app.ann.layers.get(0);
  const o = l.canvas.getObjects().find(x => x.kind === 'texthl');
  const pts = o.getCoords().map(p => l.toClient(p.x, p.y));
  const line = document.querySelectorAll('.page[data-page-number="1"] .textLayer span:not(:empty)')[1].getBoundingClientRect();
  return { left: Math.min(...pts.map(p => p.x)) - line.left, bottom: Math.max(...pts.map(p => p.y)) - line.bottom };
});
check('highlight lines up with the text on screen', Math.abs(fit.left) < 2 && Math.abs(fit.bottom) < 2, JSON.stringify(fit));
await win.keyboard.press('Control+z');
await win.waitForTimeout(250);
const hlUndo = (await hlObjects(win, 0)).length;
await win.keyboard.press('Control+y');
await win.waitForTimeout(250);
check('undo and redo a text highlight', hlUndo === 0 && (await hlObjects(win, 0)).length === 1, `${hlUndo} after undo`);
// H with text selected highlights it (page 2), in the remembered colour.
const sel2 = await selectText(win, 2, 1);
await win.keyboard.press('h');
await win.waitForTimeout(300);
const hl2 = await hlObjects(win, 1);
const after2 = await win.evaluate(() => ({ annotating: window.__app.ann.annotating, tool: window.__app.ann.toolName }));
check('H highlights the selected text instead of picking the highlighter', hl2.length === 1 && hl2[0].rects === 1 && hl2[0].fill === '#7ee081' && !after2.annotating, JSON.stringify({ sel2, hl2, after2 }));
check('the bar stays hidden while annotating', await (async () => {
  await win.keyboard.press('a');
  await win.waitForTimeout(200);
  const hidden = await win.locator('.textbar').isHidden();
  await win.keyboard.press('Escape');
  return hidden;
})());
await win.keyboard.press('Control+s');
await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
check('no errors highlighting text', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
{
  const d = await PDFDocument.load(fs.readFileSync(hlFile));
  const h = savedHighlights(d);
  const p1 = h[0][0], p2 = h[1][0];
  // Text of the fixture (user space): title at (60, 770) size 28, width 179; line at (60, 720) size 12, width 319.
  const q = p1?.q ?? [];
  const order = q[1] === q[3] && q[5] === q[7] && q[1] > q[5] && q[0] === q[4] && q[2] > q[0];
  check('saved as a standard Highlight annotation with QuadPoints', !!p1 && p1.mark && p1.boxes.length === 2 && order && p1.blend === '/Multiply' && Math.abs(p1.c[0] - 0x7e / 255) < 0.01, JSON.stringify(p1));
  check('the saved highlight covers the text in the file', !!p1 && covers(p1.boxes[1], [60, 720, 12, 319]) && p1.boxes[0][2] > 60 + 179 - 2 && p1.boxes[0][0] > 60 + 20 && !!p2 && covers(p2.boxes[0], [60, 720, 12, 319]), JSON.stringify(h.slice(0, 2).map(p => p.map(a => a.boxes.map(b => b.map(Math.round))))));
  // pdf.js, the engine of Firefox and many other readers, sees a normal highlight.
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(hlFile)), verbosity: 0 });
  const pd = await task.promise;
  const list = await (await pd.getPage(1)).getAnnotations();
  const a = list.find(x => x.subtype === 'Highlight');
  check('other readers (pdf.js) read it as a Highlight with its own appearance', !!a && a.quadPoints?.length === 16 && a.hasAppearance, a ? `quadPoints=${a.quadPoints.length} appearance=${a.hasAppearance}` : list.map(x => x.subtype).join());
  await task.destroy();
}
({ app, win, errors } = await launch(hlFile));
await win.waitForTimeout(500);
await win.evaluate(() => { window.__app.view.page = 1; }); // it reopens where it was left (page 2)
await win.waitForTimeout(400);
const back = await hlObjects(win, 0);
const pdfjsHl = await win.locator('.page[data-page-number="1"] .annotationLayer section').count();
check('reopening restores text highlights as editable, without copies', back.length === 1 && back[0].rects === 2 && (await hlObjects(win, 1)).length === 1 && pdfjsHl === 0 && !(await win.locator('.docstate.on').count()), JSON.stringify({ back, pdfjsHl }));
// In annotate mode a highlight can be selected (to recolour or delete) but stays on its text.
await win.keyboard.press('v');
await win.waitForTimeout(300);
const line = await win.locator('.page[data-page-number="1"] .textLayer span:not(:empty)').nth(1).boundingBox();
await stroke(win, [[line.x + 40, line.y + line.height / 2], [line.x + 90, line.y + line.height / 2 + 60]]);
const moved = (await hlObjects(win, 0))[0];
const selbarColour = await win.locator('.selbar button[title="Colour"]').isVisible();
check('a text highlight can be selected but not dragged off its text', selbarColour && Math.abs(moved.left - back[0].left) < 0.01 && Math.abs(moved.top - back[0].top) < 0.01, JSON.stringify({ selbarColour, before: back[0], after: moved }));
await win.keyboard.press('Delete');
await win.waitForTimeout(200);
check('Delete removes a selected text highlight', (await hlObjects(win, 0)).length === 0);
check('no errors with saved text highlights', errors.length === 0, errors.slice(0, 3).join(' | '));
await win.keyboard.press('Control+z');
await win.keyboard.press('Control+s');
await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
await app.close();

// ---------------------------------------------------------------- hide my annotations (screen only)
{
  const hFile = path.join(work, 'hide-ink.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), hFile);
  const h0 = await launch(hFile);
  const hw = h0.win;
  await hw.keyboard.press('p');
  const pb = await pageBox(hw, 1);
  await stroke(hw, [[pb.x + 120, pb.y + 320], [pb.x + 280, pb.y + 350]]);
  await hw.keyboard.press('Escape');
  const shown = () => hw.evaluate(() => getComputedStyle(document.querySelector('.ink-layer')).visibility);
  await hw.locator('button[title="More options"]').click();
  await hw.locator('.menu .item', { hasText: 'Notes' }).click();
  await hw.locator('.menu .item', { hasText: 'Hide my annotations' }).click();
  await hw.waitForTimeout(200);
  const hidden = await shown();
  const kept = (await counts(hw))[0];
  await hw.screenshot({ path: path.join(out, '55-annotations-hidden.png') });
  await hw.locator('button[title="More options"]').click();
  await hw.locator('.menu .item', { hasText: 'Notes' }).click();
  const label = await hw.locator('.menu .item', { hasText: 'Show my annotations' }).count();
  await hw.keyboard.press('Escape');
  check('More → Hide my annotations hides them on screen and keeps them', hidden === 'hidden' && kept === 1 && label === 1, JSON.stringify({ hidden, kept, label }));
  await hw.keyboard.press('p');
  await hw.waitForTimeout(200);
  check('picking a tool shows them again', (await shown()) === 'visible');
  await hw.keyboard.press('Escape');
  await hw.locator('button[title="More options"]').click();
  await hw.locator('.menu .item', { hasText: 'Notes' }).click();
  await hw.locator('.menu .item', { hasText: 'Hide my annotations' }).click();
  await hw.keyboard.press('Control+s');
  await savedToast(hw);
  await hw.locator('button[title="More options"]').click();
  await hw.locator('.menu .item', { hasText: 'Notes' }).click();
  await hw.locator('.menu .item', { hasText: 'Show my annotations' }).click();
  await hw.waitForTimeout(200);
  check('Show my annotations brings them back', (await shown()) === 'visible');
  // Any change while they are hidden (here an undo; a pasted picture or an equation the same) shows them again.
  await hw.locator('button[title="More options"]').click();
  await hw.locator('.menu .item', { hasText: 'Notes' }).click();
  await hw.locator('.menu .item', { hasText: 'Hide my annotations' }).click();
  await hw.evaluate(() => window.__app.ann.undo());
  await hw.waitForTimeout(300);
  check('a change while hidden shows them again', (await shown()) === 'visible');
  await hw.evaluate(() => window.__app.ann.redo());
  await hw.keyboard.press('Control+s');
  await savedToast(hw);
  check('no errors hiding annotations', h0.errors.length === 0, h0.errors.slice(0, 3).join(' | '));
  await h0.app.close();
  const hd = await PDFDocument.load(fs.readFileSync(hFile));
  check('hiding is screen only: the saved file keeps the annotation', (hd.getPages()[0].node.Annots()?.size() ?? 0) === 1);
}

// A page turned by /Rotate 90 and a page with a crop box: the highlight must still sit on the text.
const hlMixed = path.join(work, 'highlight-mixed.pdf');
fs.copyFileSync(path.join(root, 'test-fixtures', 'mixed-pages.pdf'), hlMixed);
({ app, win, errors } = await launch(hlMixed));
await win.evaluate(() => window.__app.view.setScale('page-fit')); // the turned page is wide
const sel3 = await selectText(win, 3, 0, 0, { vertical: true });
await win.keyboard.press('h');
await win.waitForTimeout(300);
const sel4 = await selectText(win, 4, 0);
await win.keyboard.press('h');
await win.waitForTimeout(300);
await win.screenshot({ path: path.join(out, '19-highlight-cropped-page.png') });
await win.keyboard.press('Control+s');
await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
check('no errors highlighting on rotated and cropped pages', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
{
  const h = savedHighlights(await PDFDocument.load(fs.readFileSync(hlMixed)));
  const r3 = h[2][0]?.boxes[0], r4 = h[3][0]?.boxes[0];
  // Page 3: 'Rotated 90 page' at (50, 780), size 24, width 177. Page 4: 'Cropped page (cropbox 50,50)' at (60, 600), size 20, width 272.
  check('highlights sit on the text of rotated and cropped pages', !!r3 && !!r4 && covers(r3, [50, 780, 24, 177]) && covers(r4, [60, 600, 20, 272]), JSON.stringify({ sel3, sel4, r3: r3?.map(Math.round), r4: r4?.map(Math.round) }));
  fs.copyFileSync(hlFile, path.join(out, 'saved-highlight.pdf'));
}

// ---------------------------------------------------------------- presenting (F5)
{
  const pFile = path.join(work, 'present.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), pFile);
  const p0 = await launch(pFile);
  const pw = p0.win;
  const st = () => pw.evaluate(() => { const v = window.__app.view; return { on: document.getElementById('app').classList.contains('presenting'), page: v.page, mode: v.viewer.scrollMode, scale: String(v.scaleValue), shown: [...document.querySelectorAll('.pdfViewer .page')].filter(p => p.offsetParent && p.getBoundingClientRect().height > 0).length, bar: !!document.querySelector('.titlebar')?.offsetParent }; });
  const full = () => p0.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
  await pw.evaluate(() => { window.__app.view.page = 2; });
  await pw.waitForTimeout(400);
  const before = await st();
  await pw.keyboard.press('F5');
  await pw.waitForTimeout(1200);
  const s1 = await st();
  check('F5 presents: full screen, one page, no title bar', s1.on && (await full()) && s1.mode === 3 && s1.shown === 1 && s1.page === 2 && s1.scale === 'page-fit' && !s1.bar, JSON.stringify(s1));
  await pw.screenshot({ path: path.join(out, '53-presenting.png') });
  await pw.keyboard.press('ArrowRight');
  await pw.waitForTimeout(250);
  const a = (await st()).page;
  const box = await pw.locator('.pdfViewer .page[data-page-number="3"]').boundingBox();
  await pw.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.8);
  await pw.waitForTimeout(250);
  const b = (await st()).page;
  await pw.keyboard.press('ArrowLeft');
  await pw.waitForTimeout(250);
  const c = (await st()).page;
  await pw.mouse.move(640, 400);
  await pw.mouse.wheel(0, 120);
  await pw.waitForTimeout(450);
  const d = (await st()).page;
  check('arrow keys, a click and the wheel move one page at a time', a === 3 && b === 4 && c === 3 && d === 4, [a, b, c, d].join());
  await pw.keyboard.press('b');
  const blackOn = await pw.locator('.present-blank').evaluate(el => !el.hidden && getComputedStyle(el).backgroundColor);
  await pw.keyboard.press('b');
  const blackOff = await pw.locator('.present-blank').evaluate(el => el.hidden);
  check('B blanks the screen and B brings the page back', blackOn === 'rgb(0, 0, 0)' && blackOff, String(blackOn));
  // Drawing while presenting: P draws, the first Esc stops drawing, the second stops presenting.
  await pw.keyboard.press('p');
  const pb = await pw.locator('.pdfViewer .page[data-page-number="4"]').boundingBox();
  await stroke(pw, [[pb.x + 100, pb.y + 200], [pb.x + 300, pb.y + 260]]);
  const drawn = (await counts(pw))[3];
  await pw.keyboard.press('Escape');
  await pw.waitForTimeout(200);
  const s2 = await st();
  const drawingOff = await pw.evaluate(() => !window.__app.ann.annotating);
  check('you can draw while presenting; Esc stops drawing first', drawn === 1 && s2.on && drawingOff && s2.page === 4, JSON.stringify({ drawn, s2 }));
  await pw.keyboard.press('Escape');
  await pw.waitForTimeout(1200);
  const s3 = await st();
  check('Esc stops presenting and puts the view back, on the page you reached', !s3.on && !(await full()) && s3.mode === before.mode && s3.scale === before.scale && s3.page === 4 && s3.shown > 1 && s3.bar, JSON.stringify({ before, s3 }));
  check('no errors while presenting', p0.errors.length === 0, p0.errors.slice(0, 3).join(' | '));
  await pw.keyboard.press('Control+s');
  await savedToast(pw);
  await p0.app.close();
}

// ---------------------------------------------------------------- pages: insert, delete, undo
const pagesFile = path.join(work, 'insert.pdf');
fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), pagesFile);
({ app, win, errors } = await launch(pagesFile));
await win.keyboard.press('p');
for (const n of [2, 3]) {
  await win.evaluate(k => { window.__app.view.page = k; }, n);
  await win.waitForTimeout(500);
  const b = await pageBox(win, n);
  await stroke(win, [[b.x + 100, b.y + 120], [b.x + 220, b.y + 160], [b.x + 300, b.y + 140]]);
}
const railQuiet = await win.locator('.rail').getAttribute('data-state');
check('P key draws without the side rail', railQuiet === 'hidden', railQuiet);
await win.keyboard.press('Escape');
await win.evaluate(() => { window.__app.view.page = 2; });
await win.waitForTimeout(300);
await win.locator('.more, [aria-label="More options"]').first().click();
await win.locator('.menu .item', { hasText: /^Pages/ }).click();
await win.locator('.menu >> text=Insert page…').click();
await win.locator('dialog .card-opt[data-id="grid"]').click();
await win.locator('dialog button:has-text("Insert")').click();
await win.waitForFunction(() => window.__app.view.pageCount === 6, null, { timeout: 10000 });
await win.waitForTimeout(600);
check('insert page after page 2', (await win.evaluate(() => window.__app.view.pageCount)) === 6);
check('annotations move with their pages', JSON.stringify(await counts(win)) === JSON.stringify({ 1: 1, 3: 1 }), JSON.stringify(await counts(win)));
await win.screenshot({ path: path.join(out, '12-inserted-page.png') });
await win.evaluate(() => window.__app.deletePage(3));
await win.waitForFunction(() => window.__app.view.pageCount === 5, null, { timeout: 10000 });
check('delete page', JSON.stringify(await counts(win)) === JSON.stringify({ 1: 1, 2: 1 }), JSON.stringify(await counts(win)));
await win.locator('#toast button:has-text("Undo")').click();
await win.waitForFunction(() => window.__app.view.pageCount === 6, null, { timeout: 10000 });
await win.waitForTimeout(300);
check('undo delete page', JSON.stringify(await counts(win)) === JSON.stringify({ 1: 1, 3: 1 }), JSON.stringify(await counts(win)));
await win.keyboard.press('Control+s');
await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
check('no errors on page changes', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
{
  const d = await PDFDocument.load(fs.readFileSync(pagesFile));
  const annots = d.getPages().map(p => p.node.Annots()?.size() ?? 0);
  const res = d.getPage(2).node.Resources();
  const hasPattern = !!res?.lookup(PDFName.of('Pattern'));
  const sz = d.getPage(2).getSize(), sz1 = d.getPage(1).getSize();
  check('saved file has the new grid page with annotations shifted', d.getPageCount() === 6 && hasPattern && annots.join() === '0,1,0,1,0,0' && Math.abs(sz.width - sz1.width) < 0.01 && Math.abs(sz.height - sz1.height) < 0.01, `pages=${d.getPageCount()} annots=${annots.join()} pattern=${hasPattern}`);
}

// ---------------------------------------------------------------- signature stamp
{
  const sigFile = path.join(work, 'signature.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), sigFile);
  ({ app, win, errors } = await launch(sigFile));
  await win.evaluate(() => localStorage.removeItem('ink.signature'));
  await win.keyboard.press('a');
  await win.waitForTimeout(300);
  const sigBtn = win.locator('.rail button[data-action="signature"]');
  await sigBtn.click();
  await win.locator('dialog .sig-pad').waitFor({ timeout: 3000 });
  // The pad turns Save off on its first draw, just after it opens.
  const saveDisabled = await win.locator('dialog .btn.primary[disabled]').waitFor({ timeout: 1000 }).then(() => true, () => false);
  const pad = await win.locator('dialog .sig-pad').boundingBox();
  // Two strokes: a loop and an underline.
  const loop = Array.from({ length: 24 }, (_, i) => [pad.x + 60 + i * 12, pad.y + 90 + Math.sin(i * 0.8) * 30]);
  await stroke(win, loop);
  await stroke(win, [[pad.x + 70, pad.y + 135], [pad.x + 220, pad.y + 140], [pad.x + 360, pad.y + 132]]);
  await win.screenshot({ path: path.join(out, '44-signature-pad.png') });
  await win.locator('dialog .btn.primary', { hasText: 'Save and place' }).click();
  await win.waitForTimeout(600);
  const placed = await win.evaluate(() => { const o = window.__app.ann.active?.canvas.getActiveObject(); return o ? { kind: o.kind, w: o.getScaledWidth(), src: (o.getSrc?.() ?? '').slice(0, 22) } : null; });
  const stored = await win.evaluate(() => (localStorage.getItem('ink.signature') ?? '').slice(0, 22));
  check('the signature pad starts with Save off, and Save places the drawing', saveDisabled && placed?.kind === 'image' && Math.abs(placed.w - 160) < 1, JSON.stringify(placed));
  check('the signature is kept on this computer for next time', stored === 'data:image/png;base64,', stored);
  const pic = await win.evaluate(async () => { const url = localStorage.getItem('ink.signature'); const im = new Image(); im.src = url; await im.decode(); return { w: im.naturalWidth, h: im.naturalHeight }; });
  check('the saved signature is sharp and cropped to the ink', pic.w > 1000 && pic.w < 1920 && pic.h > 150 && pic.h < 720, JSON.stringify(pic));
  // Second time: a menu to place it again with one click.
  await win.keyboard.press('Escape');
  await sigBtn.click();
  await win.waitForTimeout(200);
  const items = await win.locator('.menu .item').allTextContents();
  await win.locator('.menu .item', { hasText: 'Place my signature' }).click();
  await win.waitForTimeout(500);
  const imgs = (await kinds(win, (await win.evaluate(() => window.__app.view.page)) - 1)).filter(k => k === 'image').length;
  check('with a saved signature, one click places it again', items.some(t => t.includes('Place my signature')) && imgs === 2, `${items.join(' | ')}; images=${imgs}`);
  // Forget removes it from this computer.
  await win.keyboard.press('Escape');
  await sigBtn.click();
  await win.locator('.menu .item', { hasText: 'Forget my signature' }).click();
  await win.waitForTimeout(200);
  check('Forget my signature removes it', (await win.evaluate(() => localStorage.getItem('ink.signature'))) === null);
  // Cancel places nothing.
  await sigBtn.click();
  await win.locator('dialog .sig-pad').waitFor({ timeout: 3000 });
  await stroke(win, loop);
  await win.locator('dialog .btn', { hasText: 'Cancel' }).click();
  await win.waitForTimeout(300);
  const imgs2 = (await kinds(win, (await win.evaluate(() => window.__app.view.page)) - 1)).filter(k => k === 'image').length;
  check('Cancel on the pad places and keeps nothing', imgs2 === 2 && (await win.evaluate(() => localStorage.getItem('ink.signature'))) === null, `images=${imgs2}`);
  await win.keyboard.press('Control+s');
  await win.waitForTimeout(1500);
  check('no errors with signatures', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
  const d = await PDFDocument.load(fs.readFileSync(sigFile));
  const stamps = d.getPages().flatMap(p => { const a = p.node.Annots(); const l = []; for (let i = 0; i < (a?.size() ?? 0); i++) l.push(a.lookup(i).get(PDFName.of('Subtype')).toString()); return l; }).filter(x => x === '/Stamp').length;
  check('placed signatures save as stamps other readers show', stamps === 2, `${stamps} stamps`);
}

// ---------------------------------------------------------------- dark pages (screen only)
{
  const file = path.join(work, 'dark.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), file);
  let s = await launch(file);
  // Colour of the screen at a blank spot near the top-left corner of page 1.
  const paper = async w => {
    const b = await pageBox(w, 1);
    const png = await w.screenshot({ clip: { x: b.x + 30, y: b.y + 30, width: 2, height: 2 } });
    return s.app.evaluate(({ nativeImage }, b64) => { const bm = nativeImage.createFromBuffer(Buffer.from(b64, 'base64')).toBitmap(); return Math.round((bm[0] + bm[1] + bm[2]) / 3); }, png.toString('base64'));
  };
  const pageColour = async label => {
    await s.win.locator('.more, [aria-label="More options"]').first().click();
    await s.win.locator('.menu .item', { hasText: 'View' }).click();
    await s.win.locator('.menu .item', { hasText: 'Page colour' }).click();
    await s.win.locator('.menu .item', { hasText: label }).click();
    await s.win.waitForTimeout(300);
  };
  const light0 = await paper(s.win);
  await pageColour('Dark pages');
  const dark1 = await paper(s.win);
  await s.win.screenshot({ path: path.join(out, '24-dark-pages.png') });
  check('Dark pages turns the paper dark on screen', light0 > 230 && dark1 < 50, `paper ${light0} → ${dark1}`);
  // Draw and save while the pages are dark: the file keeps the real colour.
  await s.win.evaluate(() => { window.__inkSettings.pen.color = '#c4314b'; });
  await s.win.keyboard.press('p');
  const db = await pageBox(s.win, 1);
  await stroke(s.win, [[db.x + 120, db.y + 400], [db.x + 260, db.y + 440]]);
  await s.win.keyboard.press('Escape');
  await s.win.keyboard.press('Control+s');
  await s.win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
  await s.app.close();
  {
    const d = await PDFDocument.load(fs.readFileSync(file));
    const a = d.getPage(0).node.Annots()?.lookup(0);
    const c = a?.lookup(PDFName.of('C'))?.asArray().map(x => x.asNumber()) ?? [];
    const want = [0xc4, 0x31, 0x4b].map(v => v / 255);
    check('saving with dark pages keeps the real annotation colours in the file', c.length === 3 && c.every((v, i) => Math.abs(v - want[i]) < 0.01), JSON.stringify(c));
  }
  s = await launch(file);
  const dark2 = await paper(s.win);
  check('a reopened PDF starts with normal page colour (not remembered)', dark2 > 200 && !(await s.win.evaluate(() => document.getElementById('app').classList.contains('pages-dark'))), `paper ${dark2}`);
  await pageColour('Dark with a dark theme');
  await s.win.emulateMedia({ colorScheme: 'dark' });
  await s.win.waitForTimeout(300);
  const autoDark = await paper(s.win);
  await s.win.emulateMedia({ colorScheme: 'light' });
  await s.win.waitForTimeout(300);
  const autoLight = await paper(s.win);
  check('"Dark with a dark theme" follows the app theme', autoDark < 50 && autoLight > 230, `dark theme ${autoDark}, light theme ${autoLight}`);
  await pageColour('Warm paper');
  const warm = await s.win.evaluate(async () => { const b = document.querySelector('.pdfViewer .page[data-page-number="1"] .canvasWrapper'); return getComputedStyle(b, '::after').backgroundColor; });
  const warmPx = await (async () => { const b = await pageBox(s.win, 1); const png = await s.win.screenshot({ clip: { x: b.x + 30, y: b.y + 30, width: 2, height: 2 } }); return s.app.evaluate(({ nativeImage }, b64) => { const bm = nativeImage.createFromBuffer(Buffer.from(b64, 'base64')).toBitmap(); return [bm[2], bm[1], bm[0]]; }, png.toString('base64')); })();
  await s.win.screenshot({ path: path.join(out, '60-warm-paper.png') });
  check('Warm paper turns white paper cream on screen', warmPx[0] > 225 && warmPx[2] < warmPx[0] - 15 && warm.includes('244'), JSON.stringify({ warmPx, warm }));
  await pageColour('Normal');
  await s.win.emulateMedia({ colorScheme: 'dark' });
  await s.win.waitForTimeout(300);
  const normal = await paper(s.win);
  check('Normal shows white paper again, even with a dark theme', normal > 230 && s.errors.length === 0, `paper ${normal} ${s.errors.slice(0, 2).join(' | ')}`);
  // Submenus open from the More menu work with the mouse (Theme had the same problem as Page colour).
  await s.win.locator('.more, [aria-label="More options"]').first().click();
  await s.win.locator('.menu .item', { hasText: 'View' }).click();
  await s.win.locator('.menu .item', { hasText: 'Theme' }).click();
  await s.win.locator('.menu .item', { hasText: 'Light' }).click();
  const themeSet = await s.win.evaluate(() => localStorage.getItem('ink.theme'));
  await s.win.locator('.more, [aria-label="More options"]').first().click();
  await s.win.locator('.menu .item', { hasText: 'View' }).click();
  await s.win.locator('.menu .item', { hasText: 'Theme' }).click();
  await s.win.locator('.menu .item', { hasText: 'Use system setting' }).click();
  check('a submenu item can be clicked (Theme → Light)', themeSet === 'light' && (await s.win.evaluate(() => localStorage.getItem('ink.theme'))) === 'system', String(themeSet));
  // The More menu is short enough to fit without scrolling; its groups open their own menus.
  await s.win.locator('.more, [aria-label="More options"]').first().click();
  const top = await s.win.evaluate(() => { const m = document.querySelector('.menu'); return { items: m.querySelectorAll('.item').length, fits: m.scrollHeight <= m.clientHeight + 1, labels: [...m.querySelectorAll('.item .ml')].map(e => e.textContent) }; });
  await s.win.screenshot({ path: path.join(out, '59-more-menu.png') });
  await s.win.locator('.menu .item', { hasText: 'View' }).click();
  const view = await s.win.locator('.menu .item .ml').allTextContents();
  await s.win.keyboard.press('Escape');
  check('the More menu fits the window, with Pages, Add to page, Notes and View groups', top.items <= 16 && top.fits && ['Pages', 'Add to page', 'Notes', 'View'].every(g => top.labels.includes(g)) && view.includes('Split view') && view.includes('Theme'), JSON.stringify({ ...top, view }));
  await s.app.close();
}
({ app, win, errors } = await launch(pagesFile));
check('reopened file keeps annotations on the right pages', JSON.stringify(await counts(win)) === JSON.stringify({ 1: 1, 3: 1 }), JSON.stringify(await counts(win)));
// Deleting a page must take its content out of the file too.
await win.evaluate(() => window.__app.deletePage(6));
await win.waitForFunction(() => window.__app.view.pageCount === 5, null, { timeout: 10000 });
await win.keyboard.press('Control+s');
await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
await app.close();
{
  const n = (await PDFDocument.load(fs.readFileSync(pagesFile))).getPageCount();
  const left = await leftovers(pagesFile);
  check('a deleted page leaves no hidden leftovers in the file', n === 5 && left === 0, `pages=${n}, ${left} unused objects`);
}

// ---------------------------------------------------------------- favourite pens
{
  const favFile = path.join(work, 'favourites.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), favFile);
  ({ app, win, errors } = await launch(favFile));
  const pen = () => win.evaluate(() => { const s = JSON.parse(localStorage.getItem('ink.toolSettings') ?? '{}').pen ?? {}; return { color: s.color, size: s.size, favs: (s.favs ?? []).map(f => `${f.color}/${f.size}`), tool: window.__app.ann.toolName, rail: document.querySelector('.rail').dataset.state }; });
  await win.keyboard.press('2');
  await win.waitForTimeout(400);
  const p2 = await pen();
  check('key 2 picks the second favourite pen without the side rail', p2.tool === 'pen' && p2.color === '#0f6cbd' && p2.size === 2 && p2.rail === 'hidden', JSON.stringify(p2));
  const b = await pageBox(win, 1);
  await stroke(win, [[b.x + 120, b.y + 330], [b.x + 220, b.y + 360], [b.x + 320, b.y + 330]]);
  const inkFill = await win.evaluate(() => { const l = window.__app.ann.snapshot().get(0) ?? []; return JSON.parse(l[l.length - 1]).fill; });
  check('the favourite pen draws in its colour', inkFill === '#0f6cbd', inkFill);
  // Pen options: favourites row; save the current pen (after picking green) as a new favourite.
  await win.locator('.quick .qt[data-tool="pen"]').click();
  await win.waitForTimeout(250);
  const favCount = await win.locator('.flyout .fav:not(.add)').count();
  const addDisabled = await win.locator('.flyout .fav.add').isDisabled();
  await win.locator('.flyout .swatch').nth(3).click(); // green
  // The options redraw after the pick; wait for + to turn on before pressing it.
  await win.locator('.flyout .fav.add:not([disabled])').waitFor({ timeout: 2000 }).catch(() => {});
  await win.locator('.flyout .fav.add').click();
  // The settings are saved a moment later; wait for that before reading them.
  await win.waitForFunction(() => (JSON.parse(localStorage.getItem('ink.toolSettings') ?? '{}').pen?.favs ?? []).length === 4, null, { timeout: 3000 }).catch(() => {});
  const p3 = await pen();
  check('pen options list the favourites, and + saves the current pen', favCount === 3 && addDisabled && p3.favs.length === 4 && p3.favs[3] === '#0e7a0d/2', JSON.stringify({ favCount, addDisabled, favs: p3.favs }));
  // Right-click removes one.
  await win.locator('.flyout .fav:not(.add)').first().click({ button: 'right' });
  await win.waitForTimeout(250);
  const p4 = await pen();
  check('right-click removes a favourite', p4.favs.length === 3 && p4.favs[0] === '#0f6cbd/2', JSON.stringify(p4.favs));
  await win.locator('.quick .qt[data-tool="pen"]').click();
  await win.keyboard.press('Escape');
  await win.keyboard.press('Control+s');
  await win.waitForTimeout(1200);
  await app.close();
  ({ app, win, errors } = await launch(favFile));
  await win.keyboard.press('3');
  await win.waitForTimeout(400);
  const p5 = await pen();
  check('favourites are remembered, and key 3 picks the new one', p5.favs.length === 3 && p5.color === '#0e7a0d' && p5.tool === 'pen', JSON.stringify(p5));
  check('no errors with favourite pens', errors.length === 0, errors.slice(0, 3).join(' | '));
  // Back to the defaults for later sessions.
  await win.evaluate(() => { const s = JSON.parse(localStorage.getItem('ink.toolSettings') ?? '{}'); delete s.pen; localStorage.setItem('ink.toolSettings', JSON.stringify(s)); });
  await win.keyboard.press('Escape');
  await app.close();
}

// ---------------------------------------------------------------- new PDF: pages and infinite canvas
async function launchBlank(file) {
  const a = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [path.join(root, 'dist', 'main.js'), ...(file ? [file] : [])],
    env: { ...process.env, INK_PDF_USER_DATA: userData },
  });
  const w = await a.firstWindow();
  const errs = [];
  w.on('pageerror', e => errs.push(e.message));
  w.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await sizeWindow(a, w);
  await w.waitForFunction(() => window.__app, null, { timeout: 20000 });
  await w.waitForTimeout(500);
  return { app: a, win: w, errors: errs };
}
const stubSave = (a, target) => a.evaluate(({ dialog }, t) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: t }); }, target);

const newPages = path.join(work, 'new-pages.pdf');
({ app, win, errors } = await launchBlank());
await win.locator('.start button:has-text("Create PDF")').click();
await win.locator('dialog .card-opt[data-id="pages"]').click();
await win.locator('dialog .card-opt[data-id="dotted"]').click();
await win.locator('dialog input[aria-label="Number of pages"]').fill('3');
await win.screenshot({ path: path.join(out, '13-new-pdf-dialog.png') });
await win.locator('dialog button:has-text("Create")').click();
await win.waitForFunction(() => window.__app.view.pageCount === 3 && document.querySelectorAll('.pdfViewer .page canvas').length > 0, null, { timeout: 10000 });
await win.waitForTimeout(500);
await win.keyboard.press('p');
{ const b = await pageBox(win, 1); await stroke(win, [[b.x + 80, b.y + 80], [b.x + 200, b.y + 140]]); }
await stubSave(app, newPages);
await win.keyboard.press('Control+s');
await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
check('new PDF (pages) saves through Save As', (await win.locator('.docname').textContent()) === 'new-pages.pdf');
check('no errors creating a PDF', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
{
  const d = await PDFDocument.load(fs.readFileSync(newPages));
  const s0 = d.getPage(0).getSize();
  check('new PDF has 3 A4 pages and the drawing', d.getPageCount() === 3 && Math.round(s0.width) === 595 && Math.round(s0.height) === 842 && (d.getPage(0).node.Annots()?.size() ?? 0) === 1, `${d.getPageCount()} pages ${s0.width}x${s0.height}`);
}

// ---------------------------------------------------------------- your own bookmarks
{
  // A copy of the test PDF with an outline of its own ("Chapter one" → page 1), which must survive.
  const bmFile = path.join(work, 'bookmarks.pdf');
  {
    const d = await PDFDocument.load(fs.readFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf')));
    const ctx = d.context;
    const rootRef = ctx.nextRef();
    const item = ctx.register(ctx.obj({ Title: PDFHexStr('Chapter one'), Parent: rootRef, Dest: [d.getPage(0).ref, PDFName.of('Fit')] }));
    ctx.assign(rootRef, ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
    d.catalog.set(PDFName.of('Outlines'), rootRef);
    fs.writeFileSync(bmFile, await d.save());
  }
  ({ app, win, errors } = await launch(bmFile));
  const marks = () => win.evaluate(() => window.__app.doc.bookmarks.map(b => `${b.page + 1}:${b.title}`));
  const openContents = async () => {
    if (!(await win.locator('.sidebar').isVisible())) await win.evaluate(() => window.__app.toggleSidebar());
    await win.locator('.side-tab', { hasText: 'Contents' }).click();
    await win.waitForTimeout(400);
  };
  await win.evaluate(() => { window.__app.view.page = 2; });
  await win.waitForTimeout(300);
  await win.keyboard.press('Control+d');
  await win.waitForTimeout(500);
  const t1 = await win.locator('#toast').textContent();
  await win.evaluate(() => { window.__app.view.page = 4; });
  await win.waitForTimeout(300);
  await win.keyboard.press('Control+d');
  await win.waitForTimeout(500);
  const m1 = await marks();
  check('Ctrl+D bookmarks the page you are on, named after its first line', m1.length === 2 && m1[0].startsWith('2:Page 2') && m1[1].startsWith('4:Page 4') && (t1 ?? '').includes('Page 2 bookmarked'), JSON.stringify(m1));
  check('a bookmark marks the page as edited', !!(await win.locator('.docstate.on').count()));
  await openContents();
  const listed = await win.locator('.marks .mark-item .mark-t').allTextContents();
  const outlineItems = await win.locator('.tree .tree-t').allTextContents();
  check('Contents lists your bookmarks above the document outline', listed.length === 2 && outlineItems.join() === 'Chapter one', JSON.stringify({ listed, outlineItems }));
  await win.screenshot({ path: path.join(out, '43-bookmarks.png') });
  // Rename through the right-click menu.
  await win.locator('.marks .mark-item').nth(1).click({ button: 'right' });
  await win.locator('.menu .item', { hasText: 'Rename…' }).click();
  await win.locator('dialog input').fill('Results');
  await win.keyboard.press('Enter');
  await win.waitForTimeout(300);
  check('a bookmark can be renamed', (await marks()).includes('4:Results'), JSON.stringify(await marks()));
  // Clicking a bookmark goes to its page.
  await win.evaluate(() => { window.__app.view.page = 1; });
  await win.waitForTimeout(200);
  await win.locator('.marks .mark-item', { hasText: 'Results' }).click();
  await win.waitForTimeout(400);
  check('clicking a bookmark goes to its page', (await win.evaluate(() => window.__app.view.page)) === 4);
  // Ctrl+D again removes it; Undo brings it back.
  await win.evaluate(() => { window.__app.view.page = 2; });
  await win.waitForTimeout(300);
  await win.keyboard.press('Control+d');
  await win.waitForTimeout(300);
  const m2 = await marks();
  await win.locator('#toast button', { hasText: 'Undo' }).click();
  await win.waitForTimeout(300);
  const m3 = await marks();
  check('Ctrl+D on a bookmarked page removes it, and Undo brings it back', m2.length === 1 && m3.length === 2, JSON.stringify({ m2, m3 }));
  // Thumbnails show a ribbon on bookmarked pages.
  await win.locator('.side-tab', { hasText: 'Pages' }).click();
  await win.waitForTimeout(400);
  const ribbons = await win.evaluate(() => [...document.querySelectorAll('.thumb')].map((t, i) => (t.classList.contains('marked') ? i + 1 : 0)).filter(Boolean).join());
  check('page thumbnails show which pages are bookmarked', ribbons === '2,4', ribbons);
  // Bookmarks move with their pages.
  await win.evaluate(() => window.__app.movePage(4, 1));
  await win.waitForTimeout(1200);
  const m4 = await marks();
  check('a bookmark moves with its page', m4.includes('1:Results') && m4.some(x => x.startsWith('3:Page 2')), JSON.stringify(m4));
  // With an annotation selected, Ctrl+D still duplicates it and leaves the bookmarks alone.
  {
    const pb = await pageBox(win, 1);
    await win.evaluate(() => { window.__app.view.page = 1; });
    await win.waitForTimeout(300);
    await win.keyboard.press('s');
    await stroke(win, [[pb.x + 300, pb.y + 400], [pb.x + 420, pb.y + 480]]);
    await win.keyboard.press('v');
    await win.keyboard.press('Control+a');
    await win.waitForTimeout(150);
    const n0 = (await counts(win))[0] ?? 0;
    await win.keyboard.press('Control+d');
    await win.waitForTimeout(300);
    const n1 = (await counts(win))[0] ?? 0;
    check('Ctrl+D with a selection still duplicates it', n1 === n0 + 1 && (await marks()).length === 2, `${n0} → ${n1}, bookmarks ${(await marks()).length}`);
    await win.keyboard.press('Escape');
    await win.keyboard.press('Escape');
  }
  await win.keyboard.press('Control+s');
  await win.waitForTimeout(1500);
  check('no errors with bookmarks', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
  // Other readers: the saved outline has "Chapter one" (its page is now page 2) and then the two bookmarks, pointing at the right pages.
  {
    const d = await PDFDocument.load(fs.readFileSync(bmFile));
    const pageRefs = d.getPages().map(p => p.ref.toString());
    const out2 = [];
    const top = d.catalog.lookup(PDFName.of('Outlines'), PDFDict);
    let ref = top.get(PDFName.of('First'));
    while (ref) {
      const it = d.context.lookup(ref, PDFDict);
      const dest = it.lookup(PDFName.of('Dest'));
      out2.push(`${it.lookup(PDFName.of('Title')).decodeText()}@${dest instanceof PDFArray ? pageRefs.indexOf(dest.get(0).toString()) + 1 : '?'}`);
      ref = it.get(PDFName.of('Next'));
    }
    check('bookmarks are saved into the PDF outline after its own entries', out2[0] === 'Chapter one@2' && out2.includes('Results@1') && out2.some(x => x.startsWith('Page 2') && x.endsWith('@3')) && out2.length === 3 && top.lookup(PDFName.of('Count')).asNumber() === 3, out2.join(' | '));
  }
  ({ app, win, errors } = await launch(bmFile));
  await win.waitForTimeout(500);
  const back = await marks();
  await openContents();
  const listed2 = await win.locator('.marks .mark-item').count();
  const outline2 = await win.locator('.tree .tree-t').allTextContents();
  check('reopening restores your bookmarks, each shown once', back.length === 2 && listed2 === 2 && outline2.join() === 'Chapter one' && !(await win.locator('.docstate.on').count()), JSON.stringify({ back, outline2 }));
  await app.close();
}

// ---------------------------------------------------------------- merge and split
{
  // First words of each page, to see the page order: 'L' Letter, 'A' A4 landscape, 'R' rotated,
  // 'C' cropped (mixed-pages.pdf), '1'..'5' (five-pages.pdf).
  const firstWords = async f => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(f)), verbosity: 0 });
    const d = await task.promise;
    const out = [];
    for (let i = 1; i <= d.numPages; i++) {
      const s = (await (await d.getPage(i)).getTextContent()).items[0]?.str ?? '';
      out.push(s.startsWith('Fixture page ') ? s.slice(13) : s[0]);
    }
    await task.destroy();
    return out.join('');
  };
  const { createHash } = await import('node:crypto');
  const sha = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
  const source = five; // saved in session 2: five pages with Ink PDF annotations
  const srcHash = sha(source);
  const srcCounts = await (async () => { const d = await PDFDocument.load(fs.readFileSync(source)); return d.getPages().map(p => p.node.Annots()?.size() ?? 0); })();
  const target = path.join(work, 'merge.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'mixed-pages.pdf'), target);
  const { app, win, errors } = await launch(target);
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, source);
  const more = async label => {
    await win.locator('.more, [aria-label="More options"]').first().click();
    await win.locator('.menu .item', { hasText: /^Pages/ }).click();
    await win.locator('.menu .item', { hasText: label }).click();
  };
  await more('Add pages from PDF…');
  await win.locator('dialog select[aria-label="Position"]').selectOption('end');
  await win.screenshot({ path: path.join(out, '22-add-pages-dialog.png') });
  await win.locator('dialog button:has-text("Add pages")').click();
  await win.waitForFunction(() => window.__app.view.pageCount === 9, null, { timeout: 15000 });
  await win.waitForTimeout(500);
  const merged = await counts(win);
  const want = Object.fromEntries(srcCounts.map((n, i) => [i + 4, n]).filter(([, n]) => n));
  check('Add pages from PDF puts the pages at the end, with their annotations editable', JSON.stringify(merged) === JSON.stringify(want), `${JSON.stringify(merged)} vs ${JSON.stringify(want)}`);
  await win.locator('#toast button:has-text("Undo")').click();
  await win.waitForFunction(() => window.__app.view.pageCount === 4, null, { timeout: 10000 });
  await win.waitForTimeout(300);
  check('undo takes the added pages out again', Object.keys(await counts(win)).length === 0);
  // Again, at the start this time; the open file's own annotations move down with their pages.
  await win.keyboard.press('p');
  const b1 = await pageBox(win, 1);
  await stroke(win, [[b1.x + 100, b1.y + 300], [b1.x + 200, b1.y + 340]]);
  await win.keyboard.press('Escape');
  await more('Add pages from PDF…');
  await win.locator('dialog select[aria-label="Position"]').selectOption('start');
  await win.locator('dialog button:has-text("Add pages")').click();
  await win.waitForFunction(() => window.__app.view.pageCount === 9, null, { timeout: 15000 });
  await win.waitForTimeout(500);
  const merged2 = await counts(win);
  check('pages added at the start push the open file\'s pages and annotations down', merged2[5] === 1 && merged2[0] === srcCounts[0], JSON.stringify(merged2));
  await win.keyboard.press('Control+s');
  await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
  const savedOrder = await firstWords(target);
  const savedAnnots = (await PDFDocument.load(fs.readFileSync(target))).getPages().map(p => p.node.Annots()?.size() ?? 0);
  check('the merged file saves with all pages in order and the source file is untouched', savedOrder === '12345LARC' && savedAnnots.slice(0, 5).join() === srcCounts.join() && savedAnnots[5] === 1 && sha(source) === srcHash, `${savedOrder} annots=${savedAnnots.join()}`);

  // Split: pages 1-2 into one new file.
  const part = path.join(work, 'part.pdf');
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, part);
  const before = sha(target);
  await more('Extract pages…');
  await win.locator('dialog input[aria-label="Pages"]').fill('12');
  await win.locator('dialog button:has-text("Extract")').click();
  const bad = await win.locator('dialog .error').textContent();
  await win.locator('dialog input[aria-label="Pages"]').fill('1-2, 6');
  await win.screenshot({ path: path.join(out, '23-extract-dialog.png') });
  await win.locator('dialog button:has-text("Extract")').click();
  await win.waitForFunction(() => /saved to part\.pdf/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 15000 });
  const partAnnots = (await PDFDocument.load(fs.readFileSync(part))).getPages().map(p => p.node.Annots()?.size() ?? 0);
  check('Extract pages writes the chosen pages, with their annotations, to a new file', /from 1 to 9/.test(bad ?? '') && (await firstWords(part)) === '12L' && partAnnots.join() === [srcCounts[0], srcCounts[1], 1].join() && sha(target) === before, `${await firstWords(part)} annots=${partAnnots.join()} error="${bad}"`);
  // Choosing the open file itself is refused.
  await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, target);
  await more('Extract pages…');
  await win.locator('dialog button:has-text("Extract")').click();
  await win.locator('dialog', { hasText: 'Pick another name' }).waitFor({ timeout: 5000 });
  await win.locator('dialog button:has-text("OK")').click();
  check('extracting over the open file is refused', sha(target) === before);
  // One file per page, into a folder: a file already there is never replaced.
  const dir = path.join(work, 'split');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'merge (page 7).pdf'), 'keep me');
  await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, dir);
  await more('Extract pages…');
  await win.locator('dialog input[aria-label="Pages"]').fill('6-8');
  await win.locator('dialog select[aria-label="Output"]').selectOption('each');
  await win.locator('dialog button:has-text("Extract")').click();
  await win.waitForFunction(() => /3 files saved/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 15000 });
  const files = fs.readdirSync(dir).sort();
  const pageOf = async f => (await firstWords(path.join(dir, f)));
  check('one file per page, without replacing a file that is already there', files.join('|') === 'merge (page 6).pdf|merge (page 7) (2).pdf|merge (page 7).pdf|merge (page 8).pdf'
    && fs.readFileSync(path.join(dir, 'merge (page 7).pdf'), 'utf8') === 'keep me' && (await pageOf('merge (page 6).pdf')) === 'L' && (await pageOf('merge (page 7) (2).pdf')) === 'A' && (await pageOf('merge (page 8).pdf')) === 'R', files.join(' | '));
  check('no errors merging and splitting', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
  // The extracted file opens in Ink PDF with its annotations editable.
  const re = await launch(part);
  check('extracted pages reopen with editable annotations', JSON.stringify(await counts(re.win)) === JSON.stringify(Object.fromEntries([[0, srcCounts[0]], [1, srcCounts[1]], [2, 1]].filter(([, n]) => n))), JSON.stringify(await counts(re.win)));
  await re.app.close();
}
// ---------------------------------------------------------------- split view: the same PDF side by side
{
  const sFile = path.join(work, 'split.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), sFile);
  const s0 = await launch(sFile);
  const sw = s0.win;
  await sw.keyboard.press('p');
  let pb = await pageBox(sw, 1);
  await stroke(sw, [[pb.x + 120, pb.y + 320], [pb.x + 280, pb.y + 350]]);
  await sw.keyboard.press('Escape');
  await sw.keyboard.press('Escape');
  await sw.keyboard.press('Control+\\');
  // The right half waits for a pick (1.2.0): this PDF or another open one.
  await sw.locator('.split-pick-row', { hasText: 'This PDF' }).click();
  await sw.waitForSelector('.split-view .pdfViewer .page canvas', { timeout: 15000 });
  await sw.waitForTimeout(800);
  const right = () => sw.evaluate(() => {
    const sv = window.__app.splits.get(window.__app.tab);
    const l = sv?.ann.layers.get(0);
    const left = document.querySelector('.doc-scroll:not(.split-view)').getBoundingClientRect(), r = document.querySelector('.split-view')?.getBoundingClientRect();
    return { open: !!sv, pages: sv?.view.pageCount, page: sv?.view.page, onPage1: l ? l.canvas.getObjects().length : 0, leftW: Math.round(left.width), rightW: r ? Math.round(r.width) : 0, leftPage: window.__app.view.page };
  });
  const r1 = await right();
  check('Ctrl+\\ opens the same PDF on the right, with your annotations', r1.open && r1.pages === 5 && r1.onPage1 === 1 && Math.abs(r1.leftW - r1.rightW) < 20, JSON.stringify(r1));
  // Drawing on the left shows on the right too.
  await sw.keyboard.press('p');
  pb = await sw.locator('.doc-scroll:not(.split-view) .page[data-page-number="1"]').boundingBox();
  await stroke(sw, [[pb.x + 60, pb.y + 420], [pb.x + 200, pb.y + 460]]);
  await sw.keyboard.press('Escape');
  await sw.waitForTimeout(700);
  check('a change on the left shows on the right', (await right()).onPage1 === 2);
  // Each side scrolls on its own.
  await sw.evaluate(() => { window.__app.splits.get(window.__app.tab).view.page = 4; });
  await sw.waitForTimeout(500);
  const r3 = await right();
  await sw.screenshot({ path: path.join(out, '58-split-view.png') });
  check('each side has its own page', r3.page === 4 && r3.leftPage === 1, JSON.stringify(r3));
  // The right side can't be drawn on: its layers let the pointer through.
  const through = await sw.evaluate(() => getComputedStyle(document.querySelector('.split-view .ink-layer canvas.upper-canvas') ?? document.querySelector('.split-view .ink-layer')).pointerEvents);
  // A page change on the left reloads the right side.
  await sw.evaluate(() => window.__app.deletePage(5));
  await sw.waitForFunction(() => window.__app.view.pageCount === 4 && window.__app.splits.get(window.__app.tab)?.view.pageCount === 4, null, { timeout: 15000 });
  check('the right side is for reading only and follows page changes', through === 'none', through);
  await sw.keyboard.press('Control+\\');
  await sw.waitForTimeout(500);
  const r4 = await right();
  check('Ctrl+\\ closes it and the left side takes the whole width again', !r4.open && !(await sw.locator('.split-view').count()) && r4.leftW > r1.leftW * 1.8, JSON.stringify(r4));
  check('no errors with split view', s0.errors.length === 0, s0.errors.slice(0, 3).join(' | '));
  await sw.keyboard.press('Control+s');
  await savedToast(sw);
  await s0.app.close();
}

const canvasFile = path.join(work, 'canvas.pdf');
({ app, win, errors } = await launchBlank());
await win.locator('.start button:has-text("Create PDF")').click();
await win.locator('dialog .card-opt[data-id="canvas"]').click();
await win.locator('dialog .card-opt[data-id="grid"]').click();
await win.locator('dialog button:has-text("Create")').click();
await win.waitForFunction(() => document.getElementById('app').classList.contains('is-canvas') && window.__app.ann.layers.get(0), null, { timeout: 10000 });
await win.waitForTimeout(400);
const cvState = await win.evaluate(() => ({ annotating: window.__app.ann.annotating, rail: document.querySelector('.rail').dataset.state, pill: getComputedStyle(document.querySelector('.pill')).display }));
check('infinite canvas opens with the tools out and no page counter', cvState.annotating && cvState.rail !== 'hidden' && cvState.pill === 'none', JSON.stringify(cvState));
await win.keyboard.press('p');
await stroke(win, [[300, 300], [420, 360], [520, 330]]);
// Move far to the right and down, then draw again: the canvas has no edge.
await win.mouse.move(640, 500);
for (let i = 0; i < 6; i++) await win.mouse.wheel(0, 400);
for (let i = 0; i < 6; i++) { await win.keyboard.down('Shift'); await win.mouse.wheel(0, 400); await win.keyboard.up('Shift'); }
await win.waitForTimeout(200);
const panned = await win.evaluate(() => ({ x: window.__app.canvas.x, y: window.__app.canvas.y }));
await stroke(win, [[600, 500], [700, 560]]);
const zBefore = await win.evaluate(() => window.__app.canvas.z);
await win.keyboard.press('Control+=');
const zAfter = await win.evaluate(() => window.__app.canvas.z);
check('canvas pans and zooms', panned.x > 2000 && panned.y > 2000 && zAfter > zBefore, JSON.stringify({ panned, zBefore, zAfter }));
const bounds = await win.evaluate(() => window.__app.canvasBounds());
await win.screenshot({ path: path.join(out, '14-canvas.png') });
await stubSave(app, canvasFile);
await win.keyboard.press('Control+s');
await win.waitForFunction(() => !document.querySelector('.docstate').classList.contains('on'), null, { timeout: 15000 });
check('no errors on the canvas', errors.length === 0, errors.slice(0, 3).join(' | '));
await app.close();
{
  const d = await PDFDocument.load(fs.readFileSync(canvasFile));
  const sz = d.getPage(0).getSize();
  const raw = d.catalog.lookup(PDFName.of('InkPDFData'));
  const json = JSON.parse(new TextDecoder().decode(decodePDFRawStream(raw).decode()));
  const okSize = Math.abs(sz.width - (bounds.w + 48)) < 0.5 && Math.abs(sz.height - (bounds.h + 48)) < 0.5;
  check('canvas saves as one page that fits the drawing (+24 pt margin)', d.getPageCount() === 1 && okSize && json.canvas?.bg === 'grid' && (d.getPage(0).node.Annots()?.size() ?? 0) === 2, `page ${sz.width.toFixed(1)}x${sz.height.toFixed(1)} vs drawing ${bounds.w.toFixed(1)}x${bounds.h.toFixed(1)}`);
}
({ app, win, errors } = await launchBlank(canvasFile));
await win.waitForFunction(() => document.getElementById('app').classList.contains('is-canvas') && window.__app.ann.layers.get(0), null, { timeout: 10000 });
const cvBack = await win.evaluate(() => ({ n: window.__app.ann.snapshot().get(0)?.length, b: window.__app.canvasBounds(), bg: window.__app.canvas.bg }));
check('reopening the saved canvas restores it as an editable canvas', cvBack.n === 2 && cvBack.bg === "grid" && Math.abs(cvBack.b.x - bounds.x) < 0.5 && Math.abs(cvBack.b.w - bounds.w) < 0.5, JSON.stringify(cvBack));
await win.screenshot({ path: path.join(out, '15-canvas-reopened.png') });
await app.close();

// ---------------------------------------------------------------- laser pointer
{
  const laserFile = path.join(work, 'laser.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), laserFile);
  ({ app, win, errors } = await launch(laserFile));
  const b = await pageBox(win, 1);
  const topPx = () => win.evaluate(() => { const c = window.__app.ann.layers.get(0).canvas.upperCanvasEl; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
  await win.keyboard.press('k');
  await win.waitForTimeout(200);
  const st = await win.evaluate(() => ({ on: window.__app.ann.annotating, tool: window.__app.ann.toolName, rail: document.querySelector('.rail').dataset.state, cursor: window.__app.ann.layers.get(0).canvas.upperCanvasEl.style.cursor }));
  check('K picks the laser pointer without the side rail', st.on && st.tool === 'laser' && st.rail === 'hidden' && st.cursor.includes('data:image/svg'), JSON.stringify({ ...st, cursor: st.cursor.slice(0, 30) }));
  const before = Object.values(await counts(win)).reduce((a, c) => a + c, 0);
  await win.mouse.move(b.x + 150, b.y + 300);
  await win.mouse.down();
  for (let i = 1; i <= 10; i++) await win.mouse.move(b.x + 150 + i * 25, b.y + 300 + Math.sin(i) * 30, { steps: 3 });
  await win.waitForTimeout(60);
  const during = await topPx();
  await win.screenshot({ path: path.join(out, '42-laser-trail.png') });
  await win.mouse.up();
  await win.waitForTimeout(1400);
  const afterFade = await topPx();
  check('the laser draws a glowing trail while pressed', during > 500, `${during} px`);
  check('the trail fades away by itself', afterFade === 0, `${afterFade} px left`);
  const after = Object.values(await counts(win)).reduce((a, c) => a + c, 0);
  check('the laser adds nothing to the page and leaves the file unedited', after === before && !(await win.locator('.docstate.on').count()), `${before} → ${after}`);
  // Options: colour choice changes the dot.
  await win.keyboard.press('a');
  await win.keyboard.press('a');
  await win.waitForTimeout(200);
  await win.evaluate(() => window.__app.rail.showFull?.());
  await win.waitForTimeout(250);
  await win.locator('.rbtn[data-tool="laser"]').click();
  await win.waitForTimeout(150);
  if (!(await win.locator('.flyout').isVisible())) { await win.locator('.rbtn[data-tool="laser"]').click(); await win.waitForTimeout(250); }
  const sw = await win.locator('.flyout .swatch').count();
  await win.locator('.flyout .swatch').nth(1).click();
  await win.waitForTimeout(200);
  const cur2 = await win.evaluate(() => decodeURIComponent(window.__app.ann.layers.get(0).canvas.upperCanvasEl.style.cursor));
  check('laser options offer colours and the dot takes the colour', sw >= 4 && cur2.includes('#16c60c'), `${sw} swatches`);
  check('no errors with the laser', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
}

// ---------------------------------------------------------------- a save sticks to its tab and its edits
{
  const fa = path.join(work, 'tab-save-a.pdf'), fb = path.join(work, 'tab-save-b.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), fa);
  fs.copyFileSync(path.join(root, 'test-fixtures', 'mixed-pages.pdf'), fb);
  const bBytes = fs.readFileSync(fb);
  ({ app, win, errors } = await launch(fa));
  const box = n => win.locator(`.tab-pane:not([hidden]) .pdfViewer .page[data-page-number="${n}"]`).boundingBox();
  await win.evaluate(p => window.__app.openPath(p), fb);
  await win.waitForFunction(() => window.__app.tabs.length === 2 && window.__app.tab.doc?.name === 'tab-save-b.pdf', null, { timeout: 15000 });
  await win.keyboard.press('p');
  let b = await box(1);
  await stroke(win, [[b.x + 100, b.y + 100], [b.x + 200, b.y + 140]]);
  await win.evaluate(() => window.__app.selectTab(window.__app.tabs[0].id));
  await win.waitForTimeout(400);
  await win.keyboard.press('p');
  b = await box(1);
  await stroke(win, [[b.x + 100, b.y + 100], [b.x + 200, b.y + 140]]);
  // Make building the file slow, then switch to the other tab while the save of tab A runs.
  await win.evaluate(() => {
    const a = window.__app, orig = a.buildBytes.bind(a);
    a.buildBytes = async (...args) => { const r = await orig(...args); await new Promise(res => setTimeout(res, 900)); return r; };
  });
  await win.evaluate(() => { void window.__app.save(); });
  await win.waitForTimeout(150);
  await win.evaluate(() => window.__app.selectTab(window.__app.tabs[1].id));
  await win.waitForFunction(() => !window.__app.busy, null, { timeout: 15000 });
  await win.waitForTimeout(300);
  const st = await win.evaluate(() => window.__app.tabs.map(t => [t.doc.name, t.dirty]));
  const aText = fs.readFileSync(fa).toString('latin1');
  check('switching tabs during a save leaves the other file untouched', Buffer.compare(fs.readFileSync(fb), bBytes) === 0 && aText.includes('/InkPDFData'), JSON.stringify(st));
  check('the saved tab is clean, the other keeps its edits', st[0][1] === false && st[1][1] === true, JSON.stringify(st));
  // An edit made while a save runs is not in that file: the tab stays edited.
  await win.evaluate(() => window.__app.selectTab(window.__app.tabs[0].id));
  await win.waitForTimeout(400);
  await win.keyboard.press('p');
  b = await box(1);
  await stroke(win, [[b.x + 100, b.y + 300], [b.x + 200, b.y + 340]]);
  await win.evaluate(() => { void window.__app.save(); });
  await win.waitForTimeout(150);
  await stroke(win, [[b.x + 100, b.y + 400], [b.x + 200, b.y + 440]]);
  await win.waitForFunction(() => !window.__app.busy, null, { timeout: 15000 });
  check('a stroke drawn while saving keeps the tab edited', await win.evaluate(() => window.__app.dirty));
  check('no errors with saves across tabs', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
}

// ---------------------------------------------------------------- window buttons in full screen, and Exit
{
  const wf = path.join(work, 'window-buttons.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), wf);
  ({ app, win, errors } = await launch(wf));
  const shown = () => win.evaluate(() => getComputedStyle(document.querySelector('.fs-controls')).display !== 'none');
  const isFull = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen());
  const before = await shown();
  await win.keyboard.press('F11');
  await win.waitForFunction(() => document.getElementById('app').classList.contains('fullscreen'), null, { timeout: 5000 }).catch(() => {});
  const during = await shown();
  const labels = await win.evaluate(() => [...document.querySelectorAll('.fs-controls button')].map(b => b.getAttribute('aria-label')));
  check('full screen shows its own Minimize, Exit full screen and Close buttons', !before && during && labels.join('|') === 'Minimize|Exit full screen (Esc)|Close' && (await isFull()), labels.join('|'));
  await win.keyboard.press('Escape');
  await win.waitForFunction(() => !document.getElementById('app').classList.contains('fullscreen'), null, { timeout: 5000 }).catch(() => {});
  check('Esc leaves full screen and hides those buttons', !(await isFull()) && !(await shown()));
  await win.locator('.more, [aria-label="More options"]').first().click();
  const exitItem = await win.locator('.menu .item', { hasText: 'Exit' }).count();
  await win.keyboard.press('Escape');
  check('More menu has Exit', exitItem === 1);
  // Exit closes the app (no unsaved changes here).
  const closed = new Promise(res => app.process().once('exit', () => res(true)));
  await win.locator('.more, [aria-label="More options"]').first().click();
  await win.locator('.menu .item', { hasText: 'Exit' }).click();
  check('Exit closes the app', await Promise.race([closed, new Promise(res => setTimeout(() => res(false), 8000))]));
  check('no errors with window buttons', errors.length === 0, errors.slice(0, 3).join(' | '));
}

// ---------------------------------------------------------------- a newly opened PDF starts in default mode
{
  const d1 = path.join(work, 'defaults-1.pdf'), d2 = path.join(work, 'defaults-2.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), d1);
  fs.copyFileSync(path.join(root, 'test-fixtures', 'mixed-pages.pdf'), d2);
  ({ app, win, errors } = await launch(d1));
  // Use some modes and change some tool options.
  await win.evaluate(async () => {
    const a = window.__app;
    a.setPageColor('dark');
    a.toggleRuler(true);
    a.setAnnotating(false);
    a.focusLine.set(true);
    a.toggleInk();
  });
  await win.evaluate(() => { const ts = window.__app.debugToolSettings(); ts.pen.color = '#c4314b'; ts.pen.size = 6; ts.eraser.mode = 'stroke'; ts.pen.favs.push({ color: '#8a3ffc', size: 4 }); });
  const on = await win.evaluate(() => ({ dark: document.getElementById('app').classList.contains('pages-dark'), ruler: window.__app.ruler.visible, focus: window.__app.focusLine.on, hidden: window.__app.inkHidden }));
  await win.evaluate(p => window.__app.openPath(p), d2);
  await win.waitForFunction(() => window.__app.tab.doc?.name === 'defaults-2.pdf', null, { timeout: 15000 });
  await win.waitForTimeout(300);
  const off = await win.evaluate(() => { const ts = window.__app.debugToolSettings(); return { dark: document.getElementById('app').classList.contains('pages-dark'), ruler: window.__app.ruler.visible, focus: window.__app.focusLine.on, hidden: window.__app.inkHidden, annotating: window.__app.ann.annotating, pen: ts.pen.color, size: ts.pen.size, eraser: ts.eraser.mode, favs: ts.pen.favs.length }; });
  check('modes were on before', on.dark && on.ruler && on.focus && on.hidden, JSON.stringify(on));
  check('opening another PDF starts in default mode', !off.dark && !off.ruler && !off.focus && !off.hidden && !off.annotating && off.pen === '#1f1f1f' && off.size === 2 && off.eraser === 'partial', JSON.stringify(off));
  check('favourite pens are kept', off.favs === 4, JSON.stringify(off));
  await win.evaluate(() => window.__app.setPageColor('warm'));
  await win.waitForTimeout(400);
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  ({ app, win, errors } = await launch(d1));
  const relaunch = await win.evaluate(() => { const ts = window.__app.debugToolSettings(); const c = document.getElementById('app').classList; return { warm: c.contains('pages-warm'), dark: c.contains('pages-dark'), pen: ts.pen.color, favs: ts.pen.favs.length }; });
  check('after closing the app, a PDF opens in default mode too', !relaunch.warm && !relaunch.dark && relaunch.pen === '#1f1f1f', JSON.stringify(relaunch));
  check('no errors with default mode', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
}

// ---------------------------------------------------------------- save pages as pictures
{
  const pFile = path.join(work, 'pictures.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), pFile);
  const picDir = path.join(work, 'pictures');
  fs.mkdirSync(picDir, { recursive: true });
  ({ app, win, errors } = await launch(pFile));
  // A red stroke and a yellow highlighter over the text on page 1.
  const b = await pageBox(win, 1);
  await win.evaluate(() => { window.__inkSettings.pen.color = '#c4314b'; window.__inkSettings.highlighter.color = '#ffe14d'; });
  await win.keyboard.press('p');
  await stroke(win, [[b.x + 120, b.y + 420], [b.x + 300, b.y + 430], [b.x + 480, b.y + 420]]);
  // The highlighter goes right over the text line.
  const line = await win.locator('.page[data-page-number="1"] .textLayer span', { hasText: 'Selectable' }).first().boundingBox();
  await win.keyboard.press('h');
  const ly = line.y + line.height / 2;
  await stroke(win, [[line.x, ly], [line.x + line.width / 2, ly], [line.x + line.width, ly]]);
  await win.keyboard.press('Escape');
  await app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, picDir);
  const savePics = async (pages, dpiValue, withInk) => {
    await win.locator('.more, [aria-label="More options"]').first().click();
    await win.locator('.menu .item', { hasText: /^Pages/ }).click();
    await win.locator('.menu .item', { hasText: 'Save pages as pictures' }).click();
    await win.locator('dialog input[aria-label="Pages"]').fill(pages);
    await win.locator('dialog select[aria-label="Sharpness"]').selectOption(dpiValue);
    await win.locator('dialog input[aria-label="Include my annotations"]').setChecked(withInk);
    await win.locator('dialog .btn.primary', { hasText: 'Choose folder' }).click();
    await win.waitForFunction(() => /saved to/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 30000 });
  };
  await savePics('1-2', '150', true);
  const files = fs.readdirSync(picDir).sort();
  const look = f => app.evaluate(({ nativeImage }, p) => {
    const img = nativeImage.createFromPath(p);
    const { width, height } = img.getSize();
    const px = img.toBitmap();
    let red = 0, yellow = 0, dark = 0;
    for (let i = 0; i < px.length; i += 4) {
      const [bb, g, r] = [px[i], px[i + 1], px[i + 2]];
      if (r > 150 && g < 110 && bb < 120) red++;
      if (r > 230 && g > 210 && bb < 210 && r - bb > 45) yellow++;
      if (r < 80 && g < 80 && bb < 80) dark++;
    }
    return { width, height, red, yellow, dark };
  }, path.join(picDir, f));
  const p1 = await look('pictures (page 1).png');
  check('pages save as PNG files named after the page', files.join() === 'pictures (page 1).png,pictures (page 2).png', files.join());
  check('a page picture has the page size at 150 dpi, with the text and the ink', Math.abs(p1.width - Math.round(595.28 * 150 / 72)) <= 2 && p1.red > 300 && p1.dark > 300, JSON.stringify(p1));
  check('the highlighter shows as yellow with the text still dark under it', p1.yellow > 1000 && p1.dark > 300, JSON.stringify(p1));
  await savePics('1', '300', false);
  const files2 = fs.readdirSync(picDir).sort();
  const p1b = await look('pictures (page 1) (2).png');
  check('without annotations at 300 dpi: twice as big, no ink, and the earlier file is kept', files2.length === 3 && Math.abs(p1b.width - Math.round(595.28 * 300 / 72)) <= 2 && p1b.red === 0 && p1b.yellow === 0, JSON.stringify({ files2, p1b }));
  check('saving pictures leaves the document as it was', (await counts(win))[0] === 2, JSON.stringify(await counts(win)));
  check('no errors saving pictures', errors.length === 0, errors.slice(0, 3).join(' | '));
  await win.keyboard.press('Control+s');
  await savedToast(win);
  await app.close();
}

// ---------------------------------------------------------------- page numbers
{
  const nFile = path.join(work, 'numbers.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), nFile);
  ({ app, win, errors } = await launch(nFile));
  // Page 3 is turned sideways first: its number must still read upright at the bottom.
  await win.evaluate(() => window.__app.rotatePage(3, 1));
  await win.waitForTimeout(1200);
  const texts = () => win.evaluate(async () => {
    const d = window.__app.view.doc, out = [];
    for (let n = 1; n <= d.numPages; n++) {
      const p = await d.getPage(n);
      const vp = p.getViewport({ scale: 1 });
      const tc = await p.getTextContent();
      const it = tc.items.find(i => /^Page \d+ of \d+$/.test(i.str));
      if (!it) { out.push(null); continue; }
      const [a, b, c, dd, e, f] = vp.transform, [, , , , tx, ty] = it.transform;
      // Where the text starts on the page as shown, and which way it runs.
      out.push({ str: it.str, x: Math.round(a * tx + c * ty + e), y: Math.round(b * tx + dd * ty + f), w: Math.round(vp.width), h: Math.round(vp.height) });
    }
    return out;
  });
  await win.locator('.more, [aria-label="More options"]').first().click();
  await win.locator('.menu .item', { hasText: /^Pages/ }).click();
  await win.locator('.menu .item', { hasText: 'Add page numbers' }).click();
  await win.locator('dialog select[aria-label="Style"]').selectOption('page-n-of');
  await win.locator('dialog input[aria-label="First page with a number"]').fill('2');
  await win.locator('dialog input[aria-label="First page with a number"]').dispatchEvent('input');
  const prev = await win.locator('dialog .msg.muted').textContent();
  await win.screenshot({ path: path.join(out, '63-page-numbers.png') });
  await win.locator('dialog .btn.primary', { hasText: 'Add numbers' }).click();
  await win.waitForFunction(() => /Page numbers added/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 15000 });
  await win.waitForTimeout(500);
  const t1 = await texts();
  check('the dialog shows what the first numbered page will say', (prev ?? '').includes('Page 2 shows “Page 1 of 4”') && (prev ?? '').includes('page 1 gets no number'), prev ?? '');
  check('page numbers start on the chosen page and count to the end', t1[0] === null && t1.slice(1).map(t => t?.str).join() === 'Page 1 of 4,Page 2 of 4,Page 3 of 4,Page 4 of 4', JSON.stringify(t1.map(t => t?.str ?? null)));
  const p3 = t1[2];
  check('a turned page gets its number upright at the bottom centre', !!p3 && p3.w > p3.h && p3.y > p3.h * 0.9 && Math.abs(p3.x - p3.w / 2) < 60, JSON.stringify(p3));
  const p2 = t1[1];
  check('an upright page gets its number at the bottom centre', !!p2 && p2.y > p2.h * 0.9 && Math.abs(p2.x - p2.w / 2) < 60, JSON.stringify(p2));
  // Undo takes them away again.
  await win.locator('#toast button', { hasText: 'Undo' }).click();
  await win.waitForTimeout(1200);
  const t2 = await texts();
  check('Undo removes the page numbers', t2.every(t => t === null), JSON.stringify(t2.map(t => t?.str ?? null)));
  check('no errors adding page numbers', errors.length === 0, errors.slice(0, 3).join(' | '));
  await win.keyboard.press('Control+s');
  await savedToast(win);
  await app.close();
}

// ---------------------------------------------------------------- measure lengths and areas
{
  const mFile = path.join(work, 'measure.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), mFile);
  ({ app, win, errors } = await launch(mFile));
  const labels = () => win.evaluate(() => (window.__app.ann.snapshot().get(0) ?? []).map(s => JSON.parse(s)).filter(o => o.kind === 'measure').map(o => o.measure.label));
  const num = l => Number(String(l).replace(/,/g, '').split(' ')[0]);
  await win.keyboard.press('m');
  await win.waitForTimeout(200);
  check('M picks the Measure tool', await win.evaluate(() => window.__app.ann.toolName === 'measure'));
  const z = await win.evaluate(() => window.__app.ann.layers.get(0).zoom);
  const b = await pageBox(win, 1);
  const inch = 72 * z;
  // 1 inch on the paper, with no scale set: 25.4 mm.
  await stroke(win, [[b.x + 100, b.y + 420], [b.x + 100 + inch / 2, b.y + 420], [b.x + 100 + inch, b.y + 420]]);
  let l = await labels();
  check('a distance on the paper reads in mm (1 inch = 25.4 mm)', l.length === 1 && Math.abs(num(l[0]) - 25.4) < 0.4 && l[0].endsWith(' mm'), l.join());
  // Type a scale: 1 : 500, in metres. 2 inches → 25.4 m.
  await win.locator('.rbtn[data-tool="measure"]').click();
  await win.waitForTimeout(200);
  if (!(await win.locator('.flyout').isVisible())) { await win.locator('.rbtn[data-tool="measure"]').click(); await win.waitForTimeout(200); }
  await win.screenshot({ path: path.join(out, '61-measure-options.png') });
  await win.locator('.flyout .chip', { hasText: 'Type it' }).click();
  await win.locator('dialog input[type="number"]').fill('500');
  await win.locator('dialog select').selectOption('m');
  await win.locator('dialog .btn.primary', { hasText: 'Set scale' }).click();
  await win.waitForTimeout(300);
  await stroke(win, [[b.x + 100, b.y + 480], [b.x + 100 + inch, b.y + 480], [b.x + 100 + 2 * inch, b.y + 480]]);
  l = await labels();
  check('with a typed scale of 1 : 500, 2 inches read 25.4 m', l.length === 2 && Math.abs(num(l[1]) - 25.4) < 0.4 && l[1].endsWith(' m'), l.join());
  // Set the scale from a line: 1 inch is 10 m. Then 3 inches read 30 m.
  await win.locator('.rbtn[data-tool="measure"]').click();
  await win.waitForTimeout(200);
  if (!(await win.locator('.flyout').isVisible())) { await win.locator('.rbtn[data-tool="measure"]').click(); await win.waitForTimeout(200); }
  await win.locator('.flyout .chip', { hasText: 'From a line' }).click();
  await win.waitForTimeout(200);
  await stroke(win, [[b.x + 100, b.y + 540], [b.x + 100 + inch / 2, b.y + 540], [b.x + 100 + inch, b.y + 540]]);
  await win.locator('dialog input[type="number"]').waitFor({ timeout: 3000 });
  const lineMsg = await win.locator('dialog .msg').first().textContent();
  await win.locator('dialog input[type="number"]').fill('10');
  await win.locator('dialog select').selectOption('m');
  await win.locator('dialog .btn.primary', { hasText: 'Set scale' }).click();
  await win.waitForTimeout(300);
  l = await labels();
  check('the line for the scale is not kept as a measurement', l.length === 2 && /25\.\d+ mm on the paper/.test(lineMsg ?? ''), `${l.join()} | ${lineMsg}`);
  await stroke(win, [[b.x + 100, b.y + 600], [b.x + 100 + 1.5 * inch, b.y + 600], [b.x + 100 + 3 * inch, b.y + 600]]);
  l = await labels();
  check('after setting the scale from a 10 m line, 3 inches read 30 m', l.length === 3 && Math.abs(num(l[2]) - 30) < 0.3, l.join());
  // Area: a 1-inch square is 10 m × 10 m = 100 m².
  await win.locator('.rbtn[data-tool="measure"]').click();
  await win.waitForTimeout(200);
  if (!(await win.locator('.flyout').isVisible())) { await win.locator('.rbtn[data-tool="measure"]').click(); await win.waitForTimeout(200); }
  await win.locator('.flyout .chip', { hasText: 'Area' }).click();
  // Close the options (a click on the page would already be a corner).
  await win.locator('.rbtn[data-tool="measure"]').click();
  await win.waitForTimeout(200);
  const sq = [[b.x + 400, b.y + 400], [b.x + 400 + inch, b.y + 400], [b.x + 400 + inch, b.y + 400 + inch], [b.x + 400, b.y + 400 + inch], [b.x + 400, b.y + 400]];
  for (const [x, y] of sq) { await win.mouse.click(x, y); await win.waitForTimeout(420); }
  l = await labels();
  await win.screenshot({ path: path.join(out, '62-measure.png') });
  check('clicking the corners of a 1-inch square, then the first one, measures 100 m²', l.length === 4 && Math.abs(num(l[3]) - 100) < 2 && l[3].endsWith(' m²'), l.join());
  // Double-click closes an area too.
  const tri = [[b.x + 600, b.y + 400], [b.x + 600 + inch, b.y + 400], [b.x + 600, b.y + 400 + inch]];
  for (const [x, y] of tri.slice(0, 2)) { await win.mouse.click(x, y); await win.waitForTimeout(420); }
  await win.mouse.dblclick(tri[2][0], tri[2][1]);
  await win.waitForTimeout(300);
  l = await labels();
  check('a double-click closes an area (half a square: 50 m²)', l.length === 5 && Math.abs(num(l[4]) - 50) < 1.5, l.join());
  // Saved: other readers see a stamp with the value as its text; reopening keeps them editable.
  await win.keyboard.press('Control+s');
  await savedToast(win);
  check('no errors measuring', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
  {
    const d = await PDFDocument.load(fs.readFileSync(mFile));
    const annots = d.getPage(0).node.Annots();
    const ms = [];
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const a = annots.lookup(i);
      if (a.get(PDFName.of('Name'))?.toString() === '/Measurement') ms.push(`${a.lookup(PDFName.of('Contents')).decodeText()}|${a.has(PDFName.of('AP'))}`);
    }
    check('measurements save with their value for other readers', ms.length === 5 && ms.every(m => m.endsWith('|true')) && ms.some(m => m.startsWith('100') && m.includes('m²')), ms.join(', '));
  }
  ({ app, win, errors } = await launch(mFile));
  await win.waitForTimeout(400);
  l = await labels();
  await win.keyboard.press('m');
  await win.locator('.rbtn[data-tool="measure"]').click();
  await win.waitForTimeout(200);
  if (!(await win.locator('.flyout').isVisible())) { await win.locator('.rbtn[data-tool="measure"]').click(); await win.waitForTimeout(200); }
  const scaleText = await win.locator('.flyout .scale-now').textContent();
  check('reopening keeps the measurements and the file\'s scale', l.length === 5 && /1 : 39[34]\.\d/.test(scaleText ?? '') && (scaleText ?? '').includes('m'), `${l.length} | ${scaleText}`);
  await win.locator('.flyout .chip', { hasText: 'Distance' }).click();
  await app.close();
}

// ---------------------------------------------------------------- copy an area as a picture
{
  const snipFile = path.join(work, 'snip.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), snipFile);
  ({ app, win, errors } = await launch(snipFile));
  const savedText = await app.evaluate(async ({ clipboard }) => clipboard.readText().catch(() => ''));
  await app.evaluate(({ clipboard }) => { clipboard.clear(); });
  const b = await pageBox(win, 1);
  // A red pen stroke over the text line, so the picture should hold text and ink.
  await win.keyboard.press('p');
  await win.locator('.quick .qt[data-tool="pen"]').click();
  await win.waitForTimeout(250);
  await win.locator('.flyout .swatch').nth(2).click(); // red
  await win.locator('.quick .qt[data-tool="pen"]').click();
  await win.waitForTimeout(150);
  await stroke(win, [[b.x + 110, b.y + 215], [b.x + 300, b.y + 215], [b.x + 480, b.y + 215]]);
  const before = Object.values(await counts(win)).reduce((a, c) => a + c, 0);
  await win.keyboard.press('Escape');
  await win.keyboard.press('c');
  await win.waitForTimeout(150);
  check('C picks Copy area as picture', await win.evaluate(() => window.__app.ann.toolName === 'snip'));
  const zoom = await win.evaluate(() => window.__app.ann.layers.get(0).zoom);
  const [x0, y0, x1, y1] = [b.x + 90, b.y + 160, b.x + 560, b.y + 240];
  await stroke(win, [[x0, y0], [(x0 + x1) / 2, (y0 + y1) / 2], [x1, y1]]);
  await win.waitForTimeout(800);
  const toastText = await win.locator('#toast').textContent();
  const pic = await app.evaluate(async ({ clipboard, nativeImage }) => {
    const items = await clipboard.read();
    const it = items.find(i => i.types.includes('image/png'));
    if (!it) return null;
    const buf = Buffer.from(await (await it.getType('image/png')).arrayBuffer());
    const img = nativeImage.createFromBuffer(buf);
    const { width, height } = img.getSize();
    const px = img.toBitmap(); // BGRA
    let dark = 0, red = 0;
    for (let i = 0; i < px.length; i += 4) {
      const [bb, g, r] = [px[i], px[i + 1], px[i + 2]];
      if (r < 80 && g < 80 && bb < 80) dark++;
      if (r > 150 && g < 110 && bb < 120) red++;
    }
    return { width, height, dark, red };
  });
  const expW = ((x1 - x0) / zoom) * (220 / 72);
  check('dragging a box copies a sharp picture of it', !!pic && Math.abs(pic.width - expW) < expW * 0.03 && pic.width > (x1 - x0) * 1.5, JSON.stringify({ ...pic, expW: Math.round(expW) }));
  check('the picture holds the page text and the ink', !!pic && pic.dark > 200 && pic.red > 200, JSON.stringify(pic));
  check('a toast says it was copied', (toastText ?? '').includes('Copied'), toastText ?? '');
  // Without annotations
  await win.locator('.rbtn[data-tool="snip"]').click();
  await win.waitForTimeout(200);
  if (!(await win.locator('.flyout').isVisible())) { await win.locator('.rbtn[data-tool="snip"]').click(); await win.waitForTimeout(200); }
  await win.locator('.flyout .switch-row', { hasText: 'Include my annotations' }).locator('input').uncheck({ force: true });
  await win.mouse.click(b.x + 700, b.y + 700);
  await win.waitForTimeout(200);
  await stroke(win, [[x0, y0], [(x0 + x1) / 2, (y0 + y1) / 2], [x1, y1]]);
  await win.waitForTimeout(800);
  const pic2 = await app.evaluate(async ({ clipboard, nativeImage }) => {
    const it = (await clipboard.read()).find(i => i.types.includes('image/png'));
    const px = nativeImage.createFromBuffer(Buffer.from(await (await it.getType('image/png')).arrayBuffer())).toBitmap();
    let red = 0, dark = 0;
    for (let i = 0; i < px.length; i += 4) { if (px[i + 2] > 150 && px[i + 1] < 110 && px[i] < 120) red++; if (px[i] < 80 && px[i + 1] < 80 && px[i + 2] < 80) dark++; }
    return { red, dark };
  });
  check('switching off "Include my annotations" copies the page alone', pic2.red === 0 && pic2.dark > 200, JSON.stringify(pic2));
  const after = Object.values(await counts(win)).reduce((a, c) => a + c, 0);
  check('copying an area changes nothing on the page', after === before, `${before} → ${after}`);
  // The copied picture pastes back in as an image.
  await win.keyboard.press('Escape');
  await win.keyboard.press('Escape');
  await win.keyboard.press('Control+v');
  await win.waitForTimeout(800);
  const k = await kinds(win, (await win.evaluate(() => window.__app.view.page)) - 1);
  check('the copied picture pastes back as an image', k.includes('image'), k.join(','));
  await win.keyboard.press('Control+s');
  await win.waitForTimeout(1200);
  check('no errors copying areas', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.evaluate(async ({ clipboard }, t) => { if (t) await clipboard.writeText(t); else clipboard.clear(); }, savedText);
  // Put the option back for later sessions.
  await win.evaluate(() => { const s = JSON.parse(localStorage.getItem('ink.toolSettings') ?? '{}'); if (s.snip) s.snip.annotations = true; localStorage.setItem('ink.toolSettings', JSON.stringify(s)); });
  await app.close();
}

// ---------------------------------------------------------------- a file that fails to open stays out of Recent
{
  const broken = path.join(work, 'not-really.pdf');
  fs.writeFileSync(broken, 'This is a text file with a .pdf name.');
  ({ app, win, errors } = await launchBlank(broken));
  await win.locator('dialog', { hasText: 'Can’t open this file' }).waitFor({ timeout: 10000 });
  await win.locator('dialog button:has-text("OK")').click();
  const recent = await win.evaluate(() => window.ink.recent());
  await app.close();
  const names = recent.map(r => r.name);
  check('a file that fails to open is not added to Recent', !names.includes('not-really.pdf') && names.length > 0, names.join(', '));
}

// ---------------------------------------------------------------- hold to make shapes
{
  const shapesFile = path.join(work, 'held-shapes.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), shapesFile);
  ({ app, win, errors } = await launch(shapesFile));
  // Draws through the points, then keeps the mouse still before letting go.
  async function held(pts, ms = 800) {
    await win.mouse.move(pts[0][0], pts[0][1]);
    await win.mouse.down();
    for (const [x, y] of pts.slice(1)) await win.mouse.move(x, y, { steps: 6 });
    await win.waitForTimeout(ms);
    await win.mouse.up();
    await win.waitForTimeout(120);
  }
  const lastObj = () => win.evaluate(() => { const l = window.__app.ann.snapshot().get(0) ?? []; return l.length ? JSON.parse(l[l.length - 1]) : null; });
  const wob = (x, y, i) => [x + ((i * 7) % 5) - 2, y + ((i * 11) % 5) - 2];
  const outline = (vs, n = 6) => { const o = []; const list = [...vs, vs[0]]; for (let i = 0; i < list.length - 1; i++) for (let j = 0; j < n; j++) o.push(wob(list[i][0] + (list[i + 1][0] - list[i][0]) * j / n, list[i][1] + (list[i + 1][1] - list[i][1]) * j / n, i * n + j)); o.push(list[list.length - 1]); return o; };
  b = await pageBox(win, 1);
  await win.keyboard.press('p');
  await held(outline([[b.x + 80, b.y + 120], [b.x + 260, b.y + 120], [b.x + 260, b.y + 220], [b.x + 80, b.y + 220]]));
  const hr = await lastObj();
  const penColor0 = await win.evaluate(() => window.__app.debugToolSettings().pen.color);
  check('held rough rectangle becomes a clean rectangle in the pen colour', hr?.kind === 'shape' && hr.type === 'Rect' && hr.stroke === penColor0 && Math.abs(hr.width - 180 / (b.width / 612)) < 20, `${hr?.kind}/${hr?.type} ${hr?.stroke} w=${hr?.width?.toFixed(1)}`);
  const circle = Array.from({ length: 33 }, (_, i) => { const a = (i / 32) * 2 * Math.PI * 1.03; return wob(b.x + 420 + 70 * Math.cos(a), b.y + 170 + 60 * Math.sin(a), i); });
  await held(circle);
  const he = await lastObj();
  check('held rough circle becomes an ellipse', he?.kind === 'shape' && he.type === 'Ellipse', `${he?.kind}/${he?.type}`);
  await held(outline([[b.x + 170, b.y + 300], [b.x + 260, b.y + 440], [b.x + 80, b.y + 440]]));
  const ht = await lastObj();
  const tri = ht?.type === 'Path' && ht.path.filter(c => c[0] === 'L').length === 2 && ht.path.some(c => c[0] === 'Z' || c[0] === 'z');
  check('held rough triangle becomes a three-corner polygon', ht?.kind === 'shape' && tri, `${ht?.kind}/${ht?.type} ${JSON.stringify(ht?.path?.map(c => c[0]))}`);
  await held([[b.x + 330, b.y + 300], ...Array.from({ length: 12 }, (_, i) => wob(b.x + 330 + i * 18, b.y + 300 + i * 9, i))]);
  const hl = await lastObj();
  check('held wobbly stroke becomes a straight line', hl?.kind === 'shape' && hl.type === 'Path' && hl.path.length === 2, `${hl?.kind}/${hl?.type} cmds=${hl?.path?.length}`);
  const beforeQuick = (await counts(win))[0];
  await stroke(win, outline([[b.x + 80, b.y + 500], [b.x + 260, b.y + 500], [b.x + 260, b.y + 600], [b.x + 80, b.y + 600]]));
  const hq = await lastObj();
  check('a stroke without the hold stays handwriting', hq?.kind === 'ink' && (await counts(win))[0] === beforeQuick + 1, `${hq?.kind}`);
  await win.keyboard.press('Control+z');
  // Highlighter: hold straightens the stroke.
  await win.keyboard.press('h');
  await held(Array.from({ length: 14 }, (_, i) => wob(b.x + 330 + i * 15, b.y + 520 + (i % 3) * 3, i)));
  const hh = await lastObj();
  const flat = hh?.ink?.pts ? (() => { const p = hh.ink.pts; let worst = 0; const [x0, y0] = [p[0], p[1]], [x1, y1] = [p[p.length - 3], p[p.length - 2]]; for (let i = 0; i < p.length; i += 3) worst = Math.max(worst, Math.abs((x1 - x0) * (y0 - p[i + 1]) - (x0 - p[i]) * (y1 - y0)) / Math.hypot(x1 - x0, y1 - y0)); return worst; })() : 99;
  check('held highlighter stroke is straightened', hh?.kind === 'highlight' && flat < 0.05, `${hh?.kind}, off line by ${flat.toFixed(3)} pt`);
  // The switch in the pen options turns it off.
  await win.keyboard.press('p');
  await win.locator('.quick .qt[data-tool="pen"]').click();
  await win.waitForTimeout(250);
  const sw = win.locator('.flyout .switch-row', { hasText: 'Hold to make shapes' });
  const swShown = await sw.isVisible();
  if (swShown) await sw.locator('input').uncheck({ force: true });
  await win.locator('.quick .qt[data-tool="pen"]').click();
  await win.waitForTimeout(250);
  await held(outline([[b.x + 80, b.y + 640], [b.x + 260, b.y + 640], [b.x + 260, b.y + 720], [b.x + 80, b.y + 720]]));
  const hoff = await lastObj();
  check('hold to make shapes can be switched off', swShown && hoff?.kind === 'ink', `switch shown=${swShown}, made ${hoff?.kind}`);
  if (swShown) {
    await win.locator('.quick .qt[data-tool="pen"]').click();
    await win.waitForTimeout(250);
    await win.locator('.flyout .switch-row', { hasText: 'Hold to make shapes' }).locator('input').check({ force: true });
    await win.locator('.quick .qt[data-tool="pen"]').click();
  }
  await win.screenshot({ path: path.join(out, '40-held-shapes.png') });
  const heldTotal = (await counts(win))[0];
  await win.keyboard.press('Control+s');
  await win.waitForTimeout(1500);
  check('no errors with held shapes', errors.length === 0, errors.slice(0, 3).join(' | '));
  await app.close();
  {
    const d = await PDFDocument.load(fs.readFileSync(shapesFile));
    const annots = d.getPage(0).node.Annots();
    const subs = [];
    for (let i = 0; i < (annots?.size() ?? 0); i++) subs.push(annots.lookup(i).get(PDFName.of('Subtype')).toString().slice(1));
    check('held shapes save as Square, Circle, Polygon and Line annotations', ['Square', 'Circle', 'Polygon', 'Line'].every(x => subs.includes(x)) && subs.length === heldTotal, subs.join(','));
  }
  ({ app, win, errors } = await launch(shapesFile));
  await win.waitForTimeout(600);
  const heldBack = await win.evaluate(() => (window.__app.ann.snapshot().get(0) ?? []).map(s => JSON.parse(s)).filter(o => o.kind === 'shape').map(o => o.type).sort().join(','));
  check('held shapes reopen as editable shapes', heldBack === 'Ellipse,Path,Path,Rect', heldBack);
  await win.screenshot({ path: path.join(out, '41-held-shapes-reopened.png') });
  await app.close();
}

// ---------------------------------------------------------------- scribble to erase
{
  const sFile = path.join(work, 'scribble.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), sFile);
  ({ app, win, errors } = await launch(sFile));
  b = await pageBox(win, 1);
  await win.keyboard.press('p');
  const n = async () => (await counts(win))[0] ?? 0;
  const objs = () => win.evaluate(() => (window.__app.ann.snapshot().get(0) ?? []).map(s => JSON.parse(s)));
  // Handwriting "mmm": humps that move on across the page.
  const mmm = [];
  for (let i = 0; i <= 36; i++) { const t = i / 36; mmm.push([b.x + 80 + t * 150, b.y + 150 - Math.abs(Math.sin(t * Math.PI * 3)) * 22]); }
  await stroke(win, mmm);
  // A long line.
  await stroke(win, Array.from({ length: 16 }, (_, i) => [b.x + 80 + i * 20, b.y + 250 + (i % 2)]));
  // A word to scrub out: loops along one line.
  const word = [];
  for (let i = 0; i <= 30; i++) { const t = i / 30; word.push([b.x + 100 + t * 110 + 8 * Math.cos(t * 10 * Math.PI), b.y + 400 + 9 * Math.sin(t * 10 * Math.PI)]); }
  await stroke(win, word);
  const written = await n();
  check('normal writing and a long line stay as ink', written === 3 && (await objs()).every(o => o.kind === 'ink'), `${written} objects`);
  // Scrub back and forth over the word, slowly moving down.
  const scrub = [];
  for (let i = 0; i < 8; i++) scrub.push([b.x + (i % 2 ? 235 : 85), b.y + 386 + i * 4]);
  await stroke(win, scrub);
  const afterScrub = await objs();
  check('scribbling over a word erases it, and the scribble is not kept', afterScrub.length === 2 && afterScrub.every(o => o.kind === 'ink'), `${afterScrub.length} left`);
  await win.keyboard.press('Control+z');
  await win.waitForTimeout(300);
  check('Undo brings the scribbled-out word back', (await n()) === 3, `${await n()}`);
  // Shading over the long line: hatching that moves on along the line is kept, and the line stays.
  const hatch = [];
  for (let i = 0; i < 16; i++) hatch.push([b.x + 90 + i * 14, b.y + (i % 2 ? 265 : 235)]);
  await stroke(win, hatch);
  check('shading over ink is kept and erases nothing', (await n()) === 4, `${await n()}`);
  // A zig-zag over empty paper stays as ink.
  const zig = [];
  for (let i = 0; i < 8; i++) zig.push([b.x + (i % 2 ? 260 : 100), b.y + 560 + i * 4]);
  await stroke(win, zig);
  check('a scribble over empty paper stays as ink', (await n()) === 5, `${await n()}`);
  // The switch in the pen options turns it off.
  await win.locator('.quick .qt[data-tool="pen"]').click();
  await win.waitForTimeout(250);
  const sw = win.locator('.flyout .switch-row', { hasText: 'Scribble to erase' });
  const swShown = await sw.isVisible();
  if (swShown) await sw.locator('input').uncheck({ force: true });
  await win.locator('.quick .qt[data-tool="pen"]').click();
  await win.waitForTimeout(250);
  await stroke(win, scrub);
  check('scribble to erase can be switched off', swShown && (await n()) === 6, `switch shown=${swShown}, ${await n()} objects`);
  if (swShown) {
    await win.locator('.quick .qt[data-tool="pen"]').click();
    await win.waitForTimeout(250);
    await win.locator('.flyout .switch-row', { hasText: 'Scribble to erase' }).locator('input').check({ force: true });
    await win.locator('.quick .qt[data-tool="pen"]').click();
  }
  await win.screenshot({ path: path.join(out, '42-scribble.png') });
  check('no errors with scribble to erase', errors.length === 0, errors.slice(0, 3).join(' | '));
  await win.keyboard.press('Control+s');
  await win.waitForTimeout(1200);
  await app.close();
}

// ---------------------------------------------------------------- other readers: Microsoft Edge
// Screenshots only (no checks): skipped where Edge is not installed, e.g. on Linux.
const browser = await chromium.launch({ channel: 'msedge', headless: false, args: ['--window-position=-2400,0'] }).catch(() => null);
if (browser) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  await page.goto('file:///' + five.replace(/\\/g, '/'));
  await page.waitForTimeout(3500);
  await page.screenshot({ path: path.join(out, '10-saved-file-in-edge.png') });
  await page.goto('file:///' + mixed.replace(/\\/g, '/'));
  await page.waitForTimeout(3000);
  await page.screenshot({ path: path.join(out, '11-mixed-in-edge.png') });
  await page.goto('file:///' + canvasFile.replace(/\\/g, '/'));
  await page.waitForTimeout(3000);
  await page.screenshot({ path: path.join(out, '16-canvas-in-edge.png') });
  await browser.close();
} else console.log('SKIP  Edge screenshots (Microsoft Edge not found)');

// ---------------------------------------------------------------- open where you left off
{
  const rFile = path.join(work, 'resume.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), rFile);
  let r0 = await launch(rFile);
  check('a file opened for the first time starts at page 1', (await r0.win.evaluate(() => window.__app.view.page)) === 1);
  await r0.win.evaluate(() => { window.__app.view.page = 4; });
  await r0.win.waitForTimeout(900);
  await r0.app.close();
  r0 = await launch(rFile);
  await r0.win.waitForTimeout(300);
  const st = await r0.win.evaluate(() => ({ page: window.__app.view.page, box: document.querySelector('.page-in').value, toast: document.getElementById('toast')?.textContent ?? '' }));
  check('opening it again goes to the page you left, and says so', st.page === 4 && st.box === '4' && /page 4, where you left off/.test(st.toast), JSON.stringify(st));
  await r0.win.locator('#toast button', { hasText: 'Go to page 1' }).click();
  await r0.win.waitForTimeout(900);
  const p1 = await r0.win.evaluate(() => window.__app.view.page);
  await r0.app.close();
  r0 = await launch(rFile);
  const again = await r0.win.evaluate(() => window.__app.view.page);
  check('Go to page 1 goes back to the start, and the file then opens at the start', p1 === 1 && again === 1, `${p1}, ${again}`);
  check('no errors when reopening where you left off', r0.errors.length === 0, r0.errors.slice(0, 3).join(' | '));
  await r0.app.close();
}

fs.writeFileSync(path.join(out, 'e2e-results.json'), JSON.stringify(results, null, 1));
fs.copyFileSync(five, path.join(out, 'saved-five-pages.pdf'));
fs.copyFileSync(mixed, path.join(out, 'saved-mixed-pages.pdf'));
fs.copyFileSync(canvasFile, path.join(out, 'saved-canvas.pdf'));
fs.copyFileSync(pagesFile, path.join(out, 'saved-inserted-pages.pdf'));
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
await removeWork(work);
process.exit(failed ? 1 : 0);
