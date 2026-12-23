// End-to-end tests of what 1.4 added after a look at Obsidian, Acrobat, GoodNotes, Drawboard PDF, Zotero and
// Excalidraw: marks and lines, from a PDF to a note and back, searching commands, the / menu, studying, and
// Obsidian's callouts, footnotes, embeds and graph.
// Run with `npm test` or on its own: `node tools/e2e7.mjs [section ...]`.
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { launch, openNote, openVault, root, shots, suite, waitFor } from './lib/notes-app.mjs';

const s = suite('e2e7');
const { check, work } = s;
const only = process.argv.slice(2);
const section = async (name, fn) => {
  if (only.length && !only.includes(name)) return;
  try { await fn(); } catch (err) { check(`${name} ran to the end`, false, String(err?.stack ?? err).slice(0, 600)); }
};
const shot = (w, name) => w.screenshot({ path: path.join(shots, name + '.png') });
const copy = (from, name) => { const p = path.join(work, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.copyFileSync(path.join(root, from), p); return p; };
const WORD = 'tools/fixtures/edit-word.pdf', FIVE = 'test-fixtures/five-pages.pdf';
const noErrors = (r, what) => check(`no errors with ${what}`, r.errors.length === 0, r.errors.slice(0, 3).join(' | '));

/** A PDF in the app, with what the checks need. */
async function pdf(file, dir = 'pdf') {
  const r = await launch(path.join(work, dir), file ? [file] : []), w = r.win;
  w.setDefaultTimeout(6000);
  if (file) await w.waitForSelector('.page[data-loaded] canvas', { timeout: 20000 });
  await w.waitForTimeout(700);
  const line = words => w.locator('.tab-pane:not([hidden]) .doc-scroll:not(.split-view) .textLayer span[style*="--font-height"]', { hasText: words }).first();
  return Object.assign(r, {
    line,
    /** Selects part of a line of the PDF, in px from its start. */
    pick: async (words, from, to) => { const b = await line(words).boundingBox(); await drag(w, [[b.x + from, b.y + b.height / 2], [b.x + to, b.y + b.height / 2]]); },
    objs: () => w.evaluate(() => [...window.__app.ann.layers].flatMap(([i, l]) => l.canvas.getObjects().map(o => ({ page: i + 1, kind: o.kind, mark: o.mark, fill: o.fill, dash: o.strokeDashArray?.length ?? 0, text: o.text, top: Math.round(o.top) })))),
    menu: async (...labels) => { await w.locator('.titlebar button[title^="More options"]').click(); for (const l of labels) await w.locator('.menu .item', { hasText: l }).first().click(); await w.waitForTimeout(200); },
    page: n => w.locator(`.tab-pane:not([hidden]) .page[data-page-number="${n}"]`).first().boundingBox(),
    toast: () => w.evaluate(() => document.getElementById('toast')?.textContent ?? ''),
  });
}
const drag = async (w, pts) => {
  await w.mouse.move(...pts[0]);
  await w.mouse.down();
  for (const p of pts.slice(1)) await w.mouse.move(...p, { steps: 7 });
  await w.mouse.up();
  await w.waitForTimeout(150);
};
const marksIn = async file => {
  const a = (await PDFDocument.load(fs.readFileSync(file))).getPage(0).node.Annots(), get = (d, k) => d.get(PDFName.of(k))?.toString().replace(/\s+/g, ' ') ?? '';
  return Array.from({ length: a.size() }, (_, i) => a.lookup(i)).map(d => ({ type: get(d, 'Subtype'), quads: get(d, 'QuadPoints'), ends: get(d, 'LE'), border: get(d, 'BS') }));
};

// ---------------------------------------------------------------- marks and lines
await section('marks', async () => {
  const file = copy(WORD, 'marks.pdf');
  let r = await pdf(file), w = r.win;
  await r.pick('hills to the sea', 1, 220);
  await w.locator('.textbar button[aria-label="Underline"]').click();
  await w.waitForTimeout(200);
  await r.pick('the low land', 1, 220);
  await w.keyboard.press('x');
  await w.waitForTimeout(200);
  let o = await r.objs();
  check('selected words can be underlined and struck through (U, X)', o.map(x => x.mark).join() === 'underline,strike', JSON.stringify(o));
  const b = await r.line('hills to the sea').boundingBox();
  await w.mouse.click(b.x + 60, b.y + b.height / 2);
  await w.locator('.note-card [data-color="#d6337f"]').click();
  await w.waitForTimeout(150);
  o = await r.objs();
  check('a click on the words opens the card of the underline', o[0].fill === '#d6337f', JSON.stringify(o[0]));
  const list = await w.evaluate(async () => (await window.__app.notes()).map(n => n.label + ':' + n.text));
  await w.evaluate(() => window.__app.rotatePage(1, 1));
  await w.waitForTimeout(1500);
  const turned = await w.evaluate(async () => (await window.__app.notes()).map(n => n.label + ':' + n.text + n.spot).sort());
  await w.evaluate(() => window.__app.rotatePage(1, -1));
  await w.waitForTimeout(1500);
  const upright = await w.evaluate(async () => (await window.__app.notes()).map(n => n.label + ':' + n.text + n.spot).sort());
  check('they keep their words when the page is turned', turned.length === 2 && turned.every(x => /[a-z]{4}.*\d+,\d+,\d+,\d+$/.test(x)) && turned.join() === upright.join(), JSON.stringify([turned, upright]));
  check('the notes list has them, with their words', /^Underline:The river carries/.test(list[0]) && /^Strike-through:monsoon it/.test(list[1]), JSON.stringify(list));
  // Dashed lines and arrows.
  await w.keyboard.press('s');
  const p = await r.page(1);
  for (const [k, d, y] of [['Rectangle', 'Dashed line', 460], ['Arrow at both ends', 'Dotted line', 540], ['Arrow', 'Dashed line', 600]]) {
    await w.locator('.opt-tab').first().click();
    await w.waitForTimeout(150);
    await w.locator(`.flyout button[aria-label="${k}"]`).click();
    await w.locator(`.flyout button[aria-label="${d}"]`).click();
    await w.keyboard.press('Escape');
    await w.waitForTimeout(100);
    await drag(w, [[p.x + 120, p.y + y - 60], [p.x + 400, p.y + y - 20]]);
  }
  await shot(w, 'marks');
  await w.keyboard.press('Control+s');
  await w.waitForTimeout(1500);
  await r.quit();
  const saved = await marksIn(file);
  check('they are saved as the PDF’s own Underline and StrikeOut', saved[0].type === '/Underline' && saved[1].type === '/StrikeOut' && saved.slice(0, 2).every(x => x.quads.split(' ').length > 8), JSON.stringify(saved.slice(0, 2)));
  check('dashes and both arrow heads are saved too', / \/D \[/.test(saved[2].border) && saved[3].ends === '[ /OpenArrow /OpenArrow ]' && saved[4].ends === '[ /None /OpenArrow ]', JSON.stringify(saved.slice(2)));
  r = await pdf(file);
  o = await r.objs();
  check('reopened, they are still what they were', o.map(x => x.mark ?? x.kind).join() === 'underline,strike,shape,shape,shape' && o[2].dash === 2, JSON.stringify(o));
  noErrors(r, 'marks');
  await r.quit();
});

// ---------------------------------------------------------------- moving to another page, double-click
await section('move', async () => {
  const r = await pdf(copy(FIVE, 'move.pdf')), w = r.win;
  await w.evaluate(() => window.__app.view.setScale('page-fit'));
  await w.waitForTimeout(600);
  const b = await r.page(1);
  await w.keyboard.press('s');
  await drag(w, [[b.x + 100, b.y + b.height - 120], [b.x + 180, b.y + b.height - 60]]);
  await w.keyboard.press('v');
  await w.waitForTimeout(150);
  const start = (await r.objs())[0].top;
  await w.mouse.move(b.x + 140, b.y + b.height - 90);
  await w.mouse.down();
  await w.mouse.move(b.x + 140, b.y + b.height - 40, { steps: 5 });
  await w.mouse.move(b.x + 140, b.y + b.height + 60, { steps: 6 });
  const marked = await w.locator('.page.drop-here').count();
  await w.mouse.up();
  await w.waitForTimeout(400);
  const pages = async () => (await r.objs()).map(o => o.page).join();
  const moved = await pages();
  await w.keyboard.press('Control+z');
  await w.waitForTimeout(300);
  const back = await pages(), place = (await r.objs())[0].top;
  await w.keyboard.press('Control+y');
  await w.waitForTimeout(300);
  check('something dragged past the edge of a page lands on the next one', marked === 1 && moved === '2', `${marked} ${moved}`);
  check('one Undo takes it back, one Redo moves it again', back === '1' && place === start && (await pages()) === '2', `${back} ${start} ${place} ${await pages()}`);
  await w.keyboard.press('t');
  await w.mouse.click(b.x + 200, b.y + 200);
  await w.keyboard.type('Hello');
  for (let i = 0; i < 4; i++) await w.keyboard.press('Escape');
  await w.waitForTimeout(200);
  const reading = await w.evaluate(() => !window.__app.ann.annotating);
  await w.mouse.dblclick(b.x + 210, b.y + 206);
  await w.waitForTimeout(250);
  await w.keyboard.type(' there');
  check('while reading, a double-click on a text box goes on writing in it', reading && (await r.objs()).some(o => o.text === 'Hello there'), JSON.stringify((await r.objs()).map(o => o.text)));
  for (let i = 0; i < 4; i++) await w.keyboard.press('Escape');
  const t = await r.line('Selectable').boundingBox();
  await w.mouse.dblclick(t.x + 20, t.y + 5);
  check('on the PDF’s words it still selects a word', (await w.evaluate(() => getSelection().toString())).trim() === 'Selectable');
  noErrors(r, 'moving things');
  await r.quit();
});

// ---------------------------------------------------------------- from a PDF to a note, and back
await section('quote', async () => {
  const vault = path.join(work, 'Quotes');
  fs.mkdirSync(vault, { recursive: true });
  fs.writeFileSync(path.join(vault, 'Reading.md'), '# Reading\n\nFirst line.\n');
  const inside = copy(WORD, 'Quotes/Field (2024).pdf'), outside = copy(WORD, 'Outside (v2) paper.pdf');
  const r = await pdf(inside), w = r.win;
  await r.app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, vault);
  const text = () => w.evaluate(() => window.__app.nv.cur?.text ?? '');
  await r.pick('monsoon it rises', 1, 600);
  const words = (await w.evaluate(() => getSelection().toString())).trim();
  await w.keyboard.press('q');
  await w.waitForSelector('dialog[open] .qs-row');
  await w.waitForTimeout(250);
  const first = await w.locator('dialog[open] .qs-row').first().innerText();
  await w.keyboard.press('Enter');
  await waitFor(async () => (await text()).includes('selection='));
  check('Q asks once which note, with a new one named after the PDF first', first.startsWith('New note “Field (2024)”'), first);
  check('the words go there as a quote with a link to exactly them', new RegExp(`^> ${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(\\[\\[Field \\(2024\\)\\.pdf#page=1&selection=\\d+,\\d+,\\d+,\\d+\\|p\\. 1\\]\\]\\)\\n\\n$`).test(await text()), await text());
  check('the note shows beside the PDF, not saved yet', await w.evaluate(() => window.__app.nv.embedded && window.__app.nv.unsaved));
  await r.pick('hills to the sea', 1, 150);
  await w.locator('.textbar button[aria-label="Add to a note"]').click();
  await w.waitForTimeout(300);
  check('the next quote goes below it without asking', !(await w.locator('dialog[open]').count()) && (await text()).trimEnd().split('\n\n').length === 2 && /\n\n> The river/.test(await text()), await text());
  await w.evaluate(() => { window.__app.view.setScale(3); window.__app.el.container.scrollTop = 1500; });
  await w.waitForTimeout(500);
  await w.locator('.split-note .cm-content .md-wikilink').first().click();
  await w.waitForTimeout(500);
  const flash = await w.locator('.word-flash').first().boundingBox(), at = await r.line('monsoon it rises').boundingBox();
  check('the link jumps back to the words and shows them', !!flash && Math.abs(flash.x - at.x) < 8 && Math.abs(flash.y - at.y) < 8 && flash.y > 60 && flash.y < 500, JSON.stringify([flash, at]));
  await shot(w, 'quote-back');
  await w.evaluate(() => window.__app.view.setScale('page-width'));
  await w.waitForTimeout(500);
  await r.pick('the low land', 1, 180);
  await w.keyboard.press('h');
  await w.waitForTimeout(200);
  await r.menu('Notes', 'Put my highlights');
  await waitFor(async () => (await text()).trimEnd().split('\n\n').length === 3);
  check('all highlights can go to the note at once', (await text()).trimEnd().split('\n\n').length === 3 && (await text()).trimEnd().split('\n').at(-1).includes('selection='), await text());
  await w.locator('.split-note .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.type('My own thought.');
  check('words typed under a quote are not part of it', /selection=[^\n]*\n\nMy own thought\.$/.test(await text()), await text());
  // Words can be dragged there too.
  await w.evaluate(() => {
    const c = document.querySelector('.split-note .cm-content'), b = c.getBoundingClientRect(), line = [...document.querySelectorAll('.doc-scroll:not(.split-view) .textLayer span[style*="--font-height"]')].find(e => e.textContent.includes('low land')), sel = getSelection(), d = new DataTransfer();
    sel.selectAllChildren(line);
    line.dispatchEvent(new DragEvent('dragstart', { dataTransfer: d, bubbles: true }));
    c.dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true, clientX: b.left + 20, clientY: b.top + 8 }));
  });
  await w.waitForTimeout(200);
  check('selected words dragged into the note become a quote', (await text()).split('\n\n').length >= 4 && (await text()).match(/selection=/g).length === 4, await text());
  await w.locator('.split-note .cm-content').click();
  await w.keyboard.press('Control+s');
  await w.waitForTimeout(400);
  check('Ctrl+S writes the note', fs.readFileSync(path.join(vault, 'Field (2024).md'), 'utf8').includes('> The river'));
  // A PDF outside the notes folder: its address, with nothing in it that ends the link early.
  await w.evaluate(p => window.__app.openPath(p), outside);
  await w.waitForTimeout(1200);
  await r.pick('monsoon it rises', 1, 200);
  await w.keyboard.press('q');
  await w.waitForSelector('dialog[open] .qs-row');
  await w.keyboard.type('Read');
  await w.waitForTimeout(150);
  await w.locator('dialog[open] .qs-row', { hasText: 'Reading' }).first().click();
  await waitFor(async () => (await text()).includes('file:///'));
  await w.locator('.split-note .cm-content .md-mdlink').first().click();
  await w.waitForTimeout(600);
  check('a PDF outside the notes folder is linked by its address, and found again', /\]\(file:\/\/\/[^()\s]*%28v2%29[^()\s]*#page=1&selection=[\d,]+\)/.test(await text()) && (await w.locator('.word-flash').count()) > 0, await text());
  noErrors(r, 'quotes');
  await r.quit();
});

// ---------------------------------------------------------------- searching commands, tabs
await section('commands', async () => {
  const a = copy(FIVE, 'one.pdf'), b = copy(FIVE, 'two.pdf');
  let r = await pdf(a, 'cmd'), w = r.win;
  const find = async q => {
    await w.keyboard.press('Control+Shift+p');
    await w.waitForSelector('dialog[open] .qs-in');
    await w.waitForTimeout(120);
    await w.keyboard.type(q);
    await w.waitForTimeout(80);
    return w.evaluate(() => [...document.querySelectorAll('.qs-row.cmd .cmd-t')].map(e => e.firstChild.textContent));
  };
  const found = {};
  for (const q of ['merge', 'sepia', 'screenshot', 'compress', 'xyzzy']) { found[q] = (await find(q))[0]; await w.keyboard.press('Escape'); await w.waitForTimeout(60); }
  check('commands are found by words from other apps too', found.merge === 'Add pages from PDF' && found.sepia === 'Warm paper' && found.screenshot === 'Copy an area as a picture' && found.compress === 'Save a smaller copy' && !found.xyzzy, JSON.stringify(found));
  await find('dark pages');
  await w.keyboard.press('Enter');
  await w.waitForTimeout(250);
  const dark = await w.evaluate(() => document.querySelector('#app').classList.contains('pages-dark'));
  await w.keyboard.press('Control+Shift+p');
  await w.waitForTimeout(250);
  const last = await w.locator('.qs-row.cmd .cmd-t').first().innerText();
  await w.keyboard.press('Escape');
  check('Enter runs it, and it comes first the next time', dark && last.startsWith('Dark pages'), last);
  await r.menu('View', 'Page colour', 'Normal');
  check('the menus inside menus still open', !(await w.evaluate(() => document.querySelector('#app').classList.contains('pages-dark'))));
  await w.evaluate(p => window.__app.openPath(p), b);
  await w.waitForTimeout(800);
  await w.keyboard.press('Control+w');
  await w.waitForTimeout(300);
  const tabs = () => w.evaluate(() => window.__app.tabs.map(t => t.doc?.name).join());
  const one = await tabs();
  await w.keyboard.press('Control+Shift+t');
  await w.waitForTimeout(800);
  check('Ctrl+Shift+T opens the closed tab again', one === 'one.pdf' && (await tabs()) === 'one.pdf,two.pdf', await tabs());
  noErrors(r, 'commands');
  await r.quit();
  r = await pdf(null, 'cmd');
  w = r.win;
  await w.locator('.recent-row.again').click();
  await w.waitForTimeout(1500);
  check('the start screen brings back the PDFs of last time', (await tabs()) === 'one.pdf,two.pdf', await tabs());
  await r.quit();
});

// ---------------------------------------------------------------- PDFs opened while notes are on screen
await section('behind', async () => {
  const vault = path.join(work, 'Behind'), a = copy(FIVE, 'behind-a.pdf');
  const r = await launch(path.join(work, 'behind'), []), w = r.win;
  w.setDefaultTimeout(6000);
  await openVault(r, vault, { 'Page.md': 'text\n' });
  await openNote(w, 'Page');
  const seen = () => w.evaluate(() => ({ notes: window.__app.nv.active, pdf: window.__app.doc?.name, shown: !!document.querySelector('.tab-pane:not([hidden]) .page canvas')?.offsetParent }));
  // What main sends when a PDF is opened from Explorer.
  await r.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('app:open-file', p), a);
  await waitFor(async () => (await seen()).shown);
  let s1 = await seen();
  check('a PDF opened from Explorer shows, also when notes were on screen', !s1.notes && s1.shown && s1.pdf === 'behind-a.pdf', JSON.stringify(s1));
  await w.keyboard.press('Control+Shift+o');
  await w.waitForTimeout(300);
  await r.app.evaluate(({ BrowserWindow }, p) => BrowserWindow.getAllWindows()[0].webContents.send('app:open-file', p), a);
  await w.waitForTimeout(500);
  s1 = await seen();
  check('so does one that is open in a tab already', !s1.notes && s1.shown, JSON.stringify(s1));
  await w.keyboard.press('Control+Shift+o');
  await w.waitForTimeout(300);
  await w.keyboard.press('Control+Shift+n');
  await w.locator('dialog .btn.primary').click();
  await w.waitForTimeout(1200);
  s1 = await seen();
  check('and a new PDF', !s1.notes && s1.shown && s1.pdf !== 'behind-a.pdf', JSON.stringify(s1));
  noErrors(r, 'opening PDFs from notes');
  await r.quit();
});

// ---------------------------------------------------------------- the / menu, keys and pasting in notes
await section('write', async () => {
  const vault = path.join(work, 'Write');
  fs.mkdirSync(path.join(vault, 'Templates'), { recursive: true });
  fs.writeFileSync(path.join(vault, 'Page.md'), '');
  fs.writeFileSync(path.join(vault, 'Templates', 'Form.md'), '# {{title}}\n{{date:YYYY}}\n');
  const r = await launch(path.join(work, 'write'), []), w = r.win;
  w.setDefaultTimeout(6000);
  await openVault(r, vault, {});
  await openNote(w, 'Page');
  const text = () => w.evaluate(() => window.__app.nv.cur.text);
  const type = async (...keys) => {
    await w.locator('.nv-editor .cm-content').click();
    await w.keyboard.press('Control+a');
    await w.keyboard.press('Delete');
    for (const k of keys) { if (k.startsWith('=')) await w.keyboard.type(k.slice(1), { delay: 12 }); else if (k === 'wait') await w.waitForTimeout(280); else await w.keyboard.press(k); }
    await w.waitForTimeout(120);
    return text();
  };
  const got = {};
  for (const [q, more] of [['head', '=T'], ['todo', '=b'], ['quote', '=q'], ['warn', '=W'], ['foot', '=f'], ['templ', '=!'], ['code', '=c']]) got[q] = await type('=/' + q, 'wait', 'Enter', 'wait', more);
  check('/ adds a heading, a checklist, a quote, a box, a footnote, a template and code, with the cursor where you write', got.head === '# T' && got.todo === '- [ ] b' && got.quote === '> q' && got.warn === '> [!warning] W\n> ' && got.foot === '[^1]\n\n[^1]: f' && got.templ === `# Page\n${new Date().getFullYear()}\n!` && got.code === '```\nc\n```', JSON.stringify(got));
  const plain = await type('=and/or 1/2', 'wait');
  check('a / inside words is only a /', plain === 'and/or 1/2' && !(await w.locator('.cm-tooltip-autocomplete').count()), plain);
  check('a sign typed over selected words goes around them', (await type('=word', 'Control+a', '=*', '=*')) === '**word**');
  check('Ctrl+K makes a web link', (await type('=word', 'Control+a', 'Control+k', '=https://e.org')) === '[word](https://e.org)');
  check('Tab moves a list item in, and is a tab in running text', (await type('=- a', 'Enter', '=b', 'Tab')) === '- a\n  - b' && (await type('=word', 'Tab', '=x')) === 'word\tx');
  await type('=cat cat');
  await w.keyboard.press('Control+h');
  await w.waitForTimeout(120);
  check('Ctrl+H opens Replace', (await w.evaluate(() => document.activeElement?.getAttribute('name'))) === 'replace');
  await w.keyboard.press('Escape');
  await type();
  await w.evaluate(() => {
    const d = new DataTransfer();
    d.setData('text/plain', 'x');
    d.setData('text/html', '<h2>Title</h2><p><b>bold</b> and <a href="https://e.org">link</a></p><ul><li>one<ul><li>in</li></ul></li><li>two</li></ul><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>');
    document.querySelector('.nv-editor .cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
  });
  await w.waitForTimeout(150);
  check('text pasted from a web page keeps its headings, bold, links, lists and tables', /^## Title\n\n\*\*bold\*\* and \[link\]\(https:\/\/e\.org\)\n\n- one\n  - in\n- two\n\n\| A +\| B +\|\n/.test(await text()), JSON.stringify(await text()));
  await type('=line');
  await w.locator('.nv-format button[title^="Bulleted"], .nv-main button[title^="Bulleted"]').first().click();
  await w.keyboard.type('x');
  await w.keyboard.press('Control+p');
  await w.waitForSelector('dialog[open] .qs-row.cmd');
  check('Ctrl+P searches commands in notes', (await w.evaluate(() => [...document.querySelectorAll('.qs-row.cmd')].some(e => e.innerText.includes('Graph of notes')))));
  await w.keyboard.press('Escape');
  noErrors(r, 'writing notes');
  await w.keyboard.press('Control+s');
  await r.quit();
});

// ---------------------------------------------------------------- studying
await section('study', async () => {
  let r = await pdf(copy(WORD, 'study.pdf')), w = r.win;
  await r.menu('Notes', 'Test myself');
  check('without highlights, testing yourself says what to do', /Highlight what you want to learn/.test(await r.toast()));
  for (const [t, to] of [['monsoon it rises', 120], ['hills to the sea', 160]]) { await r.pick(t, 1, to); await w.keyboard.press('h'); await w.waitForTimeout(150); }
  const saved = () => w.evaluate(() => JSON.stringify([...window.__app.ann.snapshot()])), before = await saved();
  const colour = () => w.evaluate(() => { const l = window.__app.ann.layers.get(0), o = l.canvas.getObjects()[0], m = o.getCenterPoint(), p = l.sceneToClient(m.x, m.y), c = l.canvas.lowerCanvasEl, b = c.getBoundingClientRect(), k = c.width / b.width; return [...l.canvas.lowerCanvasEl.getContext('2d').getImageData(Math.round((p.x - b.left) * k), Math.round((p.y - b.top) * k), 1, 1).data].join(); });
  const shownAs = await colour();
  await r.menu('Notes', 'Test myself');
  await w.waitForTimeout(200);
  const covered = await colour(), b = await r.line('monsoon it rises').boundingBox();
  await w.mouse.click(b.x + 40, b.y + b.height / 2);
  await w.waitForTimeout(200);
  const label = await w.locator('.mini-bar .mb-label').innerText();
  check('testing yourself covers every highlight, and a click uncovers one', covered !== shownAs && covered.endsWith('255') && (await colour()) === shownAs && label === '1 of 2 uncovered', `${shownAs} ${covered} ${await colour()} ${label}`);
  check('nothing about it is saved', (await saved()) === before);
  await w.keyboard.press('Escape');
  await w.waitForTimeout(150);
  check('Esc ends it', !(await w.locator('.mini-bar:visible').count()) && !(await w.evaluate(() => window.__app.ann.quiz)));
  await r.quit();

  r = await pdf(copy(FIVE, 'aloud.pdf'));
  w = r.win;
  // A voice that finishes at once, so the test needs no sound and no waiting.
  await w.evaluate(() => {
    window.spoken = [];
    speechSynthesis.getVoices = () => [{ name: 'Test', lang: 'en-US', voiceURI: 'test', default: true, localService: true }];
    speechSynthesis.cancel = () => {};
    speechSynthesis.speak = u => { spoken.push(u.text); if (spoken.length < 4) setTimeout(() => u.onend?.(), 30); };
    window.SpeechSynthesisUtterance = function (t) { this.text = t; };
  });
  await r.menu('View', 'Read aloud');
  await waitFor(() => w.evaluate(() => spoken.length >= 4));
  const said = await w.evaluate(() => spoken);
  check('Read aloud goes sentence by sentence and on to the next page', said[0] === 'Fixture page 1' && said[1].startsWith('Selectable text line') && said[2] === 'Fixture page 2', JSON.stringify(said));
  check('the sentence being read is marked', (await w.locator('.page[data-page-number="2"] .say-now').count()) === 1);
  await w.keyboard.press('Escape');
  await w.waitForTimeout(100);
  check('Esc stops it', !(await w.locator('.say-now').count()) && !(await w.locator('.mini-bar:visible').count()));
  await w.evaluate(p => { spoken.length = 0; speechSynthesis.speak = u => spoken.push(u.text); return window.__app.openPath(p); }, copy(WORD, 'aloud tagged.pdf'));
  await w.waitForTimeout(900);
  await r.menu('View', 'Read aloud');
  await waitFor(() => w.evaluate(() => spoken.length >= 1));
  check('a title is a sentence of its own in a tagged PDF too', (await w.evaluate(() => spoken[0])) === 'Field notes from Dhaka', JSON.stringify(await w.evaluate(() => spoken)));
  await w.keyboard.press('Escape');
  await w.keyboard.press('Control+w');
  await w.waitForTimeout(400);
  await r.menu('View', 'Auto-scroll');
  const y = () => w.evaluate(() => window.__app.el.container.scrollTop), y0 = await y();
  await w.waitForTimeout(1200);
  const y1 = await y();
  await w.keyboard.press('Space');
  await w.waitForTimeout(150);
  const y2 = await y();
  await w.waitForTimeout(400);
  check('Auto-scroll moves the page, and Space pauses it', y1 > y0 + 12 && (await y()) === y2, [y0, y1, y2, await y()].join());
  await w.keyboard.press('Escape');
  noErrors(r, 'studying');
  await r.quit();

  // Writing space beside and under pages of every kind: upright, turned, cropped.
  const mixed = copy('test-fixtures/mixed-pages.pdf', 'space.pdf');
  r = await pdf(mixed);
  w = r.win;
  await w.keyboard.press('s');
  for (let n = 1; n <= 4; n++) {
    await w.evaluate(n => { window.__app.view.page = n; }, n);
    await w.waitForTimeout(450);
    const p = await r.page(n), top = Math.max(p.y, 60);
    await drag(w, [[p.x + 20, top + 20], [p.x + 80, top + 60]]);
  }
  await w.keyboard.press('Escape');
  await w.keyboard.press('Escape');
  const sizes = () => w.evaluate(async () => { const out = []; for (let i = 1; i <= window.__app.view.pageCount; i++) { const v = (await window.__app.view.doc.getPage(i)).getViewport({ scale: 1 }); out.push(`${Math.round(v.width)}x${Math.round(v.height)}`); } return out.join(' '); });
  const places = async () => (await w.evaluate(() => [...window.__app.ann.snapshot()].map(([i, l]) => [i, l.map(s => { const o = JSON.parse(s); return [Math.round(o.left), Math.round(o.top)]; })]).sort((a, b) => a[0] - b[0]))), was = JSON.stringify(await places()), s0 = await sizes();
  const got = [];
  for (const side of ['On the right', 'Below']) {
    await r.menu('Pages', 'Add writing space');
    await w.locator('dialog .card-opt', { hasText: side }).click();
    await w.locator('dialog .btn.primary').click();
    await w.waitForTimeout(1600);
    got.push(await sizes());
  }
  check('writing space makes pages larger on the right or below, also turned and cropped ones', s0 === '612x792 842x595 842x595 600x600' && got[0] === '918x792 1263x595 1263x595 900x600' && got[1] === '918x1188 1263x893 1263x893 900x900', [s0, ...got].join(' | '));
  check('what you drew stays where it was', JSON.stringify(await places()) === was);
  noErrors(r, 'writing space');
  await r.quit();
  r = await pdf(null, 'papers');
  w = r.win;
  await w.keyboard.press('Control+Shift+n');
  await w.waitForSelector('dialog[open]');
  await w.locator('dialog .card-opt', { hasText: 'Infinite canvas' }).click();
  const canvas = (await w.locator('dialog section .card-opt:not([hidden])').allInnerTexts()).join();
  await w.locator('dialog .card-opt', { hasText: 'A4, Letter' }).click();
  const papers = (await w.locator('dialog section .card-opt:not([hidden])').allInnerTexts()).join();
  await w.locator('dialog .card-opt', { hasText: 'Music' }).click();
  await w.locator('dialog .btn.primary').click();
  await w.waitForTimeout(1200);
  const ink = await w.evaluate(() => { const c = document.querySelector('.page canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 200) n++; return n; });
  check('new papers: Cornell, millimetre, music and isometric; an infinite canvas has the ones without edges', papers === 'Blank,Lined,Grid,Dotted,Cornell notes,Millimetre,Music,Isometric' && canvas === 'Blank,Grid,Dotted' && ink > 1000, `${papers} | ${canvas} | ${ink}`);
  await r.quit();
});

// ---------------------------------------------------------------- what Obsidian adds to Markdown
await section('obsidian', async () => {
  const vault = path.join(work, 'Obsidian'), put = (n, t) => fs.writeFileSync(path.join(vault, n), t);
  fs.mkdirSync(path.join(vault, 'Templates'), { recursive: true });
  put('Home.md', 'See [[Other]] and [[Missing]].\n\n> [!note] Remember **this**\n> Inside the box.\n\n> [!tip]- Folded\n> Hidden at first.\n\n![[Other#Part two]]\n\nA line.[^1] Seen %%secret%% here.\n\n[^1]: The footnote.\n\n`code %%kept%%`\n');
  put('Other.md', 'The other note. [[Home]]\n\n## Part two\n\nMore text.\n\n## Part three\n\nNot this. ![[used.png]]\n');
  put('Alone.md', 'No links.\n');
  put('Templates/Daily.md', 'Plan for {{title}}\n');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
  for (const n of ['used.png', 'left over.png']) fs.writeFileSync(path.join(vault, n), png);
  const r = await launch(path.join(work, 'obsidian'), []), w = r.win;
  w.setDefaultTimeout(6000);
  await openVault(r, vault, {});
  await openNote(w, 'Home');
  await w.waitForTimeout(500);
  const shown = await w.evaluate(() => document.querySelector('.nv-editor .cm-content').innerText);
  check('callouts, footnotes and embedded notes look finished while writing', (await w.locator('.nv-editor .md-callout.callout-blue').count()) === 2 && !/\[!note\]/.test(shown) && /Part two\n+More text/.test(shown) && !shown.includes('Not this') && (await w.locator('.nv-editor .md-fnref').getAttribute('title')) === 'The footnote.', shown);
  await shot(w, 'obsidian-edit');
  await w.locator('.nv-editor .md-wikilink', { hasText: 'Other' }).first().hover();
  await w.waitForTimeout(750);
  const peek = await w.evaluate(() => { const p = document.querySelector('.nv-peek'); return p.hidden ? '' : p.innerText; });
  await w.locator('.nv-editor .md-wikilink', { hasText: 'Missing' }).first().hover();
  await w.waitForTimeout(750);
  check('a link shows its note when the pointer rests on it; a missing one shows nothing', peek.includes('The other note') && await w.evaluate(() => document.querySelector('.nv-peek').hidden), peek.slice(0, 60));
  await w.keyboard.press('Control+e');
  await w.waitForTimeout(400);
  const read = await w.evaluate(() => { const e = document.querySelector('.nv-reading'); return { text: e.innerText, open: e.querySelector('details.callout')?.open, title: e.querySelector('.callout-title').innerText, bold: !!e.querySelector('.callout-title strong'), notes: e.querySelectorAll('.footnotes li').length }; });
  check('the reading view has the boxes, folds, footnotes and embeds, and leaves comments out', read.open === false && read.title.trim() === 'Remember this' && read.bold && read.notes === 1 && read.text.includes('More text') && !read.text.includes('secret') && read.text.includes('%%kept%%'), JSON.stringify(read));
  const out = path.join(work, 'home.pdf');
  await r.app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, out);
  await w.evaluate(() => window.__app.nv.exportPdf());
  await waitFor(() => fs.existsSync(out));
  check('an exported PDF has them too', fs.existsSync(out) && fs.statSync(out).size > 5000);
  await w.keyboard.press('Control+e');
  await w.locator('button[title="Graph of notes"]').click();
  await w.waitForTimeout(1200);
  const graph = await w.locator('.graph-bar .dim').innerText();
  await shot(w, 'graph');
  await w.locator('.graph-only input').check();
  await w.waitForTimeout(300);
  const around = await w.locator('.graph-bar .dim').innerText();
  await w.keyboard.press('Escape');
  await w.waitForTimeout(150);
  check('the graph has every note and link once, or only the ones around this note', graph === '3 notes, 1 links' && around === '2 notes, 1 links', `${graph} | ${around}`);
  await w.evaluate(() => { void window.__app.nv.unusedPictures(); });
  await w.waitForSelector('dialog[open] .unused-row').catch(() => {});
  const spare = (await w.locator('.unused-row').allInnerTexts()).join().trim();
  await w.keyboard.press('Escape');
  await w.waitForTimeout(150);
  check('only pictures that no note shows are offered for the Recycle Bin', spare === 'left over.png' && fs.existsSync(path.join(vault, 'left over.png')), spare);
  await w.locator('button[title="Today’s note"]').click();
  await w.waitForTimeout(600);
  check('today’s note starts from the template called Daily', /^Plan for \d{4}-\d\d-\d\d\n$/.test(await w.evaluate(() => window.__app.nv.cur.text)));
  noErrors(r, 'Obsidian’s notes');
  await r.quit();
});

await s.finish();
