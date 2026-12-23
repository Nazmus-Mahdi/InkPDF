// Note templates, as in Obsidian: any note in a folder called Templates, with {{title}}, {{date}} and {{time}}
// (also {{date:DD MMMM YYYY}}) filled in when it is put into a note. Pure, unit-tested.
const two = (n: number) => String(n).padStart(2, '0');

/** A date in Obsidian's (moment's) letters: YYYY MM DD dddd HH mm… Words in [square brackets] stay. */
export function formatDate(d: Date, format: string): string {
  const name = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString('en-GB', o), h12 = d.getHours() % 12 || 12;
  const parts: Record<string, () => string> = {
    YYYY: () => String(d.getFullYear()), YY: () => two(d.getFullYear() % 100),
    MMMM: () => name({ month: 'long' }), MMM: () => name({ month: 'short' }), MM: () => two(d.getMonth() + 1), M: () => String(d.getMonth() + 1),
    DD: () => two(d.getDate()), D: () => String(d.getDate()), dddd: () => name({ weekday: 'long' }), ddd: () => name({ weekday: 'short' }),
    HH: () => two(d.getHours()), H: () => String(d.getHours()), hh: () => two(h12), h: () => String(h12),
    mm: () => two(d.getMinutes()), ss: () => two(d.getSeconds()), A: () => (d.getHours() < 12 ? 'AM' : 'PM'), a: () => (d.getHours() < 12 ? 'am' : 'pm'),
  };
  return format.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd|HH|H|hh|h|mm|ss|A|a/g, (m, kept) => (kept !== undefined ? kept : parts[m]()));
}

export function fillTemplate(text: string, title: string, now = new Date()): string {
  return text.replace(/\{\{\s*(title|date|time)\s*(?::([^}]*))?\}\}/gi, (_m, what: string, format?: string) => {
    const w = what.toLowerCase();
    return w === 'title' ? title : formatDate(now, format?.trim() || (w === 'date' ? 'YYYY-MM-DD' : 'HH:mm'));
  });
}

/** Is this note a template? */
export const isTemplate = (rel: string) => /(^|\/)templates?\//i.test(rel) && /\.(md|markdown)$/i.test(rel);
