// Takes the pieces for the README pictures from the real app, at four times the screen's resolution, off the screen.
//   npm run build && node tools/readme/capture.mjs [name ...]     then: node tools/readme/scenes.mjs
// Everything seen in the pictures is Ink PDF itself, used with real clicks and pen strokes on sample files.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { removeWork } from '../lib/cleanup.mjs';
import { browser, here, root, url } from './lib.mjs';

const out = path.join(root, 'test-output', 'readme');
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'inkpdf-readme-'));
const only = process.argv.slice(2);
const HAND = JSON.parse(fs.readFileSync(path.join(here, 'handwriting.json'), 'utf8'));
const W = 1280, H = 800;
/** Picture pixels per window pixel: enough for the finished pictures at 600 dpi, also where a small part is shown large. */
const SCALE = 4;

// ---------------------------------------------------------------- the app

const running = new Set();
async function start(files = [], { w = W, h = H, dark = false, id = 'a' } = {}) {
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [path.join(root, 'dist', 'main.js'), ...files],
    env: { ...process.env, INK_PDF_USER_DATA: path.join(work, 'user-' + id + Math.random().toString(36).slice(2, 7)), INK_PDF_FAKE_MIC: '1', INK_PDF_OFFSCREEN: '1' },
  });
  running.add(app);
  const win = await app.firstWindow();
  win.setDefaultTimeout(8000);
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  await win.setViewportSize({ width: w, height: h });
  await win.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
  const cdp = await win.context().newCDPSession(win);
  const sharp = () => cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: SCALE, mobile: false });
  await sharp();
  await win.waitForFunction(() => window.__app, null, { timeout: 20000 });
  // Bars are see-through glass in the app; cut out on their own they need a plain ground.
  await win.addStyleTag({ content: '.rail, .flyout, .selbar, .textbar, .findbar, .menu, .audiobar { backdrop-filter: none !important; background: ' + (dark ? '#2b2b2e' : '#fcfcfd') + ' !important; }' });
  if (files.length) await win.waitForSelector('.page[data-loaded] canvas', { timeout: 20000 });
  await win.waitForTimeout(900);
  const t = {
    app, w: win,
    quit: () => app.evaluate(({ app }) => app.exit(0)).catch(() => {}),
    wait: ms => win.waitForTimeout(ms),
    key: async (...ks) => { for (const k of ks) { await win.keyboard.press(k); await win.waitForTimeout(90); } },
    noToast: () => win.evaluate(() => document.getElementById('toast')?.classList.remove('show')),
    page: n => win.locator(`.tab-pane:not([hidden]) .doc-scroll:not(.split-view) .page[data-page-number="${n}"]`).first().boundingBox(),
    /** The window as a picture, and where the named parts are (px of the window). */
    async take(name, parts = {}) {
      await win.waitForTimeout(250);
      const boxes = {};
      for (const [k, sel] of Object.entries(parts)) {
        if (Array.isArray(sel)) { const [x, y, w, h] = sel; boxes[k] = { x, y, w, h }; continue; }
        const b = await win.locator(sel).first().boundingBox().catch(() => null);
        if (b) boxes[k] = { x: b.x, y: b.y, w: b.width, h: b.height };
        else console.log('  missing', name, k);
      }
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(data, 'base64'));
      fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify({ w, h, boxes }));
      console.log('took', name, Object.keys(boxes).join(' '));
    },
    /** Where some words are on the page. */
    words: (phrase, nth = 0) => win.evaluate(([phrase, nth]) => {
      let seen = 0;
      for (const span of document.querySelectorAll('.tab-pane:not([hidden]) .doc-scroll:not(.split-view) .textLayer span')) {
        const n = span.firstChild;
        if (!n || n.nodeType !== 3) continue;
        const i = n.data.indexOf(phrase);
        if (i < 0 || seen++ < nth) continue;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + phrase.length);
        const b = r.getBoundingClientRect();
        return { x: b.left, y: b.top, w: b.width, h: b.height };
      }
      return null;
    }, [phrase, nth]),
    async select(from, to = from) {
      const a = await t.words(from), b = await t.words(to);
      await win.mouse.move(a.x + 1, a.y + a.h / 2);
      await win.mouse.down();
      await win.mouse.move(b.x + b.w + 2, b.y + b.h / 2, { steps: 12 });
      // At this resolution the page answers more slowly: let the selection arrive before letting go.
      await win.waitForTimeout(250);
      await win.mouse.move(b.x + b.w + 1, b.y + b.h / 2);
      await win.waitForTimeout(150);
      await win.mouse.up();
      await win.waitForTimeout(300);
    },
    async mark(from, to, color = 0) {
      await t.select(from, to);
      if (!(await win.locator('.textbar').isVisible())) { console.log('  not selected:', from, await win.evaluate(() => getSelection().toString())); await win.screenshot({ path: path.join(out, 'problem.png') }); return; }
      await win.locator('.textbar .hl-color').nth(color).click();
      await win.waitForTimeout(250);
    },
    /** Pen strokes (window px, with pressure) through the app's own pen, on whatever page is there. */
    async pen(lines, { color = '#1f1f1f', size = 2, tool = 'pen' } = {}) {
      await win.evaluate(([c, s, tool]) => {
        const st = window.__app.debugToolSettings();
        st[tool].color = c;
        st[tool].size = s;
        window.__app.rail.quiet = true;
        if (!window.__app.ann.annotating || window.__app.ann.toolName !== tool) window.__app.useTool(tool);
      }, [color, size, tool]);
      await win.waitForTimeout(150);
      await win.evaluate(async lines => {
        for (const l of lines) {
          const el = document.elementsFromPoint(l[0][0], l[0][1]).find(e => e.classList?.contains('upper-canvas'));
          if (!el) { console.warn('no page under the stroke'); continue; }
          el.setPointerCapture = () => {};
          const ev = (type, [x, y, p], buttons) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'pen', pressure: p ?? 0.5, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons, bubbles: true, cancelable: true }));
          ev('pointerdown', l[0], 1);
          for (const p of l.slice(1)) ev('pointermove', p, 1);
          ev('pointerup', l[l.length - 1], 0);
          await new Promise(r => requestAnimationFrame(r));
        }
      }, lines);
      await win.waitForTimeout(150);
    },
    /** A handwritten word with its top left corner at (x, y). */
    async write(word, x, y, em, opts) {
      await t.pen(HAND[word].s.map(s => s.map(([a, b, p]) => [x + a * em, y + b * em, p])), opts);
      return { x, y, w: HAND[word].w * em, h: em };
    },
    off: () => win.evaluate(() => window.__app.setAnnotating(false)),
    scroll: y => win.evaluate(y => { window.__app.el.container.scrollTop = y; }, y),
  };
  return t;
}

/** A curve by hand through a few points. */
export function curve(pts, n = 14, press = 0.55) {
  const res = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [p0, p1, p2, p3] = [pts[Math.max(0, i - 1)], pts[i], pts[i + 1], pts[Math.min(pts.length - 1, i + 2)]];
    for (let k = 0; k < n; k++) {
      const u = k / n, f = d => 0.5 * (2 * p1[d] + (p2[d] - p0[d]) * u + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * u * u + (3 * p1[d] - p0[d] - 3 * p2[d] + p3[d]) * u ** 3);
      res.push([f(0), f(1), press]);
    }
  }
  res.push([...pts[pts.length - 1], press]);
  return res.map((p, i) => [p[0], p[1], press * (0.6 + 0.4 * Math.sin((i / res.length) * Math.PI))]);
}
/** A ring around a box, a little open and past its start, as people draw it. */
export const ring = (b, px = 12, py = 8) => {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, pts = [];
  for (let i = 0; i <= 60; i++) { const a = -0.9 + (i / 60) * Math.PI * 2.14, k = 1 + 0.05 * Math.sin(i / 9); pts.push([cx + (b.w / 2 + px) * k * Math.cos(a), cy + (b.h / 2 + py) * k * Math.sin(a), 0.4 + 0.2 * Math.sin(i / 10)]); }
  return pts;
};
export const arrow = (from, mid, to) => {
  const line = curve([from, mid, to]), a = Math.atan2(to[1] - mid[1], to[0] - mid[0]), head = d => [to[0] - 13 * Math.cos(a + d), to[1] - 13 * Math.sin(a + d)];
  return [line, curve([head(0.55), to], 8), curve([head(-0.55), to], 8)];
};

// ---------------------------------------------------------------- sample files

async function samples() {
  const b = await browser(), p = await b.newPage();
  await p.goto(url(path.join(here, 'paper.html')));
  await p.waitForTimeout(300);
  const file = path.join(work, 'Monsoon floods.pdf');
  await p.pdf({ path: file, preferCSSPageSize: true, printBackground: true, outline: true, tagged: true });
  await b.close();
  return file;
}
const paper = await samples();
const copy = name => { const f = path.join(work, name + '.pdf'); fs.copyFileSync(paper, f); return f; };

const jobs = {
  // The whole window: a paper being read and marked, its pages at the side, a comment open.
  async hero() {
    const t = await start([copy('Monsoon floods')], { w: 1440, h: 930 });
    await t.w.evaluate(() => window.__app.view.setScale(1.13));
    await t.wait(700);
    await t.mark('Simulated depths agree', 'observed peaks', 0);
    await t.mark('412 km', '412 km', 1);
    await t.w.locator('.titlebar button[title^="Pages and contents"]').click();
    await t.wait(900);
    await t.scroll(46);
    await t.wait(300);
    const pb = await t.page(1), k = pb.width / 595;
    const at = (x, y) => [pb.x + x * k, pb.y + y * k];
    await t.pen([ring({ x: at(300, 0)[0], y: at(0, 262)[1], w: 46 * k, h: 26 * k }, 10, 6)], { color: '#c4314b', size: 2.2 });
    await t.write('lowbank', ...at(372, 330), 25 * k, { color: '#c4314b', size: 1.7 });
    await t.pen(arrow(at(402, 332), at(376, 318), at(352, 298)), { color: '#c4314b', size: 1.8 });
    const e = await t.words('0.31 m');
    await t.pen([ring(e, 9, 6)], { color: '#0f6cbd', size: 2 });
    await t.write('goodfit', at(430, 0)[0], e.y + 14 * k, 22 * k, { color: '#0f6cbd', size: 1.7 });
    await t.off();
    await t.wait(700);
    await t.noToast();
    await t.take('hero', { title: '.titlebar', side: '.sidebar', page: '.page[data-page-number="1"]' });
    await t.quit();
  },

  // Selected words with the bar of colours, and a highlight that was clicked.
  async highlight() {
    const t = await start([copy('Monsoon floods')]);
    await t.scroll(560);
    await t.wait(400);
    await t.mark('Simulated depths agree', 'observed peaks', 0);
    await t.mark('412 km', '412 km', 1);
    await t.mark('up to two weeks', 'after the river fell.', 3);
    const p = await t.page(1), a = await t.words('Results'), z = await t.words('warnings help');
    await t.w.mouse.click(p.x + 20, a.y);
    await t.take('highlight', { text: [p.x + 62 * p.width / 595 - 30, a.y - 26, 471 * p.width / 595 + 60, z.y + z.h - a.y + 54] });
    await t.select('The flooded area', 'at the peak');
    await t.take('highlight-bar', { text: [p.x + 62 * p.width / 595 - 30, a.y - 26, 471 * p.width / 595 + 60, z.y + z.h - a.y + 54], bar: '.textbar' });
    await t.w.addStyleTag({ content: '.textbar { visibility: hidden; }' });
    await t.take('highlight-sel', { text: [p.x + 62 * p.width / 595 - 30, a.y - 26, 471 * p.width / 595 + 60, z.y + z.h - a.y + 54] });
    await t.w.addStyleTag({ content: '.textbar { visibility: visible; }' });
    await t.w.mouse.click(p.x + 20, a.y);
    const h = await t.words('depths agree');
    await t.w.mouse.click(h.x + 60, h.y + 8);
    await t.wait(300);
    await t.take('highlight2', { card: '.note-card' });
    await t.quit();
  },
  // A comment open, a voice note playing.
  async comment() {
    const t = await start([copy('Monsoon floods')]);
    await t.scroll(190);
    await t.wait(400);
    const p = await t.page(1), k = p.width / 595, at = (x, y) => [p.x + x * k, p.y + y * k];
    await t.key('n');
    await t.w.mouse.click(...at(366, 292));
    await t.w.waitForSelector('dialog[open] textarea');
    await t.w.keyboard.type('Compare this with the 2007 flood. The bank was raised after it, so the water should stay lower here.');
    await t.w.locator('dialog[open] .btn.primary').click();
    await t.wait(300);
    await t.key('o');
    await t.w.mouse.click(...at(468, 252));
    await t.w.waitForSelector('dialog .voice-rec');
    await t.wait(5200);
    await t.w.locator('dialog[open] .btn.primary').click();
    await t.wait(500);
    await t.off();
    await t.noToast();
    await t.w.mouse.click(...at(474, 240));
    await t.wait(1700);
    await t.w.mouse.click(...at(372, 280));
    await t.wait(400);
    await t.noToast();
    await t.take('comment', { card: '.note-card', bar: '.audiobar', figure: [p.x + 46 * k, at(0, 178)[1], p.width - 70 * k, 253 * k] });
    await t.quit();
  },
  // A line of the PDF being typed over.
  async edit() {
    const t = await start([copy('Monsoon floods')]);
    await t.scroll(560);
    await t.wait(300);
    await t.key('Control+Shift+E');
    await t.w.waitForSelector('.et-line');
    await t.w.locator('.et-line[aria-label*="efficiency"]').first().click();
    const v = await t.w.locator('.et-input').inputValue();
    await t.w.locator('.et-input').fill(v.replace('0.87', '0.91'));
    await t.key('Home');
    for (let i = 0; i < v.indexOf('0.87') + 4; i++) await t.w.keyboard.press('ArrowRight');
    for (let i = 0; i < 4; i++) await t.w.keyboard.press('Shift+ArrowLeft');
    await t.wait(300);
    const p = await t.page(1), a = await t.words('Results'), z = await t.words('warnings help');
    await t.take('edit', { text: [p.x + 62 * p.width / 595 - 30, a.y - 26, 471 * p.width / 595 + 60, z.y + z.h - a.y + 54], line: '.et-input', bar: '.et-bar' });
    await t.quit();
  },
  // Pointing at a citation.
  async reference() {
    const t = await start([copy('Monsoon floods')]);
    await t.scroll(60);
    await t.w.waitForSelector('section[data-internal-link] a');
    const l = await t.w.locator('section[data-internal-link] a').nth(1).boundingBox();
    await t.w.mouse.move(l.x + l.width / 2, l.y + l.height / 2);
    await t.w.waitForFunction(() => { const p = document.querySelector('.ref-preview'); return p && !p.hidden && p.dataset.page; });
    await t.wait(500);
    const p = await t.page(1), a = await t.words('Floods in delta');
    await t.take('reference', { preview: '.ref-preview', text: [p.x + 62 * p.width / 595 - 30, a.y - 26, 471 * p.width / 595 + 60, 112], link: [l.x, l.y, l.width, l.height] });
    await t.quit();
  },
  // The pen, its options, and ink on a figure.
  async pen() {
    const t = await start([copy('Monsoon floods')]);
    await t.scroll(1290);
    await t.wait(700);
    const p = await t.page(2), k = p.width / 595, at = (x, y) => [p.x + x * k, p.y + y * k];
    await t.write('peak', ...at(352, 122), 27 * k, { color: '#c4314b', size: 1.9 });
    await t.pen(arrow(at(348, 140), at(330, 142), at(312, 156)), { color: '#c4314b', size: 1.9 });
    await t.write('river', ...at(112, 196), 25 * k, { color: '#0f6cbd', size: 1.9 });
    await t.pen(arrow(at(158, 218), at(186, 226), at(212, 212)), { color: '#0f6cbd', size: 1.9 });
    await t.write('fields', ...at(412, 214), 25 * k, { color: '#0e7a0d', size: 1.9 });
    await t.pen(arrow(at(424, 240), at(418, 254), at(400, 262)), { color: '#0e7a0d', size: 1.9 });
    await t.pen([curve([at(196, 316), at(300, 318), at(404, 315)], 20, 0.5)], { color: '#ffe14d', size: 14, tool: 'highlighter' });
    await t.wait(300);
    await t.take('pen-ink', { figure: [p.x + 40 * k, at(0, 115.5)[1], p.width - 80 * k, 244.5 * k] });
    await t.pen([], { color: '#c4314b', size: 3 });
    await t.w.locator('.quick .qm[data-tool="pen"]').click();
    await t.wait(400);
    await t.take('pen', { options: '.flyout:visible', tools: '.annot-group' });
    await t.quit();
  },
  // A loop around notes, with the Select button.
  async circle() {
    const t = await start([copy('Monsoon floods')]);
    await t.scroll(620);
    await t.wait(300);
    const p = await t.page(1), k = p.width / 595, at = (x, y) => [p.x + x * k, p.y + y * k];
    await t.write('askdem', ...at(96, 600), 30 * k, { color: '#0f6cbd', size: 2.2 });
    await t.write('send', ...at(96, 640), 30 * k, { color: '#0f6cbd', size: 2.2 });
    const [x, y] = at(84, 598);
    await t.pen([ring({ x: x - 16, y: y - 8, w: 330 * k, h: 86 * k }, 30, 22)], { color: '#1f1f1f', size: 1.8 });
    await t.w.waitForSelector('.circle-select-chip');
    await t.take('circle', { ink: [x - 90, y - 60, 330 * k + 250, 86 * k + 130], chip: '.circle-select-chip' });
    await t.quit();
  },
  // Your own lined pages, full of writing, with one more being added.
  async addpage() {
    const t = await start([], { w: 1280, h: 860 });
    await t.w.evaluate(() => window.__app.newDocument({ kind: 'pages', template: 'lined', size: 'A4', landscape: false, count: 2 }));
    await t.wait(1500);
    await t.w.locator('.titlebar button[title^="Pages and contents"]').click();
    await t.wait(800);
    for (const [n, lines] of [[1, ['l1', 'l2', 'l3', 'l4', '', 'l5']], [2, ['l6', 'l7', '', 'm1', 'm2', '', '', '', '', '', '', '', '', '', '', '', '', '', 'l8', '', 'b1', 'b2']]]) {
      await t.w.evaluate(n => { window.__app.view.page = n; }, n);
      await t.wait(500);
      for (const [i, word] of lines.entries()) {
        if (!word) continue;
        let p = await t.page(n), k = p.width / 595, y = p.y + (72 + 24 * (n === 1 ? 2 + i * 1 : 1 + i)) * k;
        if (y > 700) { await t.scroll(await t.w.evaluate(() => window.__app.el.container.scrollTop) + 420); await t.wait(400); p = await t.page(n); y = p.y + (72 + 24 * (n === 1 ? 2 + i : 1 + i)) * k; }
        await t.write(word, p.x + (i ? 84 : 72) * k, y - 0.66 * (i ? 25 : 29) * k, (i ? 25 : 29) * k, { color: i && word !== 'l6' ? '#1f1f1f' : '#0f6cbd', size: i ? 1.7 : 2.1 });
      }
    }
    await t.w.evaluate(() => { const c = window.__app.el.container; c.scrollTop = c.scrollHeight; });
    await t.wait(1300);
    await t.noToast();
    await t.w.locator('.add-page').hover();
    await t.take('addpage', { side: '.sidebar', button: '.add-page', thumbs: '.thumbs' });
    await t.quit();
  },
  // Find, in handwriting.
  async findhand() {
    const t = await start([copy('Monsoon floods')]);
    await t.scroll(620);
    await t.wait(300);
    const p = await t.page(1), k = p.width / 595, at = (x, y) => [p.x + x * k, p.y + y * k];
    await t.write('askdem', ...at(96, 596), 32 * k, { color: '#0f6cbd', size: 2.4 });
    await t.write('send', ...at(96, 640), 32 * k, { color: '#0f6cbd', size: 2.4 });
    await t.off();
    await t.key('Control+f');
    await t.w.keyboard.type('maps');
    await t.w.waitForSelector('.hw-mark', { timeout: 60000 });
    await t.wait(600);
    const m = await t.w.locator('.hw-mark').boundingBox();
    await t.take('findhand', { bar: '.findbar', ink: [p.x + 60 * k, m.y - 92, 400 * k, 170], mark: '.hw-mark' });
    await t.quit();
  },
  async math() {
    const t = await start([], { w: 1280, h: 960 });
    await t.w.evaluate(() => window.__app.newDocument({ kind: 'pages', template: 'blank', size: 'A4', landscape: false, count: 1 }));
    await t.wait(1200);
    await t.key('a', 'Control+e');
    await t.w.waitForSelector('dialog textarea');
    await t.w.locator('dialog textarea').fill('Q = \\frac{1}{n} \\, A \\, R^{2/3} \\sqrt{S}');
    await t.wait(1000);
    await t.take('mathdlg', { dialog: 'dialog[open]' });
    await t.w.locator('dialog .btn.primary').click();
    await t.wait(900);
    await t.key('Control+Shift+g');
    await t.w.waitForSelector('dialog');
    await t.w.locator('dialog input.mono').first().fill('3sin(x) + 1');
    await t.wait(700);
    await t.w.locator('dialog .btn.primary').click();
    await t.wait(900);
    await t.w.evaluate(() => {
      const l = window.__app.ann.layers.get(0), o = k => l.canvas.getObjects().find(x => x.kind === k), eq = o('equation'), g = o('graph');
      eq.scaleToWidth(230); eq.set({ left: 70, top: 90, originX: 'left', originY: 'top' }); eq.setCoords();
      g.scaleToWidth(400); g.set({ left: 90, top: 190, originX: 'left', originY: 'top' }); g.setCoords();
      l.canvas.discardActiveObject(); l.canvas.requestRenderAll();
    });
    await t.off();
    await t.wait(500);
    const p = await t.page(1), k = p.width / 595;
    await t.take('math', { page: [p.x + 40 * k, p.y + 50 * k, 480 * k, 410 * k] });
    await t.quit();
  },
  // Shapes, ruler, measuring, stamps and a signature on one page.
  async tools() {
    const t = await start([], { w: 1280, h: 900 });
    await t.w.evaluate(() => window.__app.newDocument({ kind: 'pages', template: 'grid', size: 'A4', landscape: false, count: 1 }));
    await t.wait(1200);
    const p = await t.page(1), k = p.width / 595, at = (x, y) => [p.x + x * k, p.y + y * k];
    await t.w.evaluate(() => window.__app.placeStamp({ text: 'Approved', color: '#0e7a0d', name: 'Approved' }));
    await t.wait(500);
    await t.w.evaluate(() => window.__app.placeStamp({ text: 'Reviewed', color: '#0f6cbd', name: 'Reviewed', date: true }));
    await t.wait(500);
    await t.w.evaluate(() => {
      const l = window.__app.ann.layers.get(0), [a, b] = l.canvas.getObjects();
      a.scaleToWidth(170); a.set({ left: 60, top: 60, angle: -6, originX: 'left', originY: 'top' }); a.setCoords();
      b.scaleToWidth(180); b.set({ left: 330, top: 40, angle: 5, originX: 'left', originY: 'top' }); b.setCoords();
      l.canvas.discardActiveObject(); l.canvas.requestRenderAll(); l.commit();
    });
    const shape = async (kind, color, a, b, fill = false) => {
      await t.w.evaluate(([kind, color, fill]) => { const s = window.__app.debugToolSettings().shape; s.kind = kind; s.color = color; s.fill = fill; s.size = 2.5; s.snap = false; if (window.__app.ann.toolName !== 'shape' || !window.__app.ann.annotating) { window.__app.rail.quiet = true; window.__app.useTool('shape'); } }, [kind, color, fill]);
      await t.w.mouse.move(...at(...a)); await t.w.mouse.down(); await t.w.mouse.move(...at(...b), { steps: 6 }); await t.w.mouse.up(); await t.wait(150);
    };
    await shape('rect', '#c4314b', [70, 170], [210, 270], true);
    await shape('ellipse', '#8a3ffc', [250, 165], [380, 275]);
    await shape('triangle', '#e8730c', [420, 165], [530, 272], true);
    await shape('arrow', '#0e7a0d', [214, 220], [246, 220]);
    await t.w.evaluate(() => { window.__app.debugToolSettings().measure.mode = 'distance'; window.__app.useTool('measure'); });
    await t.w.mouse.move(...at(70, 312)); await t.w.mouse.down(); await t.w.mouse.move(...at(384, 312), { steps: 8 }); await t.w.mouse.up(); await t.wait(200);
    await t.write('sign', ...at(344, 404), 40 * k, { color: '#173f8f', size: 1.8 });
    await t.w.evaluate(() => window.__app.toggleRuler(true));
    await t.wait(300);
    const r = await t.w.locator('.ruler').boundingBox(), [rx, ry] = at(60, 352);
    await t.w.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await t.w.mouse.down(); await t.w.mouse.move(rx + r.width / 2 - 20, ry + r.height / 2, { steps: 8 }); await t.w.mouse.up();
    await t.pen([curve([[rx + 20, ry + 1], [rx + 180, ry + 1], [rx + 330, ry + 1]], 12)], { color: '#1f1f1f', size: 2.4 });
    await t.wait(300);
    await t.noToast();
    await t.take('tools', { page: [p.x + 30 * k, p.y + 24 * k, 535 * k, 460 * k] });
    await t.quit();
  },
  // A scan that became searchable.
  async ocr() {
    const b = await browser(), pg = await b.newPage({ viewport: { width: 827, height: 1169 }, deviceScaleFactor: 3 });
    await pg.setContent(`<body style="margin:0;background:#f3efe4"><div style="transform:rotate(-.5deg);padding:92px 96px;font:24px/1.62 'Courier New',monospace;color:#2b2a28"><b style="font-size:32px">Field survey report</b><br><br>Site: left bank embankment, km 12.4<br>Visited: 14 August 2024<br><br>The embankment was under water for about 300 m during the night of 12 August. The water on the fields behind it was 1.2 m deep. The foot of the embankment is washed away near the sluice gate, and people saw water coming through two days before.<br><br>Repair of the embankment should start before the next monsoon.<br><br>Seen by: S. Karim</div></body>`);
    const jpg = await pg.screenshot({ type: 'jpeg', quality: 80 });
    await pg.setContent(`<body style="margin:0"><img style="width:100vw" src="data:image/jpeg;base64,${jpg.toString('base64')}">`);
    const f = path.join(work, 'Field survey scan.pdf');
    await pg.pdf({ path: f, width: '8.27in', height: '11.68in', printBackground: true });
    await b.close();
    const t = await start([f]);
    await t.w.locator('#toast button', { hasText: 'Make searchable' }).click({ timeout: 15000 });
    await t.w.waitForFunction(() => /made searchable/.test(document.getElementById('toast')?.textContent ?? ''), null, { timeout: 120000 });
    await t.noToast();
    await t.key('Control+f');
    await t.w.keyboard.type('embankment');
    await t.key('Enter');
    await t.wait(1300);
    await t.scroll(60);
    await t.wait(500);
    const p = await t.page(1);
    const bar = await t.w.addStyleTag({ content: '.findbar { visibility: hidden; }' });
    await t.take('ocr-page', { page: [p.x, Math.max(48, p.y), p.width, H - Math.max(48, p.y)] });
    await bar.evaluate(e => e.remove());
    await t.take('ocr', { bar: '.findbar', page: [p.x, Math.max(48, p.y), p.width, H - Math.max(48, p.y)] });
    await t.quit();
  },
  // Writing while a lecture is recorded, and hearing it again.
  async audio() {
    const t = await start([copy('Monsoon floods')]);
    await t.scroll(1290);
    await t.wait(600);
    const p = await t.page(2), k = p.width / 595, at = (x, y) => [p.x + x * k, p.y + y * k];
    await t.key('Control+Shift+R');
    await t.w.waitForSelector('.audiobar.recording');
    await t.wait(1500);
    await t.write('lec1', ...at(238, 119), 25 * k, { color: '#0f6cbd', size: 1.9 });
    await t.wait(2600);
    await t.write('lec2', ...at(238, 143), 25 * k, { color: '#0f6cbd', size: 1.9 });
    await t.wait(2600);
    await t.noToast();
    await t.take('audio-rec', { bar: '.audiobar' });
    await t.w.click('.ab-stop');
    await t.wait(700);
    await t.off();
    await t.noToast();
    const [x, y] = at(238, 119);
    const spot = HAND.lec1.s[0][3];
    await t.w.mouse.click(x + spot[0] * 25 * k, y + spot[1] * 25 * k);
    await t.w.waitForSelector('.audiobar.playing');
    await t.wait(2900);
    await t.w.mouse.move(p.x + 30, p.y + 700);
    await t.take('audio', { bar: '.audiobar', figure: [p.x + 40 * k, at(0, 115.5)[1], p.width - 80 * k, 244.5 * k] });
    await t.quit();
  },
  // Words covered to test yourself; one is being peeked at.
  async cover() {
    const t = await start([copy('Monsoon floods')]);
    await t.scroll(560);
    await t.wait(300);
    const cover = async (a, b) => { await t.select(a, b); await t.w.locator('.textbar button[aria-label="Cover"]').click(); await t.wait(250); };
    await cover('observed peaks', 'observed peaks');
    await cover('412 km', '412 km');
    await cover('left bank', 'left bank');
    await cover('two weeks', 'two weeks');
    const c = await t.words('412 km');
    await t.w.mouse.click(c.x + c.w / 2, c.y + c.h / 2);
    await t.wait(300);
    const p = await t.page(1), a = await t.words('Results'), z = await t.words('warnings help');
    await t.take('cover', { text: [p.x + 62 * p.width / 595 - 30, a.y - 26, 471 * p.width / 595 + 60, z.y + z.h - a.y + 54], peek: [c.x, c.y, c.w, c.h] });
    await t.quit();
  },
  // Two papers side by side, on dark pages.
  async dark() {
    const second = copy('Water levels');
    const t = await start([copy('Monsoon floods')], { dark: true, w: 1360, h: 860 });
    await t.w.evaluate(f => window.__app.openPath(f), second);
    await t.wait(1500);
    await t.w.evaluate(() => window.__app.setPageColor('dark'));
    await t.key('Control+\\');
    await t.wait(500);
    await t.w.locator('.split-pick-row', { hasText: 'Monsoon' }).click();
    await t.wait(1700);
    await t.w.evaluate(() => { window.__app.view.page = 2; });
    await t.wait(900);
    await t.noToast();
    await t.take('dark');
    await t.quit();
  },
  async canvas() {
    const t = await start([], { w: 1280, h: 800 });
    await t.w.evaluate(() => window.__app.newDocument({ kind: 'canvas', template: 'dotted' }));
    await t.wait(1200);
    const x = 170, y = 250, c = (pts, color, size = 3, n = 18) => t.pen([curve(pts.map(([a, b]) => [x + a, y + b]), n, 0.6)], { color, size });
    await c([[0, 20], [90, 14], [170, 60], [250, 190], [360, 262], [470, 270], [570, 222], [640, 120], [700, 40], [800, 18], [900, 22]], '#1f1f1f', 4);
    await c([[206, 118], [420, 119], [642, 117]], '#0f6cbd', 3.5);
    for (const [a, b, d] of [[262, 142, 372], [300, 170, 540], [350, 200, 520], [420, 230, 500]]) await c([[a, b], [(a + d) / 2, b - 5], [d, b]], '#6cc4ff', 2.4, 10);
    await t.write('wl', x + 690, y + 62, 60, { color: '#0f6cbd', size: 2.6 });
    await t.pen(arrow([x + 760, y + 118], [x + 710, y + 130], [x + 652, y + 120]), { color: '#0f6cbd', size: 2.6 });
    await t.write('bed', x + 330, y + 300, 60, { color: '#1f1f1f', size: 2.6 });
    await t.write('steep', x + 20, y + 150, 48, { color: '#c4314b', size: 2.4 });
    await t.pen(arrow([x + 150, y + 150], [x + 184, y + 132], [x + 200, y + 104]), { color: '#c4314b', size: 2.4 });
    await t.write('deep', x + 392, y + 138, 44, { color: '#8a3ffc', size: 2.2 });
    await t.off();
    await t.wait(500);
    await t.noToast();
    await t.take('canvas', { sheet: [70, 150, 1140, 560] });
    await t.quit();
  },
  // The menu of a page in the sidebar.
  async pages() {
    const t = await start([copy('Monsoon floods')], { w: 1280, h: 860 });
    await t.w.locator('.titlebar button[title^="Pages and contents"]').click();
    await t.wait(900);
    await t.w.locator('.thumb').nth(1).click({ button: 'right' });
    await t.wait(300);
    await t.take('pages', { side: '.sidebar', menu: '.menu', thumbs: '.thumbs' });
    await t.quit();
  },
  async start() {
    const t = await start([], { w: 1180, h: 760 });
    await t.take('start', { card: '.start-hero' });
    await t.quit();
  },

  // ---------------------------------------------------------------- notes
  async notes() {
    const t = await notes();
    await t.open('Research plan');
    await t.take('notes', { left: '.nv-left', main: '.nv-main', right: '.nv-right' });
    await t.quit();
  },
  // Equations, and a picture with the handle at its corner.
  async notemath() {
    const t = await notes({ w: 1280, h: 900 });
    await t.open('The haor from space', '');
    await t.w.waitForSelector('.nv-editor .md-math svg');
    await t.wait(900);
    await t.w.locator('.nv-editor .md-pic').hover();
    await t.wait(400);
    await t.take('notemath', { main: '.nv-main', doc: '.nv-doc', picture: '.nv-editor .md-pic', format: '.nv-format' });
    await t.quit();
  },
  async notehand() {
    const t = await notes();
    await t.open('Week 3', 'Lectures');
    await t.w.locator('.nv-editor .cm-content').click();
    await t.key('Control+End');
    await t.w.locator('.nv-format button[title^="Handwriting"]').click();
    await t.w.waitForSelector('.dp.editing');
    const b = await t.w.locator('.dp-sheet').boundingBox();
    const draw = async (lines, color, x, y, em) => {
      if (color) await t.w.locator(`.dp-color[title="${color} pen"]`).click();
      await t.w.evaluate(async lines => {
        const el = document.querySelector('.dp-sheet');
        el.setPointerCapture = () => {};
        for (const l of lines) {
          const ev = (type, [x, y, p], buttons) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'pen', pressure: p ?? 0.5, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons, bubbles: true, cancelable: true }));
          ev('pointerdown', l[0], 1);
          for (const p of l.slice(1)) ev('pointermove', p, 1);
          ev('pointerup', l[l.length - 1], 0);
        }
      }, em ? lines.map(s => s.map(([a, c, p]) => [x + a * em, y + c * em, p])) : lines);
      await t.wait(120);
    };
    const at = (x, y) => [b.x + x, b.y + y];
    await draw([curve([at(40, 70), at(64, 140), at(104, 186), at(170, 196), at(236, 180), at(272, 134), at(292, 68)], 16)], 'Black');
    await draw([curve([at(54, 108), at(120, 102), at(200, 111), at(280, 104)], 14)], 'Blue');
    await draw(HAND.ar.s, 'Blue', b.x + 118, b.y + 122, 48);
    await draw(arrow(at(312, 140), at(350, 134), at(392, 140)), 'Red');
    await draw(HAND.vel.s, 'Red', b.x + 304, b.y + 78, 42);
    await draw(HAND.qva.s, 'Black', b.x + 416, b.y + 104, 60);
    await t.w.locator('.dp-bar button[title="Highlighter"]').click();
    await draw([curve([at(412, 154), at(500, 156), at(610, 152)], 12)]);
    await t.wait(300);
    await t.take('notehand', { main: '.nv-main', pad: '.dp' });
    await t.quit();
  },
  async notetable() {
    const t = await notes();
    await t.open('Survey day', 'Field work');
    await t.take('notetable', { main: '.nv-main', table: '.md-tablewidget' });
    await t.w.locator('.md-tablewidget td', { hasText: 'Nikli' }).click();
    await t.w.keyboard.type(' Sadar');
    await t.wait(200);
    await t.take('notetable1', { main: '.nv-main' });
    await t.w.locator('.nv-format button[title="Table"]').click();
    await t.wait(300);
    await t.take('notetable2', { menu: '.menu', main: '.nv-main' });
    await t.quit();
  },
  async notesearch() {
    const t = await notes();
    await t.open('Research plan');
    await t.key('Control+Shift+F');
    await t.w.keyboard.type('flood');
    await t.wait(500);
    await t.take('notesearch', { left: '.nv-left' });
    await t.key('Escape', 'Control+o');
    await t.w.waitForSelector('dialog[open] input');
    await t.w.keyboard.type('ra');
    await t.wait(400);
    await t.take('notefind', { dialog: 'dialog[open]' });
    await t.quit();
  },
  async notelooks() {
    const t = await notes();
    await t.open('Research plan');
    await t.w.locator('.nv-row.folder', { hasText: 'Hydrology' }).click();
    await t.w.locator('.nv-row.folder', { hasText: 'Lectures' }).click({ button: 'right' });
    await t.w.locator('.menu .item', { hasText: 'Icon and colour' }).click();
    await t.wait(400);
    const pop = await t.w.addStyleTag({ content: '.look-pop, .lk-pop, .nf-pop { visibility: hidden; }' });
    await t.take('notelooks-list', { left: '.nv-left' });
    await pop.evaluate(e => e.remove());
    await t.take('notelooks', { left: '.nv-left', picker: '.look-pop, .lk-pop, .nf-pop' });
    await t.quit();
  },
  // A note as a PDF, and the note's menu.
  async notepdf() {
    const t = await notes({ w: 1280, h: 900 });
    await t.open('The haor from space', '');
    await t.w.waitForSelector('.nv-editor .md-math svg');
    await t.w.locator('.nv-head button[title="More"]').click();
    await t.wait(300);
    await t.take('notemenu', { menu: '.menu' });
    const target = path.join(work, 'The haor from space.pdf');
    await t.app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, target);
    await t.w.locator('.menu .item', { hasText: 'Export as PDF' }).click();
    await t.w.locator('#toast button').click({ timeout: 20000 });
    await t.w.waitForFunction(() => window.__app.view?.pageCount > 0);
    await t.wait(1500);
    await t.noToast();
    await t.w.evaluate(() => window.__app.view.setScale('page-fit'));
    await t.wait(1200);
    await t.take('notepdf', { page: '.page[data-page-number="1"]' });
    await t.quit();
  },
  // Reading on the left, writing on the right.
  async beside() {
    const t = await notes({ w: 1440, h: 900, file: copy('Monsoon floods') });
    await t.w.locator('.split-btn').click();
    await t.w.locator('.split-pick-row.note').click();
    await t.w.waitForSelector('.qs-row');
    await t.w.locator('.qs-row', { hasText: 'Reading notes' }).click();
    await t.w.waitForSelector('.split-half.has-note .cm-content');
    await t.wait(900);
    await t.mark('Simulated depths agree', 'observed peaks', 0);
    await t.scroll(20);
    await t.w.locator('.split-note .cm-content').click();
    await t.key('Control+End');
    await t.w.keyboard.type('Good summary: ');
    await t.key('Control+Shift+L', 'Enter');
    await t.wait(500);
    await t.w.mouse.move(300, 880);
    await t.noToast();
    await t.take('beside');
    await t.quit();
  },
  // The Chrome button over a web page.
  async clip() {
    const page = path.join(work, 'article.html');
    fs.writeFileSync(page, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Life in the haor: seven months of water</title><meta name="author" content="Nadia Islam"><style>body{margin:0;font:18px/1.6 Georgia,serif;color:#222;background:#fff}nav{height:56px;background:#1f4c43;color:#fff;display:flex;align-items:center;padding:0 40px;font:600 18px "Segoe UI",sans-serif;gap:32px}nav span{font-weight:400;font-size:15px;opacity:.85}article{max-width:720px;margin:36px auto}h1{font-size:40px;line-height:1.12;margin:0 0 10px}img{width:100%;border-radius:8px}.by{color:#777;font:15px "Segoe UI",sans-serif}</style></head><body><nav>Delta Stories<span>Rivers</span><span>People</span><span>Maps</span></nav><article><h1>Life in the haor: seven months of water</h1><p class="by">Nadia Islam, 12 September 2026</p><img src="/evening.svg" alt="Evening on the haor"><p>When the rivers rise in June, the fields of the north-east turn into one wide lake. Villages become islands, and boats do the work of cars, buses and school vans.</p><p>For seven months the water stays. Then it leaves behind the soil that makes the winter rice grow.</p><h2>One harvest a year</h2><p>Families plant once, in January, and hope the first flood of April comes late.</p></article></body></html>`);
    const t = await start([], { id: 'clip' });
    // A copy that may read this one page without the click on its button.
    const ext = path.join(work, 'clipper');
    fs.cpSync(path.join(root, 'clipper'), ext, { recursive: true });
    fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8')), host_permissions: ['http://127.0.0.1/*'] }));
    const { default: http } = await import('node:http');
    const server = http.createServer((q, r) => { const pic = q.url === '/evening.svg'; r.setHeader('content-type', pic ? 'image/svg+xml' : 'text/html; charset=utf-8'); r.end(fs.readFileSync(pic ? path.join(here, 'haor.svg') : page)); }).listen(0);
    const site = `http://127.0.0.1:${server.address().port}/`;
    const [web] = await Promise.all([t.app.waitForEvent('window'), t.app.evaluate(async ({ BrowserWindow, session }, a) => {
      const ses = session.fromPartition('persist:clip');
      global.ext = (await ses.extensions.loadExtension(a.ext)).id;
      const p = (global.webPage = new BrowserWindow({ width: 1180, height: 800, show: false, webPreferences: { session: ses } }));
      p.show();
      void p.loadURL(a.site);
    }, { ext, site })]);
    await web.waitForSelector('h1');
    const [pop] = await Promise.all([t.app.waitForEvent('window'), t.app.evaluate(({ BrowserWindow, session }) => {
      const b = (global.pop = new BrowserWindow({ width: 360, height: 420, show: false, useContentSize: true, frame: false, webPreferences: { session: session.fromPartition('persist:clip') } }));
      b.show();
      void b.loadURL(`chrome-extension://${global.ext}/popup.html`);
    })]);
    const tab = await t.app.evaluate(() => global.webPage.webContents.id);
    await pop.addInitScript(id => { chrome.tabs.query = async () => [{ id }]; }, tab);
    await pop.reload();
    await pop.waitForFunction(() => !document.querySelector('#note').hidden);
    await pop.evaluate(() => { const a = document.querySelector('#about'), v = document.querySelector('#preview'); a.textContent = a.textContent.replace(/127\.0\.0\.1(:\d+)?/, 'delta-stories.org'); if (v.children.length === 0) v.textContent = v.textContent.replace(/http:\/\/127\.0\.0\.1(:\d+)?/g, 'https://delta-stories.org'); });
    for (const p of [web, pop]) await p.addStyleTag({ content: '::-webkit-scrollbar { display: none; }' });
    await pop.waitForTimeout(500);
    for (const [win, name, w, h] of [[web, 'clip-page', 1180, 800], [pop, 'clip-popup', 360, 0]]) {
      const cdp = await win.context().newCDPSession(win), hh = h || Math.ceil(await win.evaluate(() => document.body.getBoundingClientRect().height));
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: hh, deviceScaleFactor: SCALE, mobile: false });
      await win.waitForTimeout(500);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(out, name + '.png'), Buffer.from(data, 'base64'));
      fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify({ w, h: hh, boxes: {} }));
      console.log('took', name);
    }
    server.closeAllConnections();
    server.close();
    await t.quit();
  },
};

/** The app on a folder of sample notes. */
async function notes({ w = 1280, h = 800, file = null } = {}) {
  const v = path.join(work, 'v' + Math.random().toString(36).slice(2, 7), 'Thesis notes');
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(v, rel)), { recursive: true }); fs.writeFileSync(path.join(v, rel), text); };
  put('Hydrology/Frequency analysis.md', '# Frequency analysis\n\nThe highest flood of each year, then a curve for each station. See [[Research plan]].\n');
  put('Hydrology/Rainfall stations.md', '# Rainfall stations\n\n35 stations, 1981 to 2023. Rain comes before the flood by three days.\n');
  put('Hydrology/Water levels.md', '# Water levels\n\nThe flood peak at gauge B came on 24 July 2022. #flood\n');
  put('Field work/Survey day.md', 'Water depth at each site, measured from the boat with [[Rainfall stations|the rain team]].\n\n| Site | Depth (m) | Time |\n| --- | ---: | --- |\n| Itna | 4.2 | 9:10 |\n| Mithamain | 3.8 | 10:25 |\n| Nikli | 5.1 | 12:05 |\n| Austagram | 4.6 | 13:40 |\n\nNext: compare with the satellite map. #todo\n');
  put('Lectures/Week 3.md', 'The flow in a channel is the ==speed times the area== of the water:\n\n');
  put('Lectures/Week 4.md', 'Roughness changes the speed.\n');
  put('Research plan.md', 'Map the **monsoon flood** of 2022 from space, and check it with [[Water levels]] from three gauges. #thesis\n\n## Data\n- Satellite images, one every 12 days\n- Daily rain from [[Rainfall stations]]\n- Method in [[Frequency analysis]]\n\n## This week\n- [x] Clean the station records\n- [ ] Draw the flood map for July #todo\n- [ ] Ask about the ==river bed survey==\n\n> Start with one district, then the rest.\n');
  put('Reading notes.md', '## Mapping monsoon floods\n\nThey map the flood along a 60 km reach, with a river model and satellite images.\n\n- Tested on the **2022 flood**\n- Mean error ==0.31 m==\n- [ ] Check their river bed data\n\n');
  put('The haor from space.md', 'Water takes in near infrared light and gives back green, so an index finds it:\n\n$$NDWI = \\frac{G - NIR}{G + NIR}$$\n\nEverything above $t = -0.02$ is water. ![[Evening on the haor.png|430]]\n\nOne evening in the haor, two days after the peak.\n');
  put('Ideas.md', 'Try two storm types for the flood of 2022.\n');
  put('.ink-pdf.json', JSON.stringify({ looks: { Hydrology: { icon: 'waves', color: '#1c7ed6' }, 'Field work': { icon: 'map', color: '#2f9e44' }, Lectures: { icon: 'study', color: '#7048e8' }, 'Ideas.md': { icon: 'idea', color: '#e6a700' }, 'Research plan.md': { icon: 'star', color: '#e03131' }, 'The haor from space.md': { icon: 'globe', color: '#1098ad' } } }));
  const b = await browser(), p = await b.newPage({ viewport: { width: 1200, height: 640 }, deviceScaleFactor: 2.5 });
  await p.goto(url(path.join(here, 'haor.svg')));
  await p.screenshot({ path: path.join(v, 'Evening on the haor.png') });
  await b.close();
  const t = await start(file ? [file] : [], { w, h });
  await t.app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, v);
  t.open = async (name, folder) => {
    if (folder) await t.w.locator('.nv-row.folder', { hasText: folder }).click();
    await t.w.locator('.nv-row', { hasText: name }).first().click();
    await t.wait(700);
  };
  if (!file) {
    await t.w.locator('.start-opt', { hasText: 'Open notes' }).click();
    await t.w.waitForSelector('.nv-row');
    await t.wait(400);
  }
  return t;
}

const names = only.length ? only : Object.keys(jobs);
for (const n of names) {
  try { await jobs[n](); } catch (e) { console.log('FAILED', n, String(e.stack ?? e).slice(0, 500)); process.exitCode = 1; }
  for (const a of running) await a.evaluate(({ app }) => app.exit(0)).catch(() => {});
  running.clear();
}
await removeWork(work);
process.exit();
