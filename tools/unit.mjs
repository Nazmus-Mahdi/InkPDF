// Fast checks of the main-process file helpers (no Electron needed).
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'inkpdf-unit-'));
const out = path.join(work, 'fileio.mjs');
await esbuild.build({ entryPoints: [path.join(root, 'src', 'main', 'fileio.ts')], outfile: out, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
const { writeAtomic, saveErrorMessage } = await import(pathToFileURL(out).href);

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const busy = () => Object.assign(new Error('busy'), { code: 'EBUSY' });
const leftoverTmp = dir => fs.readdirSync(dir).filter(f => f.endsWith('.tmp'));

const target = path.join(work, 'doc.pdf');
fs.writeFileSync(target, 'old');

await writeAtomic(target, new TextEncoder().encode('new'));
check('save replaces the file', fs.readFileSync(target, 'utf8') === 'new');
check('no temporary file is left', leftoverTmp(work).length === 0);

let calls = 0;
const flaky = async (a, b) => {
  if (++calls <= 3) throw busy();
  await fs.promises.rename(a, b);
};
await writeAtomic(target, new TextEncoder().encode('newer'), flaky);
check('a rename blocked for a moment is retried', fs.readFileSync(target, 'utf8') === 'newer', `${calls} tries`);

let error = null;
try {
  await writeAtomic(target, new TextEncoder().encode('lost'), async () => { throw busy(); });
} catch (err) {
  error = err;
}
check('a file held by another program is not overwritten', error?.code === 'EBUSY' && fs.readFileSync(target, 'utf8') === 'newer');
check('the failed save leaves no temporary file', leftoverTmp(work).length === 0);
check('the error says the file is in use', /another program/.test(saveErrorMessage(error)));

// Clean copy: running text out of PDF lines (src/renderer/ui/cleanCopy.ts has no DOM needs).
const cc = path.join(work, 'cleanCopy.mjs');
await esbuild.build({ entryPoints: [path.join(root, 'src', 'renderer', 'ui', 'cleanCopy.ts')], outfile: cc, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
const { cleanText, quoteText } = await import(pathToFileURL(cc).href);
check('clean copy joins lines with spaces', cleanText('The quick brown\nfox jumps over\nthe lazy dog.') === 'The quick brown fox jumps over the lazy dog.');
check('clean copy joins a word cut by a hyphen at a line end', cleanText('a lot of informa-\ntion here') === 'a lot of information here');
check('clean copy keeps real hyphens before a capital or a number', cleanText('the Navier-\nStokes and COVID-\n19 cases') === 'the Navier-Stokes and COVID-19 cases', cleanText('the Navier-\nStokes and COVID-\n19 cases'));
check('clean copy keeps a paragraph break at an empty line', cleanText('First para ends.\n\nSecond   para\nstarts.') === 'First para ends.\n\nSecond para starts.');
check('a quote gets its page numbers', quoteText('as shown in\nthe figure', [12]) === '“as shown in the figure” (p. 12)' && quoteText('x', [13, 12, 13]) === '“x” (pp. 12–13)');

// Notes mode: links, tags, search and renaming (src/renderer/vault/model.ts has no DOM needs).
const mm = path.join(work, 'model.mjs');
await esbuild.build({ entryPoints: [path.join(root, 'src', 'renderer', 'vault', 'model.ts')], outfile: mm, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
const M = await import(pathToFileURL(mm).href);
{
  const files = ['Welcome.md', 'Research/Flood maps.md', 'Archive/Flood maps.md', 'Research/paper.pdf', 'img/fig 1.png'];
  check('a bare [[name]] finds the note, nearest folder first', M.resolveLink('Flood maps', 'Research/HEC.md', files) === 'Research/Flood maps.md' && M.resolveLink('Flood maps', 'Archive/x.md', files) === 'Archive/Flood maps.md');
  check('links find PDFs and pictures by name, and paths by their end', M.resolveLink('paper.pdf', 'Welcome.md', files) === 'Research/paper.pdf' && M.resolveLink('Archive/Flood maps', 'Welcome.md', files) === 'Archive/Flood maps.md' && M.resolveLink('fig 1.png', 'Welcome.md', files) === 'img/fig 1.png');
  check('a link to nothing resolves to null', M.resolveLink('Nope', 'Welcome.md', files) === null);
  const links = M.parseLinks('See [[A]], [[B#Part|bee]], ![[fig 1.png]], [md](Research/Flood%20maps.md#Method), [web](https://x.org) and `[[not]]`.');
  check('wiki links, embeds and markdown links are found; web links and code are not', JSON.stringify(links.map(l => [l.target, l.sub, l.alias, l.embed])) === JSON.stringify([['A', '', '', false], ['B', 'Part', 'bee', false], ['fig 1.png', '', '', true], ['Research/Flood maps.md', 'Method', 'md', false]]), JSON.stringify(links.map(l => l.target)));
  const tags = M.parseTags('---\ntags: [flood, gis]\n---\n# Heading\nText #reading and #flood/depth, not#this, `#code` [[a#b]] 2024 #2024 #x1');
  check('a colour inside the toolbar\'s HTML is not a tag', JSON.stringify(M.parseTags('<span style="color: #e03131">red</span> and #real')) === JSON.stringify(['real']));
  check('an empty tags line doesn’t take the next property as a tag', M.parseTags('---\ntags:\nclass:\nDate: x\n---\nhi\n').length === 0 && M.parseTags('---\ntags:\n  - one\n  - two\n---\n').join() === 'one,two', M.parseTags('---\ntags:\nclass:\n---\n').join());
  check('headings read without their marks', M.plainText('**Q. Well**, in *these* [[Case|cases]] [x](y) ==so== `code` <u>u</u>') === 'Q. Well, in these cases x so code u' && M.plainText('snake_case 2*3*4') === 'snake_case 2*3*4', M.plainText('**Q. Well**, in *these* [[Case|cases]] [x](y) ==so== `code` <u>u</u>') + ' | ' + M.plainText('snake_case 2*3*4'));
  check('tags come from text and front matter, not headings, code or numbers', JSON.stringify(tags.sort()) === JSON.stringify(['flood', 'flood/depth', 'gis', 'reading', 'x1']), JSON.stringify(tags));
  const notes = [M.makeNote('/v/a.md', 'a.md', 'Links to [[b]] and talks about Flood.\n#gis'), M.makeNote('/v/b.md', 'b.md', '# B\nNothing here'), M.makeNote('/v/c.md', 'c.md', 'Also [[b|see b]]')];
  const bl = M.backlinks('b.md', notes, ['a.md', 'b.md', 'c.md']);
  check('backlinks list each note that links here, with its line', bl.length === 2 && bl[0].lines[0].includes('[[b]]'), JSON.stringify(bl.map(x => x.note.rel)));
  const hits = M.search('flood tag:#gis', notes);
  check('search needs every word and the tag', hits.length === 1 && hits[0].note.rel === 'a.md' && M.search('"talks about"', notes).length === 1 && M.search('nothing flood', notes).length === 0);
  check('fuzzy match for the quick switcher', M.fuzzyScore('flm', 'Flood maps') > 0 && M.fuzzyScore('flood', 'Flood maps') === 0 && M.fuzzyScore('zz', 'Flood maps') === -1);
  const re = M.relink('See [[Flood maps#Method|fm]] and ![[Flood maps]] and [x](Research/Flood%20maps.md).', 'Welcome.md', 'Research/Flood maps.md', 'Research/Flood depth.md', files.filter(f => !f.startsWith('Archive')));
  check('renaming a note updates links to it, keeping heading, alias and embed', re === 'See [[Flood depth#Method|fm]] and ![[Flood depth]] and [x](Research/Flood%20depth.md).', re);
  check('notes that don\'t link the renamed note are left alone', M.relink('Only [[Welcome]]', 'a.md', 'Research/Flood maps.md', 'x.md', files) === null);
}

// Web clips: the note the extension writes (clipper/note.js) and the link the app reads (src/main/clip.ts).
const cl = path.join(work, 'clip.mjs');
await esbuild.build({ entryPoints: [path.join(root, 'src', 'main', 'clip.ts')], outfile: cl, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
const C = await import(pathToFileURL(cl).href);
const N = await import(pathToFileURL(path.join(root, 'clipper', 'note.js')).href);
{
  const now = new Date(2026, 11, 23, 3);
  const page = { title: 'Rivers\n & rain', url: 'https://x.org/a?b=1#c', author: '', published: 'Nov 3, 2026', markdown: 'Text \ud83c\r\nmore' };
  const note = N.buildNote(page, now);
  check('a clip starts with its details and has clean line ends', note === '---\ntitle: Rivers & rain\nsource: https://x.org/a?b=1#c\npublished: 2026-11-03\nclipped: 2026-12-23\n---\n\nText \ufffd\nmore\n', JSON.stringify(note));
  check('a website’s link to a file on a computer does nothing', N.buildNote({ ...page, markdown: '[x](file://srv/a.pdf) [y](<file:///c/a b.pdf>)' }, now).endsWith('[x](about:blank#//srv/a.pdf) [y](<about:blank#///c/a b.pdf>)\n'));
  const vals = ['a: b', '- x', '"q"', '12:30', 'true', 'C #1', '[1] x', 'Plain title', 'জল'].map(N.value);
  check('details are in quotes only where YAML needs them', vals.join('|') === '"a: b"|"- x"|"\\"q\\""|"12:30"|"true"|"C #1"|"[1] x"|Plain title|জল', vals.join('|'));
  const clip = C.parseClipLink(await N.clipLink('50% of জল & “rain” ' + '😀'.repeat(200), note));
  check('the app reads the name and knows the note by its hash', clip?.name.startsWith('50% of জল & “rain” 😀') && !/\ufffd/.test(clip.name) && C.isClip(clip, note) && C.isClip(clip, note.replace(/\n/g, '\r\n')) && !C.isClip(clip, note + 'x'), clip?.name.slice(0, 24));
  check('other links are not clips', [null, null, null].every((x, i) => C.parseClipLink(['inkpdf://clip?name=a', 'https://clip/?hash=' + clip.hash, 'inkpdf://open?hash=' + clip.hash][i]) === x));
  check('the link is found among the arguments', C.clipArg(['Ink PDF.exe', '--x', 'inkpdf://clip?a']) === 'inkpdf://clip?a' && C.clipArg(['Ink PDF.exe', 'C:\\a.pdf']) === null);
}

// Notes toolbar: only safe colour/size HTML gets through (src/renderer/vault/format.ts).
{
  const fm = path.join(work, 'format.mjs');
  await esbuild.build({ entryPoints: [path.join(root, 'src', 'renderer', 'vault', 'format.ts')], outfile: fm, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
  const F = await import(pathToFileURL(fm).href);
  check('colour and size styles are kept', F.safeTag('<span style="color: #e03131; font-size: 1.3em">x').html === '<span style="color: #e03131; font-size: 1.3em">');
  check('unsafe styles and attributes are dropped', F.safeTag('<span style="background:url(evil); position: fixed">').html === '<span>' && F.safeTag('<span onclick="x">') === null && F.safeTag('<script>') === null);
}

/** Bundles a renderer module that needs no browser and imports it. */
const load = async (...parts) => {
  const f = path.join(work, parts.join('-') + '.mjs');
  await esbuild.build({ entryPoints: [path.join(root, 'src', 'renderer', ...parts) + '.ts'], outfile: f, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
  return import(pathToFileURL(f).href);
};

// Handwriting in notes: the .svg file keeps the picture and the pen strokes (src/renderer/vault/drawing.ts).
{
  const D = await load('vault', 'drawing');
  const d = D.newDrawing();
  d.strokes.push({ c: '#1f1f1f', w: 3, p: [10, 10, 0.5, 60, 40.04, 0.5, 100, 10, 0.5] }, { c: '#ffd400', w: 18, hl: 1, p: [10, 100, 0.5, 200, 100, 0.5] });
  const svg = D.toSvg(d), back = D.fromSvg(svg);
  check('a drawing comes back from its .svg file with the same strokes', back.strokes.length === 2 && back.strokes[0].p[4] === 40 && back.strokes[1].hl === 1 && back.h === d.h && (svg.match(/<path/g) ?? []).length === 2);
  check('an .svg from elsewhere is not a drawing; bad stroke data is dropped', D.fromSvg('<svg></svg>') === null && D.fromSvg(svg.replace('"#1f1f1f"', '"url(x)"')).strokes.length === 1 && D.fromSvg('<metadata id="ink-pdf-drawing">{oops</metadata>') === null);
  check('the eraser finds strokes it crosses, even between two far points', D.strokesAt(d, 35, 0, 35, 60, 2).length === 1 && D.strokesAt(d, 300, 0, 300, 200, 2).length === 0);
  const doc = new D.DrawingDoc('x.svg', d, false, 1);
  doc.change(x => { x.strokes.pop(); });
  const changed = doc.dirty;
  doc.undo();
  const line = (...xy) => ({ c: '#1f1f1f', w: 3, p: xy.flatMap(([x, y]) => [x, y, 0.5]) });
  const zig = (x0, x1, y, n) => line(...Array.from({ length: n * 8 + 1 }, (_, i) => { const k = Math.floor(i / 8), f = (i % 8) / 8; return [k % 2 ? x1 + (x0 - x1) * f : x0 + (x1 - x0) * f, y + i / 4]; }));
  const word = line([100, 50], [110, 60], [130, 48], [150, 60], [180, 52]), far = line([100, 150], [180, 150]);
  const sheet = { ...D.newDrawing(), strokes: [word, far] };
  const hit = D.scribbledOut(sheet, zig(90, 190, 44, 7));
  check('a scribble in a note takes the writing under it only; a wave, empty paper and the highlighter take nothing', hit.length === 1 && hit[0] === word && !D.scribbledOut(sheet, zig(90, 190, 44, 3)).length && !D.scribbledOut(sheet, zig(400, 500, 44, 7)).length && !D.scribbledOut(sheet, { ...zig(90, 190, 44, 7), hl: 1 }).length, JSON.stringify(hit));
  check('undo brings a drawing back to its saved state', changed && !doc.dirty && doc.data.strokes.length === 2 && doc.canRedo);
}

// Easy tables (src/renderer/vault/tables.ts).
{
  const T = await load('vault', 'tables');
  const src = ['Intro', '', '|Name|Depth (m)|', '|:--|--:|', '|Flume A|0.25', '| B \\| C | 12 | x |', '', 'after'];
  const line = i => src[i];
  const t = T.tableAt(src.length, line, 4);
  check('a table is found around any of its lines, short rows filled up, \\| kept as text', t.first === 2 && t.last === 5 && JSON.stringify(t.rows) === JSON.stringify([['Name', 'Depth (m)', ''], ['Flume A', '0.25', ''], ['B \\| C', '12', 'x']]) && t.align.join() === 'left,right,' && T.tableAt(src.length, line, 7) === null, JSON.stringify(t));
  const f = T.formatTable(t.rows, t.align);
  check('its columns are lined up', JSON.stringify(f) === JSON.stringify(['| Name    | Depth (m) |     |', '| :------ | --------: | --- |', '| Flume A |      0.25 |     |', '| B \\| C  |        12 | x   |']), JSON.stringify(f));
  check('lining up twice changes nothing', JSON.stringify(T.formatTable(T.tableAt(4, i => f[i], 0).rows, t.align)) === JSON.stringify(f));
  const c = T.cellAt('| ab |c|', 4);
  check('the cursor keeps its place in the cell', c.col === 0 && c.at === 2 && T.offsetIn('| ab     | c |', 0, 3) === 5 && T.cellAt('|  |c|', 2).at === 0, JSON.stringify(c));
  check('accents and vowel signs take no width, wide letters two', T.textWidth('জলের') === 3 && T.textWidth('水位') === 4 && T.textWidth('e\u0301') === 1, String(T.textWidth('জলের')));
  const ed = T.editTable(t, 1, 1, 'deleteCol'), up = T.editTable(t, 0, 0, 'rowAbove');
  check('rows and columns are added and deleted; the header stays first', ed.align.join() === 'left,' && ed.rows[1].join() === 'Flume A,' && up.row === 1 && up.rows[0][0] === 'Name' && up.rows[1].join('') === '' && T.editTable({ first: 0, last: 1, rows: [['a']], align: [''] }, 0, 0, 'deleteCol') === null);
  const doc = ['```', '| a | b |', '| - | - |', '```', '| a | b |', '| - | - |', '| 1 | 2 |', 'x', 'a | b', '---'];
  check('tables in code and setext headings are not tables', JSON.stringify(T.findTables(doc.length, i => doc[i])) === '[[4,6]]', JSON.stringify(T.findTables(doc.length, i => doc[i])));
}

// Word count (src/renderer/vault/words.ts).
{
  const W = await load('vault', 'words');
  const n = t => W.countWords(t).words;
  check('words are counted as a reader sees them, without Markdown marks', n('---\ntags: [a, b]\n---\n# My title\n\nSome **bold** text with [[Note|two words]] and [a link](https://x.org/a/b).\n\n- [ ] one task\n\n| A | B |\n| --- | --- |\n| 1 | 2.5 |\n\n![[pic.png]]\n') === 17, String(n('---\ntags: [a, b]\n---\n# My title\n\nSome **bold** text with [[Note|two words]] and [a link](https://x.org/a/b).\n\n- [ ] one task\n\n| A | B |\n| --- | --- |\n| 1 | 2.5 |\n\n![[pic.png]]\n')));
  check('hyphens, apostrophes and Bangla words count as one word each', n("It's well-known: হাওরের জলের স্তর") === 5 && n('') === 0 && n('   \n') === 0, String(n("It's well-known: হাওরের জলের স্তর")));
  check('the label shows the selection too', W.countLabel({ words: 1204, chars: 1 }, { words: 12, chars: 1 }) === '12 of 1,204 words' && W.countLabel({ words: 1, chars: 1 }, null) === '1 word');
}

// Merge and split notes (src/renderer/vault/compose.ts).
{
  const P = await load('vault', 'compose');
  const m = P.mergeText('---\ntags: [a]\ntitle: One\n---\nFirst\n', '---\ntags: [b, a]\nyear: 2026\n---\nSecond\n', 'Two');
  check('merging joins the text under a heading, and the properties and tags', m === '---\ntags: [a, b]\ntitle: One\nyear: 2026\n---\nFirst\n\n# Two\n\nSecond\n', JSON.stringify(m));
  check('a note that starts with its own name keeps one heading; an empty target works', P.mergeText('', '# Two\nx\n', 'Two') === '# Two\nx\n' && P.mergeText('A\n', '', 'B') === 'A\n\n# B\n');
  const files = ['a/fig.png', 'b/fig.png', 'a/Src.md', 'b/Dst.md', 'c/Far.md'];
  const r = P.rebase('![[fig.png]] [x](fig.png) [[Far]] [[Nope]]', 'a/Src.md', 'b/Dst.md', files);
  check('links in moved text still find the same files', r === '![[a/fig.png]] [x](../a/fig.png) [[Far]] [[Nope]]', r);
  const t = 'top\n# A\none\n## B\ntwo\n# C\nthree';
  check('the section around the cursor ends at the next heading of its level', t.slice(...Object.values(P.sectionAt(t, 9)).slice(0, 2)) === '# A\none\n## B\ntwo\n' && P.sectionAt(t, 1) === null && P.sectionAt(t, t.length).title === 'C');
  check('the new note gets a name from its heading or first words, and no doubled heading', P.nameFor('## Field **work**\ntext') === 'Field work' && P.nameFor('- one two three four five six seven eight') === 'one two three four five six seven' && P.movedText('## Plan\n\ntext\n\n', 'Plan') === 'text\n');
}

// Icons and colours of folders and notes (src/renderer/vault/looks.ts).
{
  const L = await load('vault', 'looks');
  const looks = L.cleanLooks({ looks: { a: { icon: 'waves', color: '#1c7ed6' }, 'a/n.md': { icon: 'star' }, ab: { color: '#e03131' }, bad: { icon: 'nope', color: 'url(x)' } } });
  check('only known icons and plain colours are read', JSON.stringify(Object.keys(looks)) === '["a","a/n.md","ab"]' && JSON.stringify(L.cleanLooks(null)) === '{}');
  check('icons follow a renamed folder and its notes, and go when it is deleted', JSON.stringify(Object.keys(L.moveLooks(looks, 'a', 'x/b'))) === '["x/b","x/b/n.md","ab"]' && JSON.stringify(Object.keys(L.dropLooks(looks, 'a'))) === '["ab"]');
}

// Editing the PDF's own text (src/renderer/pdf/textEdit.ts). The letters are read back with pdf.js, which shares no code with it.
{
  const out = path.join(work, 'textEdit.mjs');
  await esbuild.build({
    stdin: { contents: "export * from './src/renderer/pdf/textEdit'; export * as lib from '@cantoo/pdf-lib';", resolveDir: root, loader: 'ts' },
    outfile: out, bundle: true, platform: 'node', format: 'esm', logLevel: 'error',
    banner: { js: "import { createRequire as _req } from 'node:module'; const require = _req(import.meta.url);" },
  });
  const X = await import(pathToFileURL(out).href);
  const pdfjs = await import(pathToFileURL(path.join(root, 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs')).href);
  const { PDFDocument, PDFName } = X.lib;
  const fixture = n => new Uint8Array(fs.readFileSync(path.join(root, 'tools', 'fixtures', n)));
  const open = b => PDFDocument.load(b, { updateMetadata: false });
  /** Every text piece of a page with its place, as pdf.js sees it. */
  const seen = async (bytes, page = 1) => {
    const d = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, standardFontDataUrl: path.join(root, 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/' }).promise;
    const items = (await (await d.getPage(page)).getTextContent()).items.filter(x => x.str.trim());
    await d.loadingTask.destroy();
    return { text: items.map(x => x.str).join(' ').replace(/\s+/g, ' ').normalize('NFKC'), at: items.map(x => `${x.str}@${x.transform[4].toFixed(1)},${x.transform[5].toFixed(1)}`) };
  };
  const line = (doc, page, start) => X.readPage(doc, page).lines.find(l => l.text.startsWith(start));
  const change = (doc, page, start, fn) => { const l = line(doc, page, start); return X.changeLine(doc, page, l.index, l.text, fn(l.text)); };
  const save = doc => doc.save({ useObjectStreams: false, updateFieldAppearances: false });
  const why = fn => { try { fn(); return ''; } catch (e) { return `${e.reason}:${e.detail}`; } };

  const word = fixture('edit-word.pdf'), plain = fixture('edit-plain.pdf');
  const was = await seen(word);
  {
    const doc = await open(word), end = line(doc, 0, 'hills to the sea').u1;
    const r = change(doc, 0, 'hills to the sea', t => t.replace('hills', 'mountains').replace(' the flow', ' flow'));
    const got = await seen(await save(doc)), l = line(doc, 0, 'mountains');
    const others = a => a.filter(x => !/,637\.\d$/.test(x)).join('|');
    check('a line of a Word-like PDF is rewritten with the PDF’s own letters', r.otherFont === '' && !r.tooLong && got.text.includes('mountains to the sea. In the dry season flow is small') && !got.text.includes('hills to the sea. In the dry season flow'), JSON.stringify(r) + got.text.slice(0, 400));
    check('nothing else on the page moves, and the straight right edge stays', others(got.at) === others(was.at) && Math.abs(l.u1 - end) < 0.1, String(l.u1));
  }
  {
    const doc = await open(word);
    const r = change(doc, 0, 'Bold start', t => t.replace('normal', 'QUIZ'));
    const got = await seen(await save(doc));
    check('letters the PDF’s font lacks come from a similar font', r.otherFont === 'QUIZ' && got.text.includes('then QUIZ text, then italic words'), JSON.stringify(r) + got.text);
    const before = await save(doc);
    check('Bangla lines and letters no font has are refused, and the page stays as it was', line(doc, 0, 'বাংলা').problem === 'letters' && why(() => change(doc, 0, 'Rahim', () => 'রহিম')).startsWith('script') && why(() => change(doc, 0, 'Rahim', t => t + ' 水')) === 'missing:水' && Buffer.compare(Buffer.from(before), Buffer.from(await save(doc))) === 0);
    const l = line(doc, 0, 'Rahim');
    check('a line that is no longer the same is not touched', why(() => X.changeLine(doc, 0, l.index, 'Karim', 'x')) === 'changed:');
    X.changeLine(doc, 0, l.index, l.text, '');
    check('an emptied line is gone', !(await seen(await save(doc))).text.includes('Rahim') && !line(doc, 0, 'Rahim'));
  }
  {
    const doc = await open(plain);
    change(doc, 0, 'Monthly', () => 'Weekly river report');
    change(doc, 0, 'Turned', t => t.replace('label', 'words here'));
    change(doc, 0, '410 mm', () => '9 mm');
    const bytes = await save(doc), one = await seen(bytes), two = await seen(bytes, 2);
    check('a heading shared by two pages changes only on the page being edited', one.text.includes('Weekly river report') && !one.text.includes('Monthly') && two.text.includes('Monthly river report'), two.text);
    check('turned text and table cells are edited in place', one.at.some(x => x.startsWith('Turned words here@500.0,300.0')) && one.at.some(x => x.startsWith('9 mm@182.0')) && one.at.some(x => x.startsWith('1530@292.0')), one.at.join('|'));
    const r = change(doc, 0, 'near the banks.', t => t.replace('carries', 'slowly and always carries'));
    check('a line that outgrows its space is reported', r.tooLong);
  }
  {
    // As LaTeX writes: gaps instead of spaces, kerning, a joined "fi", and only the letters the page uses.
    const doc = await PDFDocument.create(), page = doc.addPage([300, 200]), ctx = doc.context;
    const widths = Array(256).fill(500);
    const font = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'ABCDEF+CMR10', FirstChar: 0, LastChar: 255, Widths: widths, Encoding: { Type: 'Encoding', Differences: [12, 'fi'] }, FontDescriptor: ctx.register(ctx.obj({ Type: 'FontDescriptor', FontName: 'ABCDEF+CMR10', Flags: 4, FontFile3: ctx.register(ctx.stream('x', { Subtype: 'Type1C' })) })) }));
    page.node.set(PDFName.of('Resources'), ctx.obj({ Font: { F1: font } }));
    page.node.set(PDFName.of('Contents'), ctx.register(ctx.stream('BT /F1 10 Tf 20 100 Td [(The)-333(\\014rst)-333(v)27(alue)-333(is)-333(here)]TJ 0 -14 Td [(second)-333(line)]TJ ET')));
    const l = line(doc, 0, 'The');
    const r = change(doc, 0, 'The', t => t.replace('value is', 'fire truth is'));
    const after = X.readPage(doc, 0), codes = after.shows[0].glyphs.map(g => g.code.code);
    check('LaTeX text: gaps read as spaces and joined letters are used again', l.text === 'The first value is here' && r.otherFont === '' && after.lines[0].text === 'The first fire truth is here' && codes.filter(c => c === 12).length === 2 && after.lines[1].text === 'second line' && Math.abs(after.lines[1].y - 86) < 0.01, JSON.stringify([l.text, r, after.lines.map(x => x.text)]));
  }
}

// Notes mode: pictures, and the formatting commands (run on a plain editor state, without the app).
{
  const bundle = path.join(work, 'notes-format.mjs');
  await esbuild.build({ stdin: { contents: "export * from './src/renderer/vault/pictures'; export * from './src/renderer/vault/mathText'; export * from './src/renderer/vault/format'; export { EditorState } from '@codemirror/state';", resolveDir: root, loader: 'ts' }, outfile: bundle, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
  const F = await import(pathToFileURL(bundle).href);
  /** Runs a command on a text; [ and ] (or |) mark the selection, before and after. */
  const run = (text, fn) => {
    const a = text.search(/[«|]/), clean = text.replace(/[«|]/, ''), b = clean.indexOf('»');
    const view = { state: F.EditorState.create({ doc: clean.replace('»', ''), selection: { anchor: a, head: b < 0 ? a : b } }), dispatch(t) { this.state = this.state.update(t).state; }, focus() {} };
    fn(view);
    const { from, to } = view.state.selection.main, d = view.state.doc.toString();
    return from === to ? d.slice(0, from) + '|' + d.slice(from) : d.slice(0, from) + '«' + d.slice(from, to) + '»' + d.slice(to);
  };
  const is = (name, got, want) => check(name, got === want, JSON.stringify(got));
  const bold = v => F.wrap(v, '**'), italic = v => F.wrap(v, '*');
  is('bold: around a selection', run('a «b» c', bold), 'a **«b»** c');
  is('bold: again takes it off', run('a **«b»** c', bold), 'a «b» c');
  is('bold: with the marks selected too', run('a «**b**» c', bold), 'a «b» c');
  is('bold: again at the end of the bold words goes on after them', run('a **b|** c', bold), 'a **b**| c');
  is('bold: with the cursor inside bold words, off', run('a **b|c d** e', bold), 'a b|c d e');
  is('bold: with the cursor in a word, that word', run('a be|st c', bold), 'a **be|st** c');
  is('bold: at the edge of a word, marks to type between', run('best|', bold), 'best**|**');
  is('bold: part of the bold words, only that part off', run('**one «two» three**', bold), '**one** «two» **three**');
  is('italic: in bold and italic words, only italic goes off', run('***be|st***', italic), '**be|st**');
  is('italic: the stars of bold are not taken for it', run('**be|st**', italic), '***be|st***');
  is('highlight: off with the cursor inside', run('x ==be|st== y', v => F.wrap(v, '==')), 'x be|st y');
  const lit = t => { const p = t.indexOf('|'); return [...F.formatAt(F.EditorState.create({ doc: t.replace('|', ''), selection: { anchor: p } }))].join(); };
  is('the toolbar shows what is on at the cursor', JSON.stringify([lit('a **b|c** d'), lit('a|b **c**'), lit('- ***x|y***'), lit('## T|x'), lit('- [ ] ~~a|b~~'), lit('1. `c|d`'), lit('> ==a|b==')]), '["bold","","bold,italic,bullet","heading","strike,task","code,number","highlight,quote"]');
  is('italic inside bold adds to it', run('**«b»**', italic), '***«b»***');
  is('italic inside bold italic leaves bold', run('***«b»***', italic), '**«b»**');
  is('bold over a list keeps the list marks outside', run('«- a\n- [ ] b\n\n# c»', bold), '«- **a**\n- [ ] **b**\n\n# **c**»');
  is('colour over lines: one tag pair per line', run('«a\nb»', v => F.wrapStyle(v, 'span', 'color', '#f00')), '«<span style="color: #f00">a</span>\n<span style="color: #f00">b</span>»');
  is('clear formatting reaches the marks around the selection', run('x <span style="color: #f00"><mark style="background: #ff0">**«b»**</mark></span> y', F.clearFormatting), 'x «b» y');
  is('a picture on an empty line', run('a\n|\n', v => F.insertPictures(v, ['![[p.png]]'])), 'a\n![[p.png]]\n|');
  is('a picture after words gets its own line', run('a|\nb', v => F.insertPictures(v, ['![[p.png]]'])), 'a\n![[p.png]]\n|\nb');
  is('a picture in the middle of words', run('a| b', v => F.insertPictures(v, ['![[p.png]]'])), 'a\n![[p.png]]\n|b');
  is('a picture in an empty list item stays in the list', run('- |', v => F.insertPictures(v, ['![[p.png]]'])), '- ![[p.png]]\n|');
  is('a picture in a table cell stays in the line', run('a| b', v => F.insertPictures(v, ['![[p.png]]'], undefined, true)), 'a![[p.png]]| b');
  const pairs = F.tagPairs('<span style="color: red"><mark>a</mark></span> <u>b</u> <span>open\n</span>').map(p => [p.tag, p.style, p.from, p.to]);
  is('colour tags: pairs inside each other, never over a line end', JSON.stringify(pairs), '[["mark","",25,39],["span","color: red",0,46],["u","",47,55]]');
  is('picture widths', JSON.stringify([F.pictureWidth('300'), F.pictureWidth('300x200'), F.pictureWidth('a photo'), F.splitAlt('a|b|80'), F.splitAlt('80 days')]), '[300,300,null,{"alt":"a|b","width":80},{"alt":"80 days","width":null}]');
  is('picture widths written into the text', JSON.stringify([F.withWidth('![[a.png]]', 200), F.withWidth('![[a.png|90]]', null), F.withWidth('![[a.png|A map]]', null), F.withWidth('![A map|90](a%20b.png "t")', 300), F.withWidth('![A map|90](x.png)', null)]), '["![[a.png|200]]","![[a.png]]","![[a.png|A map]]","![A map|300](a%20b.png \\"t\\")","![A map](x.png)"]');
  is('pictures in a line', JSON.stringify(F.picturesInLine('a ![[x.png]] [![b](c(1).png)](https://e.org) z').map(p => 'a ![[x.png]] [![b](c(1).png)](https://e.org) z'.slice(p.from, p.to))), '["![[x.png]]","![b](c(1).png)"]');
  is('equations: in a line, on their own; not money, not \\$', JSON.stringify(F.findMath('$a_1$, $5 and $10, \\$x\\$, $$b + c$$ and $\\frac{1}{2}$.').map(m => [m.tex, m.display])), '[["a_1",false],["b + c",true],["\\\\frac{1}{2}",false]]');
  const lines = ['$$', 'a', 'b', '$$', '```', '$$', 'x', '$$', '```', '$$ c', '= d $$', '$$one$$', '$$', 'never closed'];
  is('equations over several lines, not in code', JSON.stringify(F.findMathBlocks(lines.length, i => lines[i])), '[{"first":0,"last":3,"tex":"a\\nb"},{"first":9,"last":10,"tex":"c\\n= d"}]');
  is('picture addresses', JSON.stringify(['my%20photo.png', '<a b.png>', 'http://x.org/a.png', '100%.png'].map(F.pictureTarget)), '["my photo.png","a b.png","https://x.org/a.png","100%.png"]');
}

// Quotes for notes, sentences for reading aloud, templates, Obsidian's extras, the graph and the command search (1.4).
{
  const bundle = path.join(work, 'v14.mjs');
  await esbuild.build({ stdin: { contents: "export * from './src/renderer/quote'; export * from './src/renderer/sentences'; export * from './src/renderer/vault/templates'; export * from './src/renderer/vault/extras'; export { graphOf, settle } from './src/renderer/vault/graphView'; export { rank, commandsIn } from './src/renderer/ui/commands'; export { renderNote, toggleTask } from './src/renderer/vault/reading';", resolveDir: root, loader: 'ts' }, outfile: bundle, bundle: true, platform: 'node', format: 'esm', logLevel: 'error' });
  const F = await import(pathToFileURL(bundle).href);
  const is = (name, got, want) => check(name, got === want, got === want ? '' : `${got}\n   wanted ${want}`);
  is('a part of a page and words to find are read from a link too', JSON.stringify([F.placeOf('page=5&rect=940,132,16,516'), F.placeOf('search=Net area = 15%'), F.placeName('page=19&rect=48,92,938,497'), F.placeName('page=4&annotation=18R'), F.placeName('search=x y'), F.placeName('Results')]), '[{"page":5,"rect":[16,132,940,516]},{"search":"Net area = 15%"},"page 19","page 4","“x y”","Results"]');
  is('a place in a PDF is read from its link', JSON.stringify([F.placeOf('page=3&selection=1,2,3,4'), F.placeOf('page=12'), F.placeName('page=3&selection=1,2,3,4')]), '[{"page":3,"spot":"1,2,3,4"},{"page":12},"page 3"]');
  is('a quote can’t turn into a list or heading', F.quoteBlock('1. First\n\n# Not a heading', 'L'), '> 1\\. First\n>\n> \\# Not a heading (L)'.replace('1\\.', '\\1.'));
  const n = (kind, text, label = kind) => ({ kind, text, label });
  is('marks become blocks, comments a list, drawings nothing', F.marksBlock([n('texthl', 'a', 'Highlight'), n('comment', 'b'), n('text', 'c'), n('ink', ''), n('texthl', 'd', 'Strike-through')], () => 'L'), '> a (L)\n\n- **Comment:** b (L)\n- c (L)\n\n> ~~d~~ (L)');
  const P = (text, eol = true, size = 10) => ({ text, eol, size });
  is('sentences join lines and words cut by a hyphen, and stop at headings', F.sentencesOf([P('Big title', true, 20), P('One sen-'), P('tence here. And', false), P(' two', true), P('more words.')]).map(s => `${s.text}@${s.spot}`).join('|'), 'Big title@0,0,0,9|One sentence here.@1,0,2,11|And two more words.@2,12,4,11');
  is('initials and heading numbers stay with what follows', F.sentencesOf([P('By A. Rahman and S. Karim.', true, 10), P('1. Results', true, 14), P('It rose. Then it fell.', true, 10)]).map(s => s.text).join('|'), 'By A. Rahman and S. Karim.|1. Results|It rose.|Then it fell.');
  const day = new Date(2026, 0, 5, 9, 7);
  is('templates fill in title, date and time', F.fillTemplate('{{title}} {{date}} {{time}} {{date:dddd D MMMM [at] HH}} {{other}}', 'T', day), 'T 2026-01-05 09:07 Monday 5 January at 09 {{other}}');
  is('callouts are recognised', JSON.stringify([F.calloutOf('[!warning]- Mind'), F.calloutOf('[!note]'), F.calloutOf('[link]')].map(c => c && [c.look, c.title, c.fold, c.length])), '[["orange","Mind","-",12],["blue","Note","",7],null]');
  is('comments are found, not in code', F.withoutComments('a %%x%% b `%%c%%`\n```\n%%d%%\n```\n%%\nlong\n%%e'), 'a  b `%%c%%`\n```\n%%d%%\n```\ne');
  is('footnotes with more lines', F.footnoteText('x[^a]\n\n[^a]: one\n  two\nnot this', 'a'), 'one two');
  is('the part under a heading', F.partOf('t\n## A\n1\n### B\n2\n## C\n3', 'a', [{ level: 2, text: 'A', line: 1 }, { level: 3, text: 'B', line: 3 }, { level: 2, text: 'C', line: 5 }]), '## A\n1\n### B\n2');
  const html = F.renderNote('> [!tip]- **T** x\n> in\n\n> q\n\nA[^1] %%no%%\n\n[^1]: f', { exists: () => true });
  check('the reading view draws them, and plain quotes stay quotes', /<details class="callout callout-teal"><summary class="callout-title"><span[^>]*><\/span><span><strong>T<\/strong> x<\/span><\/summary><p>in<\/p>/.test(html.replace(/\n/g, '')) && html.includes('<blockquote>') && html.includes('footnote-ref') && !html.includes('no%%'), html);
  is('checklists are numbered without those in comments', F.toggleTask('%%\n- [ ] a\n%%\n- [ ] b', 0), '%%\n- [ ] a\n%%\n- [x] b');
  const g = F.graphOf([{ rel: 'a', name: 'a', links: ['b', 'b', 'a'] }, { rel: 'b', name: 'b', links: ['a'] }, { rel: 'c', name: 'c', links: [] }]);
  for (let i = 0; i < 300; i++) F.settle(g.dots, g.lines, 1);
  const far = (i, j) => Math.hypot(g.dots[i].x - g.dots[j].x, g.dots[i].y - g.dots[j].y);
  check('the graph has each link once, and linked notes end up closer', g.lines.length === 1 && far(0, 1) < far(0, 2) && far(0, 1) > 20 && far(0, 2) < 1000, `${g.lines.length} ${far(0, 1)} ${far(0, 2)}`);
  const c = F.commandsIn([{ label: 'Pages', sub: () => [{ label: 'Merge PDFs…', action() {} }, { separator: true }, { label: 'Off', disabled: true, action() {} }] }, { label: 'Page colour', words: 'sepia', action() {} }]);
  is('the command search reads menus inside menus', JSON.stringify(c.map(x => [x.path, x.label])), '[["Pages","Merge PDFs"],["","Page colour"]]');
  check('names that begin with what was typed come first', F.rank(c[1], 'page') < F.rank(c[0], 'page') && F.rank(c[1], 'sep') >= 0 && F.rank(c[0], 'zzz') === -1);
}

fs.rmSync(work, { recursive: true, force: true });
const failed = results.filter(r => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
