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

  // Leaving with an unsaved drawing asks; Don't save puts the file's drawing back.
  await w.locator('.nv-row', { hasText: 'Other' }).click();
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
  const mix = await w.evaluate(() => ({ pads: document.querySelectorAll('.dp').length, img: document.querySelectorAll('.nv-editor .md-embed > img').length }));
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
  check('no errors with drawings', r.errors.length === 0, r.errors.slice(0, 3).join(' | '));
  await r.quit();
});

s.finish();
