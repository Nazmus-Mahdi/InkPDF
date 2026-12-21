// Tool options. Favourite pens and your own colour are remembered in localStorage; the other
// options go back to their defaults whenever a PDF is opened (resetToolSettings).

export type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse' | 'triangle';
export type EraserMode = 'partial' | 'stroke';

export type PenFav = { color: string; size: number };
/** At most this many favourite pens (keys 1 to 9). */
export const MAX_FAVS = 9;

export const INK_COLORS = ['#1f1f1f', '#0f6cbd', '#c4314b', '#0e7a0d', '#8a3ffc', '#e8730c'];
export const LASER_COLORS = ['#e81123', '#16c60c', '#0f6cbd', '#ff8c00'];
export const HIGHLIGHT_COLORS = ['#ffe14d', '#7ee081', '#6cc4ff', '#ff8ac6', '#ffb347'];

export const toolSettings = {
  pen: {
    color: INK_COLORS[0],
    size: 2,
    hold: true,
    /** Scribble over your writing to erase it. */
    scribble: true,
    /** Draw a loop around your notes to get a Select button for them. */
    circle: true,
    /** Favourite pens: one click (or keys 1 to 9) picks the colour and thickness. */
    favs: [
      { color: INK_COLORS[0], size: 1.5 },
      { color: INK_COLORS[1], size: 2 },
      { color: INK_COLORS[2], size: 3 },
    ] as PenFav[],
  },
  highlighter: { color: HIGHLIGHT_COLORS[0], size: 14, opacity: 0.45, hold: true },
  eraser: { mode: 'partial' as EraserMode, size: 18 },
  shape: { kind: 'rect' as ShapeKind, color: INK_COLORS[2], size: 2, fill: false, snap: true },
  text: { color: INK_COLORS[0], size: 14 },
  laser: { color: LASER_COLORS[0] },
  snip: { annotations: true },
  comment: { color: '#ffd335' },
  measure: { mode: 'distance' as 'distance' | 'area', color: INK_COLORS[1] },
  select: { lasso: false, snap: true },
  customColor: '#5c2e91',
};

export type ToolSettings = typeof toolSettings;

/** The options a newly opened document starts with. */
const DEFAULTS = JSON.stringify(toolSettings);

/**
 * Puts every tool option back to its default, so a newly opened PDF starts in default mode.
 * Your favourite pens and your own colour are kept: they are things you made, not modes.
 */
export function resetToolSettings() {
  const favs = toolSettings.pen.favs, custom = toolSettings.customColor;
  const d = JSON.parse(DEFAULTS) as ToolSettings;
  for (const k of Object.keys(d) as (keyof ToolSettings)[]) {
    const v = d[k];
    if (v && typeof v === 'object') Object.assign(toolSettings[k] as object, v);
    else (toolSettings as any)[k] = v;
  }
  toolSettings.pen.favs = favs;
  toolSettings.customColor = custom;
}

const KEY = 'ink.toolSettings';

export function loadToolSettings() {
  let saved: Partial<ToolSettings> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  } catch {
    saved = {};
  }
  for (const k of Object.keys(toolSettings) as (keyof ToolSettings)[]) {
    const v = saved[k];
    if (v && typeof v === 'object') Object.assign(toolSettings[k] as object, v);
    else if (v !== undefined) (toolSettings as any)[k] = v;
  }
  const favs = toolSettings.pen.favs;
  toolSettings.pen.favs = Array.isArray(favs)
    ? favs.filter(f => f && typeof f.color === 'string' && Number.isFinite(f.size)).slice(0, MAX_FAVS)
    : [];
}

let t: number | undefined;
export function saveToolSettings() {
  clearTimeout(t);
  t = setTimeout(() => localStorage.setItem(KEY, JSON.stringify(toolSettings)), 250) as unknown as number;
}
