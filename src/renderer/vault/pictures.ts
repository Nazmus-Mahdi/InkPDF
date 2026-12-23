// Pictures in a note: ![[photo.png]], ![[photo.png|300]] and ![text|300](photo.png). Pure text work,
// shared by the editor and the reading view (unit-tested).

/** The width after the | of an embed ("300" or "300x200", like Obsidian), or null when it is a caption. */
export function pictureWidth(s: string): number | null {
  const m = /^\s*(\d{2,4})(?:\s*x\s*\d{1,4})?\s*$/i.exec(s);
  return m ? Number(m[1]) : null;
}

/** "A photo|300" → the caption and the width. */
export function splitAlt(alt: string): { alt: string; width: number | null } {
  const i = alt.lastIndexOf('|');
  const width = pictureWidth(alt.slice(i + 1));
  if (width === null) return { alt: alt.trim(), width };
  return { alt: i < 0 ? '' : alt.slice(0, i).trim(), width };
}

/** The address in ![](…) as something to load: a web address, or the name of a file in the notes folder. */
export function pictureTarget(src: string): string {
  const s = src.trim().replace(/^<([\s\S]*)>$/, '$1');
  // Pages are only allowed to load pictures over https; sites with http pictures have them there too.
  if (/^http:/i.test(s)) return 'https:' + s.slice(5);
  if (isWebPicture(s)) return s;
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Sets (or with null takes away) the width in a picture's text: `![[a.png]]` → `![[a.png|300]]`,
 * `![text](a.png)` → `![text|300](a.png)`. A caption stays.
 */
export function withWidth(embed: string, width: number | null): string {
  const w = width === null ? '' : `|${Math.round(width)}`;
  const wiki = /^!\[\[([^\]|]*)(?:\|([^\]]*))?\]\]$/.exec(embed);
  if (wiki) return `![[${wiki[1]}${wiki[2] !== undefined && pictureWidth(wiki[2]) === null && !w ? '|' + wiki[2] : w}]]`;
  const md = /^!\[((?:[^\[\]]|\[[^\]]*\])*)\]\(/.exec(embed);
  if (!md) return embed;
  return `![${splitAlt(md[1]).alt}${w}](${embed.slice(md[0].length)}`;
}

/** The pictures in a line of text: where each one's text starts and ends. */
export function picturesInLine(line: string): { from: number; to: number }[] {
  return [...line.matchAll(/!\[\[[^\]\n]+\]\]|!\[(?:[^\[\]\n]|\[[^\]\n]*\])*\]\((?:<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\)/g)].map(m => ({ from: m.index!, to: m.index! + m[0].length }));
}

export const isWebPicture = (target: string) => /^(https:|data:image\/)/i.test(target);
