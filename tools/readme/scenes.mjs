// Puts the pieces from capture.mjs on sheets of glass, 4000 px wide; encode.py then writes docs/images/*.webp.
//   node tools/readme/scenes.mjs [name ...] && python tools/readme/encode.py [name ...]
// LOOK=1 also shows them on a white and a dark page (test-output/readme/look-*.png), to look at.
import fs from 'node:fs';
import path from 'node:path';
import { browser, root, url } from './lib.mjs';
import { CSS, ink, sheet } from './glass.mjs';

const raw = path.join(root, 'test-output', 'readme');
const only = process.argv.slice(2);
/** Width of the finished pictures in pixels: 6.7 inches at 600 dpi. */
const PRINT = 4000;
const info = name => JSON.parse(fs.readFileSync(path.join(raw, name + '.json'), 'utf8'));

/**
 * A piece of a captured window. `part` is a named box from the capture, or [x, y, w, h] in window px;
 * it is shown `width` px wide; `ht` keeps only that much of its top. `bare` leaves out the paper-like edge and shadow.
 */
export function piece(name, part, { x, y, width, r = 16, z = 3, pad = 0, bare = false, win = false, ht = 0, dx = 0, dy = 0, style = '' }) {
  const i = info(name);
  let b = part ? (Array.isArray(part) ? { x: part[0], y: part[1], w: part[2], h: part[3] } : i.boxes[part]) : { x: 0, y: 0, w: i.w, h: i.h };
  if (!b) throw new Error(`${name} has no part ${part}`);
  const [px, py] = Array.isArray(pad) ? pad : [pad, pad];
  b = { x: b.x - px, y: b.y - py, w: b.w + 2 * px, h: b.h + 2 * py };
  if (ht) b.h = ht; // only the top of it
  if (dx) { b.x += dx; b.w -= dx; }
  if (dy) { b.y += dy; b.h -= dy; }
  const k = width / b.w;
  const buttons = win ? `<div class="win" style="transform:scale(${k});transform-origin:100% 0"><i><svg width="11" height="11"><path d="M0 5.5H11" stroke="#1b1b1f"/></svg></i><i><svg width="11" height="11"><rect x=".5" y=".5" width="10" height="10" rx="1.5" fill="none" stroke="#1b1b1f"/></svg></i><i><svg width="11" height="11"><path d="M.5 .5 10.5 10.5M10.5 .5 .5 10.5" stroke="#1b1b1f"/></svg></i></div>` : '';
  return `<div class="piece" style="left:${x}px;top:${y}px;width:${width}px;height:${(b.h * k).toFixed(1)}px;border-radius:${r}px;z-index:${z};${bare ? 'box-shadow:none;background:none;' : ''}${style}"><img src="${url(path.join(raw, name + '.png'))}" style="left:${(-b.x * k).toFixed(2)}px;top:${(-b.y * k).toFixed(2)}px;width:${(i.w * k).toFixed(2)}px">${buttons}</div>`;
}
const say = (title, text, { x, y, w, size = 68, z = 4 }) => `<div class="say" style="left:${x}px;top:${y}px;width:${w}px;z-index:${z}"><h2 style="font-size:${size}px">${title}</h2>${text ? `<p>${text}</p>` : ''}</div>`;

/** A wide picture: one big sheet, another peeking out behind it, the words on one side and the pieces on the other. */
const wide = ({ h, tint, back, flip = false, title, text, w = 520, top = 0.34, size, parts }) => ({ w: 1600, h, html: () =>
  sheet({ x: flip ? 10 : 90, y: flip ? 6 : 0, w: 1500, h: h - 50, tint: back, flip, lift: 0.17 })
  + sheet({ x: flip ? 90 : 14, y: 44, w: 1490, h: h - 80, tint, flip, lift: 0.2, z: 1 })
  + say(title, text, { x: flip ? 1530 - w : 84, y: h * top, w, size })
  + parts() });

/** Half a row: the words above, a piece below that leans over the sheet's edge. */
const half = ({ tint, back, flip = false, title, text, h = 900, w = 620, parts }) => ({ w: 780, h, html: () =>
  sheet({ x: flip ? 6 : 40, y: 4, w: 730, h: h - 40, tint: back, flip, lift: 0.13, r: 40 })
  + sheet({ x: flip ? 40 : 8, y: 34, w: 726, h: h - 70, tint, flip, lift: 0.15, r: 40, z: 1 })
  + say(title, text, { x: flip ? 92 : 64, y: 178, w, size: 54 })
  + parts() });

const scenes = {
  // ---------------------------------------------------------------- the top of the page
  hero: { w: 1600, h: 1190, html: () =>
    sheet({ x: 20, y: 10, w: 1130, h: 860, tint: 'mint', lift: 0.2 })
    + sheet({ x: 420, y: 90, w: 1160, h: 1010, tint: 'rose', lift: 0.24, z: 1 })
    + sheet({ x: 160, y: 50, w: 1240, h: 1060, tint: 'amber', lift: 0.22, z: 1 })
    + piece('hero', null, { x: 90, y: 150, width: 1420, r: 18, win: true })
    + piece('comment', 'card', { pad: -1, x: 1130, y: 985, width: 452, r: 18, z: 6 })
    + piece('highlight2', 'card', { pad: -2, x: 24, y: 1050, width: 430, r: 18, z: 6 }) },

  // ---------------------------------------------------------------- read and mark
  highlight: wide({ h: 800, tint: 'amber', back: 'rose', title: 'Highlight what matters', text: 'Select some words and pick a colour. Click a highlight later to change its colour or take it away.', w: 480,
    parts: () => piece('highlight-sel', 'text', { x: 590, y: 200, width: 985, r: 20 })
      + piece('highlight-bar', 'bar', { x: 830, y: 118, width: 620, r: 20, z: 5 })
      + piece('highlight2', 'card', { pad: -2, x: 700, y: 620, width: 480, r: 20, z: 5 }) }),
  comment: wide({ h: 860, tint: 'blue', back: 'mint', flip: true, title: 'Write it down, or say it', text: 'Pin a comment or a short voice note to any spot. One click opens it or plays it.', w: 440, size: 60,
    parts: () => piece('comment', 'figure', { x: 28, y: 190, width: 990, r: 20 }) + piece('comment', 'bar', { x: 230, y: 118, width: 650, r: 60, z: 5 }) }),
  edit: half({ tint: 'mint', back: 'blue', title: 'Fix the PDF’s own words', text: 'Click a line and type. The rest of the page stays as it was.',
    parts: () => piece('edit', 'text', { x: 26, y: 470, width: 728, r: 18 }) }),
  reference: half({ tint: 'violet', back: 'rose', flip: true, title: 'See where a link goes', text: 'Point at a citation or a figure to read it without leaving your page.',
    parts: () => piece('reference', 'text', { x: 26, y: 420, width: 728, r: 18 }) + piece('reference', 'preview', { x: 90, y: 560, width: 640, r: 18, z: 5, ht: 170, dy: 19 }) }),

  // ---------------------------------------------------------------- write by hand
  pen: wide({ h: 900, tint: 'violet', back: 'blue', title: 'Write as you would on paper', text: 'Pressure, your favourite pens on keys 1 to 9, and lines that turn straight when you hold still. Click a tool again and it is off.', w: 390, size: 62, top: 0.33,
    parts: () => piece('pen-ink', 'figure', { x: 500, y: 250, width: 800, r: 20 }) + piece('pen', 'options', { pad: -1, x: 1262, y: 100, width: 318, r: 18, z: 5 }) + piece('pen', 'tools', { x: 600, y: 160, width: 500, r: 16, z: 5 }) }),
  circle: half({ tint: 'blue', back: 'amber', title: 'Circle it to select it', text: 'Draw a loop around your notes to move them. Scribble over them to erase.',
    parts: () => piece('circle', 'ink', { x: 26, y: 470, width: 728, r: 18 }) }),
  findhand: half({ tint: 'amber', back: 'mint', flip: true, title: 'Find your own handwriting', text: 'Find looks through what you wrote, too.',
    parts: () => piece('findhand', 'ink', { x: 26, y: 500, width: 700, r: 18 }) + piece('findhand', 'bar', { pad: -2, x: 60, y: 436, width: 700, r: 18, z: 5 }) }),
  addpage: wide({ h: 960, tint: 'mint', back: 'amber', flip: true, title: 'Always room for one more page', text: 'Start with blank, lined, grid or dotted pages. At the end, add another and keep writing.', w: 410, size: 60, top: 0.33,
    parts: () => piece('addpage', null, { x: 26, y: 120, width: 1070, r: 18, win: true }) }),
  math: half({ tint: 'rose', back: 'violet', title: 'Equations and graphs', text: 'Type a formula or a function. It lands on the page, sharp at any size.', h: 1010,
    parts: () => piece('math', 'page', { x: 110, y: 440, width: 610, r: 18 }) }),
  tools: half({ tint: 'blue', back: 'mint', flip: true, title: 'A full pencil case', text: 'Shapes, a ruler, measuring, stamps and your signature.', h: 1010,
    parts: () => piece('tools', 'page', { x: 50, y: 420, width: 640, r: 18 }) }),
  canvas: wide({ h: 880, tint: 'blue', back: 'violet', title: 'A page without edges', text: 'An infinite canvas for sketches and big ideas. Saved, it is still a PDF.', w: 400, top: 0.36,
    parts: () => piece('canvas', 'sheet', { x: 520, y: 150, width: 1050, r: 20 }) }),

  // ---------------------------------------------------------------- study
  ocr: wide({ h: 900, tint: 'amber', back: 'blue', title: 'Scans you can search', text: 'Ink PDF reads the words on scanned pages, on your own computer. Find, copy and highlight then work there too.', w: 480,
    parts: () => piece('ocr-page', 'page', { x: 660, y: 120, width: 900, r: 20 }) + piece('ocr', 'bar', { pad: -2, x: 800, y: 70, width: 700, r: 18, z: 5 }) }),
  audio: wide({ h: 860, tint: 'rose', back: 'amber', flip: true, title: 'Hear the lecture again', text: 'Record while you write. Later, click a word to hear what was said as you wrote it.', w: 440,
    parts: () => piece('audio', 'figure', { x: 28, y: 200, width: 990, r: 20 }) + piece('audio', 'bar', { x: 190, y: 126, width: 660, r: 60, z: 5 }) }),
  cover: half({ tint: 'mint', back: 'rose', h: 940, title: 'Test yourself', text: 'Cover the words to learn, and click a cover to peek.',
    parts: () => piece('cover', 'text', { x: 26, y: 440, width: 728, r: 18 }) }),
  pages: half({ tint: 'violet', back: 'amber', flip: true, h: 940, title: 'Pages in your order', text: 'Move, turn, add, delete, join PDFs or take pages out.',
    parts: () => piece('pages', 'side', { x: 90, y: 390, width: 320, r: 18, ht: 385 }) + piece('pages', 'menu', { pad: -1, x: 390, y: 420, width: 330, r: 14, z: 5 }) }),
  dark: wide({ h: 940, tint: 'violet', back: 'blue', title: 'Two papers, side by side', text: 'Tabs, split view, and dark pages for late evenings.', w: 380, top: 0.36,
    parts: () => piece('dark', null, { x: 490, y: 130, width: 1085, r: 18 }) }),

  // ---------------------------------------------------------------- notes
  notes: { w: 1600, h: 1180, html: () =>
    sheet({ x: 40, y: 10, w: 1150, h: 900, tint: 'blue', lift: 0.2 })
    + sheet({ x: 470, y: 70, w: 1110, h: 1040, tint: 'mint', lift: 0.22, z: 1 })
    + sheet({ x: 14, y: 90, w: 1290, h: 1050, tint: 'violet', lift: 0.2, z: 1 })
    + piece('notes', null, { x: 130, y: 210, width: 1400, r: 18, win: true }) },
  beside: wide({ h: 960, tint: 'mint', back: 'violet', flip: true, title: 'Read here, write there', text: 'Keep a note open beside the PDF. One key links it to the page you are on.', w: 370, top: 0.35,
    parts: () => piece('beside', null, { x: 22, y: 140, width: 1090, r: 18, win: true }) }),
  notemath: wide({ h: 980, tint: 'amber', back: 'rose', title: 'Equations and pictures in the note', text: 'Formulas are drawn as you type. Paste a picture, then drag its corner to the size you want.', w: 460, top: 0.32,
    parts: () => piece('notemath', 'main', { x: 640, y: 110, width: 920, r: 20, ht: 610 }) }),
  notehand: half({ tint: 'blue', back: 'rose', h: 1030, title: 'Draw in a note', text: 'A box for pen or mouse. Obsidian shows it as a picture.',
    parts: () => piece('notehand', 'main', { x: 26, y: 400, width: 728, r: 18, ht: 572 }) }),
  notetable: half({ tint: 'mint', back: 'amber', flip: true, h: 1030, title: 'Tables that stay tidy', text: 'Tab and Enter move on, and the columns line up as you type.',
    parts: () => piece('notetable1', 'main', { x: 26, y: 400, width: 728, r: 18, ht: 440 }) }),
  notesearch: half({ tint: 'violet', back: 'mint', title: 'Search every note', text: 'Words, tags and folders, with the line where they are.', h: 1010,
    parts: () => piece('notesearch', 'left', { x: 40, y: 400, width: 420, r: 18, ht: 350 }) + piece('notefind', 'dialog', { pad: -1, x: 316, y: 600, width: 440, r: 16, z: 5 }) }),
  notelooks: half({ tint: 'rose', back: 'blue', flip: true, title: 'Icons and colours', text: 'Give folders and notes a look you find at a glance.', h: 1010,
    parts: () => piece('notelooks-list', 'left', { x: 60, y: 400, width: 400, r: 18, ht: 360 }) + piece('notelooks', 'picker', { pad: -1, x: 370, y: 480, width: 370, r: 16, z: 5 }) }),
  clip: wide({ h: 940, tint: 'blue', back: 'amber', title: 'Keep web pages as notes', text: 'A button in Chrome saves the article you are reading, without the menus around it.', w: 430, size: 60, top: 0.34,
    parts: () => piece('clip-page', null, { x: 550, y: 110, width: 1010, r: 18 }) + piece('clip-popup', null, { x: 1150, y: 330, width: 430, r: 18, z: 5 }) }),
  notepdf: half({ tint: 'amber', back: 'violet', title: 'Hand it in as a PDF', text: 'Export a note with its pictures and equations.', h: 1010,
    parts: () => piece('notepdf', 'page', { pad: [-10, -10], x: 90, y: 380, width: 600, r: 12, ht: 560 }) }),
  start: half({ tint: 'mint', back: 'blue', flip: true, title: 'PDF or notes, from the start', text: 'Open, create, or go on where you left off.', h: 1010,
    parts: () => piece('start', 'card', { pad: [30, 24], x: 40, y: 450, width: 700, r: 20 }) }),
};

/** Empty room around a scene, where its shadows fade to nothing: cut off, they draw a faint box on the page. */
const M = 26;
const FADE = ['90deg', '180deg'].map(d => `linear-gradient(${d}, transparent 2px, #000 ${M}px, #000 calc(100% - ${M}px), transparent calc(100% - 2px))`).join(', ');

const b = await browser();
for (const [name, s] of Object.entries(scenes)) {
  if (only.length && !only.includes(name)) continue;
  const page = await b.newPage({ viewport: { width: s.w + 2 * M, height: s.h + 2 * M }, deviceScaleFactor: PRINT / (s.w + 2 * M) });
  const file = path.join(raw, `_${name}.html`);
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><style>${CSS} body { width: ${s.w + 2 * M}px; height: ${s.h + 2 * M}px; mask: ${FADE}; mask-composite: intersect; } main { position: absolute; left: ${M}px; top: ${M}px; width: ${s.w}px; height: ${s.h}px; }</style><body><main>${s.html()}</main></body>`);
  await page.goto(url(file));
  await page.waitForTimeout(250);
  const png = await page.screenshot({ omitBackground: true });
  fs.writeFileSync(path.join(raw, `out-${name}.png`), png);
  if (process.env.LOOK) for (const [n, c] of [['light', '#ffffff'], ['dark', '#0d1117']]) {
    await page.evaluate(c => { document.documentElement.style.background = c; }, c);
    await page.screenshot({ path: path.join(raw, `look-${name}-${n}.png`), scale: 'css' });
  }
  console.log('drew', name);
  await page.close();
}
await b.close();
