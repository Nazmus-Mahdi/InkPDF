// Notes mode: what a vault's notes say about each other. Pure functions (no DOM), unit-tested in
// tools/unit.mjs: links ([[wiki links]] and [text](file.md)), tags, headings, link resolution the
// way Obsidian does it (by note name, nearest path wins), backlinks and search.

export interface NoteLink {
  /** What the link points at, as written: "Note", "folder/Note", "paper.pdf". */
  target: string;
  /** After '#': a heading, "^block", or "page=4" for a PDF. */
  sub: string;
  /** The text shown (alias), if any. */
  alias: string;
  /** ![[embed]] */
  embed: boolean;
  /** Offsets in the text. */
  from: number;
  to: number;
}

export interface NoteInfo {
  path: string;
  /** Path inside the vault, forward slashes. */
  rel: string;
  /** File name without .md. */
  name: string;
  text: string;
  mtime: number;
  links: NoteLink[];
  tags: string[];
  headings: { level: number; text: string; line: number }[];
}

/** Ranges of fenced code blocks and inline code, where links and tags don't count. */
function codeRanges(text: string): [number, number][] {
  const out: [number, number][] = [];
  const fence = /^(\s*)(```+|~~~+)[^\n]*\n[\s\S]*?(?:^\1\2[^\n]*$|$(?![\s\S]))/gm;
  for (let m; (m = fence.exec(text)); ) out.push([m.index, m.index + m[0].length]);
  // Inline HTML tags (a colour like <span style="color: #e03131"> is not a tag).
  const html = /<\/?[a-z][^<>\n]*>/gi;
  for (let m; (m = html.exec(text)); ) out.push([m.index, m.index + m[0].length]);
  const inline = /`[^`\n]+`/g;
  for (let m; (m = inline.exec(text)); ) if (!out.some(([a, b]) => m!.index >= a && m!.index < b)) out.push([m.index, m.index + m[0].length]);
  return out;
}
const inCode = (ranges: [number, number][], i: number) => ranges.some(([a, b]) => i >= a && i < b);

/** The front matter block (--- ... ---) at the start, or null. */
export function frontMatter(text: string): { body: string; end: number } | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/.exec(text);
  return m ? { body: m[1], end: m[0].length } : null;
}

export function parseLinks(text: string): NoteLink[] {
  const code = codeRanges(text);
  const out: NoteLink[] = [];
  const wiki = /(!?)\[\[([^\[\]\n|#]*)(?:#([^\[\]\n|]*))?(?:\|([^\[\]\n]*))?\]\]/g;
  for (let m; (m = wiki.exec(text)); ) {
    if (inCode(code, m.index)) continue;
    out.push({ target: m[2].trim(), sub: (m[3] ?? '').trim(), alias: (m[4] ?? '').trim(), embed: m[1] === '!', from: m.index, to: m.index + m[0].length });
  }
  // [text](relative/file.md) and ![alt](picture.png); web links are not note links.
  const md = /(!?)\[([^\]\n]*)\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g;
  for (let m; (m = md.exec(text)); ) {
    if (inCode(code, m.index) || /^[a-z][a-z0-9+.-]*:/i.test(m[3])) continue;
    let href = m[3];
    try { href = decodeURIComponent(href); } catch {}
    const hash = href.indexOf('#');
    out.push({ target: hash >= 0 ? href.slice(0, hash) : href, sub: hash >= 0 ? href.slice(hash + 1) : '', alias: m[2], embed: m[1] === '!', from: m.index, to: m.index + m[0].length });
  }
  return out.sort((a, b) => a.from - b.from);
}

const TAG = /(^|[\s(,;])#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu;

/** Tags in the text (#tag, #nested/tag) and in front matter (tags: [a, b] or a list). Lower case, no '#'. */
export function parseTags(text: string): string[] {
  const set = new Set<string>();
  const fm = frontMatter(text);
  if (fm) {
    const inline = /^tags?:[ \t]*\[?([^\n\]]*)\]?[ \t]*$/m.exec(fm.body);
    if (inline) for (const t of inline[1].split(/[,\s]+/)) if (t.replace(/^#/, '')) set.add(t.replace(/^#/, '').toLowerCase());
    const block = /^tags?:\s*\n((?:\s*-\s*[^\n]+\n?)+)/m.exec(fm.body);
    if (block) for (const l of block[1].split('\n')) { const t = l.replace(/^\s*-\s*/, '').replace(/^#/, '').trim(); if (t) set.add(t.toLowerCase()); }
  }
  const code = codeRanges(text);
  const start = fm?.end ?? 0;
  const body = text.slice(start);
  for (let m; (m = TAG.exec(body)); ) {
    const at = start + m.index + m[1].length;
    if (inCode(code, at)) continue;
    // A heading's "# " has a space, so it never matches; skip links like [[a#b]] and urls.
    const before = text.slice(Math.max(0, at - 2), at);
    if (before.endsWith('[') || before.endsWith('&')) continue;
    set.add(m[2].toLowerCase());
  }
  return [...set];
}

export function parseHeadings(text: string): NoteInfo['headings'] {
  const code = codeRanges(text);
  const out: NoteInfo['headings'] = [];
  let off = 0;
  text.split('\n').forEach((l, line) => {
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l);
    if (m && !inCode(code, off)) out.push({ level: m[1].length, text: m[2], line });
    off += l.length + 1;
  });
  return out;
}

/** A heading as it reads, without its marks: "**Results** of [[Run 2|the run]]" is "Results of the run". */
export function plainText(s: string): string {
  return s.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/(\*\*|__|~~|==)(?=\S)(.+?)(?<=\S)\1/g, '$2').replace(/(^|[^\w*])[*_](?=\S)([^*_]+?)(?<=\S)[*_](?![\w*])/g, '$1$2').replace(/`([^`]+)`/g, '$1').replace(/\*\*|==|~~/g, '').trim() || s;
}

export function noteName(rel: string) {
  return (rel.split('/').pop() ?? rel).replace(/\.(md|markdown)$/i, '');
}

export function makeNote(path: string, rel: string, text: string, mtime = 0): NoteInfo {
  return { path, rel, name: noteName(rel), text, mtime, links: parseLinks(text), tags: parseTags(text), headings: parseHeadings(text) };
}

const lc = (s: string) => s.toLowerCase();
const dirOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');

/**
 * Finds what a link points at, among the vault's files (rel paths). Like Obsidian: a bare name
 * matches any file with that name (".md" may be left out); with a path, the end of the path must
 * match; when several match, the one nearest the linking note wins, then the shortest path.
 */
export function resolveLink(target: string, fromRel: string, files: string[]): string | null {
  let t = target.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!t) return fromRel;
  // A relative markdown link: resolve against the note's folder first.
  if (t.startsWith('../') || t.startsWith('./')) {
    const parts = dirOf(fromRel).split('/').filter(Boolean);
    for (const p of t.split('/')) {
      if (p === '..') parts.pop();
      else if (p !== '.') parts.push(p);
    }
    t = parts.join('/');
  }
  t = t.replace(/^\/+/, '');
  const want = lc(t);
  const withMd = /\.[a-z0-9]{1,5}$/i.test(t) && !/\.(md|markdown)$/i.test(t) ? null : want.replace(/\.(md|markdown)$/, '') + '.md';
  const matches = files.filter(f => {
    const l = lc(f);
    for (const w of withMd ? [withMd, want] : [want]) if (l === w || l.endsWith('/' + w)) return true;
    return false;
  });
  if (!matches.length) return null;
  const here = dirOf(fromRel);
  const near = (f: string) => {
    // How many folders the note and the match share (more is nearer).
    const a = here.split('/').filter(Boolean), b = dirOf(f).split('/').filter(Boolean);
    let i = 0;
    while (i < a.length && i < b.length && lc(a[i]) === lc(b[i])) i++;
    return i * 1000 - b.length * 10 - f.length / 1000;
  };
  return matches.sort((x, y) => near(y) - near(x))[0];
}

/** Notes that link to `rel`, with the line around each link. */
export function backlinks(rel: string, notes: NoteInfo[], files: string[]): { note: NoteInfo; lines: string[] }[] {
  const out: { note: NoteInfo; lines: string[] }[] = [];
  for (const n of notes) {
    if (n.rel === rel) continue;
    const hits = n.links.filter(l => !l.target.startsWith('#') && resolveLink(l.target, n.rel, files) === rel);
    if (!hits.length) continue;
    const lines = [...new Set(hits.map(h => lineAt(n.text, h.from)))];
    out.push({ note: n, lines });
  }
  return out.sort((a, b) => a.note.name.localeCompare(b.note.name));
}

/** Notes that mention this note's name as plain text without linking it ("Unlinked mentions"). */
export function unlinkedMentions(note: NoteInfo, notes: NoteInfo[]): { note: NoteInfo; lines: string[] }[] {
  if (note.name.length < 3) return [];
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])${note.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu');
  const out: { note: NoteInfo; lines: string[] }[] = [];
  for (const n of notes) {
    if (n.rel === note.rel) continue;
    const lines = n.text.split('\n').filter(l => re.test(l) && !/\[\[[^\]]*\]\]/.test(l.replace(re, '')) && !l.includes('[[' + note.name));
    if (lines.length) out.push({ note: n, lines: lines.slice(0, 3).map(l => l.trim()) });
  }
  return out;
}

export function lineAt(text: string, i: number) {
  const a = text.lastIndexOf('\n', i - 1) + 1;
  const b = text.indexOf('\n', i);
  return text.slice(a, b < 0 ? text.length : b).trim();
}

export interface SearchHit {
  note: NoteInfo;
  /** Matched in the name. */
  inName: boolean;
  /** Lines that match, with the matched part's offsets. */
  lines: { text: string; line: number; at: [number, number][] }[];
}

/**
 * Searches all notes. Words must all appear (any order); "quoted phrases" match as a whole;
 * tag:#x or #x keeps notes with that tag (or a nested tag under it); path:x keeps notes whose path
 * contains x. Case-insensitive.
 */
export function search(query: string, notes: NoteInfo[]): SearchHit[] {
  const terms: string[] = [], tags: string[] = [], paths: string[] = [];
  for (const m of query.matchAll(/(tag:|path:)?(?:"([^"]+)"|(\S+))/gi)) {
    const v = (m[2] ?? m[3] ?? '').toLowerCase();
    if (!v) continue;
    if (m[1]?.toLowerCase() === 'tag:' || (!m[1] && v.startsWith('#') && v.length > 1)) tags.push(v.replace(/^#/, ''));
    else if (m[1]?.toLowerCase() === 'path:') paths.push(v);
    else terms.push(v);
  }
  if (!terms.length && !tags.length && !paths.length) return [];
  const out: SearchHit[] = [];
  for (const n of notes) {
    if (tags.some(t => !n.tags.some(x => x === t || x.startsWith(t + '/')))) continue;
    if (paths.some(p => !n.rel.toLowerCase().includes(p))) continue;
    const name = n.name.toLowerCase(), body = n.text.toLowerCase();
    if (terms.some(t => !name.includes(t) && !body.includes(t))) continue;
    const lines: SearchHit['lines'] = [];
    const src = n.text.split('\n');
    for (let i = 0; i < src.length && lines.length < 6; i++) {
      const l = src[i].toLowerCase();
      const at: [number, number][] = [];
      for (const t of [...terms, ...tags.map(x => '#' + x)]) {
        for (let j = l.indexOf(t); j >= 0; j = l.indexOf(t, j + t.length)) at.push([j, j + t.length]);
      }
      if (at.length) lines.push({ text: src[i], line: i, at: at.sort((a, b) => a[0] - b[0]) });
    }
    out.push({ note: n, inName: terms.some(t => name.includes(t)), lines });
  }
  // Name matches first, then by how many lines matched.
  return out.sort((a, b) => Number(b.inName) - Number(a.inName) || b.lines.length - a.lines.length || a.note.name.localeCompare(b.note.name));
}

/** Fuzzy match for the quick switcher: all letters in order. Lower is better, -1 = no match. */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, ''), t = text.toLowerCase();
  if (!q) return 0;
  const exact = t.indexOf(q);
  if (exact >= 0) return exact === 0 ? 0 : 1 + exact / 100;
  let i = 0, last = -1, gaps = 0;
  for (const c of q) {
    const j = t.indexOf(c, last + 1);
    if (j < 0) return -1;
    if (last >= 0) gaps += j - last - 1;
    last = j;
    i++;
  }
  return 10 + gaps;
}

/** All tags with how many notes use them, most used first. */
export function tagCounts(notes: NoteInfo[]): [string, number][] {
  const m = new Map<string, number>();
  for (const n of notes) for (const t of n.tags) m.set(t, (m.get(t) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/**
 * Updates links after a note is renamed or moved, like Obsidian's "Automatically update internal
 * links". Returns the new text, or null when nothing changed.
 */
export function relink(text: string, fromRel: string, oldRel: string, newRel: string, filesBefore: string[]): string | null {
  const links = parseLinks(text).filter(l => resolveLink(l.target, fromRel, filesBefore) === oldRel);
  if (!links.length) return null;
  const newName = noteName(newRel);
  const isNote = /\.(md|markdown)$/i.test(newRel);
  let out = text;
  for (const l of links.sort((a, b) => b.from - a.from)) {
    const src = text.slice(l.from, l.to);
    let rep: string;
    if (src.startsWith('[[') || src.startsWith('![[')) {
      // Keep the short form when the name alone still finds the note.
      const filesAfter = filesBefore.map(f => (f === oldRel ? newRel : f));
      const short = isNote ? newName : newRel.split('/').pop()!;
      const target = resolveLink(short, fromRel, filesAfter) === newRel ? short : isNote ? newRel.replace(/\.(md|markdown)$/i, '') : newRel;
      rep = `${l.embed ? '!' : ''}[[${target}${l.sub ? '#' + l.sub : ''}${l.alias ? '|' + l.alias : ''}]]`;
    } else {
      const fromDir = dirOf(fromRel).split('/').filter(Boolean), to = newRel.split('/');
      let i = 0;
      while (i < fromDir.length && i < to.length - 1 && fromDir[i] === to[i]) i++;
      const relPath = [...fromDir.slice(i).map(() => '..'), ...to.slice(i)].join('/');
      const href = encodeURI(relPath) + (l.sub ? '#' + l.sub : '');
      rep = `${l.embed ? '!' : ''}[${l.alias}](${href})`;
    }
    out = out.slice(0, l.from) + rep + out.slice(l.to);
  }
  return out;
}
