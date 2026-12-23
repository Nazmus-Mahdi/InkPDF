// Formatted text pasted into a note (from a web page, Word, Google Docs, a mail) becomes Markdown, as in Obsidian:
// headings, bold, links, lists, tables, code. Ctrl+Shift+V still pastes the plain words.
import TurndownService from 'turndown';
import { gfm } from '@joplin/turndown-plugin-gfm';

let service: TurndownService | null = null;
const NOT_BOLD = /font-weight:\s*(normal|[1-4]00)/i;

function* ancestors(n: Node) {
  for (let p = n.parentElement; p; p = p.parentElement) yield p;
}

function make(): TurndownService {
  const s = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*', hr: '---' });
  s.use(gfm);
  s.remove(['style', 'script', 'title', 'meta', 'link', 'button', 'noscript'] as any);
  // One space after the dash, not three; lists inside lists by two or three spaces.
  s.addRule('item', {
    filter: 'li',
    replacement: (content, node, options) => {
      const list = node.parentNode as HTMLElement, i = [...list.children].indexOf(node as HTMLElement);
      const mark = list.nodeName === 'OL' ? `${Number(list.getAttribute('start') ?? 1) + i}. ` : `${options.bulletListMarker} `;
      return mark + content.trim().replace(/\n{2,}(?=\s*(?:[-*+]|\d+\.) )/g, '\n').replace(/\n/g, '\n' + ' '.repeat(mark.length)) + (node.nextSibling ? '\n' : '');
    },
  });
  // Google Docs wraps everything in a <b> that isn't bold, and marks real bold with a style.
  s.addRule('notBold', { filter: n => /^(B|STRONG)$/.test(n.nodeName) && NOT_BOLD.test(n.getAttribute('style') ?? ''), replacement: c => c });
  s.addRule('styled', {
    filter: n => n.nodeName === 'SPAN' && /font-weight:\s*(bold|[6-9]00)|font-style:\s*italic/i.test(n.getAttribute('style') ?? '') && !n.closest('h1,h2,h3,h4,h5,h6,em,i') && ![...ancestors(n)].some(a => /^(B|STRONG)$/.test(a.nodeName) && !NOT_BOLD.test(a.getAttribute('style') ?? '')) && !!n.textContent?.trim(),
    replacement: (c, n) => {
      const st = (n as HTMLElement).getAttribute('style') ?? '', b = /font-weight:\s*(bold|[6-9]00)/i.test(st) ? '**' : '', i = /font-style:\s*italic/i.test(st) ? '*' : '';
      return c.replace(/^(\s*)([\s\S]*?)(\s*)$/, `$1${b}${i}$2${i}${b}$3`);
    },
  });
  return s;
}

/** The Markdown for pasted HTML, or null when it has no formatting worth keeping (then the plain text is pasted). */
export function htmlToMarkdown(html: string, plain: string): string | null {
  const doc = new DOMParser().parseFromString(html, 'text/html'), body = doc.body;
  const rich = body.querySelector('h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,em,i,a[href^="http"],pre,hr,s,del')
    ?? [...body.querySelectorAll('b,strong,span')].find(e => /^(B|STRONG)$/.test(e.nodeName) ? !NOT_BOLD.test(e.getAttribute('style') ?? '') : /font-weight:\s*(bold|[6-9]00)|font-style:\s*italic/i.test(e.getAttribute('style') ?? ''));
  if (!rich) return null;
  // Code editors copy coloured code as styled lines: that is code, not formatting.
  if (/font-family:[^;"]*(mono|consolas|courier|menlo)/i.test(body.firstElementChild?.getAttribute('style') ?? '')) return null;
  // Pictures would point at the web page or at the clipboard: leave them out, keep their words.
  for (const img of body.querySelectorAll('img')) if (!/^https?:/i.test(img.getAttribute('src') ?? '')) img.replaceWith(img.alt || '');
  service ??= make();
  const md = service.turndown(body).replace(/\u00a0/g, ' ').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  return md && md !== plain.trim() ? md : null;
}
