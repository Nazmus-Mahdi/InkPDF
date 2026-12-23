// End-to-end tests of notes mode (an Obsidian-style vault of Markdown notes) and the start screen,
// in the real app with real mouse and keyboard. Works in a temporary folder.
// Run with `npm test` (after e2e2.mjs) or on its own: `node tools/e2e3.mjs`.
import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removeWork } from './lib/cleanup.mjs';
import { keepClipboard, putClipboardBack } from './lib/clipboard.mjs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// The windows stay off the screen and never take the focus. INK_PDF_SHOW=1 shows them.
process.env.INK_PDF_OFFSCREEN ??= '1';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'test-output');
fs.mkdirSync(out, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'inkpdf-e2e3-'));
const userData = path.join(work, 'userdata');
const shots = process.env.INK_SHOTS || out;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const read = p => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
const waitFor = async (fn, ms = 6000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await fn()) return true;
    await new Promise(r => setTimeout(r, 100));
  }
  return false;
};

async function launch() {
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'),
    args: [path.join(root, 'dist', 'main.js')],
    env: { ...process.env, INK_PDF_USER_DATA: userData },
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
  await win.waitForTimeout(600);
  return { app, win, errors };
}
const quit = r => r.app.evaluate(({ app }) => app.exit(0)).catch(() => {});
/** The next folder dialog answers with this folder. */
const pickFolder = (app, dir) => app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [d] }); }, dir);

// ---------------------------------------------------------------- start screen and Create notes
const parent = path.join(work, 'Documents');
fs.mkdirSync(parent, { recursive: true });
let r = await launch();
let w = r.win;
const opts = await w.locator('.start .start-opt b').allTextContents();
check('the start screen offers Open PDF, Create PDF, Open notes and Create notes', JSON.stringify(opts) === JSON.stringify(['Open PDF', 'Create PDF', 'Open notes', 'Create notes']), JSON.stringify(opts));
await w.screenshot({ path: path.join(shots, 'notes-start.png') });

await pickFolder(r.app, parent);
await w.locator('.start-opt', { hasText: 'Create notes' }).click();
await w.locator('dialog input').fill('Course notes');
await w.locator('dialog .btn.primary').click();
await w.waitForSelector('.nv-row', { timeout: 10000 });
const vault = path.join(parent, 'Course notes');
const welcome = path.join(vault, 'Welcome.md');
check('Create notes makes a folder with a Welcome note and opens it', fs.existsSync(welcome) && await w.locator('.nv-row.active', { hasText: 'Welcome' }).count() === 1 && await w.evaluate(() => document.querySelector('#app').classList.contains('notes-mode')));

// ---------------------------------------------------------------- a new note: name, text, autosave
await w.keyboard.press('Control+n');
await w.waitForTimeout(500);
const focusedTitle = await w.evaluate(() => document.activeElement?.classList.contains('nv-title') && document.activeElement.value);
await w.keyboard.type('Lecture 1');
await w.keyboard.press('Enter');
await w.waitForTimeout(600);
const lecture = path.join(vault, 'Lecture 1.md');
check('Ctrl+N makes a note and selects its name; typing a name renames the file', focusedTitle === 'Untitled' && fs.existsSync(lecture) && !fs.existsSync(path.join(vault, 'Untitled.md')), String(focusedTitle));
await w.keyboard.type('Hello world, see [[Welc');
await w.waitForSelector('.cm-tooltip-autocomplete li', { timeout: 4000 });
const suggested = await w.locator('.cm-tooltip-autocomplete li').first().textContent();
await w.waitForTimeout(150); // CodeMirror ignores Enter for 75 ms after the list opens (interactionDelay)
await w.keyboard.press('Enter');
await w.keyboard.type(' and #exam');
await w.keyboard.press('Enter');
await w.keyboard.type('- [ ] read chapter 2');
await w.keyboard.press('Enter');
await w.keyboard.press('Enter');
await w.keyboard.type('Next: [[Homework]]');
// No autosave (the owner's wish): the file stays as it was until Ctrl+S.
await w.waitForTimeout(1500);
const before = read(lecture);
const unsavedUi = await w.evaluate(() => ({ status: document.querySelector('.nv-status').textContent, dot: !!document.querySelector('.nv-row.active.dirty') }));
await w.keyboard.press('Control+s');
const saved = await waitFor(() => (read(lecture) ?? '').includes('Next: [[Homework]]'), 5000);
check('typing [[ suggests notes; nothing is written until Ctrl+S, which saves', suggested?.startsWith('Welcome') && before === '' && unsavedUi.status === 'Not saved' && unsavedUi.dot && saved && read(lecture).includes('Hello world, see [[Welcome]] and #exam'), JSON.stringify({ before, unsavedUi, after: read(lecture) }));
check('after saving, the note shows as saved', await w.evaluate(() => document.querySelector('.nv-status').textContent === 'Saved' && !document.querySelector('.nv-row.dirty')));
check('Enter on an empty list item ends the list, like Obsidian', /read chapter 2\nNext: \[\[Homework\]\]/.test(read(lecture)), JSON.stringify(read(lecture)));
// Away from the editor, every line shows as it will look (the marks show again on the line being edited).
await w.evaluate(() => document.activeElement?.blur());
await w.waitForTimeout(300);
const preview = await w.evaluate(() => ({ chips: [...document.querySelectorAll('.nv-editor .md-wikilink')].map(x => x.textContent), tag: !!document.querySelector('.nv-editor .md-tag'), checks: document.querySelectorAll('.nv-editor .md-check').length }));
check('live preview: links become clickable, tags and checkboxes show', preview.chips.includes('Welcome') && preview.chips.includes('Homework') && preview.tag && preview.checks === 1, JSON.stringify(preview));
await w.screenshot({ path: path.join(shots, 'notes-editor.png') });

// ---------------------------------------------------------------- links, backlinks, rename
await w.locator('.nv-editor .md-wikilink', { hasText: 'Welcome' }).click();
await w.waitForTimeout(200);
await w.waitForTimeout(600);
const back = await w.evaluate(() => [...document.querySelectorAll('.nv-right .nv-sec')].find(s => s.textContent.startsWith('Linked mentions'))?.textContent ?? '');
check('clicking a link opens the note; Linked mentions shows who links here', await w.locator('.nv-row.active', { hasText: 'Welcome' }).count() === 1 && back.includes('Lecture 1'), back.slice(0, 80));
await w.locator('.nv-title').fill('Start here');
await w.locator('.nv-title').press('Enter');
const relinked = await waitFor(() => fs.existsSync(path.join(vault, 'Start here.md')) && (read(lecture) ?? '').includes('[[Start here]]'));
check('renaming a note updates links to it in other notes', relinked && !fs.existsSync(welcome), JSON.stringify(read(lecture)));
await w.keyboard.press('Alt+ArrowLeft');
await w.waitForTimeout(500);
check('Alt+← goes back to the previous note', await w.locator('.nv-row.active', { hasText: 'Lecture 1' }).count() === 1);

// A link to a note that doesn't exist yet creates it. (The tab kept its cursor on that line, which shows its marks.)
await w.evaluate(() => document.activeElement?.blur());
await w.waitForTimeout(200);
await w.locator('.nv-editor .md-wikilink.missing', { hasText: 'Homework' }).click();
await w.waitForTimeout(700);
check('clicking a link to a missing note creates it', fs.existsSync(path.join(vault, 'Homework.md')) && await w.locator('.nv-row.active', { hasText: 'Homework' }).count() === 1);

// ---------------------------------------------------------------- folders
await w.locator('.nv-actions button[title="New folder"]').click();
await w.locator('dialog input').fill('Week 1');
await w.locator('dialog .btn.primary').click();
await w.waitForTimeout(500);
await w.locator('.nv-row.folder', { hasText: 'Week 1' }).click({ button: 'right' });
await w.locator('.menu .item', { hasText: 'New note here' }).click();
await w.waitForTimeout(500);
await w.keyboard.type('Reading list');
await w.keyboard.press('Enter');
await w.keyboard.type('Chapter 3 about #exam');
await w.locator('.nv-save').click();
const inFolder = path.join(vault, 'Week 1', 'Reading list.md');
check('new folders, and notes made inside them', await waitFor(() => (read(inFolder) ?? '').includes('Chapter 3')), String(read(inFolder)));

// ---------------------------------------------------------------- search, tags, quick switcher
await w.keyboard.press('Control+Shift+f');
await w.keyboard.type('chapter');
await w.waitForTimeout(400);
const hits = await w.locator('.nv-results .nv-hit-name').allTextContents();
check('search finds words in every note', hits.length === 2 && hits.includes('Lecture 1') && hits.includes('Reading list'), JSON.stringify(hits));
await w.locator('.nv-tabs button[title="Tags"]').click();
const tagRows = await w.locator('.nv-tagrow').allTextContents();
await w.locator('.nv-tagrow', { hasText: '#exam' }).click();
await w.waitForTimeout(300);
const tagHits = await w.locator('.nv-results .nv-hit-name').allTextContents();
check('the Tags list counts tags; clicking one finds its notes', tagRows.some(t => t.startsWith('#exam') && t.endsWith('2')) && tagHits.length === 2, JSON.stringify({ tagRows, tagHits }));
await w.screenshot({ path: path.join(shots, 'notes-search.png') });
await w.locator('.nv-tabs button[title="Files"]').click();
await w.keyboard.press('Control+o');
await w.keyboard.type('lect');
await w.keyboard.press('Enter');
await w.waitForTimeout(500);
check('Ctrl+O finds a note by a few letters', await w.locator('.nv-row.active', { hasText: 'Lecture 1' }).count() === 1);

// ---------------------------------------------------------------- reading view
await w.keyboard.press('Control+e');
await w.waitForTimeout(300);
await w.locator('.nv-reading input.md-check').first().click();
await w.keyboard.press('Control+s');
const ticked = await waitFor(() => (read(lecture) ?? '').includes('- [x] read chapter 2'));
check('reading view shows the note; ticking a box saves it', ticked && await w.locator('.nv-reading a.md-wikilink', { hasText: 'Start here' }).count() === 1, JSON.stringify(read(lecture)));
await w.keyboard.press('Control+e');

// ---------------------------------------------------------------- PDFs: open a page from a link, link to a page
fs.copyFileSync(path.join(root, 'test-fixtures', 'five-pages.pdf'), path.join(vault, 'paper.pdf'));
await w.evaluate(() => window.dispatchEvent(new Event('focus')));
await w.waitForSelector('.nv-row.pdf', { timeout: 5000 });
const cm = w.locator('.nv-editor .cm-content');
await cm.click();
await w.keyboard.press('Control+End');
await w.keyboard.press('Enter');
await w.keyboard.type('Figure on [[paper.pdf#page=3]]');
await w.keyboard.press('Enter');
await w.waitForTimeout(300);
await w.locator('.nv-editor .md-wikilink', { hasText: 'page 3' }).click();
await w.waitForFunction(() => window.__app.view?.pageCount === 5 && !document.querySelector('#app').classList.contains('notes-mode'), null, { timeout: 15000 });
await w.waitForTimeout(800);
check('a [[paper.pdf#page=3]] link opens the PDF at page 3', await w.evaluate(() => window.__app.view.page) === 3);
await w.evaluate(() => { window.__app.view.page = 2; });
await w.waitForTimeout(300);
await w.locator('.notes-btn').click();
await w.waitForTimeout(400);
await w.locator('.nv-editor .cm-content').click();
await w.keyboard.press('Control+End');
await w.keyboard.press('Enter');
await w.keyboard.press('Control+Shift+l');
await w.keyboard.press('Control+s');
check('Link PDF page puts a link to the page you were reading; the unsaved text waited while the PDF was open', await waitFor(() => (read(lecture) ?? '').includes('[[paper.pdf#page=2]]') && read(lecture).includes('Figure on [[paper.pdf#page=3]]')), JSON.stringify(read(lecture)));
// Notes keys don't reach the PDF behind them: Ctrl+W must not close its tab.
await w.keyboard.press('Control+w');
await w.waitForTimeout(300);
check('PDF shortcuts don\'t act on the hidden PDF while notes are shown', await w.evaluate(() => !!window.__app.doc));

// ---------------------------------------------------------------- a note with Windows line ends keeps them
const crlfNote = path.join(vault, 'Windows note.md');
fs.writeFileSync(crlfNote, '# Windows note\r\nline one\r\n');
await w.evaluate(() => window.dispatchEvent(new Event('focus')));
await w.locator('.nv-row', { hasText: 'Windows note' }).click();
await w.waitForTimeout(400);
await w.locator('.nv-editor .cm-content').click();
await w.keyboard.press('Control+End');
await w.keyboard.type('line two');
await w.keyboard.press('Control+s');
check('a note with Windows line ends keeps them when saved', await waitFor(() => read(crlfNote) === '# Windows note\r\nline one\r\nline two'), JSON.stringify(read(crlfNote)));

// ---------------------------------------------------------------- formatting toolbar
{
  await w.locator('.nv-actions button[title="New note (Ctrl+N)"]').click();
  await w.waitForTimeout(400);
  await w.keyboard.type('Formatting');
  await w.keyboard.press('Enter');
  const fmt = path.join(vault, 'Formatting.md');
  const tool = t => w.locator(`.nv-format button[title^="${t}"]`).first();
  const selectBack = async n => { for (let i = 0; i < n; i++) await w.keyboard.press('Shift+ArrowLeft'); };
  check('the formatting toolbar shows while editing a note', await w.locator('.nv-format').isVisible());
  await w.keyboard.type('Title line');
  await tool('Heading').click();
  await w.locator('.menu .item', { hasText: 'Heading 2' }).click();
  await w.keyboard.press('End');
  await w.keyboard.press('Enter');
  await w.keyboard.type('bold italic gone mark red big');
  await w.keyboard.press('Home');
  await w.keyboard.press('Shift+End');
  // Select each word with the keyboard and press its button (the cursor stays in the note).
  const word = async (n, from) => { await w.keyboard.press('End'); for (let i = 0; i < from; i++) await w.keyboard.press('ArrowLeft'); await selectBack(n); };
  await word(3, 0);                                  // big
  await tool('Text size').click();
  await w.locator('.menu .item', { hasText: 'Large' }).click();
  await w.keyboard.press('Home');
  await w.keyboard.press('Shift+ArrowRight'); await w.keyboard.press('Shift+ArrowRight'); await w.keyboard.press('Shift+ArrowRight'); await w.keyboard.press('Shift+ArrowRight');
  await tool('Bold').click();                        // bold
  await w.keyboard.press('Control+End');
  await w.keyboard.press('Enter');
  await w.keyboard.type('mark this');
  await selectBack(9);
  await tool('Highlight (').click();
  await w.keyboard.press('End');
  await w.keyboard.type(' red');
  await selectBack(3);
  await tool('Text colour').click();
  await w.locator('.nf-pop .nf-swatch[title="Red"]').click();
  await w.keyboard.press('End');
  await w.keyboard.type(' green');
  await selectBack(5);
  await tool('Highlight colour').click();
  await w.locator('.nf-pop .nf-swatch[title="Green"]').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.press('Enter');
  await w.keyboard.type('one');
  await tool('Bulleted list').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.press('Enter');
  await w.keyboard.type('todo');
  await tool('Checklist').click();
  // A picture from a file, copied next to the note.
  const png = path.join(work, 'figure.png');
  fs.writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVQImWP8z8Dwn4GBgYGJAQoAAP//AwB0BAEBVKbMygAAAABJRU5ErkJggg==', 'base64'));
  await r.app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, png);
  await w.keyboard.press('Control+End');
  await w.keyboard.press('Enter');
  await w.keyboard.press('Enter');
  await tool('Insert a picture').click();
  await w.waitForTimeout(800);
  await w.keyboard.press('Control+s');
  await waitFor(() => (read(fmt) ?? '').includes('Pasted image'));
  const text = read(fmt) ?? '';
  const want = ['## Title line', '**bold** italic', '<span style="font-size: 1.3em">big</span>', '==mark this==', '<span style="color: #e03131">red</span>', '<mark style="background: #c3fae8">green</mark>', '- one', '- [ ] todo', '\n![[Pasted image'];
  check('toolbar buttons write Markdown Obsidian understands (heading, bold, highlight, colour, size, lists, picture)', want.every(x => text.includes(x)), JSON.stringify(text));
  await w.evaluate(() => document.activeElement?.blur());
  await w.waitForTimeout(300);
  const live = await w.evaluate(() => ({
    hl: !!document.querySelector('.nv-editor .md-hl'),
    red: [...document.querySelectorAll('.nv-editor .md-styled')].some(x => getComputedStyle(x).color === 'rgb(224, 49, 49)'),
    tagsHidden: !document.querySelector('.nv-editor .cm-content').textContent.includes('<span'),
    img: !!document.querySelector('.nv-editor .md-embed img'),
  }));
  check('live preview shows colours, highlights and the picture, without the HTML marks', live.hl && live.red && live.tagsHidden && live.img, JSON.stringify(live));
  await w.screenshot({ path: path.join(shots, 'notes-toolbar.png') });
  await w.keyboard.press('Control+e');
  await w.waitForTimeout(300);
  const rv = await w.evaluate(() => ({ mark: !!document.querySelector('.nv-reading mark'), red: !!document.querySelector('.nv-reading span[style*="#e03131"]'), h2: document.querySelector('.nv-reading h2')?.textContent, bar: document.querySelector('.nv-format').hidden }));
  check('reading view shows them too, and the toolbar hides there', rv.mark && rv.red && rv.h2 === 'Title line' && rv.bar, JSON.stringify(rv));
  await w.keyboard.press('Control+e');
  // Clear formatting takes the marks off a selection.
  await w.locator('.nv-editor .cm-content').click();
  await w.keyboard.press('Control+a');
  await tool('Clear formatting').click();
  await w.keyboard.press('Control+s');
  check('Clear formatting removes bold, highlight, colour and size', await waitFor(() => { const t = read(fmt) ?? ''; return t.includes('bold italic') && !t.includes('**') && !t.includes('==') && !t.includes('<span'); }), JSON.stringify(read(fmt)));
}

// ---------------------------------------------------------------- Ctrl+V a copied picture (a screenshot)
{
  const fmt = path.join(vault, 'Formatting.md');
  const pics = () => fs.readdirSync(vault).filter(f => /^Pasted image .*\.png$/.test(f));
  const before = pics();
  // Put a real picture on the system clipboard, as a screenshot tool does.
  const saved = await keepClipboard(r.app);
  await r.app.evaluate(async ({ clipboard, ClipboardItem, nativeImage }, icon) => {
    const png = new Uint8Array(nativeImage.createFromPath(icon).resize({ width: 64 }).toPNG());
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
  }, path.join(root, 'build', 'icon.png'));
  await w.locator('.nv-editor .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.press('Enter');
  await w.keyboard.press('Control+v');
  await waitFor(() => pics().length > before.length);
  // The file is there a moment before its name is in the note.
  await waitFor(() => w.evaluate(n => !!window.__app.nv.cur?.text.includes(n), pics().find(f => !before.includes(f)) ?? '?'), 3000);
  await putClipboardBack(r.app, saved);
  await w.keyboard.press('Control+s');
  await w.waitForTimeout(500);
  const added = pics().filter(f => !before.includes(f));
  const text = read(fmt) ?? '';
  const bytes = added[0] ? fs.readFileSync(path.join(vault, added[0])) : Buffer.alloc(0);
  const isPng = bytes.length > 8 && bytes.subarray(1, 4).toString() === 'PNG';
  check('Ctrl+V of a copied picture saves it next to the note and adds ![[...]] (as Obsidian does)', added.length === 1 && isPng && text.trimEnd().endsWith(`![[${added[0]}]]`), JSON.stringify({ added, isPng, tail: text.slice(-60) }));
  const shown = await w.evaluate(() => document.querySelectorAll('.nv-editor .md-embed img').length);
  check('the pasted picture shows in the note', shown >= 2, String(shown));
}

// ---------------------------------------------------------------- a note with unsaved changes keeps its tab
const dialogTitle = () => w.evaluate(() => document.querySelector('dialog[open] h2')?.textContent ?? '');
const noteTab = name => w.locator('.nv-main .tab', { hasText: name });
await w.locator('.nv-row', { hasText: 'Start here' }).click();
await w.waitForTimeout(300);
await w.locator('.nv-editor .cm-content').click();
await w.keyboard.press('Control+End');
await w.keyboard.type(' DRAFT');
const startFile = path.join(vault, 'Start here.md');
const startBefore = read(startFile);
await w.locator('.nv-row', { hasText: 'Lecture 1' }).click();
await w.waitForTimeout(300);
check('opening another note asks nothing: the note with changes keeps its tab', await w.locator('dialog[open]').count() === 0 && await w.locator('.nv-row.active', { hasText: 'Lecture 1' }).count() === 1 && await w.locator('.nv-main .tab.dirty', { hasText: 'Start here' }).count() === 1 && read(startFile) === startBefore);
await noteTab('Start here').locator('.tab-x').click();
await w.waitForSelector('dialog[open]');
const q1 = await dialogTitle();
await w.locator('dialog[open] .btn', { hasText: 'Cancel' }).click();
await w.waitForTimeout(300);
const kept = await w.evaluate(() => ({ active: document.querySelector('.nv-row.active')?.textContent, text: document.querySelector('.nv-editor .cm-content').textContent }));
check('closing its tab asks; Cancel shows the note and keeps it', q1 === 'Save changes to Start here?' && kept.active.includes('Start here') && kept.text.includes('DRAFT') && read(startFile) === startBefore, JSON.stringify({ q1, kept }));
await noteTab('Start here').locator('.tab-x').click();
await w.waitForSelector('dialog[open]');
await w.locator('dialog[open] .btn', { hasText: 'Don’t save' }).click();
await w.waitForTimeout(400);
check('Don’t save closes it and leaves the file as it was', read(startFile) === startBefore && await noteTab('Start here').count() === 0 && await w.locator('.nv-row.active', { hasText: 'Lecture 1' }).count() === 1);
await w.locator('.nv-row', { hasText: 'Start here' }).click();
await w.waitForTimeout(300);
check('the discarded change is gone when the note opens again', !(await w.locator('.nv-editor .cm-content').textContent()).includes('DRAFT'));
await w.locator('.nv-editor .cm-content').click();
await w.keyboard.press('Control+End');
await w.keyboard.type(' KEEP');
await w.keyboard.press('Control+w');
await w.waitForSelector('dialog[open]');
await w.locator('dialog[open] .btn.primary', { hasText: 'Save' }).click();
check('Save in the question writes the note, then closes its tab', await waitFor(() => (read(startFile) ?? '').includes('KEEP')) && await waitFor(async () => await noteTab('Start here').count() === 0));
await w.locator('.nv-row', { hasText: 'Lecture 1' }).click();
await w.waitForTimeout(300);
// Closing the window with an unsaved note asks too (Cancel keeps the window).
await w.locator('.nv-editor .cm-content').click();
await w.keyboard.press('Control+End');
await w.keyboard.type(' unsaved');
await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
await w.waitForSelector('dialog[open]', { timeout: 5000 });
const q2 = await dialogTitle();
await w.locator('dialog[open] .btn', { hasText: 'Cancel' }).click();
await w.waitForTimeout(300);
check('closing the window with an unsaved note asks to save it', q2 === 'Save changes to Lecture 1?' && !(read(lecture) ?? '').includes(' unsaved'), q2);
await w.keyboard.press('Control+s');
await waitFor(() => (read(lecture) ?? '').includes(' unsaved'));

// ---------------------------------------------------------------- delete, and files outside the vault stay out of reach
// The test machine may have no Recycle Bin: deleting stands in for it.
await r.app.evaluate(({ shell }) => { const fs = process.mainModule.require('node:fs'); shell.trashItem = async p => fs.rmSync(p, { recursive: true, force: true }); });
await w.locator('.nv-row', { hasText: 'Homework' }).click({ button: 'right' });
await w.locator('.menu .item', { hasText: 'Delete' }).click();
await w.locator('dialog .btn.danger').click();
check('Delete moves a note to the Recycle Bin', await waitFor(() => !fs.existsSync(path.join(vault, 'Homework.md'))) && await waitFor(async () => await w.locator('.nv-row', { hasText: 'Homework' }).count() === 0));
const outside = await w.evaluate(async p => {
  try { await window.ink.vault.read(p); return 'read'; } catch { return 'refused'; }
}, path.join(work, 'userdata', 'vaults.json'));
const outsideWrite = await w.evaluate(p => window.ink.vault.write(p, 'x'), path.join(work, 'evil.md'));
check('notes mode can\'t read or write files outside the notes folder', outside === 'refused' && !outsideWrite.ok && !fs.existsSync(path.join(work, 'evil.md')));
await w.screenshot({ path: path.join(shots, 'notes-final.png') });
check('no errors in notes mode', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
await quit(r);

// ---------------------------------------------------------------- next start: recent notes folder
r = await launch();
w = r.win;
const recentRows = await w.locator('.recent-row .rr-name').allTextContents();
check('the start screen lists the notes folder under Recent notes', recentRows.includes('Course notes'), JSON.stringify(recentRows));
await w.locator('.recent-row[title$="Course notes"]').click();
await w.waitForSelector('.nv-row.active', { timeout: 8000 });
check('opening it again shows the last note', await w.locator('.nv-row.active', { hasText: 'Lecture 1' }).count() === 1);
check('no errors reopening notes', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
await quit(r);

fs.writeFileSync(path.join(out, 'e2e3-results.json'), JSON.stringify(results, null, 1));
const failed = results.filter(x => !x.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
await removeWork(work);
process.exit(failed ? 1 : 0);
