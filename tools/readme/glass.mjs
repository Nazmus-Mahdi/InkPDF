// The look of the README pictures: curved sheets of coloured glass, as in the logo, and one line of ink.
// Everything is SVG and CSS; the pictures have no background, so they sit on GitHub's light and dark pages alike.

/** The colours of the logo's sheets: a deep edge, the body, and the light that comes through. */
export const TINT = {
  blue: { deep: '#2f6bd8', body: '#8dbdf3', pale: '#e9f3fe' },
  mint: { deep: '#2fa58d', body: '#8fdcc8', pale: '#e6f8f2' },
  amber: { deep: '#e09a1b', body: '#fad184', pale: '#fff5df' },
  rose: { deep: '#dc5a5f', body: '#f7b1ae', pale: '#ffecea' },
  violet: { deep: '#7a5cd6', body: '#c3b3f2', pale: '#f2eefe' },
  night: { deep: '#5b76e8', body: '#26356f', pale: '#101735' },
};
let ids = 0;

/** The outline of a sheet in a w × h box: rolled at the left, lifted at the right, like the logo's pages. */
function outline(w, h, { lift = 0.2, r = 46, flip = false, dip = 1 } = {}) {
  const X = v => (flip ? w - v * w : v * w).toFixed(1), Y = v => (v * h).toFixed(1), k = r / w, q = r / h, B = v => Y(1 - (1 - v) * dip);
  return `M${X(0)} ${Y(lift + 0.09)}`
    + `C${X(0)} ${Y(lift - 0.03)} ${X(0.05)} ${Y(lift - 0.06)} ${X(0.2)} ${Y(lift - 0.095)}`
    + `C${X(0.42)} ${Y(lift - 0.146)} ${X(0.74)} ${Y(lift * 0.52)} ${X(1 - k * 1.7)} ${Y(0.008)}`
    + `Q${X(1)} ${Y(-0.022)} ${X(1)} ${Y(q)}`
    + `L${X(1)} ${B(0.7)}`
    + `C${X(1)} ${B(0.84)} ${X(0.95)} ${B(0.865)} ${X(0.82)} ${B(0.888)}`
    + `C${X(0.56)} ${B(0.93)} ${X(0.24)} ${B(0.925)} ${X(0.075)} ${B(0.992)}`
    + `C${X(0.03)} ${B(1.008)} ${X(0)} ${B(0.975)} ${X(0)} ${B(0.9)}Z`;
}

/** One sheet. `solid`: how much of the page behind shows through (1 = none), so words on it stay readable. */
export function sheet({ x, y, w, h, tint = 'blue', solid = 0.94, z = 0, ...shape }) {
  const c = TINT[tint], id = 'g' + ids++, d = outline(w, h, shape), f = shape.flip, shine = tint === 'night' ? 0.14 : 1;
  const across = f ? 'x1="1" x2="0"' : 'x1="0" x2="1"';
  return `<svg class="sheet" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;z-index:${z}" viewBox="0 0 ${w} ${h}">
<defs>
<linearGradient id="${id}b" ${across} y1="0.1" y2="0.75"><stop offset="0" stop-color="${c.body}"/><stop offset=".1" stop-color="${c.pale}"/><stop offset=".55" stop-color="${c.pale}"/><stop offset="1" stop-color="${c.body}"/></linearGradient>
<linearGradient id="${id}r" ${across} y1="0" y2="0"><stop offset="0" stop-color="${c.deep}" stop-opacity=".55"/><stop offset=".028" stop-color="${c.deep}" stop-opacity=".12"/><stop offset=".06" stop-color="#fff" stop-opacity="${0.65 * shine}"/><stop offset=".12" stop-color="${c.body}" stop-opacity=".28"/><stop offset=".26" stop-color="#fff" stop-opacity="0"/></linearGradient>
<linearGradient id="${id}e" ${across} y1="0" y2="1"><stop offset="0" stop-color="${c.deep}"/><stop offset=".45" stop-color="${c.body}"/><stop offset="1" stop-color="${c.deep}"/></linearGradient>
<linearGradient id="${id}s" ${across} y1="0" y2="1"><stop offset=".3" stop-color="#fff" stop-opacity="0"/><stop offset=".62" stop-color="#fff" stop-opacity="${0.75 * shine}"/><stop offset=".8" stop-color="#fff" stop-opacity="0"/></linearGradient>
<clipPath id="${id}c"><path d="${d}"/></clipPath>
<filter id="${id}f" x="-10%" y="-10%" width="120%" height="130%"><feGaussianBlur stdDeviation="16"/></filter>
</defs>
<path d="${d}" fill="${c.deep}" opacity=".2" transform="translate(0 20)" filter="url(#${id}f)"/>
<g opacity="${solid}"><path d="${d}" fill="url(#${id}b)"/><path d="${d}" fill="url(#${id}s)"/><path d="${d}" fill="url(#${id}r)"/></g>
<g clip-path="url(#${id}c)" fill="none"><path d="${d}" stroke="#fff" stroke-width="13" opacity="${0.7 * shine}"/><path d="${d}" stroke="url(#${id}e)" stroke-width="6" opacity=".85"/></g>
</svg>`;
}

/** A page of the app as the front sheet of the stack: `html` (its picture) in the outline of a sheet, with a paper edge. */
export function leaf(html, { x, y, w, h, z = 3, edge = '#9db4dc', ground = '#fff', ...shape }) {
  const id = 'l' + ids++, d = outline(w, h, { lift: 0.05, r: 40, dip: 0.55, ...shape });
  return `<svg class="sheet" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;z-index:${z}" viewBox="0 0 ${w} ${h}"><defs><filter id="${id}" x="-10%" y="-10%" width="120%" height="135%"><feGaussianBlur stdDeviation="20"/></filter></defs><path d="${d}" fill="#15264b" opacity=".26" transform="translate(0 24)" filter="url(#${id})"/><path d="${d}" fill="${ground}"/></svg>`
    + `<div class="leaf" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;z-index:${z};clip-path:path('${d}')">${html}</div>`
    + `<svg class="sheet" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;z-index:${z}" viewBox="0 0 ${w} ${h}"><path d="${d}" fill="none" stroke="${edge}" stroke-width="2" opacity=".8"/></svg>`;
}

/** A line of ink that turns into sound: from (x, y) to the right, louder and softer like speech. */
export function voice(x, y, w, amp = 46) {
  let d = '';
  for (let i = 0; i <= w; i += 3) {
    const u = i / w, env = Math.sin(Math.PI * Math.min(1, u * 1.02)) ** 0.7 * (0.35 + 0.65 * Math.abs(Math.sin(u * 9.2) * Math.cos(u * 4.1)));
    d += `L${(x + i).toFixed(1)} ${(y + amp * env * Math.sin(i / 7.6)).toFixed(1)}`;
  }
  return d;
}

/** The pointer over something that can be clicked. */
export const hand = (x, y, size = 64, z = 9) => `<svg class="ink" style="left:${x}px;top:${y}px;width:${size}px;height:${size}px;z-index:${z};filter:drop-shadow(0 4px 6px rgba(21,38,75,.35))" viewBox="0 0 24 24"><path d="M8.6 12.4V3.6a1.6 1.6 0 0 1 3.2 0v5.6l6 1.2a2.5 2.5 0 0 1 2 2.8l-.7 4.5a3.7 3.7 0 0 1-3.7 3.2h-4.3a3.7 3.7 0 0 1-2.8-1.3l-4.6-5.4a1.5 1.5 0 0 1 2.1-2.1z" fill="#fff" stroke="#15264b" stroke-width="1.3" stroke-linejoin="round"/></svg>`;

/** The line of ink: the logo's glossy blue stroke along a path. */
export function ink(d, { w = 16, z = 5, x = 0, y = 0, W = 1600, H = 1200 } = {}) {
  const id = 'i' + ids++;
  return `<svg class="ink" style="left:${x}px;top:${y}px;width:${W}px;height:${H}px;z-index:${z}" viewBox="0 0 ${W} ${H}">
<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2b7fe0"/><stop offset=".5" stop-color="#1b4db4"/><stop offset="1" stop-color="#3f9bea"/></linearGradient>
<filter id="${id}f" x="-20%" y="-20%" width="140%" height="160%"><feGaussianBlur stdDeviation="7"/></filter></defs>
<g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${d}" stroke="#16356f" stroke-width="${w}" opacity=".25" transform="translate(0 ${w * 0.6})" filter="url(#${id}f)"/>
<path d="${d}" stroke="#163f9c" stroke-width="${w}"/><path d="${d}" stroke="url(#${id})" stroke-width="${w * 0.8}"/><path d="${d}" stroke="#bfe3ff" stroke-width="${w * 0.17}" opacity=".9" transform="translate(${-w * 0.14} ${-w * 0.2})"/></g></svg>`;
}

export const CSS = `
* { box-sizing: border-box; margin: 0; }
html, body { background: transparent; }
body { position: relative; overflow: hidden; font-family: "Gill Sans Nova", "Gill Sans MT", "Segoe UI", sans-serif; color: #15264b; -webkit-font-smoothing: antialiased; }
.sheet, .ink, .piece, .say, .leaf { position: absolute; }
.sheet, .ink { overflow: visible; pointer-events: none; }
.piece { overflow: hidden; background: #fff; border-radius: 16px; box-shadow: 0 0 0 1px rgba(21, 38, 75, .1), 0 4px 10px rgba(21, 38, 75, .1), 0 26px 60px rgba(21, 38, 75, .24); }
.piece img, .leaf img { position: absolute; max-width: none; }
.say h2 { font-weight: 700; font-size: 66px; line-height: 1.02; letter-spacing: -1.4px; text-wrap: balance; }
.say p { margin-top: 18px; font-size: 31px; line-height: 1.32; color: #33466f; text-wrap: pretty; }
.win { display: flex; position: absolute; right: 0; top: 0; }
.win i { position: relative; width: 46px; height: 44px; }
.win svg { position: absolute; inset: 0; margin: auto; }
`;
