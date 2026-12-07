// A week of the feed: its new articles by topic, and the places on the map they mention. No Obsidian imports →
// unit-testable.
//
// Two ways an article reaches the map. It can link a place in its own properties, which is certain; or name one in
// its headline, which is a guess, so only names of two words or more count: with a quarter of a million pins there
// is one called almost any single word.

import { byNewest } from "./article";
import { dayNumber } from "./dates";
import { shortForm } from "./entityIndex";
import { Article, EntityKind, EntityRef } from "./feedTypes";
import { Pin } from "./types";

export interface PlaceRef {
  path: string;
  title: string;
}

export interface DigestItem {
  article: Article;
  places: PlaceRef[];
  /** What else it is about: countries, commodities, companies. */
  subjects: EntityRef[];
}

export interface DigestTopic {
  name: string;
  items: DigestItem[];
}

export interface Digest {
  /** Monday and Sunday. */
  start: string;
  end: string;
  total: number;
  /** The week before's number of articles. */
  previous: number;
  topics: DigestTopic[];
  /** Every place mentioned, most articles first. */
  places: (PlaceRef & { count: number })[];
  /** Subjects that places on the map name (Cobalt, Glencore), with how many. */
  subjects: (EntityRef & { articles: number; pins: number })[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const OTHER_TOPIC = "Everything else";

export function addDays(iso: string, days: number): string {
  return new Date((dayNumber(iso) + days) * 86_400_000).toISOString().slice(0, 10);
}

/** The Monday of the week a date falls in. */
export function weekStart(iso: string): string {
  // Day 0, 1 January 1970, was a Thursday.
  return addDays(iso, -((((dayNumber(iso) + 3) % 7) + 7) % 7));
}

/** "30 Nov – 6 Dec 2026", "7 – 13 Dec 2026". */
export function weekLabel(start: string): string {
  const [y1, m1, d1] = start.split("-").map(Number);
  const [y2, m2, d2] = addDays(start, 6).split("-").map(Number);
  const from = m1 === m2 ? String(d1) : `${d1} ${MONTHS[m1 - 1]}${y1 === y2 ? "" : ` ${y1}`}`;
  return `${from} – ${d2} ${MONTHS[m2 - 1]} ${y2}`;
}

/** An article's day: when it came out, or failing that when it was filed. */
export function articleDay(a: Article): string | null {
  return a.published ?? a.retrieved;
}

/** The weeks that have articles, newest first; future-dated ones are a data fault. */
export function weeksWithNews(articles: Article[], today: string): string[] {
  const out = new Set<string>();
  for (const a of articles) {
    const day = articleDay(a);
    if (day && day <= today) out.add(weekStart(day));
  }
  return [...out].sort().reverse();
}

/** Pins by the name a headline would use, for names long enough to be safe. */
export class PlaceNames {
  private byName = new Map<string, PlaceRef>();
  private longest = 2;

  constructor(pins: Pin[]) {
    for (const pin of pins) {
      for (const name of [pin.title, shortForm(pin.title)]) {
        if (!name) continue;
        // A bracket tells two places with one name apart; a headline has no brackets.
        const words = splitWords(name.replace(/\s*\([^)]*\)/g, ""));
        if (words.length < 2) continue;
        const key = words.join(" ").toLowerCase();
        if (key.length < 7 || this.byName.has(key)) continue;
        this.byName.set(key, { path: pin.path, title: pin.title });
        this.longest = Math.max(this.longest, Math.min(words.length, 6));
      }
    }
  }

  /** The places a headline names, longest name first; a word is used once, so "Port of X" isn't also "X". */
  in(headline: string): PlaceRef[] {
    const words = splitWords(headline);
    const used = new Set<number>();
    const out: PlaceRef[] = [];
    for (let n = Math.min(this.longest, words.length); n >= 2; n--) {
      for (let i = 0; i + n <= words.length; i++) {
        // A name starts with a capital; without this, "new mine" the phrase is New Mine the place.
        if (!/^[\p{Lu}\d]/u.test(words[i]) || !/^[\p{Lu}\d]/u.test(words[i + n - 1])) continue;
        const span = Array.from({ length: n }, (_, k) => i + k);
        if (span.some((k) => used.has(k))) continue;
        const hit = this.byName.get(words.slice(i, i + n).join(" ").toLowerCase());
        if (!hit) continue;
        span.forEach((k) => used.add(k));
        if (!out.some((p) => p.path === hit.path)) out.push(hit);
      }
    }
    return out;
  }
}

function splitWords(text: string): string[] {
  return text
    .replace(/[’']s\b/g, "")
    .split(/[^\p{L}\p{N}&'’.-]+/u)
    .map((w) => w.replace(/^[.'’-]+|[.'’-]+$/g, ""))
    .filter(Boolean);
}

const sentenceCase = (s: string) => {
  const t = s.replace(/[-_]+/g, " ").trim();
  return t ? t[0].toUpperCase() + t.slice(1) : t;
};

/**
 * What an article is filed under: the topic it names, else the first thing it is about, taking a commodity before a
 * company before a country. One topic each, so the digest lists every article once.
 */
export function topicOf(a: Article, kindOf: (path: string | null) => EntityKind | null): string {
  const named = a.topics?.[0] ?? a.tags.find((t) => /^topics?\//i.test(t))?.replace(/^topics?\//i, "");
  if (named) return sentenceCase(named);
  for (const kind of ["commodity", "organisation", "country"] as EntityKind[]) {
    const hit = a.entities.find((e) => kindOf(e.path) === kind);
    if (hit) return hit.label;
  }
  return a.entities[0]?.label ?? OTHER_TOPIC;
}

export interface DigestSources {
  articles: Article[];
  pins: Pin[];
  names: PlaceNames;
  kindOf: (path: string | null) => EntityKind | null;
}

export function buildDigest(start: string, src: DigestSources): Digest {
  const end = addDays(start, 6);
  const inWeek = (a: Article, from: string, to: string) => {
    const day = articleDay(a);
    return day !== null && day >= from && day <= to;
  };
  const week = src.articles.filter((a) => inWeek(a, start, end)).sort(byNewest);

  // Only the pins these articles could mean are looked up, in one pass over them all.
  const linked = new Set(week.flatMap((a) => a.entities.map((e) => e.path)).filter((p): p is string => !!p));
  const keys = new Set(week.flatMap((a) => a.entities.map((e) => e.key)));
  const pinned = new Map<string, Pin>();
  const naming = new Map<string, number>();
  for (const pin of src.pins) {
    if (linked.has(pin.path)) pinned.set(pin.path, pin);
    if (keys.size === 0) continue;
    const seen = new Set<string>();
    for (const values of pin.fields.values()) for (const v of values) if (keys.has(v.key)) seen.add(v.key);
    for (const k of seen) naming.set(k, (naming.get(k) ?? 0) + 1);
  }
  // A country's pin marks its capital: the country is what the article is about, not a place in the news.
  const isPlace = (e: EntityRef) => !!e.path && pinned.has(e.path) && src.kindOf(e.path) !== "country";

  const topics = new Map<string, DigestItem[]>();
  const places = new Map<string, PlaceRef & { count: number }>();
  const subjects = new Map<string, EntityRef & { articles: number; pins: number }>();
  for (const article of week) {
    const found = article.entities.filter(isPlace).map((e) => ({ path: e.path as string, title: pinned.get(e.path as string)!.title }));
    for (const p of src.names.in(article.title)) {
      if (src.kindOf(p.path) !== "country" && !found.some((f) => f.path === p.path)) found.push(p);
    }
    const item: DigestItem = { article, places: found, subjects: article.entities.filter((e) => !isPlace(e)) };
    for (const p of found) places.set(p.path, { ...p, count: (places.get(p.path)?.count ?? 0) + 1 });
    for (const e of item.subjects) {
      const cur = subjects.get(e.key) ?? { ...e, articles: 0, pins: naming.get(e.key) ?? 0 };
      cur.articles++;
      subjects.set(e.key, cur);
    }
    const name = topicOf(article, src.kindOf);
    const list = topics.get(name);
    if (list) list.push(item);
    else topics.set(name, [item]);
  }

  return {
    start,
    end,
    total: week.length,
    previous: src.articles.filter((a) => inWeek(a, addDays(start, -7), addDays(start, -1))).length,
    topics: [...topics]
      .map(([name, items]) => ({ name, items }))
      .sort((a, b) => Number(a.name === OTHER_TOPIC) - Number(b.name === OTHER_TOPIC) || b.items.length - a.items.length || a.name.localeCompare(b.name)),
    places: [...places.values()].sort((a, b) => b.count - a.count || a.title.localeCompare(b.title)),
    subjects: [...subjects.values()].filter((x) => x.pins > 0).sort((a, b) => b.articles - a.articles || a.label.localeCompare(b.label)),
  };
}

/** The pins that name a subject in any of their properties: every mine listing Cobalt, every site Glencore owns. */
export function pinsNaming(pins: Pin[], key: string): Pin[] {
  return pins.filter((p) => [...p.fields.values()].some((values) => values.some((v) => v.key === key)));
}

export const DIGEST_TAG = "FeedDigest";

export function digestName(start: string): string {
  return `${start} Feed digest`;
}

/** The digest as a note. Links are by path, so a place shared by name with a note elsewhere still opens right. */
export function digestNote(d: Digest): string {
  const link = (path: string, title: string) => `[[${path.replace(/\.md$/, "")}|${title.replace(/[[\]|]/g, " ").trim()}]]`;
  const lines = ["---", "tags:", `  - ${DIGEST_TAG}`, `week: ${d.start}`, `articles: ${d.total}`, "---", `# The feed, ${weekLabel(d.start)}`, ""];
  const change = d.previous === 0 ? "" : ` (${d.previous} the week before)`;
  lines.push(`${d.total} ${d.total === 1 ? "article" : "articles"}${change}.`, "");
  if (d.places.length > 0) {
    lines.push("## Places in the news", "");
    for (const p of d.places) lines.push(`- ${link(p.path, p.title)}${p.count > 1 ? `, in ${p.count} articles` : ""}`);
    lines.push("");
  }
  for (const t of d.topics) {
    lines.push(`## ${t.name}`, "");
    for (const i of t.items) {
      const a = i.article;
      const meta = [a.source, articleDay(a)].filter(Boolean).join(", ");
      lines.push(`- ${link(a.path, a.title)}${meta ? ` (${meta})` : ""}`);
      if (i.places.length > 0) lines.push(`  - On the map: ${i.places.map((p) => link(p.path, p.title)).join(", ")}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
