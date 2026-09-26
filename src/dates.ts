// Dates, kept deliberately dull. No Obsidian imports → unit-testable.
//
// Everything here works in whole days on ISO `YYYY-MM-DD` strings. Article recency does not need
// hours, and avoiding Date arithmetic avoids the timezone bug where an article published today
// reads as yesterday for anyone west of Greenwich.

/** Normalise whatever the frontmatter gave us to `YYYY-MM-DD`, or null if it is not a date. */
export function isoDate(value: unknown): string | null {
  if (value === null || value === undefined) return null;

  // Obsidian's YAML parser turns an unquoted 2026-08-08 into a Date, and a quoted one into a
  // string. Both arrive here and both have to work.
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : toIso(value);
  }

  const text = String(value).trim();
  if (text === "") return null;

  const plain = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (plain) {
    const [, y, m, d] = plain;
    return isRealDate(+y, +m, +d) ? `${y}-${m}-${d}` : null;
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : toIso(parsed);
}

function toIso(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

function isRealDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const test = new Date(Date.UTC(y, m - 1, d));
  return test.getUTCMonth() === m - 1 && test.getUTCDate() === d;
}

/** Days since the epoch. Comparable, subtractable, and free of timezone opinions. */
export function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Whole days between two ISO dates. Positive when `later` is later. */
export function daysBetween(earlier: string, later: string): number {
  return dayNumber(later) - dayNumber(earlier);
}

/** "today", "3 days ago", "in 2 days" — for a list where exact dates are noise. */
export function relativeDays(iso: string, today: string): string {
  const n = daysBetween(iso, today);
  if (n === 0) return "today";
  if (n === 1) return "yesterday";
  if (n > 1) return `${n} days ago`;
  if (n === -1) return "tomorrow";
  return `in ${-n} days`;
}
