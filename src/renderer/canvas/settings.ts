// Tool options, remembered between sessions in localStorage.

export type ShapeKind = 'line' | 'arrow' | 'rect' | 'ellipse' | 'triangle';
export type EraserMode = 'partial' | 'stroke';

export const INK_COLORS = ['#1f1f1f', '#0f6cbd', '#c4314b', '#0e7a0d', '#8a3ffc', '#e8730c'];
export const LASER_COLORS = ['#e81123', '#16c60c', '#0f6cbd', '#ff8c00'];
export const HIGHLIGHT_COLORS = ['#ffe14d', '#7ee081', '#6cc4ff', '#ff8ac6', '#ffb347'];

export const toolSettings = {
  pen: { color: INK_COLORS[0], size: 2, hold: true },
  highlighter: { color: HIGHLIGHT_COLORS[0], size: 14, opacity: 0.45, hold: true },
  eraser: { mode: 'partial' as EraserMode, size: 18 },
  shape: { kind: 'rect' as ShapeKind, color: INK_COLORS[2], size: 2, fill: false, snap: true },
  text: { color: INK_COLORS[0], size: 14 },
  laser: { color: LASER_COLORS[0] },
  snip: { annotations: true },
  select: { lasso: false, snap: true },
  customColor: '#5c2e91',
};

export type ToolSettings = typeof toolSettings;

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
}

let t: number | undefined;
export function saveToolSettings() {
  clearTimeout(t);
  t = setTimeout(() => localStorage.setItem(KEY, JSON.stringify(toolSettings)), 250) as unknown as number;
}
