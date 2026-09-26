// What is getting more attention than it was. No Obsidian imports → unit-testable.
//
// The question this answers is "what changed while I wasn't looking", which is not the same as
// "what is mentioned most". A commodity named in every article is not news; one that went from
// silence to three mentions this week is.

import { daysBetween } from "./dates";
import { Article } from "./feedTypes";

export interface TrendOptions {
  /** The window treated as "now". */
  recentDays: number;
  /** The stretch before it, used as the baseline rate. */
  baselineDays: number;
  /** Below this many recent mentions, a rise is noise rather than a signal. */
  minRecent: number;
}

export interface Mover {
  key: string;
  label: string;
  recent: number;
  /** Mentions in the baseline window, scaled to the length of the recent one. */
  expected: number;
  /** recent ÷ expected, with a floor on the denominator so silence does not divide by zero. */
  ratio: number;
  /** True when there is no baseline at all — genuinely new rather than merely up. */
  fresh: boolean;
}

/** Mentions per entity key inside a window ending at `today`. */
export function mentionCounts(
  articles: Article[],
  today: string,
  fromDaysAgo: number,
  toDaysAgo: number
): Map<string, { count: number; label: string }> {
  const out = new Map<string, { count: number; label: string }>();
  for (const a of articles) {
    if (!a.published) continue;
    const age = daysBetween(a.published, today);
    // Future-dated articles are a data fault, not tomorrow's news; they belong to no window.
    if (age < 0 || age < toDaysAgo || age >= fromDaysAgo) continue;
    // An entity named twice in one article still counts once: this measures how many articles
    // are about a thing, not how often a writer repeated its name.
    const seen = new Set<string>();
    for (const e of a.entities) {
      if (seen.has(e.key)) continue;
      seen.add(e.key);
      const cur = out.get(e.key);
      if (cur) cur.count++;
      else out.set(e.key, { count: 1, label: e.label });
    }
  }
  return out;
}

export function movers(articles: Article[], today: string, opts: TrendOptions): Mover[] {
  const recent = mentionCounts(articles, today, opts.recentDays, 0);
  const baseline = mentionCounts(articles, today, opts.recentDays + opts.baselineDays, opts.recentDays);
  const scale = opts.recentDays / Math.max(1, opts.baselineDays);

  const out: Mover[] = [];
  for (const [key, { count, label }] of recent) {
    if (count < opts.minRecent) continue;
    const before = baseline.get(key)?.count ?? 0;
    const expected = before * scale;
    // Half a mention as the floor: without it, anything new divides by zero and every fresh
    // entity ties at Infinity, which sorts arbitrarily and tells the reader nothing.
    const ratio = count / Math.max(expected, 0.5);
    out.push({ key, label, recent: count, expected, ratio, fresh: before === 0 });
  }

  return out.sort((a, b) => b.ratio - a.ratio || b.recent - a.recent || a.label.localeCompare(b.label));
}
