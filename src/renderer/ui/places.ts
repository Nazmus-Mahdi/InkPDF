// Open where you left off, like Edge and most e-book readers: the page you were on in each
// PDF is remembered (by its path, in localStorage), and opening the file again goes there.
const KEY = 'ink.places';
/** Files remembered; the oldest are forgotten first. */
const MAX = 300;

interface Place {
  page: number;
  /** When it was last read (ms), to forget the oldest. */
  at: number;
}

function load(): Record<string, Place> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

const norm = (p: string) => p.toLowerCase();

/** The page (1-based) to reopen this file at, or null for the start. */
export function placeFor(path: string): number | null {
  if (!path) return null;
  const p = load()[norm(path)];
  return p && Number.isInteger(p.page) && p.page > 1 ? p.page : null;
}

const pending = new Map<string, number>();
let timer: number | undefined;

/** Remembers the page a file is on. Writes are batched; page 1 forgets the file. */
export function rememberPlace(path: string, page: number) {
  if (!path || !Number.isInteger(page) || page < 1) return;
  pending.set(norm(path), page);
  clearTimeout(timer);
  timer = setTimeout(flushPlaces, 500) as unknown as number;
}

export function flushPlaces() {
  if (!pending.size) return;
  const all = load();
  const now = Date.now();
  for (const [p, page] of pending) {
    if (page > 1) all[p] = { page, at: now };
    else delete all[p];
  }
  pending.clear();
  const keys = Object.keys(all);
  if (keys.length > MAX) {
    keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - MAX).forEach(k => delete all[k]);
  }
  localStorage.setItem(KEY, JSON.stringify(all));
}

window.addEventListener('beforeunload', flushPlaces);
