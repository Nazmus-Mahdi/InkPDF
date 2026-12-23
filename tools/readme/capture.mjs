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
      // A line is one element, with its words in pieces inside it.
      for (const line of document.querySelectorAll('.tab-pane:not([hidden]) .doc-scroll:not(.split-view) .textLayer span[style*="--font-height"]')) {
        const from = line.textContent.indexOf(phrase), to = from + phrase.length;
        if (from < 0 || seen++ < nth) continue;
        const r = document.createRange(), texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        for (let n = texts.nextNode(), at = 0; n; at += n.length, n = texts.nextNode()) {
          if (from >= at && from < at + n.length) r.setStart(n, from - at);
          if (to > at && to <= at + n.length) r.setEnd(n, to - at);
        }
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
    async pen(lines, { color = '#1f1f1f', size = 2, tool = 'pen', hold = 0, up = true, on = '.upper-canvas' } = {}) {
      await win.evaluate(([c, s, tool]) => {
        const st = window.__app.debugToolSettings();
        st[tool].color = c;
        st[tool].size = s;
        window.__app.rail.quiet = true;
        if (!window.__app.ann.annotating || window.__app.ann.toolName !== tool) window.__app.useTool(tool);
      }, [color, size, tool]);
      await win.waitForTimeout(150);
      await win.evaluate(async ([lines, hold, up, on]) => {
        for (const l of lines) {
          const el = document.elementsFromPoint(l[0][0], l[0][1]).find(e => e.matches(on));
          if (!el) { console.warn('no page under the stroke'); continue; }
          el.setPointerCapture = () => {};
          const ev = (type, [x, y, p], buttons) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'pen', pressure: p ?? 0.5, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons, bubbles: true, cancelable: true }));
          ev('pointerdown', l[0], 1);
          for (const p of l.slice(1)) ev('pointermove', p, 1);
          if (hold) await new Promise(r => setTimeout(r, hold));
          if (up) ev('pointerup', l[l.length - 1], 0);
          await new Promise(r => requestAnimationFrame(r));
        }
      }, [lines, hold, up, on]);
      await win.waitForTimeout(150);
    },
    /** A handwritten word with its top left corner at (x, y). */
    async write(word, x, y, em, opts) {
      await t.pen(HAND[word].s.map(s => s.map(([a, b, p]) => [x + a * em, y + b * em, p])), opts);
      return { x, y, w: HAND[word].w * em, h: em };
    },
    /** A new page of paper to write on, and where its points are in the window. */
    async paper(template, { landscape = false } = {}) {
      await win.evaluate(s => window.__app.newDocument(s), { kind: 'pages', template, size: 'A4', landscape, count: 1 });
      await win.waitForTimeout(1500);
      const p = await t.page(1), k = p.width / (landscape ? 842 : 595);
      return { k, at: (x, y) => [p.x + x * k, p.y + y * k] };
    },
    /** Words of the PDF to the note beside it (Q); the first time it asks for the note. */
    async quote(from, to) {
      const y = await win.evaluate(() => window.__app.el.container.scrollTop);
      await t.select(from, to);
      await t.key('q');
      await win.waitForTimeout(500);
      if (!(await win.locator('dialog[open]').count())) return;
      await t.key('Enter');
      await win.waitForTimeout(1200);
      await t.scroll(y - 70);
      await win.waitForTimeout(500);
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
  // The whole window: a paper whose handwriting plays what was said, and the note beside it whose link found its words.
  async hero() {
    const t = await notes({ w: 1280, h: 800, file: copy('Monsoon floods') });
    const go = async y => { await t.w.evaluate(y => { const a = window.__app; a.view.setScale('page-width'); const c = a.el.container, p = c.querySelector('.page[data-page-number="2"]'); c.scrollTop += p.getBoundingClientRect().top - c.getBoundingClientRect().top + y; }, y); await t.wait(900); };
    await t.scroll(1250);
    await t.wait(700);
    await t.quote('The peak follows', 'the river rises.');
    await go(30);
    await t.quote('Green light', 'near infrared is not');
    await t.quote('open water stands', 'fields and villages.');
    await t.w.locator('.split-note .cm-content').click();
    await t.key('Control+End');
    await t.w.keyboard.type('So one index finds the water:');
    await t.key('Enter', 'Enter');
    await t.w.keyboard.type('$$NDWI = \\frac{G - NIR}{G + NIR}$$');
    await t.key('Enter', 'Enter');
    await t.w.keyboard.type('Try it for ==August== too. #flood');
    await go(30);
    const p = await t.page(2), k = p.width / 595, at = (x, y) => [p.x + x * k, p.y + y * k];
    await t.w.evaluate(() => window.__app.el.container.focus());
    await t.write('lec1', ...at(246, 118), 26 * k, { color: '#c4314b', size: 2.2 });
    await t.pen(arrow(at(400, 148), at(376, 160), at(346, 162)), { color: '#c4314b', size: 2.2 });
    await t.off();
    await t.w.addStyleTag({ content: '.word-flash { animation: none !important; }' });
    await t.w.locator('.split-note .cm-content .md-wikilink, .split-note .cm-content .md-mdlink').nth(2).click();
    await t.wait(1200);
    await go(30);
    await t.noToast();
    await t.w.mouse.move(640, 795);
    const l = await t.w.locator('.split-note .cm-content .md-wikilink, .split-note .cm-content .md-mdlink').nth(2).boundingBox();
    await t.take('hero', { flash: '.word-flash', link: [l.x, l.y, l.width, l.height] });
    await t.quit();
  },

  // Handwriting made while a lecture was recorded, playing from one of its words.
  async audio() {
    const t = await start([], { w: 1280, h: 800 });
    const { at, k } = await t.paper('lined');
    await t.key('Control+Shift+R');
    await t.w.waitForSelector('.audiobar.recording');
    await t.wait(900);
    const em = 40 * k, put = (word, i) => t.write(word, ...at(74, 72 + 24 * (2 + 2 * i) - 0.62 * 40), em, { color: '#1b4db4', size: 2.7 });
    await put('lec1', 0);
    await t.wait(2300);
    await put('lec2', 1);
    await t.wait(2300);
    await put('east', 2);
    await t.wait(2600);
    await t.noToast();
    await t.w.click('.ab-stop');
    await t.wait(700);
    await t.off();
    await t.noToast();
    const [x, y] = at(74, 72 + 24 * 4 - 0.62 * 40), spot = HAND.lec2.s[0][3];
    await t.w.mouse.click(x + spot[0] * em, y + spot[1] * em);
    await t.w.waitForSelector('.audiobar.playing');
    await t.wait(1300);
    await t.w.mouse.move(40, 780);
    await t.take('audio', { bar: '.audiobar', sheet: [...at(40, 76), 548 * k, 190 * k], word: [x, y, HAND.lec2.w * em, em] });
    await t.quit();
  },

  // The three things the pen understands: rough shapes held still, a scribble over a word, and a loop around a line.
  async gestures() {
    const t = await start([], { w: 1400, h: 760 });
    const { at, k } = await t.paper('dotted', { landscape: true });
    const rough = (pts, wob = 4.6) => {
      const out = [];
      for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < 16; j++) {
        const u = j / 16, [a, b] = [pts[i], pts[i + 1]], n = out.length;
        out.push(at(a[0] + (b[0] - a[0]) * u + wob * Math.sin(n / 3.1) * Math.sin(Math.PI * u), a[1] + (b[1] - a[1]) * u + wob * Math.cos(n / 4.3) * Math.sin(Math.PI * u)).concat(0.55 + 0.12 * Math.sin(n / 5)));
      }
      out.push([...at(...pts.at(-1)), 0.4]);
      return out;
    };
    const round = (cx, cy, r) => rough(Array.from({ length: 12 }, (_, i) => { const a = -1.4 + (i / 11) * Math.PI * 2.04, q = r * (1 + 0.075 * Math.sin(i * 1.9)); return [cx + q * Math.cos(a), cy + q * 0.96 * Math.sin(a)]; }), 0.8);
    const set = (dy, dx) => [
      ['#c4314b', round(76 + dx, 108 + dy, 31)],
      ['#0f6cbd', rough([[122 + dx, 80 + dy], [184 + dx, 76 + dy], [187 + dx, 136 + dy], [125 + dx, 139 + dy], [121 + dx, 78 + dy]])],
      ['#0e7a0d', rough([[234 + dx, 74 + dy], [266 + dx, 136 + dy], [203 + dx, 139 + dy], [235 + dx, 75 + dy]])],
    ];
    for (const [color, line] of set(0, 0)) await t.pen([line], { color, size: 3 });
    for (const [color, line] of set(112, 0)) await t.pen([line], { color, size: 3, hold: 900 });
    console.log('  made', await t.w.evaluate(() => window.__app.ann.layers.get(0).canvas.getObjects().map(o => o.type + ':' + o.kind).join(' ')));
    const send = at(590, 142), em = 38 * k;
    await t.write('wrong', ...at(298, 144), 40 * k, { color: '#1f1f1f', size: 2.8 });
    await t.write('qva', ...send, em, { color: '#1b4db4', size: 2.9 });
    await t.pen([ring({ x: send[0], y: send[1] + 4 * k, w: HAND.qva.w * em, h: em }, 30 * k, 22 * k)], { color: '#1f1f1f', size: 2.4 });
    // The Select button goes with the next press; the picture shows it together with the scribble.
    await t.w.waitForSelector('.circle-select-chip');
    await t.w.evaluate(() => { const c = document.querySelector('.circle-select-chip'); c.after(c.cloneNode(true)); });
    const w = HAND.wrong.w * 40, zig = Array.from({ length: 13 }, (_, i) => [290 + (i / 12) * (w + 14), i % 2 ? 138 + 5 * Math.sin(i) : 190 + 4 * Math.cos(i * 2)]);
    await t.pen([curve(zig.map(p => at(...p)), 9, 0.6)], { color: '#c4314b', size: 3, up: false });
    await t.wait(200);
    await t.take('gestures', { sheet: [...at(20, 44), 806 * k, 244 * k], rough: [...at(40, 70), 240 * k, 74 * k], neat: [...at(40, 182), 240 * k, 74 * k] });
    await t.quit();
  },

  // Find, on a page that is all handwriting.
  async findhand() {
    const t = await start([], { w: 1180, h: 860 });
    const { at, k } = await t.paper('lined');
    for (const [i, word] of ['l1', '', 'l2', 'l3', 'l4', '', 'l5', 'l7', '', 'm1', 'm2'].entries()) {
      if (word) await t.write(word, ...at(i ? 78 : 66, 72 + 24 * (1 + i) - 0.66 * (i ? 26 : 31)), (i ? 26 : 31) * k, { color: i ? '#1f1f1f' : '#0f6cbd', size: i ? 1.8 : 2.4 });
    }
    await t.off();
    await t.key('Control+f');
    await t.w.keyboard.type('water');
    await t.w.waitForSelector('.hw-mark', { timeout: 60000 });
    await t.wait(900);
    await t.key('Enter', 'Enter');
    await t.wait(1200);
    await t.noToast();
    const bar = await t.w.addStyleTag({ content: '.findbar { visibility: hidden; }' });
    await t.take('findhand-page', { sheet: [...at(34, 50), 470 * k, 320 * k], mark: '.hw-mark' });
    await bar.evaluate(e => e.remove());
    await t.take('findhand', { bar: '.findbar' });
    await t.quit();
  },

  // The title of a PDF being typed over: before, and with one of its words changed.
  async edit() {
    const t = await start([copy('Monsoon floods')], { w: 1180, h: 760 });
    await t.scroll(0);
    await t.wait(400);
    const p = await t.page(1), k = p.width / 595, sheet = [p.x + 40 * k, p.y + 34 * k, 515 * k, 218 * k];
    await t.take('edit-before', { sheet });
    await t.key('Control+Shift+E');
    await t.w.waitForSelector('.et-line');
    await t.w.locator('.et-line[aria-label*="Mapping"]').first().click();
    const v = await t.w.locator('.et-input').inputValue(), at = v.indexOf('monsoon');
    await t.w.locator('.et-input').fill(v.replace('monsoon', 'spring'));
    await t.key('Home');
    for (let i = 0; i < at + 6; i++) await t.w.keyboard.press('ArrowRight');
    for (let i = 0; i < 6; i++) await t.w.keyboard.press('Shift+ArrowLeft');
    await t.wait(300);
    await t.noToast();
    await t.take('edit', { sheet, line: '.et-input' });
    await t.key('Enter');
    await t.wait(1500);
    await t.w.locator('.et-bar .btn.primary, .et-bar button', { hasText: 'Done' }).click();
    await t.wait(900);
    await t.noToast();
    await t.take('edit-after', { sheet });
    await t.quit();
  },

  // The laser around a figure on a dark page, held still while its picture is taken, with the dot that is the pointer.
  async laser() {
    const t = await start([copy('Monsoon floods')], { dark: true });
    await t.w.evaluate(() => window.__app.setPageColor('dark'));
    await t.scroll(1290);
    await t.wait(900);
    const p = await t.page(2), k = p.width / 595, at = (x, y) => [p.x + x * k, p.y + y * k];
    await t.w.evaluate(() => { window.__app.rail.quiet = true; window.__app.useTool('laser'); });
    await t.wait(300);
    const loop = curve([at(150, 262), at(214, 306), at(330, 292), at(396, 218), at(352, 147), at(262, 142), at(206, 196), at(232, 262), at(330, 300), at(452, 268)], 10);
    await t.w.evaluate(async pts => {
      const el = document.elementsFromPoint(...pts[0]).find(e => e.classList?.contains('upper-canvas')), real = performance.now.bind(performance);
      let still = null;
      performance.now = () => still ?? real();
      el.setPointerCapture = () => {};
      const ev = (type, [x, y], buttons) => el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'mouse', clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, buttons, bubbles: true, cancelable: true }));
      ev('pointerdown', pts[0], 1);
      const from = real();
      for (let i = 1; i < pts.length; i++) { still = from + (i / pts.length) * 1330; ev('pointermove', pts[i], 1); }
      const [, url, x, y] = /url\("([^"]+)"\) (\d+) (\d+)/.exec(el.style.cursor), dot = new Image(), end = pts.at(-1);
      dot.src = url;
      dot.style.cssText = `position:fixed;z-index:99;left:${end[0] - x}px;top:${end[1] - y}px;pointer-events:none`;
      document.body.append(dot);
      await dot.decode();
    }, loop.map(([x, y]) => [x, y]));
    await t.wait(500);
    await t.take('laser-bar', { bar: '.mini-bar' });
    await t.w.addStyleTag({ content: '.mini-bar { visibility: hidden; }' });
    await t.take('laser', { figure: [p.x + 36 * k, at(0, 126.5)[1], p.width - 80 * k, 231.5 * k] });
    await t.quit();
  },

  // Words of the PDF as quotes in the note beside it, and the jump back to them.
  async quote() {
    const t = await notes({ w: 1280, h: 800, file: copy('Monsoon floods') });
    await t.scroll(330);
    await t.wait(400);
    await t.quote('Simulated depths', 'observed peaks');
    await t.quote('The flooded area', 'embankment is lowest.');
    await t.quote('Water stayed', 'the river fell.');
    await t.w.evaluate(() => window.__app.view.setScale('page-width'));
    await t.wait(900);
    await t.w.addStyleTag({ content: '.word-flash { animation: none !important; }' });
    await t.w.locator('.split-note .cm-content .md-wikilink, .split-note .cm-content .md-mdlink').nth(2).click();
    await t.wait(1400);
    await t.noToast();
    await t.w.mouse.move(640, 795);
    const p = await t.page(1), k = p.width / 595, a = await t.words('Results'), z = await t.words('warnings help');
    const link = await t.w.locator('.split-note .cm-content .md-wikilink, .split-note .cm-content .md-mdlink').nth(2).boundingBox(), n = await t.w.locator('.split-note .cm-content').boundingBox();
    await t.take('quote', { text: [p.x + 40 * k, a.y - 11 * k, 515 * k, z.y + z.h - a.y + 26 * k], flash: '.word-flash', link: [link.x, link.y, link.width, link.height], note: '.split-note', content: [n.x, n.y, n.width, n.height] });
    await t.quit();
  },

  // Highlights covered to test yourself, one of them uncovered.
  async quiz() {
    const t = await start([copy('Monsoon floods')]);
    await t.scroll(560);
    await t.wait(400);
    await t.mark('observed peaks', 'observed peaks');
    await t.mark('412 km', '412 km', 1);
    await t.mark('left bank', 'left bank', 2);
    await t.mark('two weeks', 'two weeks', 3);
    await t.w.evaluate(() => { getSelection().removeAllRanges(); window.__app.toggleQuiz(); });
    await t.wait(300);
    const c = await t.words('412 km');
    await t.w.mouse.click(c.x + 14, c.y + c.h / 2);
    await t.wait(300);
    await t.noToast();
    const p = await t.page(1), a = await t.words('Results'), z = await t.words('warnings help');
    await t.take('quiz', { bar: '.mini-bar', text: [p.x + 62 * p.width / 595 - 30, a.y - 26, 471 * p.width / 595 + 60, z.y + z.h - a.y + 54] });
    await t.quit();
  },

  // A page being read aloud, at its title.
  async readaloud() {
    const t = await start([copy('Monsoon floods')], { w: 1280, h: 860 });
    await t.scroll(0);
    await t.wait(400);
    await t.w.evaluate(() => { void window.__app.readAloud(); });
    await t.w.waitForSelector('.say-now');
    await t.wait(400);
    await t.noToast();
    const p = await t.page(1), k = p.width / 595;
    await t.take('readaloud', { bar: '.mini-bar', sheet: [p.x + 44 * k, p.y + 30 * k, 507 * k, 330 * k] });
    await t.quit();
  },

  // Big letters in the strip below, small ones on the page.
  async zoombox() {
    const t = await start([copy('Monsoon floods')], { w: 900, h: 760 });
    await t.scroll(560);
    await t.wait(400);
    await t.w.evaluate(() => { window.__app.rail.quiet = true; window.__app.useTool('pen'); const s = window.__app.debugToolSettings().pen; s.color = '#c4314b'; s.size = 1.3; });
    await t.key('z');
    await t.w.waitForSelector('.zb-live');
    const p = await t.page(1), k = p.width / 595, r = await t.words('early');
    await t.w.evaluate(([x, y]) => window.__app.zb.moveTo(0, x, y), [120, (r.y - p.y) / k + 41]);
    await t.wait(900);
    const s = await t.w.locator('.zb-live').boundingBox(), em = 58;
    await t.pen(HAND.again.s.map(l => l.map(([a, b, q]) => [s.x + 34 + a * em, s.y + 52 + b * em, q])), { on: '.zb-live', color: '#c4314b', size: 1.3 });
    await t.wait(600);
    await t.noToast();
    await t.take('zoombox', { strip: '.zoombox', frame: '.zb-frame', lines: [p.x + 48 * k, r.y - 9 * k, 499 * k, 108 * k] });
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
    await t.take('ocr', { bar: '.findbar' });
    await t.quit();
  },

  // A sheet without edges, with ink, an equation and a picture on it.
  async canvas() {
    const b = await browser(), pg = await b.newPage({ viewport: { width: 1200, height: 640 }, deviceScaleFactor: 2.5 });
    await pg.goto(url(path.join(here, 'haor.svg')));
    const pic = (await pg.screenshot()).toString('base64');
    await b.close();
    const t = await start([], { w: 1500, h: 860 });
    await t.w.evaluate(() => window.__app.newDocument({ kind: 'canvas', template: 'dotted' }));
    await t.wait(1200);
    const x = 200, y = 250, c = (pts, color, size = 3, n = 18) => t.pen([curve(pts.map(([a, b]) => [x + a, y + b]), n, 0.6)], { color, size });
    await c([[0, 20], [90, 14], [170, 60], [250, 190], [360, 262], [470, 270], [570, 222], [640, 120], [700, 40], [800, 18], [960, 26], [1090, 20]], '#1f1f1f', 4);
    await c([[206, 118], [420, 119], [642, 117]], '#0f6cbd', 3.5);
    for (const [a, b, d] of [[262, 142, 372], [300, 170, 540], [350, 200, 520], [420, 230, 500]]) await c([[a, b], [(a + d) / 2, b - 5], [d, b]], '#6cc4ff', 2.4, 10);
    await t.write('wl', x + 700, y + 72, 60, { color: '#0f6cbd', size: 2.6 });
    await t.pen(arrow([x + 770, y + 128], [x + 720, y + 138], [x + 654, y + 122]), { color: '#0f6cbd', size: 2.6 });
    await t.write('bed', x + 330, y + 300, 60, { color: '#1f1f1f', size: 2.6 });
    await t.write('steep', x + 4, y + 160, 48, { color: '#c4314b', size: 2.4 });
    await t.pen(arrow([x + 140, y + 158], [x + 184, y + 138], [x + 204, y + 108]), { color: '#c4314b', size: 2.4 });
    await t.write('deep', x + 392, y + 138, 44, { color: '#8a3ffc', size: 2.2 });
    await t.write('rice', x + 760, y - 62, 52, { color: '#0e7a0d', size: 2.4 });
    await t.write('boats', x + 850, y + 440, 46, { color: '#8a3ffc', size: 2.3 });
    await t.pen(arrow([x + 420, y + 366], [x + 380, y + 400], [x + 300, y + 416]), { color: '#1f1f1f', size: 2.4 });
    await t.key('Control+e');
    await t.w.waitForSelector('dialog textarea');
    await t.w.locator('dialog textarea').fill('Q = \\frac{1}{n} \\, A \\, R^{2/3} \\sqrt{S}');
    await t.wait(1000);
    await t.w.locator('dialog .btn.primary').click();
    await t.wait(900);
    await t.w.evaluate(async pic => { await window.__app.insertImage(await (await fetch('data:image/png;base64,' + pic)).blob()); }, pic);
    await t.wait(900);
    await t.w.evaluate(() => {
      const l = [...window.__app.ann.layers.values()][0], o = k => l.canvas.getObjects().find(x => x.kind === k), eq = o('equation'), im = o('image');
      const put = (o, w, x, y) => { const s = l.toScene(x, y), e = l.toScene(x + w, y); o.scaleToWidth(e.x - s.x); o.set({ left: s.x, top: s.y, originX: 'left', originY: 'top' }); o.setCoords(); };
      put(eq, 300, 150, 640); put(im, 330, 1040, 480);
      l.canvas.discardActiveObject(); l.canvas.requestRenderAll();
    });
    await t.off();
    await t.wait(500);
    await t.noToast();
    await t.take('canvas', { sheet: [90, 130, 1340, 680] });
    await t.quit();
  },

  // ---------------------------------------------------------------- notes
  // The vaults of Obsidian on the start screen, and one of them open with notes in tabs.
  async vaults() {
    const t = await notes({ w: 1240, h: 760, obsidian: true });
    await t.w.evaluate(() => { for (const d of document.querySelectorAll('.recent-row.vault .rr-dir')) d.textContent = 'Documents\\Obsidian'; });
    await t.take('vaults-list', { list: '.recent-list' });
    await t.w.locator('.recent-row.vault', { hasText: 'Thesis notes' }).click();
    await t.w.waitForSelector('.nv-main .tab.on');
    await t.wait(900);
    await t.w.locator('.nv-main .tab', { hasText: 'Research plan' }).click();
    await t.wait(500);
    await t.key('Control+End');
    await t.wait(500);
    await t.take('vaults', { main: '.nv-main' });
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
    await draw(HAND.qva.s, 'Black', b.x + 420, b.y + 108, 52);
    await t.w.locator('.dp-bar button[title="Highlighter"]').click();
    await draw([curve([at(412, 154), at(500, 156), at(610, 152)], 12)]);
    await t.wait(300);
    await t.take('notehand', { main: '.nv-main', pad: '.dp' });
    await t.quit();
  },

  async graph() {
    const t = await notes({ graph: true });
    await t.open('Research plan');
    await t.w.locator('button[title="Graph of notes"]').click();
    await t.wait(4500);
    await t.take('graph', { graph: 'canvas.graph', dialog: 'dialog[open]' });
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
async function notes({ w = 1280, h = 800, file = null, graph = false, obsidian = false } = {}) {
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
  if (graph) {
    // Enough notes for a graph with shape, in three folders with colours of their own.
    const topics = { Hydrology: ['Peak flow', 'Return period', 'Manning', 'Rating curve', 'Travel time', 'Storage', 'Backwater'], 'Field work': ['Boat survey', 'Gauge A', 'Gauge B', 'Gauge C', 'Bank heights', 'Interviews'], Lectures: ['Week 1', 'Week 2', 'Week 5', 'Week 6', 'Exam topics'] };
    const hub = { Hydrology: 'Water levels', 'Field work': 'Survey day', Lectures: 'Week 3' };
    for (const [dir, list] of Object.entries(topics)) list.forEach((n, i) => put(`${dir}/${n}.md`, `[[${hub[dir]}]] ${i ? `[[${list[(i * 3) % list.length]}]]` : '[[Research plan]]'}${i === 2 ? ' [[Frequency analysis]]' : ''}\n`));
    for (const [i, n] of ['Flood map', 'Radar images', 'Otsu threshold', 'NDWI', 'Validation'].entries()) put(`${n}.md`, `[[The haor from space]] ${i % 2 ? '[[Research plan]]' : '[[Reading notes]]'}\n`);
  }
  const b = await browser(), p = await b.newPage({ viewport: { width: 1200, height: 640 }, deviceScaleFactor: 2.5 });
  await p.goto(url(path.join(here, 'haor.svg')));
  await p.screenshot({ path: path.join(v, 'Evening on the haor.png') });
  await b.close();
  if (obsidian) {
    const home = path.join(work, 'obsidian' + Math.random().toString(36).slice(2, 7)), more = ['Daily journal', 'Course notes'].map(n => path.join(path.dirname(v), n));
    for (const d of [home, ...more]) fs.mkdirSync(d, { recursive: true });
    const leaf = (id, file) => ({ id, type: 'leaf', state: { state: { file } } });
    put('.obsidian/workspace.json', JSON.stringify({ active: 'c', main: { children: [leaf('a', 'Research plan.md'), leaf('b', 'Reading notes.md'), leaf('c', 'Field work/Survey day.md'), leaf('d', 'The haor from space.md')] } }));
    fs.writeFileSync(path.join(home, 'obsidian.json'), JSON.stringify({ vaults: Object.fromEntries([v, ...more].map((p, i) => ['v' + i, { path: p, ts: 9 - i }])) }));
    process.env.INK_PDF_OBSIDIAN = home;
  }
  const t = await start(file ? [file] : [], { w, h });
  delete process.env.INK_PDF_OBSIDIAN;
  await t.app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, v);
  t.open = async (name, folder) => {
    if (folder) await t.w.locator('.nv-row.folder', { hasText: folder }).click();
    await t.w.locator('.nv-row', { hasText: name }).first().click();
    await t.wait(700);
  };
  if (!file && !obsidian) {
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
