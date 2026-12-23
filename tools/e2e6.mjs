// End-to-end tests of the everyday clicks: comments, voice notes and highlights open where you click
// them, pictures show in a note as soon as they are pasted, and right-click offers Copy and Paste.
// Run with `npm test` or on its own: `node tools/e2e6.mjs [section ...]`.
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { launch, openNote, openVault, root, shots, suite, waitFor } from './lib/notes-app.mjs';

process.env.INK_PDF_FAKE_MIC = '1';
const s = suite('e2e6');
const { check, work } = s;
const only = process.argv.slice(2);
const section = async (name, fn) => {
  if (only.length && !only.includes(name)) return;
  try { await fn(); } catch (err) { check(`${name} ran to the end`, false, String(err?.stack ?? err).slice(0, 600)); }
};
const shot = (w, name) => w.screenshot({ path: path.join(shots, name + '.png') });
const five = path.join(root, 'test-fixtures', 'five-pages.pdf');
const copyOf = name => { const p = path.join(work, name); fs.copyFileSync(five, p); return p; };

/** A PDF in the app, with what the checks need. */
async function pdf(file) {
  const r = await launch(path.join(work, 'pdf'), file ? [file] : []);
  const w = r.win;
  w.setDefaultTimeout(6000);
  if (file) await w.waitForSelector('.page[data-loaded] canvas', { timeout: 20000 });
  await w.waitForTimeout(500);
  const box = file ? await w.locator('.page[data-page-number="1"]').first().boundingBox() : { x: 0, y: 0 };
  return Object.assign(r, {
    at: (x, y) => [box.x + x, box.y + y],
    rail: n => w.locator(`.rail:visible .rbtn[data-tool="${n}"]`),
    card: () => w.evaluate(() => { const c = document.querySelector('.note-card'); return c && !c.hidden ? c.innerText.trim() : null; }),
    count: k => w.evaluate(k => [...window.__app.ann.layers.values()].flatMap(l => l.canvas.getObjects()).filter(o => !k || o.kind === k).length, k),
    sound: () => w.evaluate(() => { const a = window.__app.player.audio; return { playing: !a.paused && !a.ended && a.currentTime > 0, t: a.currentTime, bar: window.__app.audioBar.showing }; }),
    /** Middle of the first object of a kind, in the shown page or in the second view. */
    where: (k, split = false, page = 0) => w.evaluate(async ([k, split, page]) => {
      const ann = split ? [...window.__app.splits.values()][0].ann : window.__app.ann;
      const l = await ann.ensureLayer(page), r = l.canvas.getObjects().find(o => o.kind === k).getBoundingRect(), p = l.sceneToClient(r.left + r.width / 2, r.top + r.height / 3);
      return [p.x, p.y];
    }, [k, split, page]),
    menu: async (...labels) => { await w.locator('.titlebar button[title^="More options"]').click(); for (const l of labels) await w.locator('.menu .item', { hasText: l }).first().click(); },
    closePlayer: () => w.locator('.audiobar button[title="Close"]').click(),
    noErrors: what => check(`no errors with ${what}`, r.errors.length === 0, r.errors.slice(0, 3).join(' | ')),
  });
}
const drag = async (w, pts) => {
  await w.mouse.move(...pts[0]);
  await w.mouse.down();
  for (const p of pts.slice(1)) await w.mouse.move(...p, { steps: 6 });
  await w.mouse.up();
  await w.waitForTimeout(150);
};

// ---------------------------------------------------------------- comments
await section('comments', async () => {
  const file = copyOf('comments.pdf');
  let r = await pdf(file), w = r.win;
  await w.locator('.annot-btn').click();
  await w.waitForTimeout(300);
  await r.rail('comment').click();
  await w.mouse.click(...r.at(200, 250));
  await w.waitForSelector('dialog[open] textarea');
  await w.keyboard.type('Check this number\nand the next one');
  await w.locator('dialog[open] .btn.primary').click();
  await w.waitForTimeout(250);
  const icon = r.at(203, 240), bad = [];
  for (const tool of ['comment', 'select', 'pen', 'highlighter', 'shape', 'text', 'voice']) {
    if (tool !== 'comment') await r.rail(tool).click(); // on already: a click would turn it off
    const n = await r.count();
    await w.mouse.move(...r.at(500, 600));
    await w.mouse.click(...icon);
    await w.waitForTimeout(200);
    if (!(await r.card())?.includes('Check this number') || (await r.count()) !== n || await w.locator('dialog[open]').count()) bad.push(tool);
    await w.keyboard.press('Escape');
    await w.waitForTimeout(80);
    if ((await r.card()) !== null || !(await w.evaluate(() => window.__app.ann.annotating))) bad.push(tool + ' (Esc)');
  }
  check('one click opens a comment with every tool, adds nothing, and Esc closes it', !bad.length, bad.join(', '));
  await r.rail('pen').click();
  await drag(w, [icon, [icon[0] + 60, icon[1] + 30], [icon[0] + 120, icon[1]]]);
  check('a pen stroke can still start on a comment', (await r.count('ink')) === 1 && (await r.card()) === null);
  await w.keyboard.press('Control+z');
  await w.waitForTimeout(250);
  await r.rail('select').click();
  const left = () => w.evaluate(() => window.__app.ann.layers.get(0).canvas.getObjects().find(o => o.kind === 'comment').left), l0 = await left();
  await drag(w, [icon, [icon[0] + 40, icon[1] + 40]]);
  check('dragging a comment moves it without opening it', (await r.card()) === null && (await left()) > l0 + 10, `${l0} ${await left()}`);
  await w.keyboard.press('Control+z');
  await w.waitForTimeout(250);
  await w.locator('.rail .rbtn.done').click();
  await w.waitForTimeout(250);
  await w.mouse.move(...icon);
  await w.waitForTimeout(150);
  check('while reading, a comment shows a hand and its text as a tooltip', await w.evaluate(() => { const c = window.__app.el.container; return c.classList.contains('over-icon') && /Check this number/.test(c.title); }));
  await w.keyboard.press('p');
  await w.mouse.move(...r.at(400, 500), { steps: 3 });
  await w.waitForTimeout(150);
  check('picking a tool there takes the hand and the tooltip away', await w.evaluate(() => { const c = window.__app.el.container; return !c.title && getComputedStyle(c.querySelector('.upper-canvas')).cursor !== 'pointer'; }));
  await w.keyboard.press('Escape');
  await w.waitForTimeout(200);
  await w.mouse.click(...icon);
  await w.waitForTimeout(200);
  check('one click opens a comment while reading', (await r.card())?.includes('and the next one'), await r.card());
  await shot(w, 'comment-card');
  await w.mouse.click(...icon);
  await w.waitForTimeout(450);
  check('a second click closes it', (await r.card()) === null);
  await w.mouse.click(...icon);
  await w.locator('.note-card [title="Edit comment"]').click();
  await w.locator('dialog[open] textarea').fill('Changed');
  await w.locator('dialog[open] .btn.primary').click();
  await w.waitForTimeout(450);
  await w.mouse.click(...icon);
  await w.waitForTimeout(200);
  check('Edit in the card changes the comment, and leaves no selection frame', (await r.card())?.includes('Changed') && await w.evaluate(() => !window.__app.ann.layers.get(0).canvas.getActiveObject()), await r.card());
  await w.locator('.note-card [title="Delete comment"]').click();
  await w.waitForTimeout(150);
  const gone = await r.count('comment');
  await w.locator('#toast button').click();
  await w.waitForTimeout(300);
  check('Delete in the card removes it, and Undo brings it back', gone === 0 && (await r.count('comment')) === 1);
  await w.keyboard.press('Control+\\');
  await w.waitForTimeout(400);
  await w.locator('.split-half button', { hasText: 'This PDF' }).click();
  await w.waitForTimeout(1500);
  await w.mouse.click(...await r.where('comment', true));
  await w.waitForTimeout(250);
  check('in the second view of split view it opens for reading only', (await r.card())?.includes('Changed') && !(await w.locator('.note-card [title="Edit comment"]').count()), await r.card());
  await w.keyboard.press('Escape');
  await w.keyboard.press('Control+\\');
  await w.waitForTimeout(300);
  await r.menu('Notes', 'Notes list');
  await w.locator('.sidebar').getByText('Changed').first().click();
  await w.waitForTimeout(600);
  check('picking a comment in the notes list opens it', (await r.card())?.includes('Changed'), await r.card());
  await w.keyboard.press('Escape');
  let quick = 0;
  for (let i = 0; i < 4; i++) {
    const side = w.locator('.titlebar button[title^="Pages and contents"]');
    await side.click();
    await w.waitForTimeout(350);
    await side.click();
    await w.locator('.sidebar').getByText('Changed').first().click();
    await w.waitForTimeout(600);
    if ((await r.card())?.includes('Changed')) quick++;
    await w.keyboard.press('Escape');
  }
  check('also when it is picked the moment the list opens', quick === 4, `${quick} of 4`);
  await w.keyboard.press('Control+s');
  await w.waitForFunction(() => !window.__app.busy && !document.querySelector('.docstate').textContent);
  r.noErrors('comments');
  await r.quit();
  r = await pdf(file);
  await r.win.mouse.click(...r.at(203, 240));
  await r.win.waitForTimeout(250);
  check('it still opens after saving and reopening', (await r.card())?.includes('Changed'), await r.card());
  await r.quit();

  // Comments made in Acrobat: pdf.js shows them, with its own icons.
  const doc = await PDFDocument.create(), page = doc.addPage([595, 842]), ctx = doc.context;
  page.node.set(PDFName.of('Annots'), ctx.obj(['Comment', 'Note', 'Help', 'Key', 'Insert'].map((n, i) => ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [100 + i * 40, 600, 120 + i * 40, 620], Contents: PDFString.of('Check ' + n), T: PDFString.of('Reviewer'), Name: n, F: 4 })))));
  const acrobat = path.join(work, 'acrobat.pdf');
  fs.writeFileSync(acrobat, await doc.save());
  r = await pdf(acrobat);
  check('comments from other readers show their icons', await waitFor(() => r.win.evaluate(() => { const i = [...document.querySelectorAll('.annotationLayer img')]; return i.length === 5 && i.every(x => x.naturalWidth > 0); })));
  r.noErrors('comments from other readers');
  await r.quit();
});

// ---------------------------------------------------------------- voice notes
await section('voice', async () => {
  const file = copyOf('voice.pdf'), part = path.join(work, 'part.pdf');
  let r = await pdf(file), w = r.win;
  await w.locator('.annot-btn').click();
  await w.waitForTimeout(300);
  await r.rail('voice').click();
  await w.mouse.click(...r.at(300, 350));
  await w.waitForSelector('dialog .voice-rec');
  await w.waitForTimeout(3000);
  await w.locator('dialog[open] .btn.primary').click();
  await w.waitForTimeout(500);
  const icon = r.at(305, 338);
  await w.mouse.click(...icon);
  check('a voice note plays when clicked right after adding it', await waitFor(async () => (await r.sound()).playing, 3000) && !(await w.locator('dialog[open]').count()), JSON.stringify(await r.sound()));
  await w.mouse.click(...icon);
  await w.waitForTimeout(250);
  const paused = await r.sound();
  await w.mouse.click(...icon);
  check('another click pauses it, and the next one goes on', !paused.playing && paused.t > 0 && await waitFor(async () => (await r.sound()).playing, 2000), JSON.stringify(paused));
  await r.closePlayer();
  await r.rail('select').click();
  await w.mouse.click(...icon);
  check('it plays with one click with Select', await waitFor(async () => (await r.sound()).playing, 3000));
  await r.closePlayer();
  await w.locator('.rail .rbtn.done').click();
  await w.waitForTimeout(200);
  await w.mouse.click(...icon);
  check('and while reading', await waitFor(async () => (await r.sound()).playing, 3000));
  await r.closePlayer();
  await w.keyboard.press('F5');
  await w.waitForTimeout(900);
  const p = await r.where('voice');
  await w.mouse.move(p[0] + 3, p[1]);
  await w.mouse.move(...p);
  await w.waitForTimeout(150);
  await w.mouse.click(...p);
  check('presenting: it plays, and the page stays', await waitFor(async () => (await r.sound()).playing, 3000) && await w.evaluate(() => window.__app.view.page) === 1);
  await w.keyboard.press('Escape');
  await w.waitForTimeout(500);
  await r.app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, part);
  await r.menu('Pages', 'Extract pages');
  await w.locator('dialog[open] .btn.primary').click();
  await waitFor(() => fs.existsSync(part));
  await w.waitForFunction(() => !window.__app.busy);
  r.noErrors('voice notes');
  await r.quit();
  r = await pdf(part);
  await r.win.mouse.click(...await r.where('voice'));
  check('pages taken out to a new PDF keep their voice notes', await waitFor(async () => (await r.sound()).playing, 3000));
  await r.quit();
  r = await pdf(copyOf('other.pdf'));
  w = r.win;
  await r.app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, part);
  await r.menu('Pages', 'Add pages from PDF');
  await w.locator('dialog[open] .btn.primary').click();
  await w.waitForFunction(() => !window.__app.busy && window.__app.view.pageCount === 6);
  await w.waitForTimeout(600);
  await w.mouse.click(...await r.where('voice', false, 1));
  check('pages added from another PDF bring their voice notes', await waitFor(async () => (await r.sound()).playing, 3000));
  await r.quit();
});

// ---------------------------------------------------------------- other clicks on a page
await section('page', async () => {
  let r = await pdf(copyOf('page.pdf')), w = r.win;
  const words = async () => { const b = await w.locator('.textLayer span', { hasText: 'Selectable text' }).first().boundingBox(); return [b.x, b.y + b.height / 2]; };
  let [x, y] = await words();
  await drag(w, [[x + 4, y], [x + 200, y]]);
  await w.keyboard.press('h');
  await w.waitForTimeout(300);
  await w.mouse.click(x + 40, y);
  await w.locator('.note-card.hlmarks [data-color="#7ee081"]').click();
  await w.waitForTimeout(500);
  const fill = await w.evaluate(() => window.__app.ann.layers.get(0).canvas.getObjects().find(o => o.kind === 'texthl')?.fill);
  await w.mouse.click(x + 40, y);
  await w.locator('.note-card.hlmarks button', { hasText: 'Remove' }).click();
  await w.waitForTimeout(150);
  check('a click on a highlight changes its colour or removes it', fill === '#7ee081' && (await r.count('texthl')) === 0, fill);
  // Past the end of the line, in the margin: the whole line, not only up to the last letter touched on the way.
  const line = await w.evaluate(() => { const s = [...document.querySelectorAll('.textLayer span')].find(s => s.textContent.includes('Selectable text')), b = s.getBoundingClientRect(); return { right: b.right, left: b.left, text: s.textContent }; });
  const picked = async (from, to) => { await w.evaluate(() => getSelection().removeAllRanges()); await drag(w, [[from, y], [(from + to) / 2, y], [to, y]]); await w.waitForTimeout(100); return w.evaluate(() => getSelection().toString()); };
  const ends = [await picked(line.left + 1, line.right + 3), await picked(line.left + 1, line.right + 60), await picked(line.right - 1, line.left - 20)];
  check('selecting past either end of a line takes the whole line', ends.every(t => t === line.text), JSON.stringify(ends));
  await w.evaluate(() => getSelection().removeAllRanges());
  await w.keyboard.press('ArrowRight');
  await w.waitForTimeout(300);
  const second = await w.evaluate(() => window.__app.view.page);
  await w.keyboard.press('ArrowLeft');
  await w.waitForTimeout(300);
  check('→ and ← turn the page while reading', second === 2 && await w.evaluate(() => window.__app.view.page) === 1, String(second));
  await w.keyboard.press('Control+Shift+n');
  await w.waitForSelector('dialog.dialog[open]');
  const fonts = await w.evaluate(() => [document.body, document.querySelector('dialog.dialog[open]'), document.querySelector('dialog.dialog[open] .btn')].map(e => getComputedStyle(e).fontFamily));
  check('dialogs use the font of the rest of the app', fonts.every(f => f === fonts[0]), fonts.join(' | '));
  await w.keyboard.press('Escape');
  await w.waitForTimeout(200);
  const menu = () => w.evaluate(() => [...document.querySelectorAll('.menu .item .ml')].map(x => x.textContent));
  await w.mouse.click(...r.at(300, 400), { button: 'right' });
  await w.waitForSelector('.menu');
  const pageMenu = await menu();
  await w.locator('.menu .item').first().click();
  await w.waitForSelector('dialog[open] textarea');
  await w.keyboard.type('From the menu');
  await w.keyboard.press('Control+Enter');
  await w.waitForTimeout(300);
  check('right-click on a page adds a comment there, without leaving reading', pageMenu[0] === 'Add a comment here…' && await w.evaluate(() => window.__app.ann.layers.get(0).canvas.getObjects()[0]?.note === 'From the menu' && !window.__app.ann.annotating), pageMenu.join());
  await w.mouse.click(...await r.where('comment'), { button: 'right' });
  await w.waitForSelector('.menu');
  check('right-click on a comment: Open, Edit, Delete', (await menu()).join() === 'Open,Edit…,Delete', (await menu()).join());
  await w.keyboard.press('Escape');
  [x, y] = await words();
  await drag(w, [[x + 4, y], [x + 200, y]]);
  await w.mouse.click(x + 60, y, { button: 'right' });
  await w.waitForSelector('.menu');
  const textMenu = await menu();
  await w.locator('.menu .item', { hasText: 'Highlight' }).click();
  await w.waitForTimeout(400);
  check('right-click on selected words: Copy, and Highlight works', textMenu[0] === 'Copy' && (await r.count('texthl')) === 1, textMenu.join());
  await w.locator('.annot-btn').click();
  await w.waitForTimeout(300);
  const said = [];
  for (const t of ['comment', 'voice']) {
    await r.rail(t).click({ button: 'right' });
    await w.waitForTimeout(150);
    said.push((await w.locator('.flyout:visible').innerText()).length);
  }
  check('the options of Comment and Voice note aren’t empty', said.every(n => n > 30), said.join());
  await r.rail('text').click();
  await w.mouse.click(...r.at(150, 480));
  await w.waitForTimeout(150);
  await w.keyboard.type('Hello');
  await w.mouse.click(...r.at(500, 640));
  await w.waitForTimeout(250);
  const one = await r.count('text');
  await w.mouse.click(...r.at(500, 640));
  await w.waitForTimeout(150);
  await w.keyboard.type('Two');
  await w.keyboard.press('Escape');
  await w.waitForTimeout(150);
  check('clicking away from a text box ends it; the next click starts another', one === 1 && (await r.count('text')) === 2, `${one} ${await r.count('text')}`);
  r.noErrors('clicks on a page');
  await r.quit();
  r = await pdf();
  w = r.win;
  await w.keyboard.press('Control+Shift+N');
  await w.waitForSelector('dialog[open]');
  check('a dialog starts on its main button, so Enter answers it', await w.evaluate(() => document.activeElement?.classList.contains('primary')));
  await w.keyboard.press('Enter');
  await w.waitForTimeout(1600);
  check('a new blank PDF isn’t called a scan', !/scan/.test(await w.evaluate(() => document.getElementById('toast')?.textContent ?? '')));
  await w.keyboard.press('Control+Shift+N');
  await w.locator('dialog[open]').getByText('Infinite canvas').first().click();
  await w.locator('dialog[open] .btn.primary').click();
  await w.waitForTimeout(900);
  await w.keyboard.press('n');
  await w.mouse.click(500, 400);
  await w.waitForSelector('dialog[open] textarea');
  await w.keyboard.type('On canvas');
  await w.keyboard.press('Control+Enter');
  await w.waitForTimeout(250);
  await w.mouse.click(503, 390);
  await w.waitForTimeout(200);
  const drawing = await r.card();
  await w.keyboard.press('Escape');
  await w.locator('.annot-btn').click();
  await w.waitForTimeout(200);
  await w.mouse.click(503, 390);
  await w.waitForTimeout(200);
  check('on an infinite canvas a comment opens too, drawing or not', drawing?.includes('On canvas') && (await r.card())?.includes('On canvas'), `${drawing} | ${await r.card()}`);
  await r.quit();
});

// ---------------------------------------------------------------- words where they are printed
await section('words', async () => {
  const file = path.join(work, 'words.pdf');
  fs.copyFileSync(path.join(root, 'tools', 'fixtures', 'edit-word.pdf'), file);
  const r = await pdf(file), w = r.win;
  await w.waitForTimeout(500);
  // The printed page tells: a word's box ends where its ink ends, and only paper follows.
  const words = await w.evaluate(() => {
    const canvas = document.querySelector('.page[data-page-number="1"] canvas'), c = canvas.getBoundingClientRect(), k = canvas.width / c.width;
    const copy = Object.assign(document.createElement('canvas'), { width: canvas.width, height: canvas.height }), ctx = copy.getContext('2d');
    ctx.drawImage(canvas, 0, 0);
    const out = [];
    for (const line of [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span[style*="--font-height"]')].filter(s => s.textContent.length > 60)) {
      const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT), at = [];
      for (let n = texts.nextNode(); n; n = texts.nextNode()) for (let i = 0; i < n.length; i++) at.push([n, i]);
      for (const m of line.textContent.matchAll(/[a-z]{3,}(?= )/g)) {
        const q = document.createRange();
        q.setStart(...at[m.index]);
        q.setEnd(at[m.index + m[0].length - 1][0], at[m.index + m[0].length - 1][1] + 1);
        const b = q.getBoundingClientRect(), inked = x => {
          const d = ctx.getImageData(Math.round((x - c.left) * k), Math.round((b.top - c.top) * k), 1, Math.round(b.height * k)).data;
          for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 380) return true;
          return false;
        };
        let end = 0, start = 0;
        while (end < 12 && !inked(b.right - end)) end += 0.5;
        while (start < 12 && !inked(b.left + start)) start += 0.5;
        out.push({ word: m[0], ok: !inked(b.right + 1.2) && !inked(b.left - 1.2) && end <= 2.5 && start <= 2.5, start, end });
      }
    }
    return out;
  });
  const off = words.filter(x => !x.ok);
  check('every word can be selected where it is printed', words.length > 80 && !off.length, `${words.length} words, off: ${off.slice(0, 5).map(x => `${x.word} ${x.start}/${x.end}`).join(', ') || 'none'}`);
  const line = await w.locator('.textLayer span[style*="--font-height"]', { hasText: 'monsoon it rises fast and covers the low land near the banks. The river' }).first().boundingBox();
  const spot = await w.evaluate(() => {
    const el = [...document.querySelectorAll('.textLayer span[style*="--font-height"]')].find(s => s.textContent.startsWith('monsoon it rises')), t = [...el.querySelectorAll('*')].find(e => e.textContent.trim() === 'covers').getBoundingClientRect();
    return [t.left + t.width / 3, t.top + t.height / 2];
  });
  const selected = () => w.evaluate(() => getSelection().toString());
  await w.mouse.dblclick(...spot);
  const word = await selected();
  await w.mouse.click(...spot, { clickCount: 3 });
  const whole = await selected();
  check('double-click takes the word, triple-click the line', word.trim() === 'covers' && whole.trim() === 'monsoon it rises fast and covers the low land near the banks. The river carries water from the', JSON.stringify([word, whole]));
  await w.evaluate(() => getSelection().removeAllRanges());
  await drag(w, [[line.x + 1, spot[1]], [spot[0], spot[1]], [spot[0], spot[1] + line.height * 1.25]]);
  const two = await selected();
  check('words selected over two lines come out as they are read', /^monsoon it rises fast and covers the low land near the banks\. The river carries water from the\s?\n?hills to the sea/.test(two) && !/\n\S+ ?\n/.test(two), JSON.stringify(two));
  await w.evaluate(() => getSelection().removeAllRanges());
  await w.mouse.dblclick(...spot);
  await w.keyboard.press('h');
  await w.waitForTimeout(300);
  const marked = await w.evaluate(async () => (await window.__app.notes()).map(n => n.text));
  check('the notes list has the highlighted word, whole', marked.length === 1 && marked[0].trim() === 'covers', JSON.stringify(marked));
  // Find writes its marks into the same lines.
  const marks = () => w.evaluate(() => [...document.querySelectorAll('.textLayer .highlight')].map(m => { const x = document.createRange(); x.selectNodeContents(m); const b = x.getBoundingClientRect(); return [m.textContent, Math.round(b.left * 2), Math.round(b.right * 2)].join(); }));
  const place = q => w.evaluate(q => [...document.querySelectorAll('.textLayer ink-w')].filter(e => e.textContent.trim() === q).map(e => { const x = document.createRange(); x.setStart(e.firstChild, 0); x.setEnd(e.firstChild, q.length); const b = x.getBoundingClientRect(); return [q, Math.round(b.left * 2), Math.round(b.right * 2)].join(); }), q);
  const before = await place('monsoon');
  await w.keyboard.press('Control+f');
  await w.keyboard.type('monsoon');
  await w.waitForTimeout(700);
  const found = await marks();
  await w.keyboard.press('Escape');
  await w.waitForTimeout(400);
  const after = await place('monsoon');
  check('Find marks the words where they are, and leaves them there', before.length > 2 && found.join(' ') === before.join(' ') && after.join(' ') === before.join(' '), JSON.stringify([before, found, after]));
  r.noErrors('selecting words');
  await r.quit();
});

// ---------------------------------------------------------------- notes: pictures, bold and colours
await section('notes', async () => {
  const vault = path.join(work, 'notes');
  const r = await launch(path.join(work, 'n')), w = r.win;
  fs.mkdirSync(vault, { recursive: true });
  fs.copyFileSync(path.join(root, 'build', 'icon.png'), path.join(vault, 'my photo.png'));
  await openVault(r, vault, {
    'Aa.md': 'first line\n', 'Bb.md': 'other note\n', 'Cc.md': 'one two\n\n- item a\n- item b\n\nlast\n',
    'Md.md': 'top\n\n![one|120](my%20photo.png)\n\n[![linked](my%20photo.png)](https://example.com)\n\n![[my photo.png|90]]\n\n![gone](nope.png)\n\nend\n',
  });
  const editor = w.locator('.nv-editor .cm-content');
  const text = () => w.evaluate(() => window.__app.nv.cur?.text);
  const shown = () => editor.evaluate(e => e.innerText);
  const pictures = () => w.evaluate(() => [...document.querySelectorAll('.nv-editor .md-embed img')].map(i => (i.naturalWidth ? Math.round(i.getBoundingClientRect().width) : 0)));
  const paste = (names, words) => w.evaluate(async ([names, words]) => {
    const dt = new DataTransfer(), c = document.createElement('canvas');
    c.width = 200;
    c.height = 120;
    c.getContext('2d').fillRect(0, 0, 200, 120);
    const b = await new Promise(res => c.toBlob(res));
    for (const n of names) dt.items.add(new File([b], n, { type: 'image/png' }));
    if (words) dt.setData('text/plain', words);
    document.querySelector('.nv-editor .cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, [names, words]);
  await openNote(w, 'Aa');
  await editor.click();
  await w.keyboard.press('Control+End');
  await paste(['image.png']);
  check('a pasted picture shows at once, not its file name', await waitFor(async () => (await pictures()).join() === '200') && !(await shown()).includes('[['), await shown());
  await w.keyboard.type('under it');
  check('typing goes on below the picture', /!\[\[Pasted image \d+\.png\]\]\nunder it$/.test((await text()).trimEnd()), await text());
  await paste(['a.png', 'b.png']);
  check('several pictures can be pasted at once', await waitFor(async () => (await pictures()).join() === '200,200,200'), (await pictures()).join());
  await w.keyboard.press('ArrowUp');
  await w.waitForTimeout(150);
  check('with the cursor at a picture, its text and the picture both show', (await pictures()).length === 3 && (await shown()).includes('![[Pasted'));
  await shot(w, 'note-picture');
  await w.keyboard.press('Control+End');
  await paste(['x.png'], 'words from Word');
  await w.waitForTimeout(300);
  check('words copied from Word paste as words, not as a picture of them', (await text()).includes('words from Word') && (await text()).match(/Pasted image/g).length === 3, await text());
  await w.keyboard.press('Control+s');
  await w.waitForTimeout(400);
  await openNote(w, 'Md');
  check('![text](picture), linked pictures and widths show while editing', await waitFor(async () => (await pictures()).join() === '120,512,90'), (await pictures()).join());
  check('a picture that isn’t there says so', (await shown()).includes('Can’t find gone'), await shown());
  await w.keyboard.press('Control+e');
  check('the reading view shows the same', await waitFor(() => w.evaluate(() => [...document.querySelectorAll('.nv-reading .md-embed img')].map(i => (i.naturalWidth ? i.width : 0)).join() === '120,512,90')));
  await w.keyboard.press('Control+e');

  await openNote(w, 'Bb');
  await editor.click();
  await w.keyboard.press('Control+z');
  await w.keyboard.press('Control+z');
  check('Undo in a note just opened doesn’t bring in the note before it', (await text()) === 'other note\n', await text());
  await w.keyboard.press('Control+End');
  await w.keyboard.press('Control+b');
  await w.keyboard.type('bold');
  await w.keyboard.press('Control+b');
  await w.keyboard.type(' plain ');
  await w.keyboard.press('Control+i');
  await w.keyboard.type('it');
  await w.keyboard.press('Control+i');
  await w.keyboard.type(' end');
  check('Ctrl+B and Ctrl+I while typing: on, off, and the words are kept', (await text()).trimEnd().endsWith('**bold** plain *it* end'), await text());
  await w.keyboard.press('Control+s');
  await w.waitForTimeout(400);

  await openNote(w, 'Cc');
  await editor.click();
  await w.keyboard.press('Control+a');
  await w.keyboard.press('Control+b');
  const all = await text();
  await w.keyboard.press('Control+b');
  check('bold over several lines marks each line, and takes it off again', all === '**one two**\n\n- **item a**\n- **item b**\n\n**last**\n' && (await text()) === 'one two\n\n- item a\n- item b\n\nlast\n', all);
  await w.keyboard.press('Control+Home');
  await w.keyboard.press('Shift+End');
  for (const b of ['Text colour', 'Highlight colour']) {
    await w.locator(`.nv-format button[title="${b}"]`).click();
    await w.locator('.nf-pop .nf-swatch').nth(1).click();
    await w.waitForTimeout(120);
  }
  const look = await w.evaluate(() => { const e = [...document.querySelectorAll('.nv-editor .md-styled')].find(x => !x.querySelector('.md-styled')); const c = getComputedStyle(e); return { text: e.textContent, color: c.color }; });
  check('words with a colour and a highlight show both, and no code', !(await shown()).includes('<') && look.text === 'one two' && look.color === 'rgb(232, 89, 12)', JSON.stringify(look));
  await w.locator('.nv-format button[title="Clear formatting"]').click();
  await w.waitForTimeout(100);
  check('Clear formatting takes both away', (await text()).startsWith('one two\n'), await text());
  await editor.click({ button: 'right' });
  check('right-click in a note offers Cut, Copy and Paste', await waitFor(() => r.app.evaluate(() => globalThis.lastMenu?.items.map(i => i.role).join() === 'cut,copy,paste')));
  check('no errors in notes', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

// ---------------------------------------------------------------- writing on your own pages
await section('write', async () => {
  let r = await pdf(), w = r.win;
  await w.locator('.start-opt', { hasText: 'Create PDF' }).click();
  await w.locator('dialog[open]').getByText('Pages', { exact: true }).first().click(); // the window remembers the last kind
  await w.locator('dialog[open]').getByText('Lined').click();
  await w.locator('dialog[open] .btn.primary').click();
  await w.waitForTimeout(1200);
  await w.locator('.titlebar button[title^="Pages and contents"]').click();
  await w.waitForSelector('.thumb-frame canvas');
  await w.waitForTimeout(400);
  const place = async (x, y) => { const b = await w.locator('.tab-pane:not([hidden]) .page').first().boundingBox(); return [b.x + x, b.y + y]; };
  const dark = () => w.evaluate(() => { const c = document.querySelector('.thumb-frame canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) n += 255 - d[i]; return n; });
  const blank = await dark();
  await w.keyboard.press('p');
  await drag(w, [await place(100, 200), await place(200, 300), await place(300, 200), await place(400, 300)]);
  const seen = await waitFor(async () => (await dark()) > blank + 400, 3000);
  await w.keyboard.press('Control+z');
  check('page thumbnails show your writing, and follow Undo', seen && await waitFor(async () => (await dark()) === blank, 3000), `${blank} ${await dark()}`);
  await w.keyboard.press('Control+y');
  await w.waitForTimeout(200);
  await w.evaluate(() => { const c = window.__app.el.container; c.scrollTop = c.scrollHeight; });
  await w.locator('.add-page').click();
  await w.waitForFunction(() => window.__app.view.pageCount === 2 && !window.__app.busy);
  await w.waitForTimeout(700);
  const added = await w.evaluate(async () => {
    const n = async i => (await (await window.__app.view.doc.getPage(i)).getOperatorList()).fnArray.length;
    return { page: window.__app.view.page, tool: window.__app.ann.toolName, on: window.__app.ann.annotating, one: await n(1), two: await n(2) };
  });
  check('Add a page: one more like the last, shown, with the pen still on', added.page === 2 && added.on && added.tool === 'pen' && added.one === added.two && added.one > 1, JSON.stringify(added));
  await w.keyboard.press('Control+z');
  await w.waitForTimeout(400);
  check('Undo still reaches what was written before the page was added', await w.evaluate(() => window.__app.ann.pageObjects(0).length === 0));
  await w.keyboard.press('Control+y');
  await w.keyboard.press('Escape');
  await w.keyboard.press('Home');
  await w.waitForTimeout(400);
  const over = () => w.evaluate(() => { const c = window.__app.el.container; return c.scrollWidth - c.clientWidth; });
  await w.setViewportSize({ width: 756, height: 780 });
  const fits = await waitFor(async () => (await over()) <= 1, 3000);
  await w.setViewportSize({ width: 1280, height: 820 });
  await w.waitForTimeout(500);
  const wide = await w.evaluate(() => document.querySelector('.page').getBoundingClientRect().width);
  await w.evaluate(() => window.__app.view.setScale(2));
  await w.setViewportSize({ width: 900, height: 780 });
  await w.waitForTimeout(400);
  const own = await w.evaluate(() => window.__app.view.scale);
  check('the page fits again when the window gets narrower or wider; a zoom you picked stays', fits && wide > 600 && Math.abs(own - 2) < 0.01, `${fits} ${wide} ${own}`);
  await w.setViewportSize({ width: 1280, height: 820 });
  await w.evaluate(() => window.__app.view.setScale('auto'));
  await w.keyboard.press('p');
  await w.waitForTimeout(500);
  const before = await w.evaluate(() => window.__app.ann.pageObjects(0).join());
  await w.evaluate(([x, y]) => {
    const el = window.__app.ann.layers.get(0).canvas.upperCanvasEl;
    el.setPointerCapture = () => {};
    const ev = (type, y, button, buttons) => el.dispatchEvent(new PointerEvent(type, { pointerId: 9, pointerType: 'pen', pressure: 0.5, clientX: x, clientY: y, button, buttons, bubbles: true, cancelable: true }));
    ev('pointerdown', y - 60, 5, 32);
    for (let i = 0; i <= 12; i++) ev('pointermove', y - 60 + i * 10, -1, 32);
    ev('pointerup', y + 60, 5, 0);
  }, await place(200, 290));
  await w.waitForTimeout(200);
  check('the pen’s eraser end erases, and the pen stays picked', await w.evaluate(b => window.__app.ann.pageObjects(0).join() !== b && window.__app.ann.toolName === 'pen', before));
  await w.keyboard.press('t');
  await w.mouse.click(...await place(150, 420));
  await w.keyboard.type('Bigger');
  await w.keyboard.press('Escape');
  await w.keyboard.press('v');
  await w.locator('.selbar button[title="Larger text"]').click();
  await w.locator('.selbar button[title="Larger text"]').click();
  await w.waitForTimeout(100);
  const large = await w.evaluate(() => window.__app.ann.selection[0]?.fontSize);
  await w.locator('.selbar button[title="Smaller text"]').click();
  check('A+ and A− change the size of a text box', large === 18 && await w.evaluate(() => window.__app.ann.selection[0]?.fontSize) === 16, String(large));
  await shot(w, 'write-pages');
  r.noErrors('writing on your own pages');
  await r.quit();
  r = await pdf(five);
  check('in someone else’s PDF, Add a page shows only while annotating', !(await r.win.locator('.add-page').isVisible()));
  await r.quit();
});

// ---------------------------------------------------------------- notes: equations and the size of pictures
await section('math', async () => {
  const vault = path.join(work, 'math');
  const r = await launch(path.join(work, 'm')), w = r.win;
  fs.mkdirSync(vault, { recursive: true });
  fs.copyFileSync(path.join(root, 'build', 'icon.png'), path.join(vault, 'fig.png'));
  await openVault(r, vault, { 'Haor.md': 'start\n\nThe area is $A = \\pi r^2$, it costs $5 and $10, `$x$` is code.\n\n$$NDWI = \\frac{G - NIR}{G + NIR}$$\n\n$$\n\\sigma^2 = w_1 w_2\n(\\mu_1 - \\mu_2)^2\n$$\n\nBad: $\\frac{1$ here.\n\n![[fig.png]]\n\n| Name | Formula |\n|---|---|\n| Area | $\\pi r^2$ |\n\nend\n' });
  await openNote(w, 'Haor');
  const editor = w.locator('.nv-editor .cm-content'), text = () => w.evaluate(() => window.__app.nv.cur.text), shown = () => editor.evaluate(e => e.innerText);
  const drawn = await waitFor(async () => (await w.locator('.nv-editor .md-math svg').count()) === 4, 10000);
  check('equations are drawn while editing, also in a table; money and code are left alone', drawn && (await shown()).includes('$5 and $10') && (await shown()).includes('$x$'), await shown());
  check('one that can’t be read keeps its text and says why', await w.locator('.nv-editor .md-math.failed').count() === 1 && /can’t be read/.test(await w.locator('.nv-editor .md-math.failed').getAttribute('title')));
  const line = await w.evaluate(() => { const l = [...document.querySelectorAll('.nv-editor .cm-line')].find(x => x.textContent.startsWith('The area')); return l.getBoundingClientRect().height / parseFloat(getComputedStyle(l).lineHeight); });
  check('an equation in a sentence stays in its line', line < 1.6, String(line));
  await shot(w, 'note-equations');
  await w.locator('.nv-editor .cm-line', { hasText: 'The area is' }).locator('.md-math').click();
  await w.waitForTimeout(150);
  const inline = (await shown()).includes('$A = \\pi r^2$');
  await w.locator('.nv-editor .md-math.display').nth(1).click();
  await w.waitForTimeout(150);
  check('a click on an equation shows its TeX; on its own, with the result below', inline && (await shown()).includes('\\sigma^2') && await w.locator('.nv-editor .md-math.preview svg').count() === 1, await shown());
  await w.locator('.nv-editor .cm-line').first().click();
  for (let i = 0; i < 6; i++) await w.keyboard.press('ArrowDown');
  await w.waitForTimeout(100);
  check('the arrow keys go into it too', (await shown()).includes('\\sigma^2'), await shown());
  await w.locator('.nv-editor .cm-line').first().click();
  await w.locator('.nv-editor .md-pic').scrollIntoViewIfNeeded();
  const img = await w.locator('.nv-editor .md-pic img').boundingBox();
  await w.mouse.move(img.x + 50, img.y + 50);
  await w.waitForTimeout(150);
  const c = await w.locator('.nv-editor .md-size').boundingBox();
  await drag(w, [[c.x + 7, c.y + 7], [c.x - 193, c.y - 193]]);
  const m = /!\[\[fig\.png\|(\d+)\]\]/.exec(await text());
  await w.locator('.nv-editor .md-pic').hover();
  await w.locator('.nv-editor .md-size').dblclick();
  await w.waitForTimeout(200);
  check('dragging a picture’s corner sets its width; double-click takes it back', m && Math.abs(Number(m[1]) - (img.width - 200)) < 8 && (await text()).includes('![[fig.png]]'), `${img.width} ${m?.[0]}`);
  await editor.click();
  await w.keyboard.press('Control+End');
  await w.keyboard.press('Enter');
  await w.locator('.nv-format button[title="Equation"]').click();
  await w.waitForSelector('dialog[open] textarea');
  await w.keyboard.type('E=mc^2');
  await w.locator('dialog[open] .btn.primary').click();
  await w.waitForTimeout(200);
  check('the Equation button writes one', (await text()).trimEnd().endsWith('$$E=mc^2$$'), (await text()).slice(-30));
  await w.keyboard.press('Control+s');
  await w.waitForTimeout(400);
  await w.keyboard.press('Control+e');
  check('the reading view draws them', await waitFor(async () => (await w.locator('.nv-reading .md-math svg').count()) === 5));
  const out = path.join(work, 'Haor.pdf');
  await r.app.evaluate(({ dialog, shell }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); shell.openPath = async () => ''; }, out);
  await w.locator('.nv-head button[title="More"]').click();
  await w.locator('.menu .item', { hasText: 'Export as PDF' }).click();
  const { getDocument } = await import('../node_modules/pdfjs-dist/legacy/build/pdf.mjs');
  const made = await waitFor(() => fs.existsSync(out) && fs.statSync(out).size > 1000, 15000);
  await w.waitForTimeout(500);
  const words = made ? (await (await (await getDocument({ data: new Uint8Array(fs.readFileSync(out)), verbosity: 0 }).promise).getPage(1)).getTextContent()).items.map(x => x.str).join('') : '';
  check('an exported PDF has them drawn, not as TeX', made && words.includes('The area is') && !words.includes('\\pi') && !words.includes('$$'), words.slice(0, 200));
  check('no errors with equations', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

// ---------------------------------------------------------------- click again to turn off
// ---------------------------------------------------------------- the title bar in narrow windows

await section('titlebar', async () => {
  const r = await pdf(copyOf('A fairly long name for a paper about floods.pdf')), w = r.win, size = await w.evaluate(() => [innerWidth, innerHeight]);
  await w.keyboard.press('n');
  await w.mouse.click(...await r.at(200, 200));
  await w.waitForSelector('dialog[open] textarea');
  await w.keyboard.type('Edited now');
  await w.locator('dialog[open] .btn.primary').click();
  await w.waitForTimeout(200);
  const look = () => w.evaluate(() => {
    const box = e => e.getBoundingClientRect(), shown = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
    const left = [...document.querySelectorAll('.tb-left button, .tb-left .title')].map(box), rest = [...document.querySelectorAll('.titlebar .pill, .tb-center button, .tb-right button')].filter(shown).map(box);
    const name = document.querySelector('.docname'), dot = box(document.querySelector('.docstate')), meet = rest.some((a, i) => rest.some((b, j) => j > i && a.right > b.left + 0.6 && b.right > a.left + 0.6));
    return { gap: Math.min(...rest.map(b => b.left)) - Math.max(...left.map(b => b.right)), meet, stub: shown(name) && box(name).width < 40, dotCut: dot.width < 5 || dot.right > box(document.querySelector('.tb-left .title')).right + 0.6, out: Math.max(...rest.map(b => b.right)) > innerWidth - 138 + 0.6 };
  });
  const bad = [], widths = [];
  for (const pages of ['', '1250']) {
    if (pages) await w.evaluate(n => { document.querySelector('.page-in').value = '1234'; document.querySelector('.page-count').textContent = '/ ' + n; }, pages);
    for (let x = 640; x <= 1300; x += 20) widths.push([x, pages]);
    for (let x = 640; x <= 1300; x += 20) {
      await w.setViewportSize({ width: x, height: 600 });
      await w.waitForTimeout(20);
      const l = await look();
      if (l.gap < 0 || l.meet || l.stub || l.out || l.dotCut) bad.push(`${x}${pages && ' long'} ${JSON.stringify(l)}`);
    }
  }
  check('nothing in the title bar covers the page number, and the dot of “Edited” shows, at any width', bad.length === 0 && widths.length === 68, bad.slice(0, 4).join(' | '));
  await w.setViewportSize({ width: size[0], height: size[1] });
  check('no errors in the title bar', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

await section('toggle', async () => {
  let r = await pdf(copyOf('toggle.pdf')), w = r.win;
  const state = () => w.evaluate(() => { const n = q => [...document.querySelectorAll(q)].filter(e => !e.hidden && e.getClientRects().length).length, a = window.__app.ann; return { tool: a.annotating ? a.toolName : '', open: n('.menu, .flyout, .findbar') }; });
  const calm = async () => { for (let i = 0; i < 3; i++) await w.keyboard.press('Escape'); await w.mouse.move(400, 400); await w.waitForTimeout(120); };
  const bad = [];
  const twice = async (name, on, off, wait = 350) => {
    await on();
    await w.waitForTimeout(wait);
    const one = await state();
    await off();
    await w.waitForTimeout(150);
    const two = await state();
    if (!(one.tool || one.open) || two.tool || two.open) bad.push(`${name} ${JSON.stringify([one, two])}`);
    await calm();
  };
  for (const n of ['pen', 'highlighter', 'eraser']) { const b = w.locator(`.quick .qt[data-tool="${n}"]`); await twice('top ' + n, () => b.click(), () => b.click()); }
  for (const n of ['Find', 'More options', 'Zoom options']) { const b = w.locator(`.titlebar button[title^="${n}"]`); await twice(n, () => b.click(), () => b.click()); }
  for (const n of ['select', 'pen', 'shape', 'text', 'laser', 'snip', 'comment', 'voice', 'measure']) {
    await w.locator('.annot-btn').click();
    await w.waitForTimeout(300);
    if (n === 'select') await r.rail('pen').click();
    await twice('rail ' + n, () => r.rail(n).click(), () => r.rail(n).click());
  }
  for (const k of ['p', 'h', 'e', 's', 't', 'k', 'c', 'n', 'o', 'm', 'v', 'r', '2']) await twice('key ' + k, () => w.keyboard.press(k), () => w.keyboard.press(k), 150);
  check('a second click, or the same key again, turns off every tool and closes every menu', !bad.length, bad.join(' | '));

  const pen = w.locator('.quick .qt[data-tool="pen"]'), arrow = w.locator('.quick .qm[data-tool="pen"]'), options = w.locator('.flyout:visible');
  await arrow.click();
  await w.waitForTimeout(150);
  const opened = await options.count() === 1 && (await state()).tool === 'pen';
  await arrow.click();
  await w.waitForTimeout(100);
  check('the arrow beside a tool opens and closes its options, with the tool on', opened && await options.count() === 0 && (await state()).tool === 'pen');
  await arrow.click();
  await w.keyboard.press('Escape');
  const kept = (await state()).tool;
  await w.keyboard.press('Escape');
  check('Esc closes the options first, then turns the tool off', kept === 'pen' && (await state()).tool === '', kept);
  await pen.dblclick();
  await w.waitForTimeout(150);
  check('a double-click opens the options too', await options.count() === 1 && (await state()).tool === 'pen', JSON.stringify(await state()));
  await calm();
  await w.mouse.move(1230, 430, { steps: 5 });
  await w.waitForTimeout(700);
  const y = () => w.evaluate(() => Math.round(document.querySelector('.rail .rbtn[data-tool="shape"]').getBoundingClientRect().y)), y0 = await y();
  await r.rail('shape').click();
  await w.waitForTimeout(400);
  const y1 = await y();
  await w.locator('.opt-tab').click();
  await w.waitForTimeout(150);
  const shapes = await options.innerText();
  await w.keyboard.press('Escape');
  await w.waitForTimeout(350);
  await r.rail('shape').click();
  await w.waitForTimeout(350);
  check('on the rail: options beside the tool, and the buttons never move under the pointer', /Shapes/.test(shapes) && y0 === y1 && y1 === await y(), `${y0} ${y1} ${await y()}`);
  await shot(w, 'tool-off');
  await calm();
  await w.waitForTimeout(900);

  const line = await w.locator('.textLayer span', { hasText: 'Selectable text' }).first().boundingBox();
  const pick = () => drag(w, [[line.x + 4, line.y + line.height / 2], [line.x + 200, line.y + line.height / 2]]);
  const chosen = () => w.evaluate(() => getSelection().toString().length);
  await pick();
  const had = await chosen();
  await w.mouse.click(...r.at(450, 640));
  await w.waitForTimeout(100);
  check('a click on an empty part of the page lets go of selected words', had > 10 && await chosen() === 0, `${had} ${await chosen()}`);
  await pick();
  await w.locator('.quick .qt[data-tool="highlighter"]').click();
  await w.waitForTimeout(300);
  check('the highlighter button highlights selected words, and stays off', (await r.count('texthl')) === 1 && (await state()).tool === '');

  await w.keyboard.press('s');
  await drag(w, [r.at(200, 480), r.at(350, 580)]);
  await w.keyboard.press('v');
  await w.mouse.click(...r.at(275, 530));
  await w.waitForTimeout(150);
  const spot = () => w.evaluate(() => { const o = window.__app.ann.layers.get(0).canvas.getObjects().find(o => o.kind === 'shape'); return [Math.round(o.left), Math.round(o.top)]; }), p0 = await spot();
  for (let i = 0; i < 3; i++) await w.keyboard.press('ArrowRight');
  await w.keyboard.press('Shift+ArrowDown');
  const p1 = await spot();
  await w.waitForTimeout(600);
  await w.keyboard.press('Control+z');
  await w.waitForTimeout(250);
  check('arrow keys move the selection (Shift: more), as one step for Undo', p1[0] === p0[0] + 3 && p1[1] === p0[1] + 10 && (await spot()).join() === p0.join(), JSON.stringify([p0, p1, await spot()]));
  await w.keyboard.press('p');
  await w.mouse.click(...r.at(275, 530), { button: 'right' });
  await w.waitForSelector('.menu');
  const items = await w.evaluate(() => [...document.querySelectorAll('.menu .item .ml')].map(x => x.textContent).join());
  await w.locator('.menu .item', { hasText: 'Delete' }).click();
  await w.waitForTimeout(150);
  const left = await r.count('shape'), still = (await state()).tool;
  await w.mouse.click(...r.at(500, 700), { button: 'right' });
  await w.waitForSelector('.menu');
  await w.locator('.menu .item', { hasText: 'Turn the tool off' }).click();
  await w.waitForTimeout(150);
  check('right-click while drawing: a menu for the object, and one to turn the tool off', /Copy.*Duplicate.*Delete/.test(items) && left === 0 && still === 'pen' && (await state()).tool === '', `${items} ${left} ${still}`);
  r.noErrors('turning tools on and off');
  await r.quit();

  const vault = path.join(work, 'toggle');
  r = await launch(path.join(work, 't'));
  w = r.win;
  await openVault(r, vault, { 'Aa.md': 'one **two three** four\n\na [site](https://example.com/page.html) b\n\nbare https://example.org/x here\n\nlast' });
  await openNote(w, 'Aa');
  await r.app.evaluate(({ shell }) => { globalThis.went = []; shell.openExternal = async u => { globalThis.went.push(u); }; });
  const went = () => r.app.evaluate(() => globalThis.went.splice(0).join());
  const text = () => w.evaluate(() => window.__app.nv.cur.text), lit = () => w.evaluate(() => [...document.querySelectorAll('.nv-format .on')].map(b => b.dataset.format).join());
  await w.locator('.nv-editor .cm-line').first().click({ position: { x: 60, y: 10 } });
  const on = await waitFor(async () => (await lit()) === 'bold', 1500);
  await w.locator('.nv-format [data-format="bold"]').click();
  check('in a note, B is lit in bold words and a click on it takes the bold off', on && (await text()).startsWith('one two three four') && await waitFor(async () => (await lit()) === '', 1500), await text());
  const stuck = [];
  for (const t of ['Text colour', 'Highlight colour', 'Table', 'Heading', 'Text size']) {
    const b = w.locator(`.nv-format button[title="${t}"]`), n = () => w.locator('.nf-pop, .menu').count();
    await b.click();
    await w.waitForTimeout(100);
    const one = await n();
    await b.click();
    await w.waitForTimeout(100);
    if (one !== 1 || await n()) stuck.push(t);
  }
  check('the toolbar’s small windows close with a second click', !stuck.length, stuck.join());
  await w.locator('.nv-editor .md-mdlink', { hasText: 'site' }).click();
  await w.waitForTimeout(150);
  const first = await went();
  await w.locator('.nv-editor .md-mdlink', { hasText: 'example.org' }).click();
  await w.waitForTimeout(150);
  const bare = await went();
  await w.keyboard.press('Control+e');
  await w.locator('.nv-reading a', { hasText: 'site' }).click();
  await w.waitForTimeout(150);
  check('web links in a note open in the browser, written out or not, also in the reading view', first === 'https://example.com/page.html' && bare === 'https://example.org/x' && (await went()) === 'https://example.com/page.html', `${first} | ${bare}`);
  await w.keyboard.press('Control+e');
  const box = await w.locator('.nv-scroll').boundingBox();
  await w.mouse.click(box.x + box.width / 2, box.y + box.height - 120);
  await w.keyboard.type(' more');
  check('a click under the text goes on writing at its end', (await text()).endsWith('last more'), (await text()).slice(-20));
  const g = await w.locator('.nv-grip.left').boundingBox(), width = () => w.evaluate(() => Math.round(document.querySelector('.nv-left').getBoundingClientRect().width)), w0 = await width();
  await drag(w, [[g.x + 3, 400], [g.x + 103, 400]]);
  const w1 = await width();
  await w.locator('.nv-grip.left').dblclick({ position: { x: 3, y: 300 } });
  check('the side panel’s edge can be dragged; double-click puts it back', Math.abs(w1 - w0 - 100) < 4 && await width() === w0, `${w0} ${w1} ${await width()}`);
  check('no errors in the note', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

await s.finish();
