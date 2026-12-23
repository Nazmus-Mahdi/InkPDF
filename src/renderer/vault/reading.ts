// Notes mode: Reading view. Markdown to HTML with markdown-it (raw HTML off, so a note can't run
// anything), plus Obsidian's [[wiki links]], ![[embeds]], #tags and - [ ] checklists.
import MarkdownIt from 'markdown-it';
import { frontMatter } from './model';
import { safeTag } from './format';
import { findMath, findMathBlocks } from './mathText';
import { isWebPicture, pictureTarget, pictureWidth, splitAlt } from './pictures';

const md = new MarkdownIt({ html: false, linkify: true, breaks: true, typographer: false });

const esc = (v: string | number) => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// [[target#sub|alias]] and ![[embed]]
md.inline.ruler.before('link', 'wikilink', (state, silent) => {
  const src = state.src.slice(state.pos);
  const m = /^(!?)\[\[([^\[\]\n|#]*)(?:#([^\[\]\n|]*))?(?:\|([^\[\]\n]*))?\]\]/.exec(src);
  if (!m) return false;
  if (!silent) {
    const tok = state.push('wikilink', '', 0);
    tok.meta = { embed: m[1] === '!', target: m[2].trim(), sub: (m[3] ?? '').trim(), alias: (m[4] ?? '').trim() };
  }
  state.pos += m[0].length;
  return true;
});

// $E = mc^2$ and $$…$$: drawn by the view (fillMath). Before 'escape', so TeX keeps its backslashes.
const mathHtml = (tex: string, display: boolean) => `<span class="md-math${display ? ' display' : ''}" data-tex="${esc(tex)}">${esc(tex)}</span>`;
md.inline.ruler.before('escape', 'math', (state, silent) => {
  if (state.src.charCodeAt(state.pos) !== 0x24) return false;
  const end = state.src.indexOf('\n', state.pos), line = state.src.slice(Math.max(0, state.pos - 1), end < 0 ? undefined : end);
  const m = findMath(line).find(m => m.from === (state.pos ? 1 : 0));
  if (!m) return false;
  if (!silent) state.push('html_inline', '', 0).content = mathHtml(m.tex, m.display);
  state.pos += m.to - m.from;
  return true;
});
md.block.ruler.before('fence', 'math_block', (state, start, end, silent) => {
  const line = (i: number) => state.src.slice(state.bMarks[start + i] + state.tShift[start + i], state.eMarks[start + i]);
  if (!line(0).startsWith('$$')) return false;
  const b = findMathBlocks(end - start, line)[0];
  if (!b || b.first !== 0) return false;
  if (!silent) {
    const tok = state.push('html_block', '', 0);
    tok.content = `<p>${mathHtml(b.tex, true)}</p>\n`;
    tok.map = [start, start + b.last + 1];
    state.line = start + b.last + 1;
  }
  return true;
}, { alt: ['paragraph', 'blockquote', 'list'] });

// ==highlight== (Obsidian)
md.inline.ruler.before('emphasis', 'highlight', (state, silent) => {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x3d || state.src.charCodeAt(start + 1) !== 0x3d) return false;
  const end = state.src.indexOf('==', start + 2);
  if (end < 0 || end === start + 2 || state.src.slice(start + 2, end).includes('\n')) return false;
  if (!silent) {
    state.push('mark_open', 'mark', 1);
    const max = state.posMax;
    state.pos = start + 2;
    state.posMax = end;
    state.md.inline.tokenize(state);
    state.posMax = max;
    state.push('mark_close', 'mark', -1);
  }
  state.pos = end + 2;
  return true;
});

// The few inline HTML tags notes use for colour and size (<span style>, <mark style>, <u>, <sub>, <sup>).
// Raw HTML stays off: only these are let through, with only colour and size styles kept.
md.inline.ruler.before('html_inline', 'safe_html', (state, silent) => {
  if (state.src.charCodeAt(state.pos) !== 0x3c) return false;
  const t = safeTag(state.src.slice(state.pos));
  if (!t) return false;
  if (!silent) state.push('html_inline', '', 0).content = t.html;
  state.pos += t.length;
  return true;
});

// #tags (not headings: those have a space after '#')
md.inline.ruler.after('wikilink', 'tag', (state, silent) => {
  if (state.src[state.pos] !== '#') return false;
  const prev = state.pos > 0 ? state.src[state.pos - 1] : ' ';
  if (!/[\s(,;]/.test(prev)) return false;
  const m = /^#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/u.exec(state.src.slice(state.pos));
  if (!m) return false;
  if (!silent) state.push('tag', '', 0).content = m[1];
  state.pos += m[0].length;
  return true;
});

export interface RenderHost {
  exists(target: string): boolean;
}

let host: RenderHost = { exists: () => true };

/** A picture: from the web as it is, from the notes folder loaded by the view (data-embed), not by the page. */
const embedHtml = (target: string, alt: string, width: number | null) =>
  `<span class="md-embed"><img ${isWebPicture(target) ? 'src' : 'data-embed'}="${esc(target)}" alt="${esc(alt || target)}"${width ? ` width="${width}"` : ''}></span>`;

md.renderer.rules.wikilink = (tokens, i) => {
  const { embed, target, sub, alias } = tokens[i].meta as { embed: boolean; target: string; sub: string; alias: string };
  if (embed && /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(target)) {
    const width = pictureWidth(alias);
    return embedHtml(target, width === null ? alias : '', width);
  }
  const shown = alias || (target ? target.split('/').pop()! : '') + (sub ? (target ? ' › ' : '') + sub.replace(/^page=/, 'page ') : '');
  const missing = !!target && !host.exists(target);
  return `<a class="md-wikilink${missing ? ' missing' : ''}" data-target="${esc(target)}" data-sub="${esc(sub)}">${esc(shown || target)}</a>`;
};
md.renderer.rules.tag = (tokens, i) => `<a class="md-tag" data-tag="#${esc(tokens[i].content)}">#${esc(tokens[i].content)}</a>`;

// Links to other notes/files inside the vault open in the app; web links open in the browser.
const defaultLink = md.renderer.rules.link_open ?? ((tokens, i, opts, _env, self) => self.renderToken(tokens, i, opts));
md.renderer.rules.link_open = (tokens, i, opts, env, self) => {
  const href = String(tokens[i].attrGet('href') ?? '');
  if (!/^[a-z][a-z0-9+.-]*:/i.test(href) || /^file:/i.test(href)) {
    tokens[i].attrSet('data-href', href);
    tokens[i].attrSet('href', '#');
    tokens[i].attrJoin('class', 'md-mdlink');
  }
  return defaultLink(tokens, i, opts, env, self);
};
// ![alt|300](picture.png)
md.renderer.rules.image = (tokens, i) => {
  const { alt, width } = splitAlt(tokens[i].content);
  return embedHtml(pictureTarget(String(tokens[i].attrGet('src') ?? '')), alt, width);
};

/** Notes' front matter shows as a small properties table, like Obsidian. */
function properties(body: string): string {
  const rows: string[] = [];
  let key = '';
  for (const line of body.split(/\r?\n/)) {
    const kv = /^([\w -]+):\s*(.*)$/.exec(line);
    if (kv) {
      key = kv[1];
      rows.push(`<tr><th>${esc(key)}</th><td>${esc(kv[2].replace(/^\[|\]$/g, ''))}</td></tr>`);
    } else if (/^\s*-\s+/.test(line) && rows.length) {
      const v = line.replace(/^\s*-\s+/, '');
      rows[rows.length - 1] = rows[rows.length - 1].replace(/<td>(.*)<\/td>/, (_m, a) => `<td>${a ? a + ', ' : ''}${esc(v)}</td>`);
    }
  }
  return rows.length ? `<table class="md-props">${rows.join('')}</table>` : '';
}

export function renderNote(text: string, h: RenderHost): string {
  host = h;
  const fm = frontMatter(text);
  const body = fm ? text.slice(fm.end) : text;
  let html = (fm ? properties(fm.body) : '') + md.render(body);
  // - [ ] / - [x] checklists
  let n = 0;
  html = html.replace(/<li>\s*(<p>)?\[([ xX])\]\s?/g, (_m, p, x) => `<li class="task${x.trim() ? ' done' : ''}">${p ?? ''}<input type="checkbox" class="md-check" data-task="${n++}"${x.trim() ? ' checked' : ''}> `);
  return html;
}

/** Ticks or unticks the nth checklist item (as numbered by renderNote) in the Markdown. */
export function toggleTask(text: string, n: number): string {
  let i = 0, fence = false;
  const lines = text.split('\n');
  for (let l = 0; l < lines.length; l++) {
    if (/^\s*(```|~~~)/.test(lines[l])) fence = !fence;
    if (fence) continue;
    const m = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/.exec(lines[l]);
    if (!m) continue;
    if (i++ === n) {
      lines[l] = m[1] + (m[2].trim() ? '[ ]' : '[x]') + lines[l].slice(m[0].length);
      return lines.join('\n');
    }
  }
  return text;
}
