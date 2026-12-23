// Finds equations in a note's text: $E = mc^2$ in a line and $$…$$ on its own, as in Obsidian.
// Pure text work, shared by the editor and the reading view (unit-tested).

export interface MathRange { from: number; to: number; tex: string; display: boolean }

/** $…$: no space just inside, and no digit after it, so "$5 and $10" stays money. A \$ is a plain dollar sign. */
const MATH = /(?<![\\$])\$\$((?:\\.|[^\\$\n])+?)\$\$(?!\$)|(?<![\\$])\$(?![\s$])((?:\\.|[^\\$\n`])*?[^\\\s$`])\$(?![\d$])/g;

/** Equations that start and end in the same line. */
export function findMath(text: string): MathRange[] {
  return [...text.matchAll(MATH)].map(m => ({ from: m.index!, to: m.index! + m[0].length, tex: (m[1] ?? m[2]).trim(), display: m[1] !== undefined })).filter(m => m.tex);
}

/** The longest equation looked for, in lines: an opening $$ that is never closed must not take the whole note. */
const MAX_LINES = 60;

/** $$ … $$ over several lines, as line numbers (0-based, both included). */
export function findMathBlocks(count: number, line: (i: number) => string): { first: number; last: number; tex: string }[] {
  const out: { first: number; last: number; tex: string }[] = [];
  let fence = '';
  for (let i = 0; i < count; i++) {
    const t = line(i).trim();
    const f = /^(```+|~~~+)/.exec(t);
    if (fence ? t.startsWith(fence) : f) {
      fence = fence ? '' : f![1];
      continue;
    }
    if (fence || !t.startsWith('$$') || t.indexOf('$$', 2) >= 0) continue;
    for (let j = i + 1; j < Math.min(count, i + MAX_LINES); j++) {
      const e = line(j).trim();
      if (!e.endsWith('$$')) continue;
      const lines = [t.slice(2)];
      for (let k = i + 1; k < j; k++) lines.push(line(k));
      lines.push(e.slice(0, -2));
      const tex = lines.filter(l => l.trim()).join('\n').trim();
      if (tex) out.push({ first: i, last: j, tex });
      i = j;
      break;
    }
  }
  return out;
}
