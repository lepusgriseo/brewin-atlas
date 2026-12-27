// One change, told by several reports. Each article, and each further publisher noted on it, is read on its own, and
// what they say is gathered by the change rather than by the article. No Obsidian imports → unit-testable.

import { daysBetween, isoDate } from "./dates";
import { Change, Known, Names, Proposal, propose } from "./proposals";

export interface Report {
  /** The article's own reading of it, as the earlier review kept its decisions. */
  id: string;
  /** The note it was read from. */
  article: string;
  /** The site that published it, without "www.". Empty when nothing says. */
  publisher: string;
  /** The note's `source`, or the further publisher's name. */
  source: string;
  url: string | null;
  date: string;
  title: string;
  /** Headline and story, without the note's own furniture. */
  text: string;
  /** The sentence the change was read from. */
  evidence: string;
  /** The publisher speaks for itself: a listed official site, or the company the change is about. */
  official: boolean;
  /** Read by the local model. */
  model?: boolean;
}

export type Official = (publisher: string, changes: Change[]) => boolean;

export type ClaimState = "confirmed" | "waiting" | "conflict" | "older";

export interface Claim {
  key: string;
  changes: Change[];
  /** Oldest first. */
  reports: Report[];
  state: ClaimState;
  /** A plain sentence for the user. */
  why: string;
}

/** A claim before it has been judged. */
export type Gathered = Pick<Claim, "key" | "changes" | "reports">;

export interface OtherReport {
  publisher: string;
  source: string;
  title: string;
  url: string;
  published: string;
}

export interface Story {
  path: string;
  title: string;
  /** The note's text below its frontmatter. */
  body: string;
  date: string;
  url: string | null;
  publisher: string;
  source: string;
  also: OtherReport[];
  /** What the local model read in the whole note, when it is switched on. */
  model?: Proposal[];
}

/** Reports of one change this many days apart are two claims. */
export const SAME_CLAIM_DAYS = 30;

export function publisherOf(url: string | null): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** A note's `also_reported`. The notes come from a script reading strangers' pages, so anything odd is left out. */
export function alsoReported(value: unknown): OtherReport[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v: unknown) => {
    if (typeof v !== "object" || v === null) return [];
    const r = v as Record<string, unknown>;
    const url = text(r.url), title = text(r.title);
    if (!title || !url) return [];
    const publisher = text(r.publisher) || publisherOf(url);
    return [{ publisher, source: text(r.source) || publisher, title, url, published: isoDate(r.published) ?? "" }];
  });
}

/** Sections the fetch script adds to every note: links and topics, not the story. */
const FURNITURE = /^(topics|related entities|source)$/i;

/** The story in a note's body: no headings, quoted source lines, placeholders or the script's own sections. */
export function storyText(body: string): string {
  const out: string[] = [];
  let skipping = false;
  for (const line of body.split(/\r?\n/)) {
    const heading = /^#{1,6}\s+(.*?)\s*$/.exec(line);
    if (heading) {
      skipping = FURNITURE.test(heading[1]);
      continue;
    }
    const bare = line.replace(/^\s*(?:[-*+]\s+)?/, "").trim();
    if (skipping || bare.startsWith(">") || /^---+$/.test(line.trim()) || /^([_*])(?!\1).*\1$/.test(bare)) continue;
    out.push(line);
  }
  return out.join("\n").trim();
}

/** What makes two reports the same change: the note, the property and the new value, never the article. */
export function claimKey(changes: Change[]): string {
  const c = changes[0];
  if (c.kind === "relation" || c.kind === "close") return `${c.type}|${c.note}|${c.target}`;
  if (c.kind === "status") return `status|${c.note}|${c.value.toLowerCase()}`;
  if (c.kind === "value") return `value|${c.note}|${c.field}|${c.value}`;
  return `${c.event}|${[...c.entities].sort().join("|")}`;
}

interface Read {
  key: string;
  changes: Change[];
  report: Report;
}

function read(story: Story, names: Names, known: Known, official: Official): Read[] {
  const whole = `${story.title}\n${storyText(story.body)}`;
  const versions = [
    { publisher: story.publisher || publisherOf(story.url), source: story.source, url: story.url, date: story.date, title: story.title, text: whole },
    // A further publisher gave only a headline.
    ...story.also.map((r) => ({ publisher: r.publisher, source: r.source, url: r.url, date: r.published || story.date, title: r.title, text: r.title })),
  ];
  return versions.flatMap((v, i) => {
    const byRules = propose({ path: story.path, date: v.date, text: v.text }, names, known);
    // The model read the note itself; what the rules also found there is left to them.
    const found = new Set(byRules.map((p) => claimKey(p.changes)));
    const byModel = i ? [] : (story.model ?? []).filter((p) => !found.has(claimKey(p.changes)));
    return [...byRules, ...byModel].map((p: Proposal) => ({
      key: claimKey(p.changes),
      changes: p.changes,
      report: { id: p.id, article: story.path, ...v, evidence: p.evidence, official: official(v.publisher, p.changes), ...(p.model ? { model: true } : {}) },
    }));
  });
}

/** Every change the stories tell of, each with all the reports of it. */
export function gather(stories: Story[], names: Names, known: Known, official: Official): Gathered[] {
  const found = stories.flatMap((s) => read(s, names, known, official));
  found.sort((a, b) => a.report.date.localeCompare(b.report.date) || a.report.article.localeCompare(b.report.article));
  const out: Gathered[] = [];
  const latest = new Map<string, Gathered>();
  for (const { key, changes, report } of found) {
    const claim = latest.get(key);
    // Counted from the first report, so that a trickle of them doesn't stretch one claim over a year.
    if (claim && daysBetween(claim.reports[0].date, report.date) <= SAME_CLAIM_DAYS) {
      const held = claim.reports.some((r) => r.article === report.article && r.publisher === report.publisher && r.url === report.url);
      if (!held) claim.reports.push(report);
      continue;
    }
    const next = { key, changes, reports: [report] };
    latest.set(key, next);
    out.push(next);
  }
  return out;
}

/** Is this host the site, or a part of it? "gov.uk.example.com" is not "gov.uk". */
const within = (host: string, site: string): boolean => !!host && !!site && (host === site || host.endsWith(`.${site}`));

const notesOf = (c: Change): string[] => (c.kind === "event" ? c.entities : c.kind === "status" || c.kind === "value" ? [c.note] : [c.note, c.target]);

/**
 * Who counts as official: the sites the presets list, and a company about itself. `website` is the `Website` property
 * of an organisation's note, and null for anything else.
 */
export function officialBy(sites: string[], website: (note: string) => string | null): Official {
  return (publisher, changes) =>
    sites.some((s) => within(publisher, s)) || changes.flatMap(notesOf).some((note) => within(publisher, publisherOf(website(note))));
}

const AGENCIES: [string, RegExp, string][] = [
  ["Reuters", /\bReuters\b/, "reuters.com"],
  ["AP", /\bAssociated Press\b|\bAP\b/, "apnews.com"],
  ["AFP", /\bAFP\b/, "afp.com"],
  ["Bloomberg", /\bBloomberg\b/, "bloomberg.com"],
  ["PA Media", /\bPA Media\b/, "pamediagroup.com"],
];

const agencies = (r: Report): string[] =>
  AGENCIES.filter(([, named, site]) => named.test(`${r.source}\n${r.text}`) || within(r.publisher, site)).map(([name]) => name);

const plainWords = (s: string): string[] =>
  s.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

function fiveWordRuns(s: string): Set<string> {
  const w = plainWords(s);
  return new Set(w.slice(4).map((_, i) => w.slice(i, i + 5).join(" ")));
}

/** Why two reports count as one, or null when they are independent. */
export function sameVoice(a: Report, b: Report): string | null {
  if (!a.publisher || !b.publisher) return "a publisher is not named";
  if (a.publisher === b.publisher) return "one publisher";
  if (plainWords(a.title).join(" ") === plainWords(b.title).join(" ")) return "the same headline";
  const x = fiveWordRuns(a.text), y = fiveWordRuns(b.text);
  // Half of the shorter one: a trimmed copy is still a copy.
  const least = Math.min(x.size, y.size);
  if (least && [...x].filter((run) => y.has(run)).length * 2 >= least) return "much the same wording";
  const theirs = agencies(b);
  const shared = agencies(a).find((name) => theirs.includes(name));
  return shared ? `both from ${shared}` : null;
}

/** A note a model wrote is no evidence that anything happened. */
const writtenByModel = (r: Report): boolean => r.source.startsWith("model-generated");

interface Value {
  note: string;
  property: string;
  value: string;
  stake?: number;
}

/** The property a claim would set; null for an event, which changes none. */
function sets(c: Gathered): Value | null {
  const first = c.changes[0];
  if (first.kind === "event") return null;
  if (first.kind === "status") return { note: first.note, property: "status", value: first.value.toLowerCase() };
  if (first.kind === "value") return { note: first.note, property: first.field, value: String(first.value) };
  return { note: first.note, property: first.type, value: first.target, ...(first.kind === "relation" && first.stake !== undefined ? { stake: first.stake } : {}) };
}

const newest = (c: Gathered): string => c.reports[c.reports.length - 1].date;
const nameOf = (value: string): string => value.replace(/^.*\//, "").replace(/\.md$/, "");

/** The claims that give the same property another value at about the same time. */
function rivals(claim: Gathered, others: Gathered[]): string[] {
  const mine = sets(claim);
  if (!mine) return [];
  const near = others.flatMap((o) => {
    const v = o === claim || Math.abs(daysBetween(claim.reports[0].date, o.reports[0].date)) > SAME_CLAIM_DAYS ? null : sets(o);
    return v && v.note === mine.note && v.property === mine.property ? [v] : [];
  });
  const different = near.filter((v) => v.value !== mine.value);
  if (!different.length) return [];
  // Part-owners can hold it together.
  const stakes = new Map([mine, ...near].map((v) => [v.value, v.stake]));
  const all = [...stakes.values()];
  if (all.every((s) => s !== undefined) && all.reduce((sum: number, s) => sum + (s ?? 0), 0) <= 1.0001) return [];
  return [...new Set(different.map((v) => nameOf(v.value)))];
}

function confirmation(reports: Report[]): { state: ClaimState; why: string } {
  const real = reports.filter((r) => !writtenByModel(r));
  if (!real.length) return { state: "waiting", why: "Only a note written by a model says so." };
  const official = real.find((r) => r.official);
  if (official) return { state: "confirmed", why: `Official source: ${official.publisher}.` };
  let same = "";
  for (let i = 0; i < real.length; i++) {
    for (let j = i + 1; j < real.length; j++) {
      const why = sameVoice(real[i], real[j]);
      if (!why) return { state: "confirmed", why: `Two independent publishers: ${real[i].publisher} and ${real[j].publisher}.` };
      same ||= why;
    }
  }
  return {
    state: "waiting",
    why: real.length === 1 ? `One report so far, from ${real[0].publisher || "an unnamed publisher"}.` : `${real.length} reports that count as one: ${same}.`,
  };
}

/**
 * Judge each claim, in this order: older than the record, in conflict with another, confirmed, waiting. `asOf` is the
 * date a note's own facts are from (see `recordDate`), or null.
 */
export function judge(claims: Gathered[], asOf: (note: string) => string | null): Claim[] {
  const dated = claims.map((claim) => {
    const value = sets(claim);
    const held = value ? asOf(value.note) : null;
    return { claim, value, held, older: !!held && newest(claim) <= held };
  });
  // Neither what the record has overtaken, nor what only a model says, can dispute anything.
  const standing = dated.filter((d) => !d.older && !d.claim.reports.every(writtenByModel)).map((d) => d.claim);
  return dated.map(({ claim, value, held, older }) => {
    if (older) return { ...claim, state: "older" as const, why: `No newer than what the record already holds, from ${held}.` };
    const against = rivals(claim, standing);
    const judged = against.length
      ? { state: "conflict" as const, why: `Another report from about the same time gives ${against.join(" and ")}.` }
      : confirmation(claim.reports);
    const notes = [value && !held ? "The record has no date to compare with." : "", claim.reports.every((r) => r.model) ? "Read by the local model." : ""];
    return { ...claim, ...judged, why: [judged.why, ...notes].filter(Boolean).join(" ") };
  });
}

/** The date a record's facts are from: its source's as-of, or the day a person checked it, whichever is later. */
export function recordDate(trust: { asOf: string | null; checked: string | null }): string | null {
  return [trust.asOf, trust.checked].filter((d): d is string => !!d).sort().pop() ?? null;
}
