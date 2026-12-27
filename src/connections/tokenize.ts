// Turning a note into weighted terms. No Obsidian imports → unit-testable.

import { fold } from "../search";

/** Common English words plus the markdown/vault furniture that appears in nearly every note. */
const STOPWORDS = new Set(
  (
    "a about above after again against all also am an and any are as at be because been before being below " +
    "between both but by can cannot could did do does doing down during each few for from further had has have " +
    "having he her here hers herself him himself his how i if in into is it its itself just me more most my " +
    "myself no nor not now of off on once only or other ought our ours ourselves out over own same she should " +
    "so some such than that the their theirs them themselves then there these they this those through to too " +
    "under until up very was we were what when where which while who whom why will with would you your yours " +
    "yourself yourselves use used using one two three first second next new like via etc eg ie"
  ).split(" ")
);

export interface TokenizeOptions {
  minTokenLength: number;
}

/**
 * Strip everything that is markup rather than content.
 *
 * Wikilinks keep their *display* text and lose their path: `[[a/b/Networking|Networking]]` is
 * the word "networking", not the three path segments, which would otherwise make every note in
 * a folder look alike.
 */
export function stripMarkup(text: string): string {
  return text
    .replace(/^---\n[\s\S]*?\n---\n?/, "") // frontmatter, when not already removed
    .replace(/```[\s\S]*?```/g, " ") // fenced code
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/`[^`\n]*`/g, " ") // inline code
    .replace(/!?\[\[([^\]|]*)\|([^\]]*)\]\]/g, " $2 ") // aliased wikilink → its display text
    .replace(/!?\[\[([^\]]*)\]\]/g, (_m, target: string) => " " + target.split("/").pop() + " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, " $1 ") // markdown link → its label
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/<[^>\n]*>/g, " ") // html
    .replace(/^\s*[\w-]+::.*$/gm, " ") // dataview inline fields
    .replace(/[*_~>#|=-]+/g, " ");
}

/**
 * Light plural folding only. A real stemmer is a large bug surface and actively harms an
 * acronym-heavy corpus — the guard below is what keeps `bus` from becoming `bu`, at the price
 * of leaving `bus`/`buses` unmerged. That is the right way round for this vault.
 */
export function normalizeToken(token: string): string {
  if (token.length >= 5 && token.endsWith("s") && !/(ss|us|is)$/.test(token)) return token.slice(0, -1);
  return token;
}

export function tokenize(text: string, opts: TokenizeOptions): string[] {
  const out: string[] = [];
  for (const raw of fold(stripMarkup(text)).split(/[^a-z0-9']+/)) {
    const token = raw.replace(/^'+|'+$/g, "").replace(/'s$/, "");
    if (token.length < opts.minTokenLength) continue;
    if (/^\d+$/.test(token)) continue;
    if (STOPWORDS.has(token)) continue;
    out.push(normalizeToken(token));
  }
  return out;
}

export interface NoteText {
  title: string;
  aliases: string[];
  headings: string[];
  tags: string[];
  body: string;
}

/** Where a word appears matters: a title match is a far stronger signal than a body mention. */
const WEIGHT = { title: 3, alias: 3, heading: 2, tag: 2, body: 1 };

/** Term → weighted frequency for one note. */
export function noteTerms(note: NoteText, opts: TokenizeOptions): Map<string, number> {
  const terms = new Map<string, number>();
  const add = (text: string, weight: number): void => {
    for (const t of tokenize(text, opts)) terms.set(t, (terms.get(t) ?? 0) + weight);
  };

  add(note.title, WEIGHT.title);
  for (const a of note.aliases) add(a, WEIGHT.alias);
  for (const h of note.headings) add(h, WEIGHT.heading);
  // Tag paths are split so `ComputerScience/Networking` contributes both halves.
  for (const tag of note.tags) add(tag.replace(/[/_-]+/g, " "), WEIGHT.tag);
  add(note.body, WEIGHT.body);

  return terms;
}
