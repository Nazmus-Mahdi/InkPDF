// Puts the pieces from capture.mjs on sheets of glass, 4000 px wide; encode.py then writes docs/images/*.webp.
//   node tools/readme/scenes.mjs [name ...] && python tools/readme/encode.py [name ...]
// LOOK=1 also shows them on a white and a dark page (test-output/readme/look-*.png), to look at.
import fs from 'node:fs';
import path from 'node:path';
import { browser, root, url } from './lib.mjs';
import { CSS, hand, ink, leaf, sheet, voice } from './glass.mjs';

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
/** A page of the app on a curved sheet: `part` fills a sheet `width` px wide, with `tail` px of white below. `spot` gives where a point of the window lands. */
function paper(name, part, { x, y, width, grow = [0, 0, 0, 0], tail = 0, ...shape }) {
  const i = info(name), q = Array.isArray(part) ? { x: part[0], y: part[1], w: part[2], h: part[3] } : i.boxes[part], [t, r, b, l] = grow;
  const p = { x: q.x - l, y: q.y - t, w: q.w + l + r, h: q.h + t + b }, k = width / p.w, h = p.h * k + tail;
  const html = `<div style="position:absolute;inset:0 0 ${tail}px;overflow:hidden"><img src="${url(path.join(raw, name + '.png'))}" style="left:${(-p.x * k).toFixed(2)}px;top:${(-p.y * k).toFixed(2)}px;width:${(i.w * k).toFixed(2)}px"></div>`;
  return { html: leaf(html, { x, y, w: width, h, ...shape }), h, k, spot: (px, py) => [x + (px - p.x) * k, y + (py - p.y) * k] };
}
/** The same for a rectangular piece placed with `piece`. */
const spotOf = (name, part, { x, y, width, pad = 0 }) => {
  const i = info(name), q = part ? (Array.isArray(part) ? { x: part[0], y: part[1], w: part[2] } : i.boxes[part]) : { x: 0, y: 0, w: i.w }, k = width / (q.w + 2 * pad);
  return (px, py) => [x + (px - q.x + pad) * k, y + (py - q.y + pad) * k];
};
const say = (title, text, { x, y, w, size = 72, z = 6, color = '', soft = '' }) => `<div class="say" style="left:${x}px;top:${y}px;width:${w}px;z-index:${z}"><h2 style="font-size:${size}px;${color && `color:${color}`}">${title}</h2>${text ? `<p style="${soft && `color:${soft}`}">${text}</p>` : ''}</div>`;
const at = ([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`;
/** Two sheets of glass that fill a scene. */
const stack = (w, h, tint, back, flip = false) =>
  sheet({ x: flip ? 8 : w * 0.055, y: flip ? 6 : 0, w: w * 0.94, h: h - 50, tint: back, flip, lift: 0.16 })
  + sheet({ x: flip ? w * 0.055 : 10, y: 40, w: w * 0.935, h: h - 76, tint, flip, lift: 0.18, z: 1 });

/** Half a row: the words above, a piece below that leans over the sheet's edge. */
const half = ({ tint, back, flip = false, title, text, h = 900, w = 630, parts }) => ({ w: 780, h, html: () =>
  sheet({ x: flip ? 6 : 40, y: 4, w: 730, h: h - 40, tint: back, flip, lift: 0.13, r: 40 })
  + sheet({ x: flip ? 40 : 8, y: 34, w: 726, h: h - 70, tint, flip, lift: 0.15, r: 40, z: 1 })
  + say(title, text, { x: flip ? 92 : 64, y: 172, w, size: 58 })
  + parts() });

// One line of ink runs through the pictures, as through the logo: from what you do to what comes of it.
const scenes = {
  // The app, with a link in a note that found its words in the paper.
  hero: { w: 1600, h: 1130, html: () => {
    const o = { x: 80, y: 130, width: 1440 }, s = spotOf('hero', null, o), { flash, link } = info('hero').boxes;
    const a = s(link.x + link.w + 16, link.y + link.h / 2), z = s(flash.x + flash.w + 10, flash.y + flash.h / 2 + 3);
    return sheet({ x: 20, y: 6, w: 1130, h: 850, tint: 'mint', lift: 0.2 })
      + sheet({ x: 430, y: 70, w: 1160, h: 1000, tint: 'rose', lift: 0.22, z: 1 })
      + sheet({ x: 170, y: 34, w: 1240, h: 1040, tint: 'amber', lift: 0.2, z: 1 })
      + piece('hero', null, { ...o, r: 18, win: true })
      + ink(`M${at(a)}C${a[0] + 210} ${a[1] + 6} ${a[0] + 250} ${a[1] + 330} ${a[0] - 40} ${a[1] + 400}S${z[0] + 210} ${z[1] + 120} ${at(z)}`, { w: 17, z: 6 });
  } },

  audio: { w: 1600, h: 1000, html: () => {
    const p = paper('audio', 'sheet', { x: 250, y: 320, width: 1320 }), { word } = info('audio').boxes;
    const w = p.spot(word.x, word.y + word.h * 0.62), y = 884;
    return stack(1600, 1000, 'rose', 'amber')
      + say('Click a word. Hear that moment.', 'Record the lecture while you write. Later, click what you wrote, and the sound starts there.', { x: 170, y: 142, w: 1230, size: 76 })
      + p.html
      + ink(`M${at(w)}C${w[0] - 150} ${w[1] + 20} ${w[0] - 220} ${y + 6} ${w[0] - 60} ${y}${voice(w[0] - 60, y, 640, 50)}`, { w: 13, z: 5 })
      + piece('audio', 'bar', { x: 920, y: 842, width: 640, r: 60, z: 7 })
      + hand(w[0] + 34, w[1] - 2, 78);
  } },

  gestures: { w: 1600, h: 1050, html: () => {
    const p = paper('gestures', 'sheet', { x: 40, y: 270, width: 1520, lift: 0.05 });
    const cap = (x, a, b, w) => `<div class="say" style="left:${x}px;top:${270 + p.h + 14}px;width:${w}px;z-index:6"><h2 style="font-size:44px">${a}</h2><p style="margin-top:8px;font-size:30px">${b}</p></div>`;
    return stack(1600, 1050, 'violet', 'mint', true)
      + say('Your pen knows what you mean', '', { x: 130, y: 158, w: 1300, size: 76 })
      + p.html
      + cap(160, 'Hold still', 'and a rough shape turns perfect.', 440)
      + cap(600, 'Scribble', 'and what is under it is gone.', 440)
      + cap(1040, 'Circle', 'and it is selected, ready to move.', 470);
  } },

  findhand: { w: 1600, h: 960, html: () => {
    const p = paper('findhand-page', 'sheet', { x: 560, y: 180, width: 1010 }), { mark } = info('findhand-page').boxes;
    const bar = { x: 650, y: 96, width: 900 }, m = p.spot(mark.x + mark.w + 6, mark.y + mark.h / 2);
    return stack(1600, 960, 'amber', 'blue')
      + say('Ctrl+F reads your handwriting', 'Type a word. Ink PDF looks through everything you wrote by hand, and takes you there. It works offline.', { x: 84, y: 300, w: 440, size: 70 })
      + p.html
      + piece('findhand', 'bar', { pad: -2, ...bar, r: 20, z: 7 })
      + ink(`M${bar.x + 860} ${bar.y + 62}C${bar.x + 940} ${bar.y + 190} ${m[0] + 230} ${m[1] - 60} ${at(m)}`, { w: 13, z: 6 });
  } },

  quote: { w: 1600, h: 1010, html: () => {
    const { text, flash, link, content } = info('quote').boxes, nb = [content.x - 22, content.y - 12, 602, 182];
    const note = { x: 700, y: 140, width: 870 }, page = { x: 30, y: 580, width: 1080 };
    const a = spotOf('quote', nb, note)(link.x + link.w + 13, link.y + link.h / 2), z = spotOf('quote', 'text', page)(flash.x + flash.w * 0.84, flash.y + flash.h + 5);
    return stack(1600, 1010, 'mint', 'amber', true)
      + say('Every quote knows its way back', 'Select words and press Q. They land in your note with a link, and the link returns to exactly those words.', { x: 130, y: 176, w: 530, size: 70 })
      + piece('quote', nb, { ...note, r: 20, z: 4 })
      + piece('quote', 'text', { ...page, r: 20, z: 5 })
      + ink(`M${at(a)}C${a[0] + 130} ${a[1] + 20} ${a[0] + 120} ${a[1] + 330} ${z[0] + 560} ${z[1] + 90}S${z[0] + 60} ${z[1] + 110} ${at(z)}`, { w: 15, z: 7 });
  } },

  edit: { w: 1600, h: 1030, html: () => {
    const { sheet: q } = info('edit-after').boxes, top = [q.x, q.y + 2 * q.w / 515, q.w, 58 * q.w / 515];
    const one = { x: 640, y: 140, width: 900, tail: 46, lift: 0.1, z: 3 }, two = { x: 330, y: 450, width: 1240, z: 4 };
    const k = q.w / 515, p1 = paper('edit-before', top, one), p2 = paper('edit-after', 'sheet', two), wd = (p, x, y) => p.spot(q.x + (x - 40) * k, q.y + (y - 34) * k);
    const a = wd(p1, 213, 88), z = wd(p2, 186, 58);
    return stack(1600, 1030, 'blue', 'violet')
      + say('Retype the PDF itself', 'Click a line and type. It keeps its font, and nothing else on the page moves.', { x: 84, y: 190, w: 470, size: 72 })
      + p1.html + p2.html
      + ink(`M${at(a)}C${a[0] - 20} ${a[1] + 130} ${z[0] + 60} ${z[1] - 170} ${at(z)}`, { w: 13, z: 6 });
  } },

  laser: { w: 1600, h: 980, html: () => {
    const p = paper('laser', 'figure', { x: 450, y: 170, width: 1120, edge: '#5b76e8', ground: '#1f1f1f', dip: 0.3, lift: 0.03 });
    return stack(1600, 980, 'night', 'rose')
      + say('Point with light', 'A glowing laser for teaching and talks. It fades by itself, after as long as you like.', { x: 84, y: 310, w: 350, size: 68, color: '#fff', soft: '#c9d3f5' })
      + p.html
      + piece('laser-bar', 'bar', { pad: -1, x: 660, y: 770, width: 700, r: 48, z: 5 });
  } },

  quiz: { w: 1600, h: 1000, html: () => stack(1600, 1000, 'mint', 'rose', true)
    + say('Your highlights quiz you', 'What you marked is covered. Say it first, then click to check.', { x: 130, y: 150, w: 1330, size: 76 })
    + piece('quiz', 'text', { x: 40, y: 350, width: 1500, r: 22 })
    + piece('quiz', 'bar', { pad: -1, x: 900, y: 800, width: 640, r: 40, z: 5 }) },

  canvas: { w: 1600, h: 1090, html: () => {
    const p = paper('canvas', 'sheet', { x: 210, y: 320, width: 1360, dip: 0.4 });
    return stack(1600, 1090, 'blue', 'amber')
      + say('A page without edges', 'Draw in any direction, as far as you like. Saved, it is still a PDF.', { x: 180, y: 142, w: 1300, size: 76 })
      + p.html;
  } },

  ocr: half({ h: 1010, tint: 'amber', back: 'rose', title: 'Search a scan', text: 'Ink PDF reads the words on scanned pages, on your own computer.',
    parts: () => paper('ocr-page', 'page', { x: 30, y: 420, width: 724, grow: [0, -60, -120, -50], ground: '#f3efe4', lift: 0.05 }).html + piece('ocr', 'bar', { pad: -2, x: 120, y: 384, width: 630, r: 18, z: 5 }) }),
  readaloud: half({ h: 1010, tint: 'violet', back: 'blue', flip: true, title: 'Let it read to you', text: 'Aloud and offline, with the sentence marked as it goes.',
    parts: () => paper('readaloud', 'sheet', { x: 26, y: 420, width: 724, lift: 0.05 }).html + piece('readaloud', 'bar', { pad: -1, x: 130, y: 860, width: 560, r: 40, z: 5 }) }),
  zoombox: half({ h: 1010, tint: 'rose', back: 'violet', title: 'Write big, and it lands small', text: 'Neat little notes between the lines, also with a clumsy pen.',
    parts: () => { const { frame, lines } = info('zoombox').boxes, o = { x: 26, y: 440, width: 728 }, s = spotOf('zoombox', 'lines', o);
      const [fx, fy] = s(frame.x + frame.w * 0.5, frame.y + frame.h), b = { x: 40, y: 740, width: 714 };
      return piece('zoombox', 'lines', { ...o, r: 18 }) + piece('zoombox', 'strip', { ...b, r: 20, z: 5, pad: -1 })
        + ink(`M${b.x + 330} ${b.y + 26}C${b.x + 330} ${b.y - 40} ${fx + 20} ${fy + 60} ${fx - 20} ${fy - 4}`, { w: 11, z: 6, W: 780, H: 1010 }); } }),
  notehand: half({ h: 1010, tint: 'mint', back: 'blue', flip: true, title: 'Handwriting in a note', text: 'Draw between typed lines. Obsidian shows it too.',
    parts: () => { const { pad } = info('notehand').boxes; return piece('notehand', [pad.x - 26, pad.y - 142, pad.w + 52, pad.h + 164], { x: 26, y: 420, width: 728, r: 18 }); } }),

  // ---------------------------------------------------------------- notes
  vaults: { w: 1600, h: 1130, html: () => stack(1600, 1130, 'violet', 'mint')
    + say('Your Obsidian vaults, already here', 'They open as they are, with your notes in tabs. Nothing is copied or changed.', { x: 180, y: 152, w: 1400, size: 76 })
    + piece('vaults', null, { x: 330, y: 340, width: 1240, r: 18, win: true })
    + piece('vaults-list', 'list', { pad: -1, x: 30, y: 790, width: 560, r: 18, z: 5 }) },
  graph: { w: 1600, h: 1130, html: () => stack(1600, 1130, 'blue', 'violet', true)
    + say('See how your thoughts connect', 'Every note is a dot and every link a line. Click a dot to open the note.', { x: 130, y: 142, w: 1330, size: 76 })
    + paper('graph', 'graph', { x: 40, y: 326, width: 1230, tail: 44, grow: [-4, -20, 0, -20], ground: '#fbfbfb', dip: 0.4 }).html },
  clip: { w: 1600, h: 980, html: () => stack(1600, 980, 'amber', 'mint')
    + say('Keep a web page as a note', 'One button in Chrome saves the article, without the menus around it.', { x: 84, y: 330, w: 430, size: 68 })
    + piece('clip-page', null, { x: 540, y: 130, width: 1030, r: 18 })
    + piece('clip-popup', null, { x: 1140, y: 370, width: 440, r: 18, z: 5 }) },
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
