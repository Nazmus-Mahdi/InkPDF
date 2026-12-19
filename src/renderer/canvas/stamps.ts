// Stamps, like Acrobat's: a word such as APPROVED or DRAFT in a coloured frame, with the date
// if you want it. A stamp is a picture (an SVG drawn at OVERSAMPLE times its size), so it moves,
// resizes and saves like any picture. The SVG carries data-ink-stamp with the stamp's name, so
// saving can give the PDF Stamp annotation its standard /Name (Approved, Draft, …), which other
// readers use to list it.
import { FabricImage, type FabricObject } from 'fabric';

export interface StampSpec {
  /** Text shown in the stamp (it is drawn in capitals). */
  text: string;
  color: string;
  /** Adds today's date under the text. */
  date?: boolean;
  /** The PDF standard stamp name, when there is one. */
  name?: string;
}

export const STAMP_COLORS = { green: '#0e7a0d', red: '#c4314b', blue: '#0f6cbd', black: '#1f1f1f', purple: '#8a3ffc' };

export const STAMPS: StampSpec[] = [
  { text: 'Approved', color: STAMP_COLORS.green, name: 'Approved' },
  { text: 'Not approved', color: STAMP_COLORS.red, name: 'NotApproved' },
  { text: 'Draft', color: STAMP_COLORS.red, name: 'Draft' },
  { text: 'Final', color: STAMP_COLORS.green, name: 'Final' },
  { text: 'Confidential', color: STAMP_COLORS.red, name: 'Confidential' },
  { text: 'For comment', color: STAMP_COLORS.blue, name: 'ForComment' },
  { text: 'Reviewed', color: STAMP_COLORS.blue, date: true },
  { text: 'Received', color: STAMP_COLORS.blue, date: true },
];

/** The SVG is drawn this many times larger than its size on the page, so it stays sharp when saved. */
const OVERSAMPLE = 6;
const FONT = '"Segoe UI", Arial, Helvetica, sans-serif';
const TEXT_PT = 20;
const DATE_PT = 9;
const PAD_X = 12;

export function stampDate(d = new Date()) {
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(text: string, px: number, spacing: number) {
  measureCtx ??= document.createElement('canvas').getContext('2d')!;
  measureCtx.font = `700 ${px}px ${FONT}`;
  return measureCtx.measureText(text).width + spacing * Math.max(0, [...text].length - 1);
}

/** The stamp as an SVG string, sized in points (times OVERSAMPLE). */
export function stampSvg(spec: StampSpec, date = stampDate()): { svg: string; width: number; height: number } {
  const label = spec.text.trim().toUpperCase();
  const k = OVERSAMPLE;
  const spacing = 1.5;
  const sub = spec.date ? date : '';
  const w = Math.ceil(Math.max(textWidth(label, TEXT_PT, spacing), sub ? textWidth(sub, DATE_PT, 0.5) : 0) + PAD_X * 2);
  const h = sub ? 50 : 38;
  const c = esc(spec.color);
  const name = esc(spec.name ?? spec.text.trim());
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w * k}" height="${h * k}" viewBox="0 0 ${w} ${h}" data-ink-stamp="${name}">` +
    `<rect x="1.5" y="1.5" width="${w - 3}" height="${h - 3}" rx="6" fill="${c}" fill-opacity="0.07" stroke="${c}" stroke-width="2.5"/>` +
    `<rect x="4.5" y="4.5" width="${w - 9}" height="${h - 9}" rx="3.5" fill="none" stroke="${c}" stroke-width="0.8"/>` +
    `<text x="${w / 2}" y="${sub ? 26 : 26.5}" text-anchor="middle" font-family='${FONT}' font-weight="700" font-size="${TEXT_PT}" letter-spacing="${spacing}" fill="${c}">${esc(label)}</text>` +
    (sub ? `<text x="${w / 2}" y="40.5" text-anchor="middle" font-family='${FONT}' font-weight="600" font-size="${DATE_PT}" letter-spacing="0.5" fill="${c}">${esc(sub)}</text>` : '') +
    `</svg>`;
  return { svg, width: w, height: h };
}

export async function makeStamp(spec: StampSpec, date?: string): Promise<FabricImage> {
  const { svg } = stampSvg(spec, date);
  const img = await FabricImage.fromURL('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
  img.set({ scaleX: 1 / OVERSAMPLE, scaleY: 1 / OVERSAMPLE, kind: 'image' } as any);
  return img;
}

/** The stamp name stored in a stamp picture, or null for any other object. */
export function stampName(o: FabricObject | { src?: string }): string | null {
  const src = (o as any).src ?? (typeof (o as any).getSrc === 'function' ? (o as any).getSrc() : '');
  if (typeof src !== 'string' || !src.startsWith('data:image/svg+xml')) return null;
  const m = /data-ink-stamp(?:=|%3D)(?:"|%22)(.*?)(?:"|%22)/.exec(src);
  if (!m) return null;
  const name = decodeURIComponent(m[1]).replace(/[^A-Za-z0-9]/g, '');
  return name || 'Stamp';
}

// ---------------------------------------------------------------- your own stamps

const KEY = 'ink.stamps';
const MAX_CUSTOM = 5;

export function customStamps(): StampSpec[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(list)) return [];
    return list
      .filter(s => s && typeof s.text === 'string' && s.text.trim() && typeof s.color === 'string' && /^#[0-9a-f]{6}$/i.test(s.color))
      .slice(0, MAX_CUSTOM)
      .map(s => ({ text: String(s.text).slice(0, 40), color: s.color, date: !!s.date }));
  } catch {
    return [];
  }
}

/** Remembers a stamp you made, newest first. */
export function rememberStamp(spec: StampSpec) {
  const same = (s: StampSpec) => s.text.trim().toLowerCase() === spec.text.trim().toLowerCase() && s.color === spec.color && !!s.date === !!spec.date;
  const list = [{ text: spec.text.trim(), color: spec.color, date: !!spec.date }, ...customStamps().filter(s => !same(s))].slice(0, MAX_CUSTOM);
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function forgetStamp(spec: StampSpec) {
  localStorage.setItem(KEY, JSON.stringify(customStamps().filter(s => !(s.text === spec.text && s.color === spec.color && !!s.date === !!spec.date))));
}
