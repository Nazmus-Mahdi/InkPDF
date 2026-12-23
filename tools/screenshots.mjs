// Makes the pictures in the README (docs/images/*.png) from the real app.
// Usage: npm run build && xvfb-run -a node tools/screenshots.mjs [name ...]
// Every picture is the app itself, driven with real mouse and keyboard input, on sample PDFs
// made here. On Linux the UI font is swapped for Inter, which looks close to Windows' Segoe UI.
import { _electron as electron } from 'playwright-core';
import { PDFDocument, PDFName, StandardFonts, rgb } from '@cantoo/pdf-lib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// The windows stay off the screen and never take the focus. INK_PDF_SHOW=1 shows them.
process.env.INK_PDF_OFFSCREEN ??= '1';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'docs', 'images');
fs.mkdirSync(outDir, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'inkpdf-shots-'));
const userData = path.join(work, 'userdata');
const only = process.argv.slice(2);
const want = name => !only.length || only.includes(name);
const W = 1280, H = 800;

async function launch(file) {
  const app = current = { app: null }, real = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [path.join(root, 'dist', 'main.js'), file],
    env: { ...process.env, INK_PDF_USER_DATA: userData, INK_PDF_FAKE_MIC: '1' },
  });
  current.app = real;
  const win = await real.firstWindow();
  await real.evaluate(({ BrowserWindow }, [w, h]) => {
    const b = BrowserWindow.getAllWindows()[0];
    if (b.isMaximized()) b.unmaximize();
    b.setContentSize(w, h);
  }, [W, H]);
  await win.setViewportSize({ width: W, height: H });
  await win.waitForFunction(() => window.__app?.doc && document.querySelectorAll('.pdfViewer .page canvas').length > 0, null, { timeout: 45000 });
  await win.addStyleTag({ content: ':root { --font: "Inter", sans-serif !important; --font-display: "Inter Display", "Inter", sans-serif !important; }' });
  await win.waitForTimeout(800);
  return { app: real, win };
}
const quit = r => r.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
const toastOff = w => w.evaluate(() => document.getElementById('toast')?.classList.remove('show'));
/** Window rectangle of the first place a phrase appears in the page text. */
const textRect = (w, phrase, nth = 0) => w.evaluate(([phrase, nth]) => {
  let seen = 0;
  for (const span of document.querySelectorAll('.textLayer span')) {
    const t = span.firstChild;
    if (!t || t.nodeType !== 3) continue;
    const i = t.data.indexOf(phrase);
    if (i < 0) continue;
    if (seen++ < nth) continue;
    const r = document.createRange();
    r.setStart(t, i);
    r.setEnd(t, i + phrase.length);
    const b = r.getBoundingClientRect();
    return { x: b.left, y: b.top, w: b.width, h: b.height };
  }
  return null;
}, [phrase, nth]);
async function selectText(w, phrase) {
  const r = await textRect(w, phrase);
  await w.mouse.move(r.x - 1, r.y + r.h / 2);
  await w.mouse.down();
  await w.mouse.move(r.x + r.w + 1, r.y + r.h / 2, { steps: 10 });
  await w.mouse.up();
  await w.waitForTimeout(250);
  return r;
}
const pageBox = (w, n) => w.locator(`.pdfViewer .page[data-page-number="${n}"]`).boundingBox();

/** Saves the window, or a part of it, through Electron itself (Playwright's clip can close popups). */
let current = null;
async function shot(w, name, clip) {
  await w.waitForTimeout(250);
  const rect = clip ? { x: Math.max(0, Math.round(clip.x)), y: Math.max(0, Math.round(clip.y)), width: Math.round(clip.width), height: Math.round(clip.height) } : { x: 0, y: 0, width: W, height: H };
  rect.width = Math.min(rect.width, W - rect.x);
  rect.height = Math.min(rect.height, H - rect.y);
  const b64 = await current.app.evaluate(async ({ BrowserWindow }, r) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(r)).toPNG().toString('base64'), rect);
  fs.writeFileSync(path.join(outDir, name + '.png'), Buffer.from(b64, 'base64'));
  console.log('saved', name);
}

/** Scrolls so the empty lower part of page 1 is in view; returns its top-left corner on screen. */
async function blankArea(w) {
  const b0 = await pageBox(w, 1);
  const k = b0.width / 595;
  const top = b0.y + (842 - 255) * k;
  await w.evaluate(dy => window.__app.view.container.scrollBy(0, dy), top - 230);
  await w.waitForTimeout(400);
  const b = await pageBox(w, 1);
  return { x: b.x + 72 * k, y: b.y + (842 - 255) * k, k, page: b };
}

async function stroke(w, pts, steps = 3) {
  await w.mouse.move(pts[0][0], pts[0][1]);
  await w.mouse.down();
  for (const [x, y] of pts.slice(1)) await w.mouse.move(x, y, { steps });
  await w.mouse.up();
  await w.waitForTimeout(80);
}

/** A smooth hand-made curve through points (Catmull-Rom), with a little wobble. */
function curve(pts, n = 8) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Block capitals as pen strokes, the way people print by hand. */
const LETTERS = {
  A: [[[0, 1], [0.4, 0], [0.8, 1]], [[0.18, 0.6], [0.62, 0.6]]],
  B: [[[0, 0], [0, 1], [0.55, 1], [0.8, 0.78], [0.55, 0.5], [0, 0.5]], [[0, 0], [0.5, 0], [0.7, 0.22], [0.5, 0.5]]],
  G: [[[0.8, 0.15], [0.55, 0], [0.2, 0.05], [0, 0.5], [0.2, 0.95], [0.55, 1], [0.8, 0.85], [0.8, 0.55], [0.45, 0.55]]],
  C: [[[0.8, 0.15], [0.55, 0], [0.2, 0.05], [0, 0.5], [0.2, 0.95], [0.55, 1], [0.8, 0.85]]],
  D: [[[0, 0], [0, 1], [0.45, 1], [0.8, 0.7], [0.8, 0.3], [0.45, 0], [0, 0]]],
  E: [[[0.8, 0], [0, 0], [0, 1], [0.8, 1]], [[0, 0.5], [0.6, 0.5]]],
  F: [[[0, 0], [0, 1]], [[0, 0], [0.8, 0]], [[0, 0.48], [0.6, 0.48]]],
  H: [[[0, 0], [0, 1]], [[0.8, 0], [0.8, 1]], [[0, 0.5], [0.8, 0.5]]],
  I: [[[0.4, 0], [0.4, 1]], [[0.1, 0], [0.7, 0]], [[0.1, 1], [0.7, 1]]],
  K: [[[0, 0], [0, 1]], [[0.75, 0], [0, 0.6]], [[0.25, 0.42], [0.8, 1]]],
  L: [[[0, 0], [0, 1], [0.8, 1]]],
  M: [[[0, 1], [0, 0], [0.45, 0.6], [0.9, 0], [0.9, 1]]],
  N: [[[0, 1], [0, 0], [0.8, 1], [0.8, 0]]],
  O: [[[0.4, 0], [0.1, 0.12], [0, 0.5], [0.1, 0.88], [0.4, 1], [0.7, 0.88], [0.8, 0.5], [0.7, 0.12], [0.4, 0]]],
  P: [[[0, 1], [0, 0], [0.6, 0], [0.8, 0.22], [0.6, 0.48], [0, 0.48]]],
  R: [[[0, 1], [0, 0], [0.6, 0], [0.8, 0.22], [0.6, 0.48], [0, 0.48]], [[0.35, 0.48], [0.8, 1]]],
  S: [[[0.8, 0.12], [0.5, 0], [0.1, 0.08], [0.05, 0.3], [0.4, 0.5], [0.75, 0.68], [0.7, 0.92], [0.35, 1], [0, 0.88]]],
  T: [[[0, 0], [0.9, 0]], [[0.45, 0], [0.45, 1]]],
  U: [[[0, 0], [0, 0.7], [0.15, 0.95], [0.4, 1], [0.65, 0.95], [0.8, 0.7], [0.8, 0]]],
  V: [[[0, 0], [0.4, 1], [0.8, 0]]],
  W: [[[0, 0], [0.22, 1], [0.45, 0.35], [0.68, 1], [0.9, 0]]],
  Y: [[[0, 0], [0.4, 0.5], [0.8, 0]], [[0.4, 0.5], [0.4, 1]]],
  '!': [[[0.2, 0], [0.2, 0.7]], [[0.2, 0.92], [0.2, 1]]],
  '?': [[[0, 0.2], [0.3, 0], [0.7, 0.1], [0.65, 0.4], [0.35, 0.55], [0.35, 0.75]], [[0.35, 0.93], [0.35, 1]]],
};
async function writeWord(w, word, x, y, size = 26) {
  for (const ch of word) {
    if (ch === ' ') { x += size * 0.55; continue; }
    for (const line of LETTERS[ch]) {
      const pts = line.map(([a, b]) => [x + a * size * 0.62 + (Math.random() - 0.5) * 1.2, y + b * size + (Math.random() - 0.5) * 1.2]);
      await stroke(w, line.length > 3 ? curve(pts, 3) : curve(pts, 5), 1);
    }
    x += size * (ch === 'I' || ch === '!' ? 0.5 : ch === 'M' || ch === 'W' ? 0.86 : 0.72);
  }
  return x;
}

// ---------------------------------------------------------------- sample documents

const PARA = [
  'Floods in deltaic rivers change quickly during the monsoon. In this study we map flood',
  'extent along a 60 km reach using a coupled one- and two-dimensional hydraulic model and',
  'satellite water masks. Earlier work [1] used gauge records alone, while recent studies',
  '[2, 3] added remote sensing to check the simulated extent against observed water.',
];
const BODY = [
  'The model was calibrated with daily water levels at three gauges for 2015 to 2020, and',
  'tested on the 2022 flood. Simulated depths agree well with the observed peaks (Figure 1),',
  'with a Nash–Sutcliffe efficiency of 0.87 and a root mean square error of 0.31 m. The',
  'inundated area at the peak reached 412 km², most of it on the left bank where the',
  'embankment is lowest. These results show where early warnings help most.',
];

async function paperPdf(file) {
  const doc = await PDFDocument.create();
  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const ital = await doc.embedFont(StandardFonts.TimesRomanItalic);
  const pages = [0, 1, 2].map(() => doc.addPage([595, 842]));
  const [p1, p2, p3] = pages;
  const dark = rgb(0.1, 0.1, 0.12);
  const text = (p, t, x, y, size = 11, font = serif) => p.drawText(t, { x, y, size, font, color: dark });
  const center = (p, t, y, size, font) => text(p, t, (595 - font.widthOfTextAtSize(t, size)) / 2, y, size, font);
  center(p1, 'Mapping Monsoon Floods on a Deltaic River', 760, 19, bold);
  center(p1, 'with Coupled 1D–2D Hydraulic Modelling', 737, 19, bold);
  center(p1, 'A. Rahman  ·  S. Karim  ·  M. Hossain', 708, 11.5, serif);
  center(p1, 'Department of Water Resources Engineering', 692, 10, ital);
  text(p1, 'Abstract', 72, 656, 12, bold);
  PARA.forEach((l, i) => text(p1, l, 72, 636 - i * 15.5));
  text(p1, '1  Introduction', 72, 560, 12, bold);
  BODY.forEach((l, i) => text(p1, l, 72, 540 - i * 15.5));
  const more = [
    'The peak water surface follows the hydrograph closely during the rising limb, which agrees',
    'with the shape described in [2]. On the falling limb the floodplain drains more slowly than',
    'the channel, so water stays on the fields for up to two weeks after the river falls.',
    '',
    'Flood depth h at a cell is the water level minus the ground level:  h = WL - z,  and the',
    'inundated area is the sum of the cells where h > 0.10 m.',
  ];
  more.forEach((l, i) => text(p1, l, 72, 448 - i * 15.5));
  text(p1, '2  Study area and data', 72, 330, 12, bold);
  const area = [
    'The reach runs from the offtake to the confluence, through low farmland and villages.',
    'Cross-sections were surveyed every 500 m, and the floodplain comes from a 30 m DEM.',
    'Discharge at the upstream boundary and water level downstream drive the model.',
  ];
  area.forEach((l, i) => text(p1, l, 72, 310 - i * 15.5));
  text(p1, '1', 295, 40, 10);
  // Page 2: the figure.
  const gx = 110, gy = 470, gw = 380, gh = 230;
  p2.drawRectangle({ x: gx, y: gy, width: gw, height: gh, borderColor: rgb(0.35, 0.35, 0.4), borderWidth: 0.8 });
  for (let i = 1; i < 5; i++) p2.drawLine({ start: { x: gx, y: gy + (gh * i) / 5 }, end: { x: gx + gw, y: gy + (gh * i) / 5 }, thickness: 0.3, color: rgb(0.8, 0.8, 0.84) });
  const obs = [], sim = [];
  for (let i = 0; i <= 60; i++) {
    const t = i / 60;
    const base = Math.exp(-((t - 0.48) ** 2) / 0.03);
    sim.push([gx + t * gw, gy + 22 + base * gh * 0.78]);
    if (i % 4 === 0) obs.push([gx + t * gw, gy + 22 + base * gh * 0.78 + Math.sin(i * 1.7) * 7]);
  }
  for (let i = 1; i < sim.length; i++) p2.drawLine({ start: { x: sim[i - 1][0], y: sim[i - 1][1] }, end: { x: sim[i][0], y: sim[i][1] }, thickness: 2, color: rgb(0.06, 0.42, 0.74) });
  for (const [x, y] of obs) p2.drawCircle({ x, y, size: 3, color: rgb(0.85, 0.35, 0.12) });
  text(p2, 'Water level (m)', 60, gy + gh / 2 - 30, 9, ital);
  text(p2, 'Jul', gx, gy - 14, 9); text(p2, 'Aug', gx + gw / 2 - 8, gy - 14, 9); text(p2, 'Sep', gx + gw - 16, gy - 14, 9);
  p2.drawLine({ start: { x: gx + 250, y: gy + gh - 22 }, end: { x: gx + 272, y: gy + gh - 22 }, thickness: 2, color: rgb(0.06, 0.42, 0.74) });
  text(p2, 'Simulated', gx + 278, gy + gh - 25, 9);
  p2.drawCircle({ x: gx + 261, y: gy + gh - 38, size: 3, color: rgb(0.85, 0.35, 0.12) });
  text(p2, 'Observed', gx + 278, gy + gh - 41, 9);
  text(p2, 'Figure 1.', 72, 430, 10.5, bold);
  text(p2, 'Simulated and observed water levels at the middle gauge, 2022 flood.', 118, 430, 10.5, serif);
  text(p2, '3  Results', 72, 380, 12, bold);
  BODY.forEach((l, i) => text(p2, l, 72, 360 - i * 15.5));
  text(p2, '2', 295, 40, 10);
  // Page 3: references.
  text(p3, 'References', 72, 770, 13, bold);
  const refs = [
    '[1]  Islam, M. and Chowdhury, J. (2016). Flood frequency of major rivers from gauge records.',
    '       Journal of Hydrology 540, 112–125.',
    '[2]  Rahman, A. et al. (2021). Remote sensing of flood extent in a monsoon delta.',
    '       Remote Sensing Letters 12(4), 345–356.',
    '[3]  Karim, S. and Hossain, M. (2023). Coupled 1D–2D models for river floodplains.',
    '       Water Resources Research 59, e2022WR033.',
  ];
  refs.forEach((l, i) => text(p3, l, 72, 742 - i * 16, 10.5));
  text(p3, '3', 295, 40, 10);
  // Links: [1] [2, 3] on page 1, "Figure 1" to page 2, "[2]" later.
  const w = (t, f = serif, s = 11) => f.widthOfTextAtSize(t, s);
  const link = (x0, y0, x1, y1, page, top) => doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x0, y0, x1, y1], Border: [0, 0, 0], Dest: [pages[page].ref, PDFName.of('XYZ'), 0, top, null] }));
  const l3 = PARA[2], i1 = l3.indexOf('[1]');
  const l4 = PARA[3], i23 = l4.indexOf('[2, 3]');
  const b2 = BODY[1], iF = b2.indexOf('Figure 1');
  const m1 = more[1], i2 = m1.indexOf('[2]');
  p1.node.set(PDFName.of('Annots'), doc.context.obj([
    link(72 + w(l3.slice(0, i1)), 636 - 2 * 15.5 - 3, 72 + w(l3.slice(0, i1 + 3)), 636 - 2 * 15.5 + 10, 2, 754),
    link(72 + w(l4.slice(0, i23)), 636 - 3 * 15.5 - 3, 72 + w(l4.slice(0, i23 + 6)), 636 - 3 * 15.5 + 10, 2, 722),
    link(72 + w(b2.slice(0, iF)), 540 - 15.5 - 3, 72 + w(b2.slice(0, iF + 8)), 540 - 15.5 + 10, 1, 712),
    link(72 + w(m1.slice(0, i2)), 448 - 15.5 - 3, 72 + w(m1.slice(0, i2 + 3)), 448 - 15.5 + 10, 2, 722),
  ]));
  fs.writeFileSync(file, await doc.save());
}

/** A scan: page pictures only, drawn by Chromium. */
async function scanPdf(w, file) {
  const url = await w.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1654; c.height = 2339;
    const g = c.getContext('2d');
    g.fillStyle = '#f7f4ec'; g.fillRect(0, 0, c.width, c.height);
    g.translate(c.width / 2, c.height / 2); g.rotate(-0.006); g.translate(-c.width / 2, -c.height / 2);
    g.fillStyle = '#222'; g.font = 'bold 64px "DejaVu Serif", serif';
    g.fillText('Field Survey Report', 160, 260);
    g.font = '42px "DejaVu Serif", serif';
    const lines = [
      'Site: left bank embankment, chainage 12.4 km',
      'Date of visit: 14 August 2024',
      '',
      'The embankment was overtopped for about 300 m',
      'during the night of 12 August. Water depth on',
      'the fields behind it reached 1.2 m. Erosion of',
      'the toe is visible near the sluice gate, and',
      'local people reported seepage two days before',
      'the breach. Repair work should start before',
      'the next monsoon season.',
    ];
    lines.forEach((t, i) => g.fillText(t, 160, 400 + i * 76));
    return c.toDataURL('image/png');
  });
  const doc = await PDFDocument.create();
  const img = await doc.embedPng(Buffer.from(url.split(',')[1], 'base64'));
  doc.addPage([595, 842]).drawImage(img, { x: 0, y: 0, width: 595, height: 842 });
  fs.writeFileSync(file, await doc.save());
}

const paper = path.join(work, 'Monsoon flood mapping.pdf');
await paperPdf(paper);
const copy = name => {
  const f = path.join(work, name + '.pdf');
  fs.copyFileSync(paper, f);
  return f;
};

// ---------------------------------------------------------------- pictures

// 1. Reading and writing: highlights and pen notes, tools out.
if (want('hero')) {
  const r = await launch(copy('Monsoon flood mapping'));
  const w = r.win;
  await toastOff(w);
  // Highlight a sentence, and the result in green.
  await selectText(w, 'Simulated depths agree well with the observed peaks');
  await w.keyboard.press('h');
  await w.waitForTimeout(200);
  await selectText(w, 'inundated area at the peak reached 412 km');
  await w.locator('.textbar .hl-color').nth(1).click().catch(() => w.keyboard.press('h'));
  await w.waitForTimeout(300);
  await w.mouse.click(40, 600);
  await w.keyboard.press('p');
  await w.waitForTimeout(200);
  // Circle the error and write a note in the margin beside it.
  const e = await textRect(w, '0.31 m');
  const cx = e.x + e.w / 2, cy = e.y + e.h / 2;
  const ring = [];
  for (let i = 0; i <= 26; i++) { const a = -0.5 + (i / 26) * Math.PI * 2.12; ring.push([cx + (e.w / 2 + 9) * Math.cos(a), cy + (e.h / 2 + 5) * Math.sin(a)]); }
  await stroke(w, curve(ring, 2), 1);
  const pb = await pageBox(w, 1);
  const nx = pb.x + 0.815 * pb.width;
  await writeWord(w, 'GOOD FIT!', nx, cy - 26, 17);
  await stroke(w, curve([[nx - 6, cy - 12], [nx - 26, cy - 4], [cx + e.w / 2 + 13, cy - 2]]), 2);
  await stroke(w, [[cx + e.w / 2 + 13, cy - 2], [cx + e.w / 2 + 22, cy - 9]], 2);
  await stroke(w, [[cx + e.w / 2 + 13, cy - 2], [cx + e.w / 2 + 23, cy + 4]], 2);
  await w.keyboard.press('a');
  await w.waitForTimeout(500);
  await w.mouse.move(W - 20, 400);
  await w.waitForTimeout(700);
  await shot(w, 'hero');
  await quit(r);
}

// 2. Reference preview.
if (want('refs')) {
  const r = await launch(copy('refs'));
  const w = r.win;
  await toastOff(w);
  await w.waitForSelector('section[data-internal-link] a');
  const links = await w.locator('section[data-internal-link] a').all();
  const lb = await links[1].boundingBox();
  await w.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
  await w.waitForFunction(() => { const p = document.querySelector('.ref-preview'); return p && !p.hidden && p.dataset.page; }, null, { timeout: 8000 });
  const box = await w.locator('.ref-preview').boundingBox();
  if (!box) throw new Error('no preview');
  const y0 = Math.min(box.y, lb.y) - 40, y1 = Math.max(box.y + box.height, lb.y + lb.height) + 40;
  await shot(w, 'reference-preview', { x: box.x - 160, y: y0, width: box.width + 320, height: y1 - y0 });
  await quit(r);
}

// 3. Circle to select.
if (want('circle')) {
  const r = await launch(copy('circle'));
  const w = r.win;
  await toastOff(w);
  const z = await blankArea(w);
  await w.keyboard.press('p');
  await writeWord(w, 'CHECK DATA', z.x + 40, z.y + 60, 24);
  await writeWord(w, 'WITH RAHMAN', z.x + 40, z.y + 104, 24);
  const cx = z.x + 175, cy = z.y + 95;
  const ring = [];
  for (let i = 0; i <= 30; i++) { const a = 2.4 + (i / 30) * Math.PI * 2.05; ring.push([cx + 205 * Math.cos(a) + Math.sin(i) * 2, cy + 68 * Math.sin(a)]); }
  await stroke(w, curve(ring, 2), 1);
  await w.waitForSelector('.circle-select-chip');
  await w.mouse.move(cx + 260, cy + 120);
  const clip = { x: z.x - 40, y: z.y - 10, width: 560, height: 230 };
  await shot(w, 'circle-to-select', clip);
  await w.click('.circle-select-chip');
  await w.waitForTimeout(400);
  await w.mouse.move(cx + 260, cy + 120);
  await shot(w, 'circle-to-select-done', { ...clip, y: clip.y - 50, height: clip.height + 50 });
  await quit(r);
}

// 4. Searchable scans.
if (want('ocr')) {
  const tmp = await launch(copy('tmp'));
  const scan = path.join(work, 'Field survey scan.pdf');
  await scanPdf(tmp.win, scan);
  await quit(tmp);
  const r = await launch(scan);
  const w = r.win;
  await w.waitForFunction(() => /is a scan/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 15000 });
  await shot(w, 'ocr-offer', { x: 0, y: H - 260, width: W, height: 260 });
  await w.locator('#toast button', { hasText: 'Make searchable' }).click();
  await w.waitForFunction(() => /made searchable/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 120000 });
  await toastOff(w);
  await w.keyboard.press('Control+f');
  await w.keyboard.type('embankment');
  await w.keyboard.press('Enter');
  await w.waitForTimeout(1200);
  await shot(w, 'ocr-search', { x: 120, y: 0, width: 1060, height: 520 });
  await quit(r);
}

// 5. Handwriting search.
if (want('handwriting')) {
  const r = await launch(copy('handwriting'));
  const w = r.win;
  await toastOff(w);
  const z = await blankArea(w);
  await w.keyboard.press('p');
  await writeWord(w, 'ASK ABOUT', z.x + 40, z.y + 50, 24);
  await writeWord(w, 'DEM SOURCE', z.x + 40, z.y + 94, 24);
  await w.keyboard.press('Escape');
  await w.keyboard.press('Control+f');
  await w.keyboard.type('about');
  await w.waitForSelector('.hw-mark', { timeout: 60000 }).catch(async e => { console.log(await w.evaluate(() => JSON.stringify([document.querySelector('.find-hw')?.textContent, window.__app.hwHits]))); throw e; });
  await w.waitForTimeout(400);
  const mk = await w.locator('.hw-mark').boundingBox();
  await shot(w, 'handwriting-search', { x: z.x - 60, y: 0, width: W - (z.x - 60), height: Math.min(H, mk.y + mk.height + 110) });
  await quit(r);
}

// 6. Audio notes and voice notes.
if (want('audio')) {
  const r = await launch(copy('audio'));
  const w = r.win;
  await toastOff(w);
  const z = await blankArea(w);
  await w.keyboard.press('Control+Shift+r');
  await w.waitForSelector('.audiobar.recording');
  await w.keyboard.press('p');
  await w.waitForTimeout(1200);
  await writeWord(w, 'PEAK IN AUGUST', z.x + 40, z.y + 40, 22);
  await w.waitForTimeout(1500);
  await writeWord(w, 'ASK RAHMAN', z.x + 40, z.y + 84, 22);
  await w.waitForTimeout(600);
  await toastOff(w);
  await shot(w, 'audio-recording', { x: z.x - 60, y: 0, width: 760, height: z.y + 150 });
  await w.click('.ab-stop');
  await w.waitForTimeout(600);
  await toastOff(w);
  await w.keyboard.press('Escape');
  await w.mouse.click(z.x + 48, z.y + 96);
  await w.waitForSelector('.audiobar.playing');
  await w.waitForTimeout(1200);
  await w.mouse.move(z.x + 300, z.y + 200);
  await shot(w, 'audio-playing', { x: z.x - 60, y: 0, width: 760, height: z.y + 150 });
  await w.evaluate(() => window.__app.closePlayer());
  // Voice note.
  await w.keyboard.press('o');
  await w.mouse.click(z.x + 420, z.y + 70);
  await w.waitForSelector('dialog .voice-rec');
  await w.waitForTimeout(1600);
  await shot(w, 'voice-recording', { x: 340, y: 250, width: 600, height: 300 });
  await w.locator('dialog .btn.primary').click();
  await w.waitForTimeout(500);
  await toastOff(w);
  await w.keyboard.press('Escape');
  await w.mouse.click(z.x + 426, z.y + 58);
  await w.waitForSelector('.audiobar.playing');
  await w.waitForTimeout(700);
  await w.mouse.move(z.x + 600, z.y + 200);
  await shot(w, 'voice-note', { x: z.x + 120, y: 0, width: 620, height: z.y + 120 });
  await quit(r);
}

// 7. Equations and graphs.
if (want('math')) {
  const r = await launch(copy('math'));
  const w = r.win;
  await toastOff(w);
  const z = await blankArea(w);
  await w.keyboard.press('a');
  await w.waitForTimeout(300);
  await w.keyboard.press('Control+e');
  await w.waitForSelector('dialog textarea');
  await w.locator('dialog textarea').fill('Q = \\frac{1}{n} A R^{2/3} S^{1/2}');
  await w.waitForTimeout(900);
  await w.locator('dialog .btn.primary').click();
  await w.waitForTimeout(900);
  await w.keyboard.press('Control+Shift+g');
  await w.waitForSelector('dialog');
  await w.locator('dialog input.mono').first().fill('2sin(x) + 1');
  await w.waitForTimeout(700);
  await w.locator('dialog .btn.primary').click();
  await w.waitForTimeout(900);
  // Put them side by side in the empty part of the page.
  await w.evaluate(([x, y]) => {
    const l = [...window.__app.ann.layers.values()].find(l => l.canvas.getObjects().length);
    const objs = l.canvas.getObjects();
    const p = l.toScene(x, y);
    const eq = objs.find(o => o.kind === 'equation'), gr = objs.find(o => o.kind === 'graph');
    eq.set({ left: p.x, top: p.y + 10, originX: 'left', originY: 'top' }); eq.setCoords();
    gr.scaleToWidth(150); gr.set({ left: p.x + 225, top: p.y - 25, originX: 'left', originY: 'top' }); gr.setCoords();
    l.canvas.discardActiveObject(); l.canvas.setActiveObject(eq); l.canvas.requestRenderAll();
  }, [z.x, z.y]);
  await w.waitForTimeout(600);
  await shot(w, 'math', { x: z.x - 40, y: z.y - 40, width: 700, height: 230 });
  await quit(r);
}

// 8. Dark pages and split view, with tabs.
if (want('dark')) {
  const second = copy('Field notes');
  const r = await launch(copy('dark'));
  const w = r.win;
  await toastOff(w);
  await w.evaluate(f => window.__app.openPath(f), second);
  await w.waitForTimeout(1500);
  await w.evaluate(() => { localStorage.setItem('ink.theme', 'dark'); return window.ink.setTheme('dark'); });
  await w.evaluate(() => window.__app.setPageColor('dark'));
  await w.waitForTimeout(500);
  await w.keyboard.press('Control+\\');
  await w.waitForTimeout(1800);
  await toastOff(w);
  await shot(w, 'dark-split');
  await quit(r);
}

// 9. Notes list.
if (want('notes')) {
  const r = await launch(copy('notes'));
  const w = r.win;
  await toastOff(w);
  await selectText(w, 'Simulated depths agree well with the observed peaks');
  await w.keyboard.press('h');
  await selectText(w, 'most of it on the left bank');
  await w.keyboard.press('h');
  await w.mouse.click(40, 600);
  await w.keyboard.press('n');
  const e = await textRect(w, 'embankment is lowest');
  await w.mouse.click(e.x + e.w + 40, e.y + 4);
  await w.waitForSelector('dialog textarea');
  await w.locator('dialog textarea').fill('Check the embankment height with the 2023 survey.');
  await w.locator('dialog .btn.primary').click();
  await w.waitForTimeout(400);
  await w.keyboard.press('Escape');
  await w.evaluate(() => window.__app.showNotes());
  await w.waitForTimeout(900);
  await toastOff(w);
  await shot(w, 'notes-list', { x: 0, y: 0, width: 980, height: 560 });
  await quit(r);
}

// 10. Infinite canvas.
if (want('canvas')) {
  const r = await launch(copy('tmp-canvas'));
  const w = r.win;
  await w.evaluate(() => window.__app.newDocument({ kind: 'canvas', template: 'grid' }));
  await w.waitForTimeout(1500);
  await w.keyboard.press('p');
  const ox = 330, oy = 250;
  // A small river cross-section sketch.
  await stroke(w, curve([[ox, oy], [ox + 60, oy + 10], [ox + 110, oy + 90], [ox + 190, oy + 120], [ox + 270, oy + 95], [ox + 330, oy + 20], [ox + 410, oy + 8]]), 2);
  await w.evaluate(() => { window.__app.useTool?.('pen'); });
  await stroke(w, [[ox + 85, oy + 52], [ox + 300, oy + 52]], 4);
  await writeWord(w, 'WATER LEVEL', ox + 430, oy + 40, 18);
  await writeWord(w, 'BED', ox + 170, oy + 140, 18);
  await stroke(w, curve([[ox + 425, oy + 50], [ox + 360, oy + 56], [ox + 305, oy + 53]]), 2);
  await w.waitForTimeout(500);
  await shot(w, 'canvas', { x: 220, y: 0, width: W - 220, height: 520 });
  await quit(r);
}

// 11. Stamps and signature.
if (want('stamps')) {
  const r = await launch(copy('stamps'));
  const w = r.win;
  await toastOff(w);
  await w.evaluate(() => window.__app.placeStamp({ text: 'Approved', color: '#0e7a0d', name: 'Approved' }));
  await w.waitForTimeout(800);
  await w.evaluate(() => window.__app.placeStamp({ text: 'Reviewed', color: '#0f6cbd', name: 'Reviewed', date: true }));
  await w.waitForTimeout(800);
  const z = await blankArea(w);
  await w.evaluate(([x, y]) => {
    const l = [...window.__app.ann.layers.values()].find(l => l.canvas.getObjects().length);
    const p = l.toScene(x, y);
    l.canvas.getObjects().forEach((o, i) => { o.set({ left: p.x + 20 + i * 190, top: p.y + 20 + i * 12, angle: i ? 4 : -5, originX: 'left', originY: 'top' }); o.setCoords(); });
    l.canvas.discardActiveObject();
    l.canvas.requestRenderAll();
  }, [z.x, z.y]);
  await w.waitForTimeout(400);
  await shot(w, 'stamps', { x: z.x - 40, y: z.y - 60, width: 700, height: 260 });
  await quit(r);
}

// ---------------------------------------------------------------- new in 1.3

// 12. Editing the PDF's own text.
if (want('edit-text')) {
  const r = await launch(copy('Monsoon flood mapping'));
  const w = r.win;
  await toastOff(w);
  await w.keyboard.press('Control+Shift+E');
  await w.waitForSelector('.et-line');
  const line = w.locator('.et-line[aria-label*="Nash–Sutcliffe"]').first();
  await line.click();
  const v = await w.locator('.et-input').inputValue();
  await w.locator('.et-input').fill(v.replace('0.87', '0.91'));
  await w.keyboard.press('Home');
  for (let i = 0; i < v.indexOf('0.87') + 4; i++) await w.keyboard.press('ArrowRight');
  for (let i = 0; i < 4; i++) await w.keyboard.press('Shift+ArrowLeft');
  await w.waitForTimeout(300);
  await shot(w, 'edit-text', { x: 100, y: 0, width: W - 200, height: 640 });
  await quit(r);
}

/** Starts the app on a demo notes folder. */
async function launchNotes(name, open) {
  const v = path.join(work, name, 'Thesis notes');
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(v, rel)), { recursive: true }); fs.writeFileSync(path.join(v, rel), text); };
  put('Hydrology/Frequency analysis.md', '# Frequency analysis\n\nAnnual maxima, then a GEV fit per station. See [[Research plan]].\n');
  put('Hydrology/Rainfall stations.md', '# Rainfall stations\n\n35 stations, 1981 to 2023.\n');
  put('Field work/Survey day.md', '## Survey at the haor\n\nWater depth at each site, measured from the boat.\n\n| Site | Depth (m) | Time |\n| --- | ---: | --- |\n| Itna | 4.2 | 9:10 |\n| Mithamain | 3.8 | 10:25 |\n| Nikli | 5.1 | 12:05 |\n| Austagram | 4.6 | 13:40 |\n\nNext: compare with the satellite map. #todo\n');
  put('Lectures/Week 3.md', '## Week 3: flow in a channel\n\nThe flow is the speed times the area of the water:\n\n');
  put('Lectures/Week 4.md', '## Week 4: Manning\n\nRoughness changes the speed.\n');
  put('Research plan.md', '---\ntags: [thesis]\n---\nGoal: map **extreme rainfall** across Bangladesh. #thesis\n\n## Data\n- Daily rainfall from [[Rainfall stations]]\n- Method in [[Frequency analysis]]\n\n## This week\n- [x] Clean the station records\n- [ ] Fit GEV at each station #todo\n- [ ] Draw the maps\n');
  put('Reading notes.md', '## Monsoon flood mapping\n\nThey map flood extent along a 60 km reach, with a model and satellite water masks.\n\n- Calibrated 2015 to 2020, tested on the **2022 flood**\n- ==Nash–Sutcliffe 0.87==\n- [ ] Check their roughness values\n');
  put('Ideas.md', 'Try two storm types.\n');
  put('.ink-pdf.json', JSON.stringify({ looks: { Hydrology: { icon: 'waves', color: '#1c7ed6' }, 'Field work': { icon: 'map', color: '#2f9e44' }, Lectures: { icon: 'study', color: '#7048e8' }, 'Ideas.md': { icon: 'idea', color: '#e6a700' }, 'Research plan.md': { icon: 'star', color: '#e03131' } } }));
  const file = open ? copy(open) : null;
  const app = await electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: [path.join(root, 'dist', 'main.js'), ...(file ? [file] : [])], env: { ...process.env, INK_PDF_USER_DATA: path.join(work, name, 'ud') } });
  current = { app };
  const w = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => { const x = BrowserWindow.getAllWindows()[0]; if (x.isMaximized()) x.unmaximize(); x.setContentSize(cw, ch); }, [W, H]);
  await w.setViewportSize({ width: W, height: H });
  await w.waitForFunction(f => window.__app && (!f || window.__app.doc), !!file, { timeout: 45000 });
  await w.addStyleTag({ content: ':root { --font: "Inter", sans-serif !important; --font-display: "Inter Display", "Inter", sans-serif !important; }' });
  await app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, v);
  await w.waitForTimeout(700);
  if (!file) {
    await w.locator('.start-opt', { hasText: 'Open notes' }).click();
    await w.waitForSelector('.nv-row', { timeout: 10000 });
  }
  return { app, win: w, vault: v };
}
const openRow = async (w, folder, name) => {
  if (folder) await w.locator('.nv-row.folder', { hasText: folder }).click();
  await w.locator('.nv-row', { hasText: name }).first().click();
  await w.waitForTimeout(500);
};

// 13. Handwriting inside a note.
if (want('note-handwriting')) {
  const r = await launchNotes('hand');
  const w = r.win;
  await openRow(w, 'Lectures', 'Week 3');
  await w.locator('.nv-editor .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.locator('.nv-format button[title^="Handwriting"]').click();
  await w.waitForSelector('.dp.editing');
  const b = await w.locator('.dp-sheet').boundingBox();
  await w.locator('.dp-color[title="Blue pen"]').click();
  const at = (x, y) => [b.x + x, b.y + y];
  await stroke(w, curve([at(50, 90), at(70, 150), at(105, 185), at(190, 190), at(230, 160), at(255, 88)], 6), 1);
  await stroke(w, curve([at(62, 122), at(110, 116), at(160, 124), at(242, 118)], 5), 1);
  await stroke(w, curve([at(300, 150), at(350, 151), at(395, 150)], 4), 1);
  await stroke(w, curve([at(380, 138), at(396, 150), at(381, 163)], 3), 1);
  await writeWord(w, 'AREA', b.x + 105, b.y + 138, 22);
  await w.locator('.dp-color[title="Red pen"]').click();
  await writeWord(w, 'FLOW', b.x + 425, b.y + 136, 30);
  await w.locator('.dp-bar button[title="Highlighter"]').click();
  await stroke(w, curve([at(420, 152), at(480, 153), at(545, 151)], 5), 1);
  await w.waitForTimeout(300);
  await shot(w, 'note-handwriting', { x: 0, y: 0, width: 1010, height: 640 });
  await quit(r);
}

// 14. A note beside the PDF.
if (want('note-beside-pdf')) {
  const r = await launchNotes('beside', 'Monsoon flood mapping');
  const w = r.win;
  await toastOff(w);
  await w.locator('.split-btn').click();
  await w.locator('.split-pick-row.note').click();
  await w.waitForSelector('.qs-row');
  await w.locator('.qs-row', { hasText: 'Reading notes' }).click();
  await w.waitForSelector('.split-half.has-note .cm-content');
  await w.evaluate(() => window.__app.view.setScale('page-width'));
  await w.waitForTimeout(900);
  await w.locator('.split-note .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.type('Good summary: ');
  await w.keyboard.press('Control+Shift+l');
  await w.keyboard.press('Enter');
  await w.waitForTimeout(400);
  await shot(w, 'note-beside-pdf');
  await quit(r);
}

// 15. Tables, and the word count in the corner.
if (want('note-table')) {
  const r = await launchNotes('table');
  const w = r.win;
  await openRow(w, 'Field work', 'Survey day');
  // Typing in the table lines its columns up.
  await w.locator('.md-tablewidget td', { hasText: 'Nikli' }).click();
  await w.keyboard.type(' Sadar');
  await w.waitForTimeout(200);
  await w.locator('.nv-format button[title="Table"]').click();
  await w.waitForTimeout(300);
  await shot(w, 'note-table', { x: 0, y: 0, width: 1010, height: 640 });
  await w.keyboard.press('Escape');
  await w.locator('.cm-line', { hasText: 'Water depth at each site' }).click();
  await w.keyboard.press('Home');
  await w.keyboard.press('Shift+End');
  await w.waitForTimeout(500);
  const c = await w.locator('.nv-count-words').boundingBox();
  await shot(w, 'note-words', { x: Math.max(0, c.x + c.width - 760), y: 60, width: 800, height: Math.min(H - 60, c.y + c.height - 48) });
  await quit(r);
}

// 16. Merge and split.
if (want('note-merge')) {
  const r = await launchNotes('merge');
  const w = r.win;
  await openRow(w, 'Lectures', 'Week 4');
  await w.locator('.nv-head button[title="More"]').click();
  await w.locator('.menu .item', { hasText: 'Merge into another note' }).hover();
  await w.waitForTimeout(300);
  await shot(w, 'note-merge', { x: 0, y: 0, width: W, height: 640 });
  await quit(r);
}

// 17. Folder icons and colours.
if (want('note-icons')) {
  const r = await launchNotes('icons');
  const w = r.win;
  await openRow(w, '', 'Research plan');
  await w.locator('.nv-row.folder', { hasText: 'Hydrology' }).click();
  await w.locator('.nv-row.folder', { hasText: 'Lectures' }).click({ button: 'right' });
  await w.locator('.menu .item', { hasText: 'Icon and colour' }).click();
  await w.waitForTimeout(400);
  await shot(w, 'note-icons', { x: 0, y: 0, width: 900, height: 640 });
  await quit(r);
}

// 18. A note saved as a PDF.
if (want('note-pdf')) {
  const r = await launchNotes('pdf');
  const w = r.win;
  await openRow(w, 'Field work', 'Survey day');
  const target = path.join(work, 'Survey day.pdf');
  await r.app.evaluate(({ dialog }, t) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: t }); }, target);
  await w.locator('.nv-head button[title="More"]').click();
  await w.locator('.menu .item', { hasText: 'Export as PDF' }).click();
  await w.locator('#toast button').click({ timeout: 20000 });
  await w.waitForFunction(() => window.__app.view?.pageCount > 0 && window.__app.doc?.name.startsWith('Survey day'), null, { timeout: 20000 });
  await w.waitForTimeout(1500);
  await shot(w, 'note-pdf', { x: 0, y: 0, width: W, height: 640 });
  await quit(r);
}

fs.rmSync(work, { recursive: true, force: true });
console.log('done');
