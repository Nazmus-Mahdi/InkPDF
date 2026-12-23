// End-to-end tests of what 1.5 added, for someone who stops using Obsidian: its vaults are found and its settings
// followed, notes open in tabs, parts of PDFs show as pictures, other files open, and the laser glows.
// Run with `npm test` or on its own: `node tools/e2e8.mjs [section ...]`.
import fs from 'node:fs';
import path from 'node:path';
import { launch, openNote, openVault, read, root, shots, suite, waitFor } from './lib/notes-app.mjs';

const s = suite('e2e8');
const { check, work } = s;
const only = process.argv.slice(2);
const section = async (name, fn) => {
  if (only.length && !only.includes(name)) return;
  try { await fn(); } catch (err) { check(`${name} ran to the end`, false, String(err?.stack ?? err).slice(0, 600)); }
};
const shot = (w, name) => w.screenshot({ path: path.join(shots, name + '.png') });
const FIVE = path.join(root, 'test-fixtures', 'five-pages.pdf');
const noErrors = (r, what) => check(`no errors with ${what}`, r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
const write = (dir, files) => { for (const [rel, text] of Object.entries(files)) { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof text === 'string' || Buffer.isBuffer(text) ? text : JSON.stringify(text)); } };
/** The tabs as text: * in front, ● changed. */
const tabs = w => w.locator('.nv-main .tab').evaluateAll(x => x.map(e => (e.classList.contains('on') ? '*' : '') + (e.classList.contains('dirty') ? '●' : '') + e.querySelector('.tab-name').textContent).join());
const type = async (w, text) => { await w.locator('.nv-editor .cm-content').click(); await w.keyboard.press('Control+End'); await w.keyboard.type(text); await w.waitForTimeout(120); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC', 'base64');

// ---------------------------------------------------------------- Obsidian's vaults and settings
await section('obsidian', async () => {
  const home = path.join(work, 'obsidian'), a = path.join(work, 'Uni'), b = path.join(work, 'Diary');
  write(home, { 'obsidian.json': { vaults: { x: { path: a, ts: 5, open: true }, y: { path: b, ts: 3 }, z: { path: path.join(work, 'gone'), ts: 9 } } } });
  const leaf = (id, file) => ({ id, type: 'leaf', state: { type: 'markdown', state: { file } } });
  write(a, {
    'One.md': 'first\n', 'Two.md': 'see [[Missing one]]\n', 'Three.md': '3\n', 'raw/Old.md': 'x\n', 'My forms/Lab.md': 'For {{title}}\n', 'Plans/Day form.md': '# {{title}}\nplan\n',
    '.obsidian/app.json': { newFileLocation: 'folder', newFileFolderPath: 'raw', attachmentFolderPath: 'pictures/new' },
    '.obsidian/daily-notes.json': { folder: 'Journal', format: 'YYYY/[day] DD', template: 'Plans/Day form' },
    '.obsidian/templates.json': { folder: 'My forms' },
    '.obsidian/workspace.json': { active: 'l2', main: { type: 'split', children: [{ type: 'tabs', children: [leaf('l1', 'One.md'), leaf('l2', 'Two.md'), leaf('l3', '../outside.md'), leaf('l4', 'Gone.md')] }] }, lastOpenFiles: ['Three.md'] },
  });
  write(b, { 'Monday.md': 'm\n', 'Tuesday.md': 't\n', '.obsidian/workspace.json': { main: {}, lastOpenFiles: ['x.png', 'Tuesday.md'] } });
  const before = fs.readdirSync(path.join(a, '.obsidian')).map(n => n + read(path.join(a, '.obsidian', n))).join();
  process.env.INK_PDF_OBSIDIAN = home;
  let r = await launch(path.join(work, 'o')), w = r.win;
  delete process.env.INK_PDF_OBSIDIAN;
  w.setDefaultTimeout(6000);
  const rows = () => w.locator('.recent-row.vault .rr-name').allTextContents();
  check('the start screen lists the vaults of Obsidian that are there, newest first', (await rows()).join() === 'Uni,Diary' && await w.locator('.recent-row.vault .obs').count() === 2, (await rows()).join());
  await w.locator('.notes-btn').click();
  const menu = await w.locator('.menu .item').allTextContents();
  await w.keyboard.press('Escape');
  check('so does the Notes button', /Uni.*Obsidian/.test(menu[0]) && /Diary/.test(menu[1]) && menu.some(x => x.includes('Open notes')), menu.join('|'));
  await w.locator('.recent-row.vault', { hasText: 'Uni' }).click();
  await w.waitForSelector('.nv-row');
  await waitFor(async () => (await tabs(w)) === 'One,*Two');
  check('the notes open in Obsidian are open here too, the same one in front', (await tabs(w)) === 'One,*Two', await tabs(w));
  await w.keyboard.press('Control+n');
  await waitFor(() => fs.existsSync(path.join(a, 'raw', 'Untitled.md')));
  await w.waitForTimeout(300);
  check('a new note goes to the folder set in Obsidian', fs.existsSync(path.join(a, 'raw', 'Untitled.md')) && !fs.existsSync(path.join(a, 'Untitled.md')));
  await w.locator('.nv-editor .cm-content').click();
  await w.evaluate(b64 => { const dt = new DataTransfer(), u = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); dt.items.add(new File([u], 'x.png', { type: 'image/png' })); document.querySelector('.nv-editor .cm-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, PNG.toString('base64'));
  await waitFor(() => fs.existsSync(path.join(a, 'pictures', 'new')) && fs.readdirSync(path.join(a, 'pictures', 'new')).length === 1);
  await w.waitForTimeout(400);
  check('a pasted picture goes to the folder set there, and shows', fs.readdirSync(path.join(a, 'pictures', 'new')).length === 1 && await w.evaluate(() => [...document.querySelectorAll('.nv-editor .md-pic img')].some(i => i.naturalWidth === 10)));
  await w.keyboard.press('Control+s');
  await w.locator('.nv-actions button[title="Today’s note"]').click();
  const d = new Date(), day = path.join(a, 'Journal', String(d.getFullYear()), `day ${String(d.getDate()).padStart(2, '0')}.md`);
  await waitFor(() => fs.existsSync(day));
  check('today’s note has the folder, name and template set there', (read(day) ?? '').startsWith(`# day ${String(d.getDate()).padStart(2, '0')}\nplan`), String(read(day)));
  await w.waitForTimeout(300);
  await w.keyboard.press('Control+End');
  await w.locator('.nv-editor .cm-content').click();
  await w.keyboard.press('Control+End');
  await w.keyboard.press('Enter');
  await w.keyboard.type('/template');
  await w.waitForTimeout(400);
  await w.keyboard.press('Enter');
  await w.waitForTimeout(400);
  check('the template folder set there is used', (await w.locator('.nv-editor .cm-content').textContent()).includes('For day'), await w.locator('.nv-editor .cm-content').textContent());
  await w.keyboard.press('Control+s');
  await w.waitForTimeout(200);
  await w.locator('.nv-main .tab', { hasText: 'Two' }).click();
  await w.waitForTimeout(200);
  await w.locator('.nv-editor .md-wikilink.missing').click();
  check('a link to a note that isn’t there makes it in that folder', await waitFor(() => fs.existsSync(path.join(a, 'raw', 'Missing one.md'))));
  await w.locator('.nv-vault').click();
  await w.locator('.menu .item', { hasText: 'Diary' }).click();
  await waitFor(async () => (await tabs(w)) === '*Tuesday');
  check('the name at the bottom changes to another vault, on its newest note', (await tabs(w)) === '*Tuesday' && (await w.locator('.nv-vault').textContent()) === 'Diary', await tabs(w));
  check('Obsidian’s own files are not touched', fs.readdirSync(path.join(a, '.obsidian')).map(n => n + read(path.join(a, '.obsidian', n))).join() === before);
  // Taken off the list, a vault of Obsidian stays off.
  await w.evaluate(p => window.ink.vault.removeRecent(p), b);
  const left = await w.evaluate(async () => (await window.ink.vault.recent()).map(v => v.name + v.obsidian));
  check('one removed from the list stays away', left.join() === 'Unifalse', left.join());
  const no = await w.evaluate(p => window.ink.vault.openRecent(p), path.join(work, 'gone'));
  check('no other folder can be opened that way', no === null);
  noErrors(r, 'Obsidian’s vaults');
  await r.quit();
});

// ---------------------------------------------------------------- notes in tabs
await section('tabs', async () => {
  const v = path.join(work, 'Tabs'), f = n => path.join(v, n);
  let r = await launch(path.join(work, 't')), w = r.win;
  w.setDefaultTimeout(6000);
  await openVault(r, v, { 'A.md': 'aaa [[B]] [[C]]\n', 'B.md': 'bbb\n' + 'line\n'.repeat(120), 'C.md': 'ccc\n', 'dir/D.md': 'ddd [[A]]\n', 'E.md': '**Bold** start\n' });
  await openNote(w, 'A');
  await openNote(w, 'B');
  check('without changes the next note takes the same tab', (await tabs(w)) === '*B', await tabs(w));
  await w.locator('.nv-row', { hasText: 'A' }).first().click({ modifiers: ['Control'] });
  await w.waitForTimeout(200);
  await w.locator('.nv-row .nv-label', { hasText: /^C$/ }).click({ button: 'middle' });
  await w.waitForTimeout(200);
  check('Ctrl+click and the middle button open a new tab', (await tabs(w)) === 'B,A,*C', await tabs(w));
  await w.keyboard.press('Control+Tab');
  await w.waitForTimeout(200);
  await type(w, ' first');
  await w.evaluate(() => { document.querySelector('.nv-scroll').scrollTop = 900; });
  await w.locator('.nv-main .tab', { hasText: 'A' }).click();
  await w.waitForTimeout(200);
  await type(w, ' second');
  await w.keyboard.press('Control+Shift+Tab');
  await w.waitForTimeout(250);
  const there = await w.evaluate(() => document.querySelector('.nv-scroll').scrollTop);
  check('each tab keeps its place', Math.abs(there - 900) < 40, String(there));
  await w.locator('.nv-editor .cm-content').click();
  await w.keyboard.press('Control+z');
  await w.waitForTimeout(150);
  const undone = [await tabs(w), await w.evaluate(() => window.__app.nv.cur.text.endsWith('line\n'))];
  check('and its own Undo', undone[0] === '*B,●A,C' && undone[1], JSON.stringify(undone));
  // Things that happen to a note in a tab behind.
  await w.evaluate(() => window.__app.nv.move('A.md', 'dir/Alpha.md'));
  await w.waitForTimeout(400);
  check('a note renamed behind keeps its changes, unsaved', (await tabs(w)) === '*B,●Alpha,C' && !read(f('dir/Alpha.md')).includes('second') && read(f('dir/D.md')).includes('[[Alpha]]'), await tabs(w));
  await w.locator('.nv-main .tab', { hasText: 'Alpha' }).click();
  await w.waitForTimeout(200);
  const alpha = await w.locator('.nv-editor .cm-content').textContent();
  await w.evaluate(() => window.__app.nv.move('C.md', 'Gamma.md'));
  await w.waitForTimeout(400);
  const both = await w.evaluate(() => window.__app.nv.cur.text);
  check('its links follow other renames in the file and in the unsaved text', alpha.includes('second') && both.includes('[[Gamma]]') && both.includes('second') && read(f('dir/Alpha.md')).includes('[[Gamma]]') && !read(f('dir/Alpha.md')).includes('second'), both);
  await w.keyboard.press('Control+s');
  await waitFor(() => read(f('dir/Alpha.md')).includes('second'));
  fs.writeFileSync(f('Gamma.md'), 'changed outside\n');
  await w.locator('.nv-main .tab', { hasText: 'Gamma' }).click();
  await w.waitForTimeout(300);
  check('a file changed by another program shows its new text', (await w.locator('.nv-editor .cm-content').textContent()).includes('changed outside'));
  await w.locator('.nv-main .tab', { hasText: 'Gamma' }).dragTo(w.locator('.nv-main .tab', { hasText: 'B' }), { targetPosition: { x: 8, y: 12 } });
  await w.waitForTimeout(250);
  check('a tab can be dragged to another place', (await tabs(w)) === '*Gamma,B,Alpha', await tabs(w));
  await w.keyboard.press('Control+w');
  await w.waitForTimeout(200);
  const closed = await tabs(w);
  await w.keyboard.press('Control+Shift+t');
  await w.waitForTimeout(300);
  check('Ctrl+W closes a tab, Ctrl+Shift+T brings it back', closed === '*B,Alpha' && (await tabs(w)) === 'B,*Gamma,Alpha', closed + ' ' + (await tabs(w)));
  await w.keyboard.press('Control+t');
  await w.waitForTimeout(200);
  const empty = await tabs(w);
  await openNote(w, 'E');
  check('Ctrl+T gives an empty tab for the next note', empty.includes('*New tab') && (await tabs(w)) === 'B,Gamma,*E,Alpha', empty + ' ' + (await tabs(w)));
  // Deleted here, and deleted by another program.
  await r.app.evaluate(({ shell }) => { const fs = process.mainModule.require('node:fs'); shell.trashItem = async p => fs.rmSync(p, { recursive: true, force: true }); });
  await w.locator('.nv-row', { hasText: 'Gamma' }).click({ button: 'right' });
  await w.locator('.menu .item', { hasText: 'Delete' }).click();
  await w.locator('dialog .btn.danger').click();
  await waitFor(async () => (await tabs(w)) === 'B,*E,Alpha');
  check('deleting a note closes its tab and leaves the others', (await tabs(w)) === 'B,*E,Alpha' && (await w.locator('.nv-title').inputValue()) === 'E', await tabs(w));
  // Closing the window with several notes changed.
  await type(w, ' e2');
  await w.locator('.nv-main .tab', { hasText: 'B' }).click();
  await w.waitForTimeout(200);
  await type(w, ' b2');
  await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await w.waitForSelector('dialog[open]');
  const q = [await w.locator('dialog[open] h2').textContent(), await w.locator('dialog[open] .ask-list').textContent()];
  await w.locator('dialog[open] .btn', { hasText: 'Cancel' }).click();
  check('closing the window asks once about all notes with changes', q[0] === 'Save changes to 2 notes?' && q[1] === 'BE', JSON.stringify(q));
  await w.waitForTimeout(200);
  const save = w.evaluate(() => window.__app.nv.confirmLeave());
  await w.locator('dialog[open] .btn.primary', { hasText: 'Save all' }).click();
  check('Save all writes each of them', (await save) && read(f('B.md')).includes('b2') && read(f('E.md')).includes('e2') && !(await tabs(w)).includes('●'));
  await shot(w, '80-note-tabs');
  noErrors(r, 'note tabs');
  await r.quit();
  r = await launch(path.join(work, 't'));
  w = r.win;
  await w.locator('.recent-row.vault', { hasText: 'Tabs' }).click();
  await waitFor(async () => (await tabs(w)) === '*B,E,Alpha');
  check('the tabs are there again next time', (await tabs(w)) === '*B,E,Alpha', await tabs(w));
  await w.locator('.nv-main .tab', { hasText: 'E' }).click({ button: 'right' });
  await w.locator('.menu .item', { hasText: 'Close other tabs' }).click();
  await waitFor(async () => (await tabs(w)) === '*E');
  check('Close other tabs leaves this one', (await tabs(w)) === '*E' && (await w.locator('.nv-title').inputValue()) === 'E', await tabs(w));
  await w.locator('.nv-editor .cm-content').click();
  await w.keyboard.press('Control+Home');
  await w.keyboard.press('Control+ArrowRight');
  await w.keyboard.press('Shift+End');
  await w.keyboard.press('Control+u');
  await w.waitForTimeout(150);
  check('Ctrl+U underlines', (await w.evaluate(() => window.__app.nv.cur.text)).includes('<u>') && await w.locator('.nv-format button[title^="Underline"].on').count() === 1, await w.evaluate(() => window.__app.nv.cur.text));
  await w.locator('.nv-format button[title^="Undo"]').click();
  await w.waitForTimeout(120);
  check('the Undo button undoes', !(await w.evaluate(() => window.__app.nv.unsaved)));
  noErrors(r, 'the tabs of last time');
  await r.quit();
});

// ---------------------------------------------------------------- parts of PDFs, and other files
await section('files', async () => {
  const v = path.join(work, 'Files');
  write(v, { 'Slides.pdf': fs.readFileSync(FIVE), 'code.py': 'print("hello")\n', 'Report.docx': 'PK', 'tool.exe': 'MZ', 'photo.png': PNG });
  const r = await launch(path.join(work, 'f')), w = r.win;
  w.setDefaultTimeout(6000);
  await openVault(r, v, { 'Notes.md': '---\ntags:\nclass: river\n---\n![[Slides.pdf#page=2&rect=60,600,460,760|Slides, p. 2]]\n\n## **Big** part of [[Notes|this]]\n\n[[Slides.pdf#page=3&rect=60,600,460,760&color=red]]\n\n[[Slides.pdf#search=page 4]]\n\n![[Slides.pdf#page=9]]\n\nend\n' });
  await openNote(w, 'Notes');
  const pics = where => w.locator(where + ' .md-pdfpic img').evaluateAll(x => x.map(i => [i.naturalWidth, i.naturalHeight, Math.round(i.getBoundingClientRect().width)]));
  await waitFor(async () => (await pics('.nv-editor'))[0]?.[0] > 100);
  const [p] = await pics('.nv-editor');
  check('a part of a PDF page shows as a sharp picture of that part', Math.abs(p[0] / p[1] - 400 / 160) < 0.02 && p[0] >= 1000 && Math.abs(p[2] - 533) < 4, JSON.stringify(p));
  check('a page that isn’t there says so', (await w.locator('.nv-editor .md-embed.failed').textContent()).includes('Can’t find'));
  await w.keyboard.press('Control+e');
  await waitFor(async () => (await pics('.nv-reading'))[0]?.[0] > 100);
  await shot(w, '81-pdf-part');
  check('the reading view shows it too, with its name below', (await w.locator('.nv-reading .md-pdfpic .md-wikilink').first().textContent()) === 'Slides, p. 2' && (await pics('.nv-reading'))[0][0] === p[0]);
  const side = await w.locator('.nv-right').innerText();
  check('the side panel is readable: pages by number, headings without marks, no wrong tags', side.includes('Slides.pdf, page 3') && !side.includes('rect=') && side.includes('Big part of this') && !side.includes('class:'), side);
  await w.locator('.nv-reading .md-wikilink', { hasText: 'page 3' }).click();
  await w.waitForSelector('.page[data-loaded] canvas');
  check('a link to a part of a page opens it and shows the part', await waitFor(async () => (await w.locator('.word-flash').count()) === 1) && await w.evaluate(() => window.__app.view.page) === 3);
  await w.keyboard.press('Control+Shift+o');
  await w.waitForTimeout(300);
  await w.locator('.nv-reading .md-wikilink', { hasText: '“page 4”' }).click();
  check('a link with words to search finds them', await waitFor(async () => (await w.locator('.findbar input').first().inputValue()) === 'page 4') && await waitFor(() => w.evaluate(() => window.__app.view.page === 4)));
  await w.keyboard.press('Control+Shift+o');
  await w.waitForTimeout(300);
  await openFile(w, 'code.py');
  check('a code or text file can be read', (await w.locator('.nv-file-text').textContent()) === 'print("hello")\n' && (await w.evaluate(() => document.querySelector('.titlebar .name, .title')?.textContent)).includes('code.py'));
  await r.app.evaluate(({ shell }) => { globalThis.opened = []; shell.openPath = async p => { globalThis.opened.push(p); return ''; }; });
  await openFile(w, 'Report.docx');
  await w.locator('.nv-file .btn', { hasText: 'Open' }).click();
  await w.waitForTimeout(200);
  await openFile(w, 'tool.exe');
  const run = await w.evaluate(p => window.ink.vault.openOutside(p), path.join(v, 'tool.exe')), js = await w.evaluate(p => window.ink.vault.openOutside(p), path.join(v, 'code.py'));
  const opened = await r.app.evaluate(() => globalThis.opened);
  check('Word files open in their own program; programs never run', opened.length === 1 && opened[0].endsWith('Report.docx') && !run.ok && !js.ok && await w.locator('.nv-file .btn', { hasText: 'Open' }).count() === 0, JSON.stringify([opened, run, js]));
  await openFile(w, 'photo.png');
  await w.keyboard.press('Alt+ArrowLeft');
  await w.waitForTimeout(300);
  check('Back goes through files as well', await w.evaluate(() => window.__app.nv.tab.path.endsWith('tool.exe')));
  noErrors(r, 'parts of PDFs and other files');
  await r.quit();
});
async function openFile(w, name) {
  await w.locator('.nv-row', { hasText: name }).click();
  await w.waitForFunction(n => document.querySelector('.nv-row.active .nv-label')?.textContent === n, name);
  await w.waitForTimeout(250);
}

// ---------------------------------------------------------------- the laser
await section('laser', async () => {
  const file = path.join(work, 'laser.pdf');
  fs.copyFileSync(FIVE, file);
  let r = await launch(path.join(work, 'l'), [file]), w = r.win;
  w.setDefaultTimeout(6000);
  await w.waitForSelector('.page[data-loaded] canvas', { timeout: 20000 });
  await w.waitForTimeout(600);
  const b = await w.locator('.page[data-page-number="1"]').first().boundingBox();
  const px = () => w.evaluate(() => { const c = document.querySelector('.glow-layer'); if (!c) return { n: 0 }; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0, white = 0, core = 0; for (let i = 0; i < d.length; i += 4) { if (d[i + 3]) n++; if (d[i + 3] > 200) { core++; if (d[i] > 235 && d[i + 1] > 215 && d[i + 2] > 215) white++; } } return { n, white, core }; });
  const draw = async (y, ms = 10) => { await w.mouse.move(b.x + 100, b.y + y); await w.mouse.down(); for (let i = 1; i <= 24; i++) { await w.mouse.move(b.x + 100 + i * 12, b.y + y + Math.sin(i / 4) * 40); await w.waitForTimeout(ms); } };
  await w.keyboard.press('k');
  await w.waitForTimeout(250);
  check('the laser has its own bar, with colours and the time', (await w.locator('.mini-bar').getAttribute('aria-label')) === 'Laser pointer' && (await w.locator('.lb-time').textContent()) === '1.5 s' && await w.locator('.lb-colors .swatch').count() === 5);
  await draw(200);
  const lit = await px();
  await w.mouse.up();
  check('the line glows: soft around, solid inside', lit.n > lit.core * 1.8 && lit.core > 300, JSON.stringify(lit));
  await w.waitForTimeout(1700);
  check('it is gone after its time', (await px()).n === 0);
  for (let i = 0; i < 3; i++) await w.locator('.mini-bar button[title="Fade later"]').click();
  await draw(300);
  await w.mouse.up();
  await w.waitForTimeout(1900);
  const late = (await px()).n;
  await w.waitForTimeout(1500);
  check('a longer time keeps it longer', (await w.locator('.lb-time').textContent()) === '3 s' && late > 500 && (await px()).n === 0, String(late));
  await w.locator('.mini-bar button[title="Laser options"]').click();
  await w.locator('.flyout .switch-row', { hasText: 'Wait until I stop' }).click();
  await w.locator('.flyout .slider input').first().evaluate(e => { e.value = '0.5'; e.dispatchEvent(new Event('input')); });
  await w.waitForTimeout(100);
  const both = await w.locator('.lb-time').textContent();
  await w.locator('.mini-bar button[title="Laser options"]').click();
  await draw(200, 45);
  const held = (await px()).n;
  await w.mouse.up();
  await w.waitForTimeout(800);
  check('“Wait until I stop drawing” keeps all of it while you draw', both === '0.5 s' && held > lit.n * 0.9 && (await px()).n === 0, `${held} of ${lit.n}`);
  // Dark pages: the light stays light.
  await w.evaluate(() => document.getElementById('app').classList.add('pages-dark'));
  await draw(260);
  const dark = await px();
  await w.mouse.up();
  await w.evaluate(() => document.getElementById('app').classList.remove('pages-dark'));
  check('on dark pages its middle is white', dark.white > 100 && !lit.white, JSON.stringify([dark, lit]));
  await w.locator('.mini-bar .swatch').nth(1).click();
  await w.keyboard.press('Escape');
  await w.waitForTimeout(150);
  const off = await w.evaluate(() => [window.__app.ann.annotating, document.querySelector('.mini-bar').hidden]);
  check('Esc puts the laser and its bar away', !off[0] && off[1], JSON.stringify(off));
  await w.keyboard.press('k');
  await w.locator('.mini-bar button[title^="Close"]').click();
  check('so does the cross on the bar', !(await w.evaluate(() => window.__app.ann.annotating)));
  await w.waitForTimeout(400);
  noErrors(r, 'the laser');
  await r.quit();
  r = await launch(path.join(work, 'l'), [file]);
  w = r.win;
  await w.waitForSelector('.page[data-loaded] canvas', { timeout: 20000 });
  await w.keyboard.press('k');
  await w.waitForTimeout(300);
  check('your laser is as you left it next time', (await w.locator('.lb-time').textContent()) === '0.5 s' && await w.locator('.lb-colors .swatch').nth(1).getAttribute('aria-checked') === 'true');
  await r.quit();
});

await s.finish();
