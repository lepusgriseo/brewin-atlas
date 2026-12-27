// What an applied event opens a prediction about, and the recent reports an answer may quote. No Obsidian imports →
// unit-testable.

import { daysBetween } from "./dates";
import { Prediction, predictionsOf, Stamp } from "./predictions";
import { Change, Names } from "./proposals";
import { Scenario } from "./scenario";

export type EventChange = Extract<Change, { kind: "event" }>;

/** How an event is worked out: a scenario the vault already knows how to run, or the patterns for its kind alone. */
export type CasePlan =
  | { run: "acquisition"; acquirer: string; target: string }
  | { run: "closure" | "supply"; subject: string }
  | { run: "patterns"; kind: string };

export function planFor(e: EventChange): CasePlan | null {
  if (e.event === "acquired") return e.acquirer && e.target ? { run: "acquisition", acquirer: e.acquirer, target: e.target } : null;
  if (e.event === "closed" || e.event === "damaged") return e.entities[0] ? { run: "closure", subject: e.entities[0] } : null;
  // An outage stops supply for a while: the supply patterns are the ones that fit it.
  if (e.event === "outage") return e.entities[0] ? { run: "supply", subject: e.entities[0] } : null;
  return { run: "patterns", kind: e.event };
}

/** Is it something goods pass through? Only then do the patterns about a closed passage apply to it. */
export const isPassage = (kind: string): boolean => /chokepoint|route|canal|strait/i.test(kind);

/** Leave out the patterns that need a passage, where what closed is not one. */
export const withoutPassage = (s: Scenario, passagePatterns: string[]): Scenario => ({
  ...s,
  expectations: s.expectations.filter((e) => !passagePatterns.includes(e.playbook)),
});

/** The calls a case makes that this event has not already made. */
export function newPredictions(s: Scenario, made: string, stamp: Stamp | undefined, held: { playbook: string; outcome: string }[]): Prediction[] {
  const seen = new Set(held.map((h) => `${h.playbook}\u0000${h.outcome}`));
  return predictionsOf(s, made, stamp).filter((p) => !seen.has(`${p.playbook}\u0000${p.outcome}`));
}

// ── Recent news ───────────────────────────────────────────────────────────

export interface NewsItem {
  title: string;
  /** Headline and story, for finding who it names. */
  text: string;
  date: string;
  publishers: string[];
  urls: string[];
}

export const NEWS_DAYS = 60;
export const NEWS_MOST = 5;

/** The month in full, as an answer will write it: its checks compare words. */
const longDate = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** The newest reports that name a subject. Confirmed only when an event on file as confirmed rests on one of its links. */
export function recentNews(items: NewsItem[], subjects: { path: string; title: string }[], today: string, confirmed: Set<string>): string[] {
  if (!subjects.length) return [];
  const names = new Names(subjects.map((s) => ({ ...s, kind: "country" as const })));
  return items
    .filter((i) => i.date <= today && daysBetween(i.date, today) <= NEWS_DAYS && names.in(i.text).length > 0)
    .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title))
    .slice(0, NEWS_MOST)
    .map((i) => {
      const who = [...new Set(i.publishers.filter(Boolean))];
      const by = who.length > 1 ? `${who.slice(0, -1).join(", ")} and ${who[who.length - 1]}` : who[0] ?? "an unnamed source";
      const lead = i.urls.some((u) => confirmed.has(u)) ? `Reported by ${by}` : `Unconfirmed report, ${by}`;
      return `${lead}, ${longDate(i.date)}: ${i.title}`;
    });
}
