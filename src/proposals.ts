// What a feed article says has changed, as changes to notes, and how an approved change is written. Plain rules, not a
// language model: a sentence must say the thing outright, between names the vault knows. No Obsidian imports →
// unit-testable.

import { isoDate } from "./dates";
import { keyTerms } from "./explore";
import { shortForm } from "./entityIndex";

/** Something a sentence can be about. */
export interface Named {
  path: string;
  title: string;
  kind: "organisation" | "place" | "country" | "commodity" | "other";
  /** A name to be trusted however short: "Chile", "Tin". Others that short are too often ordinary words. */
  short?: boolean;
}

export type Change =
  | { kind: "relation"; note: string; type: "owned-by" | "operated-by"; target: string; date: string; stake?: number }
  | { kind: "close"; note: string; type: "owned-by" | "operated-by"; target: string; date: string }
  | { kind: "status"; note: string; value: string; date: string }
  | { kind: "value"; note: string; field: string; value: number; unit: string; date: string }
  | { kind: "event"; event: string; entities: string[]; date: string; announced?: string; summary: string; acquirer?: string; target?: string; stake?: number };

export interface Proposal {
  /** Stable for the same article and claim, so a decision is remembered. */
  id: string;
  article: string;
  /** The sentence it was read from. */
  evidence: string;
  changes: Change[];
  /** Read by the local model, not by the rules. */
  model?: boolean;
}

export interface Reading {
  path: string;
  date: string;
  /** Title first, then the text. */
  text: string;
}

export interface Known {
  /** Who owns or runs a record now, as names. */
  current: (path: string, type: "owned-by" | "operated-by") => string[];
  /** Its `Status` now. */
  status: (path: string) => string | null;
  /** The size it records with a unit, and the property that holds it. */
  size?: (path: string) => { field: string; size: number; unit: string } | null;
}

/** A sentence that hedges says nothing has happened yet. */
export const HEDGED = /\b(not|no longer expected|may|might|could|would|will|plans?|planned|seeks?|seeking|consider\w*|agree[ds]? to|talks|propos\w+|expected|deny|denies|denied|reject\w*|if|whether|reportedly|rumou?r\w*)\b/i;

export interface Mention {
  named: Named;
  start: number;
  end: number;
}

/** A headline says "Sizewell B", the note "Sizewell B Nuclear Power Station". */
const STATION = /\s+(?:nuclear\s+)?(?:power\s+)?(?:station|plant)$/i;

/** Names found in a sentence, longest first, each word used once. A name starts with a capital. */
export class Names {
  private byName = new Map<string, Named>();
  private longest = 1;
  /** "US", "UK": a country by its initials, only as written in capitals, or "us" would be America. */
  private initials = new Map<string, Named>();

  constructor(entries: Iterable<Named>) {
    for (const e of entries) {
      const short = e.kind === "country" ? /\(([A-Z]{2,3})\)$/.exec(e.title)?.[1] : undefined;
      // "U.S." is read as "U.S", its last stop left behind.
      if (short) for (const written of [short, short.split("").join(".")]) this.initials.set(written, e);
      for (const name of [e.title, e.title.replace(/\s*\([^)]*\)/g, ""), e.kind === "place" ? shortForm(e.title) : null, e.kind === "place" ? e.title.replace(STATION, "") : null]) {
        if (!name) continue;
        const words = name.match(WORD) ?? [];
        // A short form of one word ("Heysham") is as likely the town.
        if (words.length < 2 && name !== e.title && name !== e.title.replace(/\s*\([^)]*\)/g, "")) continue;
        // A single short word is too often an ordinary one.
        const least = e.short ? 2 : words.length > 1 ? 7 : e.kind === "place" ? 6 : 3;
        const key = words.join(" ").toLowerCase();
        if (key.length < least) continue;
        const had = this.byName.get(key);
        // An organisation beats a site of the same name.
        if (had && !(e.kind === "organisation" && had.kind !== "organisation")) continue;
        this.byName.set(key, e);
        this.longest = Math.max(this.longest, Math.min(words.length, 7));
      }
    }
  }

  /**
   * `typed` is for a question someone typed, where a name often has no capital: "glencore". Words that only ask, and
   * very short ones ("us"), still need one. A headline is read strictly.
   */
  in(sentence: string, typed = false): Mention[] {
    const words = [...sentence.replace(/[’']s\b/g, "  ").matchAll(WORD)];
    const used = new Set<number>();
    const out: Mention[] = [];
    for (let n = Math.min(this.longest, words.length); n >= 1; n--) {
      for (let i = 0; i + n <= words.length; i++) {
        const span = Array.from({ length: n }, (_, k) => i + k);
        if (!/^[\p{Lu}\d]/u.test(words[i][0]) && !(typed && span.some((k) => words[k][0].length >= 3 && keyTerms(words[k][0]).length > 0))) continue;
        if (span.some((k) => used.has(k))) continue;
        const written = span.map((k) => words[k][0]).join(" ");
        // "US$59 million" is money, not the country.
        const initials = n === 1 && sentence[words[i].index + written.length] !== "$" ? this.initials.get(written) : undefined;
        const named = initials ?? this.byName.get(written.toLowerCase());
        if (!named) continue;
        span.forEach((k) => used.add(k));
        out.push({ named, start: words[i].index, end: words[i + n - 1].index + words[i + n - 1][0].length });
      }
    }
    return out.sort((a, b) => a.start - b.start);
  }
}

const WORD = /[\p{L}\p{N}](?:[\p{L}\p{N}&.'’-]*[\p{L}\p{N}])?/gu;

const ACQUIRES =
  /^\s*(?:has\s+)?(?:acquires|acquired|buys|bought|takes over|took over|completed?s? (?:the |its )?acquisition of)\s+(?:(?:a|an|the)\s+)?(?:(?:remaining\s+|further\s+)?(\d+(?:\.\d+)?)\s?(?:%|per ?cent)(?:\s+(?:stake|interest|share))?\s+(?:in|of)\s+)?(?:the\s+)?$/i;
const OPERATES =
  /^\s*(?:has\s+)?(?:(?:becomes|became) (?:the )?operator of|(?:takes|took|assumes|assumed) over (?:the )?(?:operation|operations|running) (?:of|at))\s+(?:the\s+)?$/i;

interface Happening {
  /** Read from the text just after the name, or just before it. */
  after?: RegExp;
  before?: RegExp;
  status?: string;
  event?: string;
}

const BE = "^\\s*(?:has been |was |is |has )?";
const HAPPENINGS: Happening[] = [
  { after: /^\s*(?:has )?(?:closed|shut down|ceased (?:production|operations))\b/i, before: /\b(?:closes|closed|shuts|shut down)\s+(?:the |its )?$/i, status: "Closed", event: "closed" },
  { after: /^\s*(?:has )?(?:begins|began|starts|started) (?:commercial )?(?:operations|production)\b/i, status: "Operating", event: "commissioned" },
  { after: new RegExp(BE + "(?:commissioned|inaugurated|come online|came online|comes online)\\b", "i"), before: /\b(?:commissions|commissioned|inaugurates|inaugurated)\s+(?:the )?$/i, status: "Operating", event: "commissioned" },
  { before: /\bconstruction (?:begins|starts|began|started) (?:on|at)\s+(?:the )?$/i, status: "Under construction" },
  { after: new RegExp(BE + "(?:cancelled|canceled|scrapped)\\b", "i"), status: "Cancelled" },
  { after: new RegExp(BE + "(?:placed |put )?on care and maintenance\\b", "i"), status: "Mothballed" },
  { after: /^\s*(?:has )?(?:halts|halted|suspends|suspended) (?:operations|production)\b/i, event: "outage" },
  { after: new RegExp(BE + "damaged\\b", "i"), event: "damaged" },
  { after: new RegExp(BE + "sanctioned\\b", "i"), before: /\bsanctions\s+(?:the )?$/i, event: "sanctioned" },
  { after: new RegExp(BE + "nationali[sz]ed\\b", "i"), before: /\bnationali[sz](?:es|ed)\s+(?:the )?$/i, event: "nationalised" },
];

export function sentences(text: string): string[] {
  return text
    .replace(/([.!?])\s+(?=[\p{Lu}\d“"])/gu, "$1\n")
    .split(/\n+/)
    .map((s) => s.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/^[\s#>*-]+|[*_]/g, "").trim())
    .filter((s) => s.length > 10);
}

/** More talk that isn't news of a thing done, for the kinds below. */
export const SOFT = /\b(?:to (?:ban|impose|raise|lift|hold|reopen|restart|resign|step down)|threaten\w*|warns?|warned|vows?|vowed|weigh(?:s|ing)|mull\w*|urg(?:es|ed|ing)|calls? for|called for|poised|set to|to be banned|likely|possible|fears?|speculat\w*|preview|campaign\w*)\b|\?\s*$/i;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const DAY = new RegExp(`\\b(?:(\\d{1,2})(?:st|nd|rd|th)? (${MONTHS.join("|")})|(${MONTHS.join("|")}) (\\d{1,2})(?:st|nd|rd|th)?)\\b(?:,? (\\d{4}))?|\\b(\\d{4}-\\d{2}-\\d{2})\\b`, "i");

/** The day the sentence gives; without one, the day it was published, which is then only when it was announced. */
export function eventDate(sentence: string, published: string): { date: string; announced?: string } {
  const m = DAY.exec(sentence);
  if (m?.[6] && isoDate(m[6]) === m[6]) return { date: m[6] };
  if (m && !m[6]) {
    const month = MONTHS.indexOf((m[2] ?? m[3]).toLowerCase()) + 1;
    const on = (year: number) => `${year}-${String(month).padStart(2, "0")}-${(m[1] ?? m[4]).padStart(2, "0")}`;
    let day = on(Number(m[5] ?? published.slice(0, 4)));
    // "31 December", read in January, was last year.
    if (!m[5] && day > published) day = on(Number(published.slice(0, 4)) - 1);
    if (isoDate(day) === day) return { date: day };
  }
  return { date: published, announced: published };
}

const POLICY =
  /\b(?:bans|banned|imposes|imposed|introduces|introduced|slaps|slapped|lifts|lifted|raises|raised|sets|halts|halted|suspends|suspended|restricts|restricted)\b.{0,60}?\b(?:exports?|imports?|export bans?|import bans?|tariffs?|quotas?|export controls?)\b/i;
/** A court or government banning something, and a trade truce carried on. */
const STATE_BAN =
  /\b(?:court|government|ministry|regulator|parliament|lawmakers)\b[^.]{0,80}?\b(?:(?:bans|banned|outlaws|outlawed|prohibits|prohibited)\b(?! (?:group|organisation|organization|outfit|substance|item)s?\b)|order(?:s|ed)?\b[^.]{0,40}?\bban\b)/i;
const BANS = /^\s*(?:has )?(?:bans|banned|outlaws|outlawed)\b/i;
const TRUCE = /\btrade truce\b[^.]{0,30}?\bextended\b|\bextends?\b[^.]{0,30}?\btrade truce\b|\bextended\b[^.]{0,30}?\btrade truce\b/i;
/** "An order to ban" is an order given, not a plan. */
const ORDERED = /(\border(?:s|ed)?\b[^.]{0,40}?)\bto ban\b/gi;

const PRICE =
  /\b(?:jump|surge|soar|plunge|tumble|slump|fall|fell|rise|rose|drop|gain|crash|climb|sink|sank|spike)(?:s|d|ed|ped)?\b[^.%]{0,30}?(\d+(?:\.\d+)?)\s?(?:%|per ?cent)/i;
const ELECTION = /\belections?\b/i;
const VOTED = /\b(?:holds|held|wins|won|votes|voted)\b/i;
const LEADER =
  /\b(?:sworn in as|takes office as|took office as|resigns as|resigned as|steps down as|stepped down as|ousted as|elected(?: as)?)\s+(?:the )?(?:new )?(?:\p{Lu}[\p{L}'’]+ )?(?:president|prime minister|chancellor|premier)\b|\bnew (?:president|prime minister) (?:has been |was |is )?sworn in\b/iu;

/** Capacity and output: which wording speaks of which property, and how each unit is written. */
const SIZED: Record<string, RegExp> = { capacity: /\b(?:capacity|expanded|expands|upgraded|uprated)\b/i, production: /\b(?:produced|produces|production|output)\b/i };
const UNITS: Record<string, string> = { MW: "(?:MW|megawatts?)", Mt: "(?:Mt|million (?:metric )?(?:tonnes|tons))" };
/** A part of a year, an addition or a ceiling is not the figure the note holds. */
const PARTIAL = new RegExp(`\\b(?:quarter|month|week|half|q[1-4]|h[12]|so far|adds?|added|additional|extra|another|up to|by \\d|${MONTHS.join("|")})\\b`, "i");

function sizeStated(sentence: string, field: string, unit: string): number | null {
  const about = /production/i.test(field) ? "production" : "capacity";
  if (!SIZED[about].test(sentence) || PARTIAL.test(sentence)) return null;
  const all = [...sentence.matchAll(new RegExp(`\\b(to|is|of|at|produced|produces)?\\s*(\\d[\\d,]*(?:\\.\\d+)?)\\s?${UNITS[unit]}\\b`, "gi"))];
  // Two figures in the unit and there is no telling which is meant.
  if (all.length !== 1 || !all[0][1]) return null;
  const n = Number(all[0][2].replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The changes that only record an event, and the capacity or output of a place. */
function others(sentence: string, names: Names, known: Known, published: string, add: (claim: string, evidence: string, changes: Change[]) => void): void {
  if (SOFT.test(sentence.replace(ORDERED, "$1ban"))) return;
  const found = [...new Map(names.in(sentence).map((m) => [m.named.path, m.named])).values()];
  const of = (kind: Named["kind"]) => found.filter((n) => n.kind === kind);
  const event = (kind: string, about: Named[]): void => {
    const entities = about.map((n) => n.path);
    if (!entities.length) return;
    add(`${kind}|${[...entities].sort().join("|")}`, sentence, [{ kind: "event", event: kind, entities, ...eventDate(sentence, published), summary: sentence }]);
  };
  const countries = of("country"), organisations = of("organisation"), places = of("place");

  // "Chile bans…": the country itself, just before the verb.
  const itself = names.in(sentence).some((m) => m.named.kind === "country" && BANS.test(sentence.slice(m.end)));
  const ruled = countries.length > 0 && (STATE_BAN.test(sentence) || TRUCE.test(sentence) || itself);
  if (ruled || (POLICY.test(sentence) && (countries.length || organisations.length))) event("policy", [...countries, ...organisations]);
  const moved = /\b(?:prices?|futures)\b/i.test(sentence) ? PRICE.exec(sentence) : null;
  // A commodity is often written small: "lithium prices".
  if (moved && Number(moved[1]) >= 10) event("price-shock", names.in(sentence, true).map((m) => m.named).filter((n) => n.kind === "commodity"));
  // A company's own elections and presidents are not a country's.
  if (countries.length === 1 && !organisations.length) {
    if (ELECTION.test(sentence) && VOTED.test(sentence)) event("election", countries);
    if (LEADER.test(sentence)) event("leader-change", countries);
  }
  // One place, or there is no telling which the sentence means.
  if (places.length !== 1) return;
  const place = places[0];
  const s = sentence.replace(/[’']s\b/g, "  ");
  for (const m of names.in(sentence).filter((x) => x.named.path === place.path)) {
    if (/^\s*(?:has )?(?:reopened|reopens|restarted|restarts|resumed (?:production|operations)|resumes (?:production|operations))\b/i.test(s.slice(m.end)) || /\b(?:reopens|reopened|restarts|restarted)\s+(?:the |its )?$/i.test(s.slice(0, m.start))) {
      event("reopened", [place]);
    }
  }
  const held = known.size?.(place.path);
  if (!held || !UNITS[held.unit]) return;
  const value = sizeStated(sentence, held.field, held.unit);
  if (value !== null && value !== held.size) {
    add(`value|${place.path}|${held.field}|${value}`, sentence, [{ kind: "value", note: place.path, field: held.field, value, unit: held.unit, date: published }]);
  }
}

const norm = (s: string): string => s.toLowerCase().replace(/\s*\([^)]*\)/g, "").trim();

export function propose(article: Reading, names: Names, known: Known): Proposal[] {
  const out = new Map<string, Proposal>();
  const add = (claim: string, evidence: string, changes: Change[]): void => {
    const id = `${article.path}|${claim}`;
    if (changes.length && !out.has(id)) out.set(id, { id, article: article.path, evidence, changes });
  };
  const date = article.date;
  for (const sentence of sentences(article.text)) {
    if (HEDGED.test(sentence)) continue;
    others(sentence, names, known, date, add);
    const found = names.in(sentence).filter((m) => m.named.kind !== "commodity");
    // The gaps are read from the same text the names were placed in.
    const s = sentence.replace(/[’']s\b/g, "  ");
    for (let i = 0; i + 1 < found.length; i++) {
      const a = found[i].named, b = found[i + 1].named;
      if (a.kind !== "organisation" || b.kind === "country" || a.path === b.path) continue;
      const gap = s.slice(found[i].end, found[i + 1].start);
      const bought = ACQUIRES.exec(gap);
      const type = bought ? ("owned-by" as const) : OPERATES.test(gap) ? ("operated-by" as const) : null;
      if (!type) continue;
      const stake = bought?.[1] ? Number(bought[1]) / 100 : undefined;
      const now = known.current(b.path, type);
      if (now.some((n) => norm(n) === norm(a.title))) continue;
      const changes: Change[] = [{ kind: "relation", note: b.path, type, target: a.path, date, ...(stake === undefined || stake >= 1 ? {} : { stake }) }];
      // Buying all of it, or taking over the running, ends what was there before; buying a share does not.
      if (stake === undefined || stake >= 1) for (const old of now) changes.push({ kind: "close", note: b.path, type, target: old, date });
      if (bought) changes.push({ kind: "event", event: "acquired", entities: [b.path, a.path], date, summary: sentence, acquirer: a.path, target: b.path, ...(stake === undefined ? {} : { stake }) });
      add(`${type}|${b.path}|${a.path}`, sentence, changes);
    }
    for (const m of found) {
      if (m.named.kind === "country") continue;
      const before = s.slice(0, m.start), after = s.slice(m.end);
      for (const h of HAPPENINGS) {
        if (!(h.after?.test(after) || h.before?.test(before))) continue;
        const changes: Change[] = [];
        const status = known.status(m.named.path);
        if (h.status && m.named.kind !== "organisation") {
          if (status?.toLowerCase() === h.status.toLowerCase()) continue;
          changes.push({ kind: "status", note: m.named.path, value: h.status, date });
        }
        const acted = h.event === "damaged" || h.event === "sanctioned" || h.event === "nationalised";
        if (h.event) changes.push({ kind: "event", event: h.event, entities: [m.named.path], date, summary: sentence, ...(acted ? { target: m.named.path } : {}) });
        add(`${h.status ?? h.event}|${m.named.path}`, sentence, changes);
      }
    }
  }
  return [...out.values()];
}

/** How an approved change is marked: never verified, and unverified when the article itself is. */
export interface Provenance {
  /** One link, or one for each report. */
  source: string | string[];
  trust: "sourced" | "unverified";
}

export function provenanceOf(article: { url: string | null; source: unknown; link: string }): Provenance {
  if (typeof article.source === "string" && article.source.startsWith("model-generated")) return { source: article.source, trust: "unverified" };
  return { source: article.url ?? article.link, trust: "sourced" };
}

type Fm = Record<string, unknown>;
const FLAT: Record<string, string[]> = { "owned-by": ["Owner", "Owners"], "operated-by": ["Operator", "Operators"] };

const linkName = (v: unknown): string => String(v).replace(/^\[\[(?:[^\]|]*\|)?([^\]]*)\]\]$/, "$1").replace(/^.*\//, "");
const list = (v: unknown): Fm[] => (Array.isArray(v) ? (v as Fm[]) : []);

/** Who the frontmatter says owns or runs this now. */
export function currentOf(fm: Fm, type: "owned-by" | "operated-by"): string[] {
  const flat = FLAT[type].flatMap((f) => {
    const v = fm[f];
    return Array.isArray(v) ? v.map(linkName) : typeof v === "string" ? v.split(";").map((x) => linkName(x.trim())) : [];
  });
  const open = list(fm.relations).filter((r) => r.type === type && !r.to).map((r) => linkName(r.target));
  return [...new Set([...flat, ...open].filter(Boolean))];
}

/**
 * Write one approved change into a note's frontmatter. `link` turns a record into the text of a link; `name` is the
 * old owner or operator as `currentOf` gave it. What was true before is kept, with an end date.
 */
export function applyChange(fm: Fm, change: Exclude<Change, { kind: "event" }>, by: Provenance, link: (target: string) => string): void {
  if (change.kind === "relation") {
    const target = link(change.target);
    const entries = list(fm.relations);
    if (entries.some((r) => r.type === change.type && !r.to && linkName(r.target) === linkName(target))) return;
    fm.relations = [...entries, { type: change.type, target, ...(change.stake === undefined ? {} : { stake: change.stake }), from: change.date, to: null, ...by }];
  } else if (change.kind === "close") {
    const old = norm(change.target);
    // Ended already on that day: nothing is left to end.
    if (!currentOf(fm, change.type).some((n) => norm(n) === old) && list(fm.relations).some((r) => r.type === change.type && String(r.to) === change.date && norm(linkName(r.target)) === old)) return;
    let written: string = change.target;
    // The plain property holds who it is now: the old name comes out, and an approved successor goes in.
    const successors = list(fm.relations).filter((r) => r.type === change.type && !r.to).map((r) => String(r.target));
    for (const field of FLAT[change.type]) {
      const v = fm[field];
      const parts = Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(";").map((x) => x.trim()) : [];
      const kept = parts.filter((x) => norm(linkName(x)) !== old || !(written = x));
      if (kept.length === parts.length) continue;
      for (const s of successors) if (!kept.some((x) => norm(linkName(x)) === norm(linkName(s)))) kept.push(s);
      if (!kept.length) delete fm[field];
      else fm[field] = Array.isArray(v) ? kept : kept.join("; ");
    }
    const entries = list(fm.relations);
    const open = entries.find((r) => r.type === change.type && !r.to && norm(linkName(r.target)) === old);
    if (open) Object.assign(open, { to: change.date });
    else fm.relations = [...entries, { type: change.type, target: written, to: change.date, ...by }];
  } else {
    const field = change.kind === "value" ? change.field : "Status";
    const was = fm[field];
    if (String(was).toLowerCase() === String(change.value).toLowerCase()) return;
    const history = list(fm.history);
    const open = history.find((h) => h.field === field && !h.to);
    if (open) {
      open.value ??= was;
      open.to = change.date;
    } else if (typeof was === "string" || typeof was === "number") {
      const source = typeof fm.source === "string" ? { source: fm.source } : { trust: "unverified" };
      history.push({ field, value: was, from: null, to: change.date, ...source });
    }
    fm.history = [...history, { field, from: change.date, to: null, ...by }];
    fm[field] = change.value;
  }
}

/**
 * The note for an approved event, as the Schema Events note has it: its name, the year folder it belongs in and its
 * text. A role names who did what to whom.
 */
export function eventNote(
  change: Extract<Change, { kind: "event" }>,
  by: Provenance,
  link: (target: string) => string,
  title: (target: string) => string,
  confidence: "confirmed" | "reported" = "reported"
): { year: string; name: string; text: string } {
  const q = (s: string) => JSON.stringify(s);
  const roles = (["acquirer", "target"] as const).flatMap((r) => {
    const who = change[r];
    return who ? [`${r}: ${q(link(who))}`] : [];
  });
  return {
    year: change.date.slice(0, 4),
    name: `${change.date} ${title(change.entities[0])} ${change.event}`.replace(/[\\/:*?"<>|#^[\]]/g, " ").trim(),
    text: [
      "---", "tags: [Event]", `date: ${change.date}`, `kind: ${change.event}`, ...roles,
      ...(change.announced ? [`announced: ${change.announced}`] : []),
      ...(change.stake === undefined ? [] : [`stake: ${change.stake}`]),
      `Entities: [${change.entities.map((e) => q(link(e))).join(", ")}]`,
      `summary: ${q(change.summary)}`, `source: ${JSON.stringify(by.source)}`, `confidence: ${confidence}`, `trust: ${by.trust}`, "---", "",
    ].join("\n"),
  };
}

/** A line saying what a change will do. */
export function describeChange(c: Change, title: (target: string) => string): string {
  if (c.kind === "relation") return `${title(c.note)}: ${c.type === "owned-by" ? "owned by" : "operated by"} ${title(c.target)}${c.stake ? ` (${+(c.stake * 100).toFixed(2)}%)` : ""}`;
  if (c.kind === "close") return `${title(c.note)}: end ${c.type === "owned-by" ? "ownership" : "operation"} by ${title(c.target)}`;
  if (c.kind === "value") return `${title(c.note)}: ${c.field} becomes ${c.value} ${c.unit}`;
  if (c.kind === "status") return `${title(c.note)}: status becomes ${c.value}`;
  return `New event: ${c.event}, ${c.entities.map(title).join(" and ")}`;
}
