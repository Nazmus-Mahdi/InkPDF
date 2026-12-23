// Word count of a note: what a reader sees, not the Markdown marks. Pure, unit-tested in tools/unit.mjs.
import { frontMatter } from './model';

/** The words a reader sees: no front matter, links' addresses, embeds, HTML tags or marks. */
export function plainText(md: string): string {
  const fm = frontMatter(md);
  return (fm ? md.slice(fm.end) : md)
    .replace(/^\s*(```|~~~).*$/gm, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[\[[^\]\n]*\]\]/g, '')
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '')
    .replace(/\[\[(?:[^\]\n|]*\|)?([^\]\n]*)\]\]/g, '$1')
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/<\/?[a-z][^<>\n]*>/gi, '')
    .replace(/^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/gm, '')
    .replace(/^(\s*)(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, '$1')
    .replace(/^\s*(?:>\s*)+/gm, '')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/(\*\*|__|==|~~|`)/g, '');
}

export interface Count { words: number; chars: number }

/** Words in any script (Chinese, Japanese and Korean letters count one by one) and characters without line ends. */
export function countWords(md: string): Count {
  const text = plainText(md);
  const words = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}][\p{L}\p{N}\p{M}\u200c\u200d]*(?:[.,'’_/-][\p{L}\p{N}][\p{L}\p{N}\p{M}\u200c\u200d]*)*/gu) ?? [];
  return { words: words.length, chars: [...text.replace(/\s*\n\s*/g, '\n').trim()].filter(c => c !== '\n').length };
}

/** "1,204 words", or "12 of 1,204 words" with a selection. */
export function countLabel(all: Count, sel: Count | null): string {
  const n = (v: number) => v.toLocaleString('en');
  return sel ? `${n(sel.words)} of ${n(all.words)} words` : all.words === 1 ? '1 word' : `${n(all.words)} words`;
}
