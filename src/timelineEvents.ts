// Events on the time slider: which happened in a year, and where on the map each can be shown. No Obsidian imports →
// unit-testable.
//
// Nothing is guessed. An event is placed only where something it names has a location of its own, or a country whose
// note has one; the rest are listed and counted as having no place.

import { AtlasEvent, parseEvent } from "./playbooks";

export interface Spot {
  lat: number;
  lon: number;
  /** The thing or country the event is placed at. */
  label: string;
  how: "place" | "country";
}

export interface TimedEvent {
  path: string;
  title: string;
  kind: string;
  /** YYYY, YYYY-MM or YYYY-MM-DD. */
  date: string;
  year: number;
  summary: string;
  confidence: string;
  sources: string[];
  spot: Spot | null;
}

/** What is known about one name an event uses. */
export interface Found {
  title: string;
  coord: { lat: number; lon: number } | null;
  isCountry: boolean;
  /** The country the thing's note names, if any. */
  country: string | null;
}

/** A name to what it is; null when nothing, or more than one thing, is called that. */
export type Lookup = (name: string) => Found | null;

/** The names an event uses, the one acted on first. */
export function namesOf(e: AtlasEvent): string[] {
  return [...new Set([e.target, ...e.entities, e.acquirer, e.seller].filter((n): n is string => !!n))];
}

/** Where to show it: something with its own location first, else the country of what it names. */
export function placeEvent(event: AtlasEvent, lookup: Lookup): Spot | null {
  const found = namesOf(event).map(lookup).filter((f): f is Found => !!f);
  for (const f of found) if (f.coord && !f.isCountry) return { ...f.coord, label: f.title, how: "place" };
  for (const f of found) {
    const country = f.isCountry ? f : f.country ? lookup(f.country) : null;
    if (country?.coord) return { ...country.coord, label: country.title, how: "country" };
  }
  return null;
}

/** One event note, or null when it is not a usable event. */
export function timedEvent(path: string, fm: Record<string, unknown>, lookup: Lookup): TimedEvent | null {
  const title = path.replace(/^.*\//, "").replace(/\.md$/, "");
  const e = parseEvent(title, fm);
  if (!e) return null;
  const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
  return {
    path,
    title,
    kind: e.kind,
    date: e.date,
    year: Number(e.date.slice(0, 4)),
    summary: text(fm.summary) || title,
    confidence: text(fm.confidence),
    sources: [fm.source].flat().map(text).filter(Boolean),
    spot: placeEvent(e, lookup),
  };
}

/** The events of one year, or of the years from `first` to it, newest first. */
export function eventsIn(events: TimedEvent[], year: number, first = year): TimedEvent[] {
  return events.filter((e) => e.year >= first && e.year <= year).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A year's events (newest first) under their months, those with only a year last. */
export function byMonth(events: TimedEvent[]): { label: string; events: TimedEvent[] }[] {
  if (new Set(events.map((e) => e.year)).size > 1) {
    // Over several years the months need their year, and the order they come in already holds.
    const groups = new Map<string, TimedEvent[]>();
    for (const e of events) {
      const month = MONTHS[Number(e.date.slice(5, 7)) - 1];
      const label = month ? `${month} ${e.year}` : `${e.year}, month not given`;
      groups.set(label, [...(groups.get(label) ?? []), e]);
    }
    return [...groups].map(([label, list]) => ({ label, events: list }));
  }
  const out = new Map<string, TimedEvent[]>();
  const unknown: TimedEvent[] = [];
  for (const e of events) {
    const label = MONTHS[Number(e.date.slice(5, 7)) - 1];
    if (!label) unknown.push(e);
    else out.set(label, [...(out.get(label) ?? []), e]);
  }
  return [...[...out].map(([label, list]) => ({ label, events: list })), ...(unknown.length ? [{ label: "Month not given", events: unknown }] : [])];
}

export type KindGroup = "deals" | "stoppages" | "policy" | "prices" | "politics" | "other";

export const KIND_GROUPS: Record<KindGroup, { label: string; icon: string; kinds: string[] }> = {
  deals: { label: "Deals", icon: "handshake", kinds: ["acquired", "divested", "merged", "renamed"] },
  stoppages: { label: "Stoppages and damage", icon: "triangle-alert", kinds: ["closed", "reopened", "outage", "damaged", "rerouted", "commissioned", "capacity-change", "output-change"] },
  policy: { label: "Policy and sanctions", icon: "scale", kinds: ["policy", "sanctioned", "nationalised"] },
  prices: { label: "Prices", icon: "trending-up", kinds: ["price-shock"] },
  politics: { label: "Politics", icon: "vote", kinds: ["election", "leader-change"] },
  other: { label: "Events", icon: "calendar", kinds: [] },
};

export const groupOf = (kind: string): KindGroup => (Object.keys(KIND_GROUPS) as KindGroup[]).find((g) => KIND_GROUPS[g].kinds.includes(kind)) ?? "other";

export interface EventSpot {
  key: string;
  spot: Spot;
  events: TimedEvent[];
  /** The one group its events share, else "other". */
  group: KindGroup;
}

export const spotKey = (s: Spot): string => `${s.lat},${s.lon}`;

/** Placed events gathered by where they are shown, since many share a country. */
export function spotsOf(events: TimedEvent[]): EventSpot[] {
  const out = new Map<string, EventSpot>();
  for (const e of events) {
    if (!e.spot) continue;
    const key = spotKey(e.spot);
    const held = out.get(key);
    if (!held) out.set(key, { key, spot: e.spot, events: [e], group: groupOf(e.kind) });
    else {
      held.events.push(e);
      if (held.group !== groupOf(e.kind)) held.group = "other";
      // A thing with its own location standing there names the spot better than the country does.
      if (held.spot.how === "country" && e.spot.how === "place") held.spot = e.spot;
    }
  }
  return [...out.values()];
}

/** "5 on the map, 7 with no place recorded". */
export function placedLine(events: TimedEvent[]): string {
  const placed = events.filter((e) => e.spot).length;
  const n = (x: number): string => x.toLocaleString("en-GB");
  return `${n(placed)} on the map, ${n(events.length - placed)} with no place recorded`;
}
