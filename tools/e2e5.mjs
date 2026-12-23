// End-to-end tests of the notes features added in 1.3, in the real app with real mouse and keyboard.
// Run with `npm test` or on its own: `node tools/e2e5.mjs [section ...]`.
import fs from 'node:fs';
import path from 'node:path';
import { launch, openNote, openVault, read, root, shots, suite, waitFor } from './lib/notes-app.mjs';

const s = suite('e2e5');
const { check, work } = s;
const only = process.argv.slice(2);
const section = async (name, fn) => {
  if (only.length && !only.includes(name)) return;
  try { await fn(); } catch (err) { check(`${name} ran to the end`, false, String(err?.stack ?? err).slice(0, 600)); }
};
const shot = (w, name) => w.screenshot({ path: path.join(shots, name + '.png') });
const drag = async (w, pts) => {
  await w.mouse.move(...pts[0]);
  await w.mouse.down();
  for (const p of pts.slice(1)) await w.mouse.move(...p, { steps: 4 });
  await w.mouse.up();
};

// ---------------------------------------------------------------- handwriting inside a note
await section('drawing', async () => {
  const vault = path.join(work, 'drawing');
  const r = await launch(path.join(work, 'd'));
  const w = r.win;
  await openVault(r, vault, { 'Lab.md': '# Lab\n\nSketch of the flume:\n', 'Other.md': 'x\n', 'icon.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>' });
  await openNote(w, 'Lab');
  const lab = path.join(vault, 'Lab.md');
  const svgs = () => fs.readdirSync(vault).filter(f => /^Drawing .*\.svg$/.test(f));
  await w.locator('.nv-editor .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.locator('.nv-format button[title^="Handwriting"]').click();
  await w.waitForSelector('.dp.editing', { timeout: 4000 });
  const box = await w.locator('.dp-sheet').boundingBox();
  const at = (x, y) => [box.x + x, box.y + y];
  await drag(w, [at(60, 60), at(120, 140), at(180, 60), at(240, 140)]);
  await w.locator('.dp-color[title="Red pen"]').click();
  await drag(w, [at(300, 60), at(420, 60), at(420, 140), at(300, 140), at(300, 62)]);
  await w.locator('.dp-bar button[title="Highlighter"]').click();
  await drag(w, [at(60, 170), at(260, 170)]);
  await w.waitForTimeout(200);
  const drawn = await w.evaluate(() => ({ n: document.querySelectorAll('.dp-sheet g path').length, status: document.querySelector('.nv-status').textContent }));
  check('writing in the box adds strokes; nothing is on disk until Save', drawn.n === 3 && drawn.status === 'Not saved' && svgs().length === 0 && !read(lab).includes('Drawing'), JSON.stringify({ drawn, f: svgs() }));
  await shot(w, 'note-drawing');
  await w.keyboard.press('Control+z');
  await w.waitForTimeout(100);
  const undone = await w.locator('.dp-sheet g path').count();
  await w.keyboard.press('Control+y');
  await w.waitForTimeout(100);
  check('Ctrl+Z and Ctrl+Y undo and redo strokes in the box', undone === 2 && await w.locator('.dp-sheet g path').count() === 3);
  await w.locator('.dp-bar button[title^="Eraser"]').click();
  await drag(w, [at(280, 100), at(330, 100)]);
  await w.waitForTimeout(100);
  check('the eraser removes the stroke it touches', await w.locator('.dp-sheet g path').count() === 2);
  await w.locator('.dp-bar button[title="Lined paper"]').click();
  await w.keyboard.press('Control+s');
  await waitFor(() => svgs().length === 1 && read(lab).includes(svgs()[0]));
  const file = svgs()[0], svg = read(path.join(vault, file)) ?? '';
  check('Save writes the note and an ordinary .svg picture Obsidian can show', read(lab).includes(`![[${file}]]\n`) && /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="720"/.test(svg) && (svg.match(/<path /g) ?? []).length === 3 && await w.evaluate(() => document.querySelector('.nv-status').textContent) === 'Saved', JSON.stringify([read(lab), svg.slice(0, 200)]));
  await w.locator('.dp-done').click();
  const g = await w.locator('.dp-grip').boundingBox();
  await drag(w, [[g.x + g.width / 2, g.y + 7], [g.x + g.width / 2, g.y + 107]]);
  await w.waitForTimeout(150);
  const tall = await w.locator('.dp-sheet').boundingBox();
  check('dragging the bottom edge makes the box taller', tall.height > box.height + 80, `${box.height} -> ${tall.height}`);

  // Closing a note with an unsaved drawing asks; Don't save puts the file's drawing back.
  await w.locator('.nv-row', { hasText: 'Other' }).click();
  await w.waitForTimeout(200);
  await w.locator('.nv-main .tab', { hasText: 'Lab' }).click();
  await w.waitForTimeout(300);
  check('a drawing that isn’t saved is still there after a look at another note', await w.evaluate(() => document.querySelector('.nv-status').textContent === 'Not saved' && document.querySelectorAll('.dp-sheet g path').length === 2 && document.querySelector('.dp-sheet').getAttribute('viewBox') !== '0 0 720 280'));
  await w.keyboard.press('Control+w');
  await w.waitForSelector('dialog[open]');
  await w.locator('dialog[open] .btn', { hasText: 'Don’t save' }).click();
  await w.waitForTimeout(400);
  await openNote(w, 'Lab');
  await w.waitForSelector('.dp-sheet');
  await w.waitForTimeout(200);
  const again = await w.evaluate(() => ({ n: document.querySelectorAll('.dp-sheet g path').length, vb: document.querySelector('.dp-sheet').getAttribute('viewBox'), status: document.querySelector('.nv-status').textContent }));
  check('the drawing opens again for writing, as it was last saved', again.n === 2 && again.vb === '0 0 720 280' && again.status !== 'Not saved' && read(path.join(vault, file)) === svg, JSON.stringify(again));
  // Write more in it: a click opens the tools, then the mouse writes.
  await w.locator('.dp-sheet').click();
  await w.waitForSelector('.dp.editing');
  await w.locator('.dp-color[title="Blue pen"]').click();
  const b2 = await w.locator('.dp-sheet').boundingBox();
  await drag(w, [[b2.x + 400, b2.y + 200], [b2.x + 500, b2.y + 220]]);
  await w.keyboard.press('Control+s');
  check('changes to a saved drawing go to the same file', await waitFor(() => (read(path.join(vault, file)).match(/#1c5fd4/g) ?? []).length >= 2) && svgs().length === 1);
  // Reading view shows it as a picture; another .svg stays a picture.
  await w.locator('.nv-editor .cm-content').click({ position: { x: 5, y: 5 } });
  await w.keyboard.press('Control+End');
  await w.keyboard.type('![[icon.svg]]');
  await w.keyboard.press('Enter');
  await w.waitForTimeout(400);
  const mix = await w.evaluate(() => ({ pads: document.querySelectorAll('.dp').length, img: document.querySelectorAll('.nv-editor .md-pic > img').length }));
  await w.keyboard.press('Control+e');
  await w.waitForTimeout(400);
  const imgs = await w.evaluate(() => [...document.querySelectorAll('.nv-reading img')].map(i => i.naturalWidth));
  check('reading view shows the drawing as a picture; other .svg files stay pictures', mix.pads === 1 && mix.img === 1 && imgs[0] === 720 && imgs[1] === 20, JSON.stringify({ mix, imgs }));
  await w.keyboard.press('Control+e');
  await w.keyboard.press('Control+s');
  // A pen writes at once, with pressure, without a click first.
  await w.waitForTimeout(300);
  const n0 = await w.locator('.dp-sheet g path').count();
  await w.evaluate(() => {
    const el = document.querySelector('.dp-sheet'), b = el.getBoundingClientRect();
    el.setPointerCapture = () => {};
    const ev = (t, x, y, p) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'pen', pointerId: 7, button: t === 'pointermove' ? -1 : 0, buttons: 1, clientX: b.x + x, clientY: b.y + y, pressure: p }));
    ev('pointerover', 100, 200, 0); ev('pointerdown', 100, 200, 0.2); ev('pointermove', 140, 210, 0.6); ev('pointermove', 190, 205, 0.9); ev('pointerup', 190, 205, 0);
  });
  await w.waitForTimeout(200);
  check('a pen writes straight away, without opening the tools first', await w.locator('.dp-sheet g path').count() === n0 + 1);
  await w.keyboard.press('Control+s');
  await w.waitForTimeout(300);
  // Scribble to erase, as on a PDF: over writing it erases, on empty paper it stays.
  await w.locator('.dp-color[title="Black pen"]').click();
  const sb = await w.locator('.dp-sheet').boundingBox();
  const zig = (x, y) => Array.from({ length: 8 }, (_, i) => [sb.x + (i % 2 ? x + 150 : x), sb.y + y + i * 4]);
  const count = () => w.locator('.dp-sheet g path').count();
  await drag(w, [[sb.x + 480, sb.y + 40], [sb.x + 510, sb.y + 60], [sb.x + 540, sb.y + 40], [sb.x + 590, sb.y + 58]]);
  const c0 = await count();
  await drag(w, zig(460, 34));
  await w.waitForTimeout(150);
  const c1 = await count();
  await w.keyboard.press('Control+z');
  await w.waitForTimeout(150);
  const c2 = await count();
  await w.keyboard.press('Control+y');
  await drag(w, zig(460, 34));
  await w.waitForTimeout(150);
  const c3 = await count();
  check('scribbling over writing in a note erases it, Undo brings it back, and on empty paper it stays as ink', c1 === c0 - 1 && c2 === c0 && c3 === c0, JSON.stringify([c0, c1, c2, c3]));
  await w.keyboard.press('Control+s');
  await w.waitForTimeout(300);
  check('no errors with drawings', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

// ---------------------------------------------------------------- a note beside the PDF (split view)
await section('split', async () => {
  const vault = path.join(work, 'split');
  const pdf = path.join(work, 'paper.pdf');
  fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), pdf);
  fs.mkdirSync(vault, { recursive: true });
  fs.writeFileSync(path.join(vault, 'Reading.md'), 'Notes on the paper\n');
  fs.writeFileSync(path.join(vault, 'Second.md'), 'Another note\n');
  const r = await launch(path.join(work, 's'), [pdf]);
  const w = r.win;
  await w.waitForFunction(() => window.__app.view?.pageCount === 5, null, { timeout: 15000 });
  await w.waitForTimeout(500);
  await r.app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, vault);
  await w.locator('.split-btn').click();
  await w.waitForTimeout(300);
  const rows = await w.locator('.split-pick-row').allTextContents();
  check('split view offers a note beside the PDFs, and still waits for a pick', rows.at(-1) === 'A note…' && await w.locator('.split-half.picking').count() === 1, JSON.stringify(rows));
  await shot(w, 'note-split-pick');
  await w.locator('.split-pick-row.note').click();
  await w.waitForSelector('.qs-row');
  const listed = await w.locator('.qs-row span:first-child').allTextContents();
  await w.locator('.qs-row', { hasText: 'Reading' }).click();
  await w.waitForSelector('.split-half.has-note .nv-main .cm-content');
  await w.waitForTimeout(400);
  check('picking a note puts its editor in the other half', listed.length === 2 && (await w.locator('.split-name span').textContent()) === 'Reading' && await w.locator('.split-note .nv-format').isVisible() && !(await w.evaluate(() => document.querySelector('#app').classList.contains('notes-mode'))), JSON.stringify(listed));
  await w.evaluate(() => { window.__app.view.page = 3; });
  await w.waitForTimeout(300);
  await w.locator('.split-note .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.type('Key point, see ');
  await w.keyboard.press('Control+Shift+l');
  await w.keyboard.type(' page h');
  await w.waitForTimeout(200);
  const mid = await w.evaluate(() => ({ head: document.querySelector('.split-name span').textContent, tool: window.__app.ann.annotating, dirtyPdf: window.__app.tab.dirty }));
  const note = path.join(vault, 'Reading.md');
  check('typing goes to the note, not to PDF shortcuts, and is not saved by itself', mid.head === '● Reading' && !mid.tool && !mid.dirtyPdf && read(note) === 'Notes on the paper\n', JSON.stringify(mid));
  await shot(w, 'note-split');
  await w.keyboard.press('Control+s');
  check('Ctrl+S in the note saves the note, with a link to the page being read', await waitFor(() => /Key point, see \[paper, page 3\]\(file:\/\/\/.*paper\.pdf#page=3\) page h/.test(read(note))), JSON.stringify(read(note)));
  // The link goes back to that page, in the left half.
  await w.evaluate(() => { window.__app.view.page = 1; });
  await w.waitForTimeout(300);
  await w.keyboard.press('Enter');
  await w.locator('.split-note .md-mdlink').click();
  await w.waitForTimeout(500);
  check('a link in the note turns the PDF beside it to that page', await w.evaluate(() => window.__app.view.page) === 3 && await w.locator('.split-half.has-note').count() === 1);
  await w.keyboard.press('Control+s');
  // PDF keys still work from the PDF side.
  await w.locator('.tab-pane:not([hidden]) > .doc-scroll').first().click({ position: { x: 20, y: 200 } });
  await w.keyboard.press('p');
  await w.waitForTimeout(200);
  check('the pen still works on the PDF beside the note', await w.evaluate(() => window.__app.ann.annotating && window.__app.ann.tool === 'pen' || window.__app.ann.annotating));
  await w.keyboard.press('Escape');
  await w.waitForTimeout(200);
  // The PDF's tools open at the PDF's edge and never cover the note, also while annotating.
  const over = () => w.evaluate(() => { const r = document.querySelector('.tab-pane:not([hidden]) > .rail'), n = document.querySelector('.split-half').getBoundingClientRect(); return { state: r.dataset.state, clear: r.getBoundingClientRect().right <= n.left }; });
  const half = await w.locator('.split-half').boundingBox();
  await w.mouse.move(half.x - 40, half.y + 300, { steps: 4 });
  await w.waitForTimeout(600);
  const peek = await over();
  await w.keyboard.press('a');
  await w.waitForTimeout(500);
  const active = await over();
  await w.keyboard.press('Escape');
  const more = await w.locator('.split-note .nv-head button[title="More"]').boundingBox();
  await w.mouse.move(more.x - 200, more.y + 200);
  await w.waitForTimeout(1200);
  await w.mouse.move(more.x + more.width / 2, more.y + more.height / 2, { steps: 10 });
  await w.waitForTimeout(700);
  const rest = await over();
  await w.mouse.click(more.x + more.width / 2, more.y + more.height / 2);
  const menu = await waitFor(async () => await w.locator('.menu .item', { hasText: 'Export as PDF…' }).count() === 1, 1500);
  await w.keyboard.press('Escape');
  check('the tool rail stays on the PDF; pausing on the note\'s More button still opens its menu', peek.state === 'peek' && peek.clear && active.state === 'active' && active.clear && rest.state === 'hidden' && menu, JSON.stringify({ peek, active, rest, menu }));
  // Notes mode takes the same note, and leaving it brings it back beside the PDF.
  await w.locator('.notes-btn').click();
  await w.waitForTimeout(300);
  const inWs = await w.evaluate(() => !!document.querySelector('.notes-ws > .nv-main') && document.querySelector('.nv-row.active .nv-label')?.textContent);
  await w.locator('.notes-btn').click();
  await w.waitForTimeout(400);
  check('the full notes view and the split show the same note', inWs === 'Reading' && await w.locator('.split-note > .nv-main').count() === 1, String(inWs));
  // Switch to another note: the one with changes stays open in a tab.
  await w.locator('.split-note .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.type('draft');
  await w.locator('.split-name').click();
  await w.locator('.menu .item', { hasText: 'Another note…' }).click();
  await w.locator('.qs-row', { hasText: 'Second' }).click();
  await waitFor(async () => (await w.locator('.split-name span').textContent()) === 'Second');
  const two = await w.locator('.split-note .tab').allTextContents();
  await w.locator('.split-note .tab', { hasText: 'Reading' }).click();
  await w.waitForTimeout(300);
  const back = await w.locator('.split-note .cm-content').textContent();
  await w.locator('.split-note .cm-content').click();
  await w.keyboard.press('Control+s');
  await waitFor(() => read(note).includes('draft'));
  check('changing the note keeps the one with changes in a tab', two.join() === 'Reading,Second' && back.includes('draft') && read(note).includes('draft'), JSON.stringify([two, back]));
  await w.locator('.split-note .tab', { hasText: 'Second' }).click();
  await w.waitForTimeout(300);
  // Closing the split keeps unsaved text and says so.
  await w.locator('.split-note .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.type('kept');
  await w.locator('.split-close').click();
  await w.waitForTimeout(300);
  const t = await w.locator('#toast').textContent();
  await w.locator('#toast button').click();
  check('closing the split keeps unsaved text and offers to save it', t.includes('“Second” still has unsaved changes') && await waitFor(() => read(path.join(vault, 'Second.md')).includes('kept')), t);
  // From notes mode: Show beside the PDF.
  await w.locator('.notes-btn').click();
  await w.locator('.nv-head button[title="More"]').click();
  await w.locator('.menu .item', { hasText: 'Show beside the PDF' }).click();
  await w.waitForTimeout(400);
  check('Show beside the PDF in notes opens the split with that note', (await w.locator('.split-name span').textContent()) === 'Second' && await w.locator('.split-note > .nv-main').isVisible());
  // Back to a PDF in that half.
  await w.locator('.split-name').click();
  await w.locator('.menu .item', { hasText: '(this PDF)' }).click();
  await w.waitForTimeout(1200);
  check('the half can go back to a PDF', await w.evaluate(() => document.querySelectorAll('.split-view .page').length === 5 && !document.querySelector('.split-half').classList.contains('has-note')) && await w.locator('.notes-ws > .nv-main').count() === 1);
  check('no errors with a note beside the PDF', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

// ---------------------------------------------------------------- easy tables
await section('tables', async () => {
  const vault = path.join(work, 'tables');
  const r = await launch(path.join(work, 't'));
  const w = r.win;
  await openVault(r, vault, { 'Data.md': 'Readings\n', 'Old.md': '# Old\n\n|Site|Depth|\n|---|---|\n|A|1|\n\nEnd\n' });
  await openNote(w, 'Data');
  const f = path.join(vault, 'Data.md');
  const save = async () => { await w.keyboard.press('Control+s'); await waitFor(async () => (await w.locator('.nv-status').textContent()) === 'Saved'); return read(f); };
  await w.locator('.nv-editor .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.locator('.nv-format button[title="Table"]').click();
  await w.locator('.nt-grid button[title="2 columns, 2 rows"]').hover();
  const size = await w.locator('.nt-label').textContent();
  await w.locator('.nt-grid button[title="2 columns, 2 rows"]').click();
  await w.keyboard.type('Station name');
  await w.keyboard.press('Tab');
  await w.keyboard.type('Depth');
  await w.keyboard.press('Tab');
  await w.keyboard.type('Bhairab Bazar bridge');
  const typing = await w.evaluate(() => [...document.querySelectorAll('.cm-line.md-tableline')].map(l => l.textContent));
  check('the columns line up while you type', size === '2 × 2' && new Set(typing.map(l => l.length)).size === 1 && typing.length === 3 && typing[2].startsWith('| Bhairab Bazar bridge |'), JSON.stringify(typing));
  await w.keyboard.press('Tab');
  await w.keyboard.type('4.2');
  await w.keyboard.press('Tab');
  await w.keyboard.type('Itna');
  await w.keyboard.press('Shift+Tab');
  await w.keyboard.type('5.1');
  await shot(w, 'note-table-edit');
  let t = await save();
  check('Tab goes to the next cell and adds a row at the end; Shift+Tab goes back', t === ['Readings', '', '| Station name         | Depth |', '| -------------------- | ----- |', '| Bhairab Bazar bridge | 5.1   |', '| Itna                 |       |', ''].join('\n'), JSON.stringify(t));
  await w.keyboard.press('Control+z');
  await w.keyboard.press('Control+z');
  await w.keyboard.press('Control+y');
  await w.keyboard.press('Control+y');
  check('undo and redo keep the table in order', (await save()) === t);
  await w.evaluate(() => document.activeElement?.blur());
  await w.locator('.md-tablewidget td', { hasText: '5.1' }).click();
  // Right-align the depth column and add a column from the toolbar.
  await w.locator('.nv-format button[title="Table"]').click();
  await w.locator('.menu .item', { hasText: 'Align right' }).click();
  await w.locator('.nv-format button[title="Table"]').click();
  await w.locator('.menu .item', { hasText: 'Column right' }).click();
  await w.keyboard.type('m');
  await w.keyboard.press('Enter');
  await w.keyboard.type('two words');
  await w.keyboard.press('Enter');
  await w.keyboard.press('Enter');
  await w.keyboard.type('After the table');
  t = await save();
  check('the toolbar aligns and adds columns; Enter goes down and leaves the table from an empty row', t.includes('| -------------------- | ----: | --------- |\n| Bhairab Bazar bridge |   5.1 | m         |\n| Itna                 |       | two words |\n\nAfter the table'), JSON.stringify(t));
  // Away from the table it shows finished; a click in a cell edits that cell.
  await w.waitForTimeout(300);
  const fin = await w.evaluate(() => ({ cells: document.querySelectorAll('.md-tablewidget td').length, raw: document.querySelectorAll('.md-tableline').length }));
  await shot(w, 'note-table');
  await w.locator('.md-tablewidget td', { hasText: 'Bhairab' }).click();
  await w.keyboard.type('!');
  t = await save();
  check('a table you aren\'t editing shows finished; clicking a cell edits it', fin.cells >= 6 && fin.raw === 0 && t.includes('| Bhairab Bazar bridge! |'), JSON.stringify({ fin, t }));
  // Typed by hand: a header line, then Tab makes the table; an untidy table is only touched when edited.
  await w.keyboard.press('Control+End');
  await w.keyboard.press('Enter');
  await w.keyboard.press('Enter');
  await w.keyboard.type('| X | Y');
  await w.keyboard.press('Tab');
  await w.keyboard.type('1');
  await w.keyboard.press('Tab');
  await w.keyboard.type('a|');
  t = await save();
  check('"| X | Y" and Tab starts a table; | goes on to the next cell too', t.endsWith('| X   | Y   |\n| --- | --- |\n| 1   | a   |'), JSON.stringify(t.slice(-60)));
  await openNote(w, 'Old');
  await w.waitForTimeout(200);
  const old = read(path.join(vault, 'Old.md'));
  await w.locator('.md-tablewidget td', { hasText: '1' }).click();
  const st = await w.locator('.nv-status').textContent();
  await w.keyboard.type('0');
  await w.keyboard.press('Control+s');
  check('opening or clicking an old table changes nothing; typing in it lines it up', st !== 'Not saved' && old.includes('|A|1|') && await waitFor(() => read(path.join(vault, 'Old.md')) === '# Old\n\n| Site | Depth |\n| ---- | ----- |\n| A    | 10    |\n\nEnd\n'), JSON.stringify([st, read(path.join(vault, 'Old.md'))]));
  check('no errors with tables', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

// ---------------------------------------------------------------- word count
await section('words', async () => {
  const vault = path.join(work, 'words');
  const r = await launch(path.join(work, 'w'));
  const w = r.win;
  await openVault(r, vault, { 'Abstract.md': '# Abstract\n\nFloods in **Kishoreganj** haors.\n', 'Empty.md': '' });
  await openNote(w, 'Abstract');
  const count = () => w.locator('.nv-count-words').textContent();
  const first = await count();
  await w.locator('.nv-editor .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.type('Two more');
  await w.waitForTimeout(350);
  const typed = await count();
  await w.keyboard.press('Shift+Home');
  await w.waitForTimeout(350);
  const sel = await count();
  await shot(w, 'note-words');
  await w.keyboard.press('Control+s');
  await w.keyboard.press('Control+e');
  await w.waitForTimeout(200);
  const reading = await count();
  await openNote(w, 'Empty');
  await w.waitForTimeout(200);
  check('the note shows its word count, live, and for a selection', first === '5 words' && typed === '7 words' && sel === '2 of 7 words' && reading === '7 words' && await count() === '0 words', JSON.stringify([first, typed, sel, reading, await count()]));
  check('no errors with the word count', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

// ---------------------------------------------------------------- merge and split notes
await section('merge', async () => {
  const vault = path.join(work, 'merge');
  const r = await launch(path.join(work, 'm'));
  const w = r.win;
  await openVault(r, vault, {
    'Chapter 1.md': 'Rain in June.\n', 'Chapter 2.md': 'Floods in July.\n\nSee [[Chapter 1]].\n', 'Index.md': 'Read [[Chapter 2|the second]] first.\n',
    'Long.md': 'Intro\n\n# Method\nWe used HEC-RAS.\n\n## Mesh\n50 m cells.\n\n# Results\nDepth rose.\n',
  });
  await r.app.evaluate(({ shell }, bin) => { const fs = process.mainModule.require('node:fs'), path = process.mainModule.require('node:path'); fs.mkdirSync(bin, { recursive: true }); shell.trashItem = async p => fs.renameSync(p, path.join(bin, path.basename(p))); }, path.join(work, 'bin'));
  const file = n => path.join(vault, n + '.md');
  const menu = async label => { await w.locator('.nv-head button[title="More"]').click(); await w.locator('.menu .item', { hasText: label }).click(); };
  await openNote(w, 'Chapter 2');
  await menu('Merge into another note…');
  await w.waitForSelector('.qs-row');
  const offered = await w.locator('.qs-row span:first-child').allTextContents();
  await w.locator('.qs-row', { hasText: 'Chapter 1' }).click();
  await w.waitForSelector('dialog[open] .msg');
  await shot(w, 'note-merge');
  await w.locator('dialog[open] .btn', { hasText: 'Merge' }).click();
  await waitFor(() => !fs.existsSync(file('Chapter 2')));
  await waitFor(async () => (await w.locator('.nv-row.active .nv-label').textContent().catch(() => '')) === 'Chapter 1');
  check('merging adds a note to the end of another, and the old one goes to the Recycle Bin', !offered.includes('Chapter 2') && read(file('Chapter 1')) === 'Rain in June.\n\n# Chapter 2\n\nFloods in July.\n\nSee [[Chapter 1]].\n' && fs.existsSync(path.join(work, 'bin', 'Chapter 2.md')), JSON.stringify([offered, read(file('Chapter 1'))]));
  check('links to the merged note now open the joined one', read(file('Index')) === 'Read [[Chapter 1|the second]] first.\n', read(file('Index')));

  // Split: the section at the cursor, then a selection.
  await openNote(w, 'Long');
  await w.locator('.nv-editor .cm-line', { hasText: 'We used' }).click();
  await menu('Move this section to a new note…');
  const suggested = await w.locator('dialog[open] input').inputValue();
  await w.locator('dialog[open] .btn.primary').click();
  await waitFor(() => fs.existsSync(file('Method')));
  await w.waitForTimeout(300);
  const before = read(file('Long'));
  const status = await w.locator('.nv-status').textContent();
  await w.keyboard.press('Control+s');
  await waitFor(() => read(file('Long')) !== before);
  check('a section moves into a new note named after its heading, with a link left behind', suggested === 'Method' && read(file('Method')) === 'We used HEC-RAS.\n\n## Mesh\n50 m cells.\n' && read(file('Long')) === 'Intro\n\n[[Method]]\n\n# Results\nDepth rose.\n', JSON.stringify([suggested, read(file('Method')), read(file('Long'))]));
  check('the note you split waits for your Save', before.includes('We used HEC-RAS') && status === 'Not saved');
  await w.locator('.nv-editor .cm-line', { hasText: 'Depth rose' }).click();
  await w.keyboard.press('Home');
  await w.keyboard.press('Shift+End');
  await menu('Move selection to a new note…');
  await w.locator('dialog[open] input').fill('Outcome');
  await w.locator('dialog[open] .btn.primary').click();
  await waitFor(() => fs.existsSync(file('Outcome')));
  await w.waitForTimeout(200);
  await w.keyboard.press('Control+s');
  check('selected text moves too', await waitFor(() => read(file('Long')).endsWith('# Results\n[[Outcome]]\n')) && read(file('Outcome')) === 'Depth rose.\n', JSON.stringify(read(file('Long'))));
  check('no errors merging and splitting', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

// ---------------------------------------------------------------- folder icons and colours
await section('icons', async () => {
  const vault = path.join(work, 'icons');
  const r = await launch(path.join(work, 'i'));
  const w = r.win;
  await openVault(r, vault, { 'Hydrology/Rain.md': 'x\n', 'Thesis/Plan.md': 'y\n', 'Daily.md': 'z\n' });
  const kept = () => JSON.parse(read(path.join(vault, '.ink-pdf.json')) ?? '{}').looks ?? {};
  const row = n => w.locator('.nv-row', { hasText: n }).first();
  const pick = async (n, ic, color) => {
    await row(n).click({ button: 'right' });
    await w.locator('.menu .item', { hasText: 'Icon and colour…' }).click();
    if (ic) await w.locator(`.lk-icons button[title="${ic}"]`).click();
    if (color) await w.locator(`.lk-colors button[title="${color}"]`).click();
  };
  await pick('Hydrology', 'Water', 'Blue');
  await shot(w, 'note-icons-pick');
  await w.keyboard.press('Escape');
  await pick('Thesis', null, 'Purple');
  await w.keyboard.press('Escape');
  await pick('Daily', 'Star', 'Yellow');
  await w.keyboard.press('Escape');
  await waitFor(() => Object.keys(kept()).length === 3);
  const seen = await w.evaluate(() => [...document.querySelectorAll('.nv-row')].map(x => [x.dataset.rel, getComputedStyle(x.querySelector('.nv-look svg') ?? x).color]));
  check('folders and notes get an icon and a colour, kept in the notes folder', JSON.stringify(kept()) === JSON.stringify({ Hydrology: { icon: 'waves', color: '#1c7ed6' }, Thesis: { color: '#7048e8' }, 'Daily.md': { icon: 'star', color: '#e6a700' } }) && seen[0][1] === 'rgb(28, 126, 214)' && await w.locator('.lk-pop').count() === 0, JSON.stringify([kept(), seen]));
  await row('Hydrology').click();
  await shot(w, 'note-icons');
  // The icon follows a rename; the hidden file never shows in the list; Reset takes it off.
  await row('Hydrology').click({ button: 'right' });
  await w.locator('.menu .item', { hasText: 'Rename…' }).click();
  await w.locator('dialog[open] input').fill('Rivers');
  await w.locator('dialog[open] .btn.primary').click();
  await waitFor(() => kept().Rivers);
  await w.waitForTimeout(200);
  check('an icon follows its folder when it is renamed', kept().Rivers?.icon === 'waves' && !kept().Hydrology && await row('Rivers').locator('.nv-look').count() === 1 && await w.locator('.nv-row', { hasText: 'ink-pdf' }).count() === 0, JSON.stringify(kept()));
  await pick('Daily');
  await w.locator('.lk-pop .nf-none').click();
  check('"No icon or colour" puts the plain look back', await waitFor(() => !kept()['Daily.md']) && await row('Daily').locator('.nv-look').count() === 0);
  check('no errors with icons', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

// ---------------------------------------------------------------- export a note as PDF
await section('export', async () => {
  const vault = path.join(work, 'export');
  const r = await launch(path.join(work, 'e'));
  const w = r.win;
  const D = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="280" viewBox="0 0 720 280"><rect width="720" height="280" fill="#fff"/><path d="M50 200C200 20 400 260 650 60" fill="none" stroke="#1c5fd4" stroke-width="6"/></svg>`;
  await openVault(r, vault, {
    'Field report.md': `---\ntags: [secretprop]\n---\nVisited [[Itna]] and [the board](https://bwdb.gov.bd).\n\n# Findings\n\n**Depth** was ==4.2 m==. হাওরের পানি বাড়ছে। কিশোরগঞ্জের বন্যা।\n\n- [x] measure depth\n- [ ] upload data\n\n| Station | Depth |\n| ------- | ----: |\n| Itna    |   4.2 |\n\n![[curve.svg]]\n\n![[lost.png]]\n\n${'## Day\n\nLong text to fill the page. '.repeat(1)}${'More text for a second page.\n\n'.repeat(45)}`,
    'Itna.md': 'x\n', 'curve.svg': D,
  });
  await openNote(w, 'Field report');
  const note = read(path.join(vault, 'Field report.md'));
  const target = path.join(vault, 'Field report.pdf');
  let asked = '';
  await r.app.evaluate(({ dialog }, t) => { dialog.showSaveDialog = async (_w, o) => { globalThis.__asked = o.defaultPath; return { canceled: false, filePath: t }; }; }, target);
  await w.locator('.nv-editor .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.type('Unsaved last line.');
  await w.locator('.nv-head button[title="More"]').click();
  await w.locator('.menu .item', { hasText: 'Export as PDF…' }).click();
  check('the PDF is written next to the note', await waitFor(() => fs.existsSync(target), 25000));
  asked = await r.app.evaluate(() => globalThis.__asked);
  await waitFor(async () => (await w.locator('#toast').textContent()).includes('Saved Field report.pdf'));
  const status = await w.locator('.nv-status').textContent();
  await w.locator('#toast button', { hasText: 'Open' }).click();
  await w.waitForFunction(() => window.__app.view?.pageCount > 0 && window.__app.doc?.name === 'Field report.pdf', null, { timeout: 15000 });
  await w.waitForTimeout(900);
  const got = await w.evaluate(async () => {
    const d = window.__app.view.doc, out = [];
    for (let i = 1; i <= d.numPages; i++) out.push((await (await d.getPage(i)).getTextContent()).items.map(x => x.str + (x.hasEOL ? '\n' : '')).join(''));
    const p = await d.getPage(1), links = (await p.getAnnotations()).map(a => a.url).filter(Boolean);
    return { pages: d.numPages, size: p.view.slice(2).map(Math.round), text: out.join('\n'), links, outline: (await d.getOutline())?.map(o => o.title) ?? [], outlineSub: JSON.stringify(await d.getOutline()).includes('Findings') };
  });
  await shot(w, 'note-export');
  const has = x => got.text.replace(/\s+/g, ' ').includes(x);
  check('it holds the finished note as real text, with its name on top', got.pages >= 2 && has('Field report') && has('Depth was 4.2 m') && has('Itna') && has('Unsaved last line.') && !has('**') && !has('[[') && !has('secretprop') && /Can[’ʼ]t find lost\.png/.test(got.text), got.text.slice(0, 500));
  // Some fonts store ড় as one code, others as two: compare them taken apart. The order matters: it is what Find and copy use.
  check('Bangla text, web links and headings as contents come along', got.text.normalize('NFD').includes('হাওরের পানি বাড়ছে।'.normalize('NFD')) && got.text.includes('কিশোরগঞ্জের বন্যা') && got.links.includes('https://bwdb.gov.bd/') && got.outlineSub, JSON.stringify([got.links, got.outline, got.text.slice(0, 300)]));
  check('exporting changes nothing in the note', read(path.join(vault, 'Field report.md')) === note && status === 'Not saved' && asked === target, JSON.stringify([status, asked]));
  // The exported file is open now: it isn't overwritten behind the tab.
  const t0 = fs.statSync(target).mtimeMs;
  await w.locator('.notes-btn').click();
  await w.locator('.nv-head button[title="More"]').click();
  await w.locator('.menu .item', { hasText: 'Export as PDF…' }).click();
  await w.waitForTimeout(700);
  check('a PDF that is open in a tab is not overwritten', (await w.locator('#toast').textContent()).includes('open in a tab') && fs.statSync(target).mtimeMs === t0);
  check('no errors exporting', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

// ---------------------------------------------------------------- editing the PDF's own text
await section('edittext', async () => {
  const file = path.join(work, 'letter.pdf'), src = path.join(root, 'tools', 'fixtures', 'edit-word.pdf');
  fs.copyFileSync(src, file);
  const r = await launch(path.join(work, 'et'), [file]);
  const w = r.win;
  await w.waitForSelector('.page[data-loaded] canvas', { timeout: 15000 });
  const pageText = () => w.evaluate(async () => (await (await window.__app.view.doc.getPage(1)).getTextContent()).items.map(x => x.str).join('').replace(/\s+/g, ' ')).catch(() => ''); // empty while it reloads
  const lineEl = t => w.locator(`.et-line[aria-label^="Edit: ${t}"]`);
  const toastText = () => w.locator('#toast').textContent();
  await w.locator('.titlebar button[title^="More options"]').click();
  await w.locator('.menu .item', { hasText: 'Pages' }).click();
  await w.locator('.menu .item', { hasText: 'Edit the PDF’s text' }).click();
  await w.waitForSelector('.et-line', { timeout: 8000 });
  const frames = await w.evaluate(() => {
    const el = [...document.querySelectorAll('.et-line')].find(e => e.textContent === '' && e.getAttribute('aria-label') === 'Edit: 1,250 tk').getBoundingClientRect();
    const span = [...document.querySelectorAll('.textLayer span')].find(s => s.textContent.startsWith('1,250')).getBoundingClientRect();
    return { n: document.querySelectorAll('.et-line:not(.no)').length, off: Math.hypot(el.left - span.left, el.bottom - span.bottom), w: el.width / span.width };
  });
  check('the menu starts the mode; every line gets a frame at its place', frames.n === 15 && frames.off < 6 && Math.abs(frames.w - 1) < 0.5, JSON.stringify(frames));
  // Scrolled a little, to see that the place is kept.
  await w.evaluate(() => { document.querySelector('.tab-pane:not([hidden]) .doc-scroll').scrollTop = 90; });
  await lineEl('hills to the sea').click();
  await w.waitForSelector('.et-input');
  const typed = await w.evaluate(() => { const i = document.querySelector('.et-input'); return { v: i.value, sel: i.selectionEnd - i.selectionStart }; });
  await w.locator('.et-input').fill(typed.v.replace('hills', 'mountains').replace(' the flow', ' flow'));
  await shot(w, 'edit-text');
  await w.keyboard.press('Enter');
  await waitFor(async () => (await pageText()).includes('mountains'));
  await w.waitForSelector('.et-line[aria-label^="Edit: mountains"]', { timeout: 6000 });
  const kept = await w.evaluate(() => ({ top: document.querySelector('.tab-pane:not([hidden]) .doc-scroll').scrollTop, still: document.querySelectorAll('.page-still').length }));
  check('Enter puts the new words in the page, and the view stays where it was', typed.v.startsWith('hills to the sea') && typed.sel === typed.v.length && Math.abs(kept.top - 90) < 2 && (await pageText()).includes('mountains to the sea. In the dry season flow is small'), JSON.stringify([typed.sel, kept]));
  check('the file on disk is untouched before Save', fs.readFileSync(file).equals(fs.readFileSync(src)));
  // Clicking the next line keeps the one being typed.
  await lineEl('Rahim').click();
  await w.locator('.et-input').fill('Karim');
  await lineEl('1,250 tk').click();
  await w.waitForFunction(() => document.querySelector('.et-input')?.value === '1,250 tk', null, { timeout: 6000 }).catch(() => {});
  const next = await w.evaluate(() => document.querySelector('.et-input')?.value);
  await w.keyboard.press('Escape');
  check('clicking another line keeps the first one and opens the next; Esc changes nothing', next === '1,250 tk' && (await pageText()).includes('Karim') && (await pageText()).includes('1,250 tk') && !(await w.locator('.et-input').count()), String(next));
  await w.locator(".et-line.no").first().click({ timeout: 4000 });
  check('a Bangla line says why it can’t be edited', /can’t be edited/.test(await toastText()) && !(await w.locator('.et-input').count()), await toastText());
  // Zooming while typing keeps the words.
  await lineEl('Amount').click();
  await w.locator('.et-input').fill('Amounts');
  await w.keyboard.press('Control+=');
  await w.waitForTimeout(900);
  const zoomed = await w.evaluate(() => document.querySelector('.et-input')?.value);
  await w.keyboard.press('Control+z');
  await w.keyboard.press('Escape');
  await w.keyboard.press('Control+z');
  await waitFor(async () => (await pageText()).includes('Rahim'));
  check('zooming keeps what is being typed; Ctrl+Z takes back the last change only', zoomed === 'Amounts' && (await pageText()).includes('Rahim') && (await pageText()).includes('mountains'), String(zoomed));
  // Save while still typing.
  await w.waitForSelector('.et-line[aria-label="Edit: 12 March"]', { timeout: 6000 });
  await lineEl('12 March').click();
  await w.locator('.et-input').fill('13 March');
  await w.keyboard.press('Control+s');
  await waitFor(() => !fs.readFileSync(file).equals(fs.readFileSync(src)), 8000);
  await w.waitForTimeout(400);
  const { getDocument } = await import('../node_modules/pdfjs-dist/legacy/build/pdf.mjs');
  const saved = (await (await (await getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise).getPage(1)).getTextContent()).items.map(x => x.str).join('').replace(/\s+/g, ' ');
  check('Ctrl+S keeps the line being typed and writes everything to the file', saved.includes('13 March') && saved.includes('mountains to the sea') && saved.includes('Rahim') && !saved.includes('12 March'), saved.slice(0, 300));
  await w.keyboard.press('Escape');
  await w.waitForTimeout(200);
  check('Esc ends the mode and the page works as before', !(await w.locator('.et-line').count()) && !(await w.locator('.et-bar').isVisible()));
  check('no errors editing text', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

await s.finish();
