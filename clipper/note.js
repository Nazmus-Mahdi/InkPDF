// The note's text and the link that hands it to Ink PDF. No browser parts, so tools/unit.mjs tests it.

const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();
/**
 * A front matter value. Left as it is when YAML reads it back as the same words, so Ink PDF and Obsidian show
 * it without quotes; otherwise in quotes (a JSON string is valid YAML).
 */
export function value(s) {
  const v = oneLine(s);
  const plain = /^[\p{L}\p{N}(“‘]/u.test(v) && !/: | #|:$/.test(v) && !/^(true|false|yes|no|on|off|null|[\d.,:+\-_ex]+)$/i.test(v);
  return plain ? v : JSON.stringify(v);
}

/** "2026-12-23", in the reader's own time zone. */
export function day(d) {
  const two = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** The day a page says it came out, as "2026-12-23"; anything that isn't a date stays as written. */
function published(text) {
  const v = oneLine(text);
  const iso = /^\d{4}-\d{2}-\d{2}(?=$|T| )/.exec(v);
  if (iso) return iso[0];
  const d = new Date(v);
  return !v ? '' : Number.isNaN(d.getTime()) ? value(v) : day(d);
}

/** The whole note: the page's details at the top (front matter), then its text. */
export function buildNote(page, now = new Date()) {
  const top = [`title: ${value(page.title)}`, `source: ${value(page.url)}`];
  if (oneLine(page.author)) top.push(`author: ${value(page.author)}`);
  const out = published(page.published);
  if (out) top.push(`published: ${out}`);
  top.push(`clipped: ${day(now)}`);
  // A website's link to a file on a computer: Chrome wouldn't follow it, so it does nothing in the note either.
  const text = page.markdown.replace(/\]\((<?)file:/gi, ']($1about:blank#');
  // toWellFormed: half an emoji would change on the clipboard, and the app would not know the note.
  return `---\n${top.join('\n')}\n---\n\n${text.replace(/\r\n?/g, '\n').trim()}\n`.toWellFormed();
}

/**
 * The link that tells Ink PDF to save the note it finds on the clipboard. The hash proves to the app
 * that the clipboard holds this note and not something else.
 */
export async function clipLink(title, note) {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(note)));
  const hash = [...sum].map(b => b.toString(16).padStart(2, '0')).join('');
  // Some systems refuse very long links, so a very long title is cut.
  const name = [...oneLine(title)].slice(0, 120).join('').toWellFormed();
  return `inkpdf://clip?name=${encodeURIComponent(name)}&hash=${hash}`;
}
