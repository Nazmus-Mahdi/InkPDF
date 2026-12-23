// Merging two notes and moving part of a note into a new one: the text work. Pure functions,
// unit-tested in tools/unit.mjs; NotesView asks, reads and writes.
import { frontMatter, parseLinks, resolveLink } from './model';

const dirOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');

/**
 * Text that moves from one note to another keeps its links working: a link that would find
 * another file (or none) from the new place is written with its full path.
 */
export function rebase(text: string, fromRel: string, toRel: string, files: string[]): string {
  let out = text;
  for (const l of parseLinks(text).sort((a, b) => b.from - a.from)) {
    // [[#Heading]] pointed at the old note itself.
    if (!l.target) continue;
    const rel = resolveLink(l.target, fromRel, files);
    if (!rel || resolveLink(l.target, toRel, files) === rel) continue;
    const src = text.slice(l.from, l.to), sub = l.sub ? '#' + l.sub : '';
    let rep: string;
    if (/^!?\[\[/.test(src)) rep = `${l.embed ? '!' : ''}[[${rel.replace(/\.(md|markdown)$/i, '')}${sub}${l.alias ? '|' + l.alias : ''}]]`;
    else {
      const from = dirOf(toRel).split('/').filter(Boolean), to = rel.split('/');
      let i = 0;
      while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
      rep = `${l.embed ? '!' : ''}[${l.alias}](${encodeURI([...from.slice(i).map(() => '..'), ...to.slice(i)].join('/'))}${sub})`;
    }
    out = out.slice(0, l.from) + rep + out.slice(l.to);
  }
  return out;
}

/** Properties (front matter) as [key, its lines]. */
function props(body: string): [string, string[]][] {
  const out: [string, string[]][] = [];
  for (const line of body.split('\n')) {
    const m = /^([\w -]+):/.exec(line);
    if (m) out.push([m[1], [line]]);
    else if (out.length) out[out.length - 1][1].push(line);
  }
  return out;
}

const tagList = (lines: string[]) => lines.join('\n').replace(/^tags?:/, '').split(/[\s,[\]]+/).map(t => t.replace(/^#|^-$/g, '').replace(/^["']|["']$/g, '')).filter(Boolean);

/**
 * `source` added at the end of `target`, under a heading with its name. The target's properties
 * win; ones only the source has are kept, and tags are joined.
 */
export function mergeText(target: string, source: string, sourceName: string): string {
  const a = frontMatter(target), b = frontMatter(source);
  const bodyA = (a ? target.slice(a.end) : target).trimEnd(), bodyB = (b ? source.slice(b.end) : source).trim();
  let head = a ? target.slice(0, a.end) : '';
  if (b) {
    const pa = a ? props(a.body) : [], pb = props(b.body);
    const isTags = (k: string) => /^tags?$/i.test(k);
    const ta = pa.find(p => isTags(p[0])), tb = pb.find(p => isTags(p[0]));
    if (ta && tb) {
      const both = [...new Set([...tagList(ta[1]), ...tagList(tb[1])])];
      ta[1] = [`${ta[0]}: [${both.join(', ')}]`];
    }
    const extra = pb.filter(p => !(ta && isTags(p[0])) && !pa.some(q => q[0].toLowerCase() === p[0].toLowerCase()));
    head = `---\n${[...pa, ...extra].flatMap(p => p[1]).join('\n')}\n---\n`;
    if (a && /^\s*\n/.test(target.slice(a.end))) head += '\n';
  }
  // A source that starts with its own name as a heading doesn't get it twice.
  const first = /^#{1,6}\s+(.+?)\s*#*\s*(?:\n|$)/.exec(bodyB);
  const added = first && first[1].trim().toLowerCase() === sourceName.toLowerCase() ? bodyB : `# ${sourceName}${bodyB ? '\n\n' + bodyB : ''}`;
  const lead = a && head.endsWith('\n\n') ? bodyA.replace(/^\n+/, '') : bodyA;
  return `${head}${lead}${lead.trim() ? '\n\n' : ''}${added}\n`;
}

/** The section around an offset: from its heading to the next heading of the same or a higher level. Null above the first heading. */
export function sectionAt(text: string, pos: number): { from: number; to: number; title: string } | null {
  const heads: { at: number; level: number; title: string }[] = [];
  let off = 0, fence = false;
  for (const l of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(l)) fence = !fence;
    const m = fence ? null : /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l);
    if (m) heads.push({ at: off, level: m[1].length, title: m[2] });
    off += l.length + 1;
  }
  const i = heads.findLastIndex(x => x.at <= pos);
  if (i < 0) return null;
  const next = heads.slice(i + 1).find(x => x.level <= heads[i].level);
  return { from: heads[i].at, to: next ? next.at : text.length, title: heads[i].title };
}

/** A name for the note made from this text: its first heading, or its first words. */
export function nameFor(text: string): string {
  const h = /^#{1,6}\s+(.+?)\s*#*\s*$/m.exec(text.trimStart().split('\n')[0]);
  const plain = (h ? h[1] : text.trim().split('\n')[0]).replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/[*_=~`#>|[\]]/g, '').replace(/^[-+\d.)\s]+/, '').trim();
  return h ? plain.slice(0, 80) : plain.split(/\s+/).slice(0, 7).join(' ').slice(0, 60);
}

/** The new note's text: a first heading that only repeats its name is left out (the name shows above the note). */
export function movedText(text: string, name: string): string {
  const t = text.replace(/^\n+/, '').trimEnd();
  const m = /^#{1,6}\s+(.+?)\s*#*\s*(?:\n+|$)/.exec(t);
  return (m && m[1].trim().toLowerCase() === name.trim().toLowerCase() ? t.slice(m[0].length) : t) + '\n';
}
