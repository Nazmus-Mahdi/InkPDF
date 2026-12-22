// Web clips: the Chrome extension in clipper/ puts a note on the clipboard and opens an
// inkpdf://clip link. This file only reads the link (no Electron here, so tools/unit.mjs can test it).
import { createHash } from 'node:crypto';

export const CLIP_SCHEME = 'inkpdf';

export interface ClipLink {
  /** The note's name (the page title). */
  name: string;
  /** SHA-256 of the note's text, in hex. */
  hash: string;
}

/** The inkpdf: link among the command line's arguments, or null. */
export function clipArg(argv: string[]): string | null {
  return argv.find(a => /^inkpdf:/i.test(a)) ?? null;
}

/** Reads inkpdf://clip?name=…&hash=…, or null when it isn't a clip link. */
export function parseClipLink(link: string): ClipLink | null {
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    return null;
  }
  if (u.protocol !== CLIP_SCHEME + ':' || u.hostname !== 'clip') return null;
  const hash = (u.searchParams.get('hash') ?? '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  return { name: u.searchParams.get('name') ?? '', hash };
}

/** Windows turns \n into \r\n on the clipboard, so line ends don't count. */
export const clipText = (text: string) => text.replace(/\r\n?/g, '\n');

/**
 * True when this text is the note the link speaks of. Any web page can open an inkpdf: link, and
 * without this check it could have whatever is on the clipboard (a password, say) written to a file.
 */
export function isClip(link: ClipLink, text: string): boolean {
  return createHash('sha256').update(clipText(text), 'utf8').digest('hex') === link.hash;
}
