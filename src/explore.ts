// "What would you like to know?": a word, a name or a whole question, and everything close to it. No Obsidian
// imports → unit-testable.
//
// Four signals, each found elsewhere in the plugin, are put together here: the names (search.ts), the words inside the
// notes (connections/tfidf.ts), the links between them, and the places that name them. A note's score is their sum, so
// one that is linked, similar and named comes before one that only says the word, and every result can say why it is there.

import { bodyOf } from "./dataPins";
import { FindItem, fold } from "./search";
import { TfIdfIndex } from "./connections/tfidf";
import { tokenize } from "./connections/tokenize";

export type HitKind = "topic" | "company" | "place" | "event" | "article";

export const HIT_KINDS: { id: HitKind; label: string; icon: string }[] = [
  { id: "topic", label: "Notes", icon: "file-text" },
  { id: "company", label: "Companies", icon: "building-2" },
  { id: "place", label: "Places", icon: "map-pin" },
  { id: "event", label: "Events", icon: "calendar" },
  { id: "article", label: "Articles", icon: "newspaper" },
];

/** Words that ask, rather than say what about. The tokenizer already drops the commonest ones. */
const ASKING = new Set(
  (
    "tell show find give list know learn explain describe want need please everything anything something thing stuff info " +
    "information detail fact happen happened happening work made make mean call called many much lot biggest largest best " +
    "main major top important world does whose there related relate relates connected connection about ever still today own owns owned used using"
  ).split(" ")
);

/** What a question is about, once the asking is taken away: "how is copper mined in Chile" → copper, mined, chile. */
export function keyTerms(question: string): string[] {
  const all = [...new Set(tokenize(fold(question), { minTokenLength: 2 }))];
  const kept = all.filter((t) => !ASKING.has(t));
  // "What makes the world work" has nothing else in it: better those words than none.
  return kept.length > 0 ? kept : all;
}

export interface Subject {
  item: FindItem;
  /** The words of the question that name it, folded. */
  phrase: string;
}

const MAX_WORDS = 7;
const singular = (w: string): string => (w.length >= 4 && w.endsWith("s") && !/(ss|us|is)$/.test(w) ? w.slice(0, -1) : w);
const wordsOf = (text: string): string[] => fold(text).split(/[^\p{L}\p{N}']+/u).filter((w) => w !== "").map((w) => w.replace(/'s$/, ""));

/** The ways a note can be named: its title, its aliases, and for "Border Gateway Protocol (BGP)" each half. */
function namesOf(item: FindItem): string[] {
  const names = [item.title, ...(item.aliases ?? [])];
  const m = /^(.+?)\s*\(([^()]+)\)$/.exec(item.title);
  if (m) names.push(m[1], m[2]);
  // "Hormuz" is the strait, and "rare earth" the elements.
  const place = /^(?:strait|gulf|port|sea|isle|lake|mount|river) (?:of )?(.+)$/i.exec(item.title);
  if (place) names.push(place[1]);
  const kind = /^(\S+ \S+) (?:elements?|metals?|minerals?)$/i.exec(item.title);
  if (kind) names.push(kind[1]);
  return names;
}

/**
 * The notes the question names outright, longest names first, in the order they were asked about.
 *
 * `weight` settles a name shared by several notes: the best connected one is almost always the one meant.
 */
export function subjectsIn(question: string, items: FindItem[], weight: (path: string) => number, max = 3): Subject[] {
  const words = wordsOf(question);
  const terms = new Set(keyTerms(question));
  /** The name to look for → where in the question it stands. */
  const wanted = new Map<string, { from: number; to: number }>();
  for (let from = 0; from < words.length; from++) {
    for (let to = Math.min(words.length, from + MAX_WORDS); to > from; to--) {
      const part = words.slice(from, to);
      // "of the" and "tell me" name nothing, whatever a note is called.
      if (!part.some((w) => keyTerms(w).some((t) => terms.has(t)))) continue;
      const head = part.slice(0, -1);
      const last = part[part.length - 1];
      for (const end of new Set([last, singular(last), `${last}s`])) {
        const key = [...head, end].join(" ");
        if (!wanted.has(key)) wanted.set(key, { from, to });
      }
    }
  }
  if (wanted.size === 0) return [];

  const best = new Map<string, { item: FindItem; at: { from: number; to: number }; worth: number }>();
  for (const item of items) {
    for (const name of namesOf(item)) {
      const key = wordsOf(name).join(" ");
      const at = wanted.get(key);
      if (!at) continue;
      // A note's own title beats another's alias, however well connected that one is.
      const worth = weight(item.path) + (name === item.title ? 1e6 : 0) - (item.kind === "article" ? 1e5 : 0);
      const slot = `${at.from}-${at.to}`;
      const had = best.get(slot);
      if (!had || worth > had.worth) best.set(slot, { item, at, worth });
    }
  }
  const taken: boolean[] = words.map(() => false);
  const out: { subject: Subject; from: number }[] = [];
  for (const { item, at } of [...best.values()].sort((a, b) => b.at.to - b.at.from - (a.at.to - a.at.from) || a.at.from - b.at.from)) {
    if (out.length === max) break;
    if (taken.slice(at.from, at.to).some(Boolean) || out.some((o) => o.subject.item.path === item.path)) continue;
    taken.fill(true, at.from, at.to);
    out.push({ subject: { item, phrase: words.slice(at.from, at.to).join(" ") }, from: at.from });
  }
  return out.sort((a, b) => a.from - b.from).map((o) => o.subject);
}

export interface TextHit {
  path: string;
  /** 0–1, against the best match. */
  score: number;
  terms: string[];
}

/** Notes that use the words. One using them all counts for more than one repeating a single word. */
export function textHits(index: TfIdfIndex, terms: string[], limit = 300): TextHit[] {
  const found = new Map<string, TextHit>();
  let known = 0;
  for (const term of terms) {
    /** The word's best form in each note: "collapse" and "collapsed" are one word said twice, not two. */
    const best = new Map<string, number>();
    for (const form of [term, ...index.variants(term)]) {
      const idf = Math.log(1 + index.size / (1 + index.documentFrequency(form))) * (form === term ? 1 : 0.7);
      for (const h of index.query(new Map([[form, 1]]), 2000)) best.set(h.path, Math.max(best.get(h.path) ?? 0, h.score * idf));
    }
    if (best.size === 0) continue;
    known++;
    for (const [path, score] of best) {
      const hit = found.get(path) ?? { path, score: 0, terms: [] };
      hit.score += score;
      hit.terms.push(term);
      found.set(path, hit);
    }
  }
  const out = [...found.values()];
  for (const h of out) h.score *= (h.terms.length / known) ** 2;
  out.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  const top = out[0]?.score || 1;
  return out.slice(0, limit).map((h) => ({ ...h, score: h.score / top }));
}

/** A note one link from a subject. */
export interface Link {
  path: string;
  /** The property that holds the link, or "link" for one in the text. */
  field: string;
  /** How many notes it is linked with: a hub linked to everything says little. */
  degree: number;
}

export interface Evidence {
  subjects: Subject[];
  terms: string[];
  /** Notes whose name has the words, best first. */
  named: FindItem[];
  /** For each subject, in order, the notes linked with it. */
  links: Link[][];
  text: TextHit[];
  /** For each subject, in order, the notes most like it. */
  alike: { path: string; score: number }[][];
}

export interface Hit {
  item: FindItem;
  score: number;
  why: string[];
}

const WEIGHTS = { named: 0.8, text: 0.9, link: 0.6, alike: 0.5, both: 0.6 };

/** What a note that answers none of the question's words keeps of its score. */
const UNCOVERED = 0.25;

/** Below this share of the best result, a note is not close: it only touches the subject. */
const FLOOR = 0.12;
/** Unless there is little else to show. */
const AT_LEAST = 12;

/** Everything close to the question, closest first. The subjects themselves are left out: they head the page. */
export function rank(e: Evidence, itemOf: (path: string) => FindItem | undefined): Hit[] {
  const hits = new Map<string, { score: number; why: string[]; linked: Set<number>; covers: Set<string> }>();
  const wordsIn = (text: string): string[] => tokenize(fold(text), { minTokenLength: 2 });
  const cover = (h: { covers: Set<string> }, words: string[]) => {
    for (const w of words) if (e.terms.includes(w)) h.covers.add(w);
  };
  const at = (path: string) => {
    let h = hits.get(path);
    if (!h) hits.set(path, (h = { score: 0, why: [], linked: new Set(), covers: new Set() }));
    return h;
  };
  e.named.forEach((item, i) => {
    // "bgp" inside CBGP is letters, not the word. A name with none of the words is a misspelling forgiven: keep it.
    const name = fold([item.title, ...(item.aliases ?? [])].join(" "));
    if (e.terms.some((t) => name.includes(t)) && !e.terms.some((t) => startsWord(name, t))) return;
    const h = at(item.path);
    h.score += WEIGHTS.named * (1 - (0.6 * i) / Math.max(1, e.named.length));
    h.why.push("In its name");
    cover(h, wordsIn(`${item.title} ${item.detail}`));
  });
  e.links.forEach((links, s) => {
    const about = wordsIn(e.subjects[s].phrase);
    for (const l of links) {
      const h = at(l.path);
      if (h.linked.has(s)) continue;
      h.linked.add(s);
      cover(h, about);
      h.score += WEIGHTS.link / Math.max(1, Math.log2(1 + l.degree) / 3);
      const named = e.subjects[s].item.title;
      h.why.push(l.field === "link" || l.field === "up" ? `Linked with ${named}` : `${l.field}: ${named}`);
    }
  });
  e.alike.forEach((list, s) => {
    const top = list[0]?.score || 1;
    for (const a of list) {
      const h = at(a.path);
      h.score += (WEIGHTS.alike * a.score) / top / e.alike.length;
      if (h.why.length === 0) h.why.push(`Much like ${e.subjects[s].item.title}`);
    }
  });
  for (const t of e.text) {
    const h = at(t.path);
    h.score += WEIGHTS.text * t.score;
    h.why.push(`Mentions ${t.terms.join(", ")}`);
    cover(h, t.terms);
  }
  // Asked about two things, a note tied to both is the answer.
  for (const h of hits.values()) if (h.linked.size > 1) h.score += WEIGHTS.both * (h.linked.size - 1);

  const own = new Set(e.subjects.map((s) => s.item.path));
  const out: (Hit & { covered: number })[] = [];
  for (const [path, h] of hits) {
    const item = own.has(path) ? undefined : itemOf(path);
    if (!item) continue;
    // "UK defence spending" is not answered by everything British: what a note misses of the question, it pays for.
    const covered = e.terms.length === 0 ? 1 : h.covers.size / e.terms.length;
    out.push({ item, score: h.score * (UNCOVERED + (1 - UNCOVERED) * covered), why: h.why, covered });
  }
  out.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
  const floor = (out[0]?.score ?? 0) * FLOOR;
  return out.filter((h, i) => h.score >= floor || (i < AT_LEAST && h.covered >= 0.5)).map(({ item, score, why }) => ({ item, score, why }));
}

/** A place, with its name and what it is ("mine · chile") folded once rather than for every question. */
export interface Place {
  path: string;
  name: string;
  detail: string;
  fields: Map<string, { path: string | null }[]>;
  frontmatter?: Record<string, unknown>;
}

/**
 * The places that answer to every part of the question: "copper mines in Chile" is the pins that name Copper, are
 * mines, and name Chile. A part no place answers to is passed over, but not most of them: every place in Britain is no
 * answer to "UK defence spending".
 */
export function placesFor<P extends Place>(places: P[], subjects: Subject[], terms: string[]): P[] {
  const links = (p: P, path: string): boolean => {
    for (const values of p.fields.values()) for (const v of values) if (v.path === path) return true;
    return false;
  };
  /** A property that says exactly this: "Nation: Scotland", "Status: Operating". */
  const states = (p: P, phrase: string): boolean => {
    for (const key in p.frontmatter) {
      const v = p.frontmatter[key];
      if (typeof v === "string" && v.length === phrase.length && fold(v) === phrase) return true;
    }
    return false;
  };
  const all = (text: string, words: string[]): boolean => words.every((w) => startsWord(text, w));

  let left = places;
  let met = 0;
  const keep = (next: P[]): boolean => {
    if (next.length === 0) return false;
    left = next;
    met++;
    return true;
  };
  for (const s of subjects) {
    const { path } = s.item;
    const words = wordsOf(s.phrase).map(singular);
    keep(left.filter((p) => p.path !== path && (links(p, path) || all(p.detail, words) || states(p, s.phrase)))) || keep(left.filter((p) => p.path !== path && all(p.name, words)));
  }
  // The other words say what kind of place, or how it stands. Only if none does are they looked for in names:
  // "nuclear power in France" is every nuclear station there, not the few with "power" in their name.
  const inPhrase = new Set(subjects.flatMap((s) => tokenize(s.phrase, { minTokenLength: 2 })));
  const others = terms.filter((t) => !inPhrase.has(t)).map(singular);
  const kind = others.filter((w) => keep(left.filter((p) => startsWord(p.detail, w) || states(p, w))));
  if (kind.length === 0) for (const w of others) keep(left.filter((p) => startsWord(p.name, w)));
  return met > 0 && met >= (subjects.length + others.length) / 2 ? left : [];
}

function startsWord(text: string, w: string): boolean {
  for (let i = text.indexOf(w); i >= 0; i = text.indexOf(w, i + 1)) if (i === 0 || !/[\p{L}\p{N}]/u.test(text[i - 1])) return true;
  return false;
}

/**
 * With no subject named outright, a note that has every word in its name is what was meant: "why did the Brumadinho
 * dam collapse" is about the event of that name, and what that links to is close too.
 */
export function implied(named: FindItem[], terms: string[]): Subject | null {
  if (terms.length < 2) return null;
  const item = named.find((i) => {
    const has = new Set(tokenize(fold([i.title, ...(i.aliases ?? [])].join(" ")), { minTokenLength: 2 }));
    return terms.every((t) => has.has(t));
  });
  return item ? { item, phrase: terms.join(" ") } : null;
}

/** The note's own words that best answer: the sentence using most of the terms, or its opening one. */
export function excerpt(note: string, terms: string[], max = 220, summary = ""): string {
  const text = bodyOf(note)
    .replace(/```[\s\S]*?(```|$)/g, "\n")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/<!--[\s\S]*?-->|%%[\s\S]*?%%/g, " ")
    .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, (_m, t: string) => t.split("/").pop()!.replace(/^#/, ""))
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  const sentences: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    // Headings, tables, rules and inline fields are not sentences.
    if (line === "" || /^(#|\||---|\*\*\*|[\w -]+::)/.test(line)) continue;
    const plain = line.replace(/^(>|\s|\[![\w-]+\][+-]?|[-*+] (\[.\] )?|\d+\. )+/, "").replace(/\*\*|__|==|~~/g, "").replace(/\s+/g, " ").trim();
    if (plain.split(" ").length < 4) continue;
    // Marked, then split: a lookbehind would not run on an older iPhone.
    sentences.push(...plain.replace(/([.!?])\s+(?=\p{Lu})/gu, "$1\n").split("\n"));
  }
  // An event has no text of its own, only a summary among its properties.
  if (sentences.length === 0 && summary.trim() !== "") sentences.push(summary.trim());
  if (sentences.length === 0) return "";
  let best = sentences[0], most = 0;
  for (const s of sentences) {
    const has = new Set(tokenize(fold(s), { minTokenLength: 2 }));
    const n = terms.filter((t) => has.has(t)).length;
    if (n > most) [best, most] = [s, n];
  }
  if (best.length <= max) return best;
  // Cut around the first term rather than always at the start.
  const first = most === 0 ? 0 : Math.max(0, Math.min(...terms.map((t) => fold(best).indexOf(t)).filter((i) => i >= 0), best.length));
  let from = first < max * 0.7 ? 0 : best.lastIndexOf(" ", first - 60) + 1;
  if (from >= best.length) from = 0;
  const cut = best.slice(from, from + max);
  return (from > 0 ? "…" : "") + cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 40)) + (from + max < best.length ? "…" : "");
}
