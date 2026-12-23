// The page a note is exported from (see main/notePdf.ts): the reading view on white paper, with every
// picture inside it, so nothing depends on the app or the notes folder.
import { fillMath } from './math';
import { icon } from '../ui/dom';
import { frontMatter } from './model';
import { renderNote } from './reading';

/** The colours of callouts on white paper (as in styles.css). */
const CALLOUTS = `.callout { margin: 0.8em 0; padding: 7pt 10pt; border-radius: 5pt; background: #eef4fb; break-inside: avoid; }
.callout-title { display: flex; align-items: center; gap: 5pt; font-weight: 600; color: #0f5ca8; list-style: none; } .callout-ic { display: inline-flex; }
.callout > :last-child { margin-bottom: 0; }
` + ([['teal', '#e8f6f4', '#0b7a6b'], ['purple', '#f3effc', '#6b46c1'], ['green', '#eaf6ec', '#1f7a33'], ['amber', '#fdf6e3', '#8f6a00'], ['orange', '#fdf0e6', '#b45309'], ['red', '#fcecee', '#b3243c'], ['grey', '#f2f3f5', '#5b5f6b']].map(([n, bg, fg]) => `.callout-${n} { background: ${bg}; } .callout-${n} > .callout-title { color: ${fg}; }`).join('\n'));

const CSS = `
@page { size: auto; }
html { font: 11pt/1.55 "Segoe UI", "Nirmala UI", "Noto Sans", "Noto Sans Bengali", system-ui, sans-serif; color: #1b1b1f; -webkit-print-color-adjust: exact; }
body { margin: 0; overflow-wrap: break-word; }
h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1.3em 0 0.45em; break-after: avoid; }
h1 { font-size: 17pt; } h2 { font-size: 14pt; } h3 { font-size: 12pt; } h4, h5, h6 { font-size: 11pt; }
h1.title { font-size: 21pt; margin: 0 0 0.7em; }
p { margin: 0.55em 0; orphans: 2; widows: 2; }
a { color: #0f5ca8; } .note-link { color: inherit; }
img { max-width: 100%; max-height: 235mm; } .md-embed { display: block; margin: 0.7em 0; break-inside: avoid; } .md-pdfpic img { border: 0.6pt solid #d5d8df; } .md-pdfpic .note-link { display: block; font-size: 9.5pt; color: #5b5f6b; }
ul, ol { padding-left: 1.6em; } li { margin: 0.2em 0; }
li.task { list-style: none; margin-left: -1.3em; } li.task.done { color: #6b6b75; text-decoration: line-through; }
input[type=checkbox] { width: 10pt; height: 10pt; margin: 0 5pt 0 0; vertical-align: -1pt; }
table { border-collapse: collapse; margin: 0.8em 0; font-size: 10pt; } tr { break-inside: avoid; } thead { display: table-header-group; }
th, td { border: 0.6pt solid #b9bcc5; padding: 3pt 7pt; text-align: left; } th { background: #f1f2f5; }
code { font: 0.9em "Cascadia Mono", Consolas, monospace; background: #f1f2f5; padding: 0 3pt; border-radius: 3pt; }
pre { background: #f5f6f8; border-radius: 4pt; padding: 8pt 10pt; white-space: pre-wrap; } pre code { background: none; padding: 0; }
blockquote { margin: 0.7em 0; padding: 0 0 0 11pt; border-left: 2.5pt solid #0f6cbd; color: #4a4a55; }
mark { background: #fff1a0; color: inherit; } hr { border: 0; border-top: 0.6pt solid #b9bcc5; margin: 1.3em 0; }
.md-math.display { display: block; text-align: center; margin: 0.9em 0; break-inside: avoid; } .md-math svg { max-width: 100%; }
${CALLOUTS}
.md-note { display: block; margin: 0.8em 0; padding-left: 10pt; border-left: 2pt solid #d5d8df; }
.footnote-ref a { text-decoration: none; } .footnotes { font-size: 9.5pt; color: #4a4a55; } .footnotes-sep { margin-top: 2em; } .footnote-backref { display: none; }
.md-tag { color: #0f5ca8; } .md-missing { color: #8b8b95; font-style: italic; }
`;

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The whole page as HTML text. `picture` gives a picture's data URL, or null when it can't be found. */
export async function exportPage(text: string, name: string, picture: (target: string) => Promise<string | null>, note: (target: string, sub: string) => string | null = () => null): Promise<string> {
  const fm = frontMatter(text);
  const doc = new DOMParser().parseFromString(renderNote(fm ? text.slice(fm.end) : text, { exists: () => true }), 'text/html');
  // Notes inside the note, three deep at most (they can be inside each other).
  for (let depth = 0; depth < 3; depth++) {
    for (const el of doc.querySelectorAll<HTMLElement>('.md-note[data-note]')) {
      const inner = note(el.dataset.note!, el.dataset.sub ?? '');
      el.innerHTML = inner === null ? `<span class="md-missing">Can’t find ${esc(el.dataset.note!)}</span>` : renderNote(inner, { exists: () => true });
      el.removeAttribute('data-note');
    }
  }
  for (const el of doc.querySelectorAll('.md-note[data-note]')) el.remove();
  for (const el of doc.querySelectorAll<HTMLElement>('.callout-ic')) el.innerHTML = icon(el.dataset.icon!, 14).outerHTML;
  // Paper can't be unfolded.
  for (const el of doc.querySelectorAll('details')) el.setAttribute('open', '');
  for (const img of doc.querySelectorAll<HTMLImageElement>('img[data-embed]')) {
    const url = await picture(img.dataset.embed!);
    if (url) img.src = url;
    else {
      const s = doc.createElement('span');
      s.className = 'md-missing';
      s.textContent = `Can’t find ${img.dataset.embed}`;
      img.replaceWith(s);
    }
    img.removeAttribute('data-embed');
  }
  await fillMath(doc);
  // Links to other notes and files lead nowhere from a PDF: only their words stay. Web links work.
  for (const a of doc.querySelectorAll('a.md-wikilink, a.md-mdlink, a.md-tag')) {
    const s = doc.createElement('span');
    s.className = a.classList.contains('md-tag') ? 'md-tag' : 'note-link';
    s.append(...a.childNodes);
    a.replaceWith(s);
  }
  // The note's name on top, unless the note already starts with it.
  const first = doc.body.firstElementChild;
  if (first?.tagName === 'H1' && first.textContent!.trim().toLowerCase() === name.trim().toLowerCase()) first.className = 'title';
  else {
    const t = doc.createElement('h1');
    t.className = 'title';
    t.textContent = name;
    doc.body.prepend(t);
  }
  return `<!doctype html><html lang="und"><head><meta charset="utf-8"><title>${esc(name)}</title><style>${CSS}</style></head><body>${doc.body.innerHTML}</body></html>`;
}
