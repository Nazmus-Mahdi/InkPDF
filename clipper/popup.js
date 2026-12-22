// The popup: reads the open tab, shows the note, and on Save hands it to Ink PDF.
import { buildNote, clipLink } from './note.js';

const $ = id => document.getElementById(id);
/** The app doesn't open notes over 8 MB (MAX_NOTE_BYTES in src/main/vault.ts). */
const MAX_BYTES = 8 * 1024 * 1024;
let tab, page;

function say(text) {
  $('note').hidden = true;
  $('message').hidden = false;
  $('message').textContent = text;
}

async function read() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const target = { tabId: tab.id };
    const [r] = await chrome.scripting.executeScript({ target, files: ['vendor/defuddle.js', 'page.js'] });
    page = r?.result;
  } catch {
    // Chrome's own pages, the Web Store, and pages that didn't load can't be read.
    return say('Chrome doesn’t let extensions read this page.');
  }
  if (page?.error === 'pdf') return say('This is a PDF. Download it and open it in Ink PDF.');
  if (!page || page.error) return say('This page couldn’t be read. Reload it and try again.');
  if (!page.markdown) return say('No text was found on this page. Select the part you want, then click the button again.');

  $('title').value = page.title;
  $('about').textContent = [new URL(page.url).hostname || 'This computer', page.author].filter(Boolean).join(' · ');
  $('preview').textContent = page.markdown;
  $('where').textContent = page.selected ? 'Only your selection, in clippings' : 'In clippings';
  $('message').hidden = true;
  $('note').hidden = false;
  $('save').focus();
}

async function save() {
  if ($('save').disabled) return;
  $('save').disabled = true;
  const title = $('title').value.trim() || page.title;
  const note = buildNote({ ...page, title });
  try {
    if (new TextEncoder().encode(note).length > MAX_BYTES) return say('This page is too big for a note. Select a part of it, then click the button again.');
    await navigator.clipboard.writeText(note);
    // Chrome asks "Open Ink PDF?" the first time. The page itself stays where it is.
    await chrome.tabs.update(tab.id, { url: await clipLink(title, note) });
    say('Sent to Ink PDF.');
  } catch (err) {
    say('The note couldn’t be sent: ' + (err?.message ?? err));
  }
}

$('save').addEventListener('click', save);
$('title').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) save(); });
read();
