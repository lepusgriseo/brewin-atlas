// Where the vault's reference knowledge is thin: links pointing at notes that were never
// written, fields left unfilled, and notes that are a title and little else. No Obsidian imports
// → unit-testable.
//
// This works from the note records rather than the graph, because the graph deliberately throws
// most of this away: a missing note cited once builds no bridge and a field left empty produces
// no edge, and those are precisely the gaps worth reporting.

import { NoteInput } from "./connections/types";

/** Same folding the graph builder uses, so "Chevron" and "chevron.md" are one missing note. */
function normalize(raw: string): string {
  return raw.replace(/\.md$/i, "").trim().toLowerCase();
}

/**
 * A link whose text is a Dataview expression rather than a note title.
 *
 * Templates carry `[[`=this.file.name`]]` and the like, which Obsidian resolves to nothing and so
 * reports as a broken link. On this vault that one pattern was the most-cited "missing note" of
 * all, at 90 citers, and it is not a gap in anybody's knowledge.
 */
function isExpression(raw: string): boolean {
  return raw.includes("`") || raw.trimStart().startsWith("=");
}

function inFolders(path: string, folders: string[]): boolean {
  if (folders.length === 0) return true;
  return folders.some((f) => {
    const root = f.replace(/\/+$/, "");
    return path === root + ".md" || path.startsWith(root + "/");
  });
}

export interface MissingTarget {
  /** Folded identity. */
  key: string;
  /** The spelling the vault uses most often for it. */
  label: string;
  /** Notes linking to it, most recently seen first is not meaningful here — sorted by path. */
  citers: { path: string; title: string }[];
  /** The frontmatter fields it is cited from, alphabetical. `link` for a body link. */
  fields: string[];
}

export interface CoverageOptions {
  /** Restrict to these folders. Empty means the whole snapshot. */
  folders?: string[];
  limit?: number;
  /** Ignore targets cited by fewer notes than this. */
  minCiters?: number;
}

/**
 * Links that point at notes nobody has written, most-cited first.
 *
 * The count is of citing *notes*, not links: a note naming the same missing company in `Owner:`
 * and again in its body wants it once. The most-cited missing note is the most valuable one to
 * write, which is the whole point of the list.
 */
export function missingTargets(notes: NoteInput[], opts: CoverageOptions = {}): MissingTarget[] {
  const found = new Map<string, { labels: Map<string, number>; citers: Map<string, string>; fields: Set<string> }>();

  const add = (raw: string, note: NoteInput, field: string): void => {
    const key = normalize(raw);
    if (!key || isExpression(raw)) return;
    const entry = found.get(key) ?? { labels: new Map(), citers: new Map(), fields: new Set() };
    const label = raw.replace(/\.md$/i, "").trim();
    entry.labels.set(label, (entry.labels.get(label) ?? 0) + 1);
    entry.citers.set(note.path, note.title);
    entry.fields.add(field);
    found.set(key, entry);
  };

  for (const note of notes) {
    if (!inFolders(note.path, opts.folders ?? [])) continue;
    for (const link of note.frontmatterLinks) {
      if (link.target === null) add(link.raw, note, link.key);
    }
    for (const raw of note.danglingLinks) add(raw, note, "link");
  }

  const out: MissingTarget[] = [];
  for (const [key, entry] of found) {
    if (entry.citers.size < (opts.minCiters ?? 1)) continue;
    const label = [...entry.labels].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    out.push({
      key,
      label,
      citers: [...entry.citers].map(([path, title]) => ({ path, title })).sort((a, b) => a.path.localeCompare(b.path)),
      fields: [...entry.fields].sort(),
    });
  }
  out.sort((a, b) => b.citers.length - a.citers.length || a.label.localeCompare(b.label));
  return out.slice(0, opts.limit ?? out.length);
}

export interface FieldFill {
  field: string;
  /** Notes in scope carrying at least one link in this field. */
  filled: number;
  /** Notes in scope at all. */
  total: number;
  /** Of the filled ones, how many have every value resolving to a note that exists. */
  resolved: number;
}

/**
 * How much of a field is actually filled in, for one set of folders — "Currency: 0 of 213".
 *
 * Counted per note rather than per value, and split from `resolved` because the two failures are
 * different jobs: an empty field is a note to go and edit, an unresolved one is a note to write.
 */
export function fieldFill(notes: NoteInput[], fields: string[], opts: CoverageOptions = {}): FieldFill[] {
  const scope = notes.filter((n) => inFolders(n.path, opts.folders ?? []));
  return fields.map((field) => {
    let filled = 0;
    let resolved = 0;
    for (const note of scope) {
      const values = note.frontmatterLinks.filter((l) => l.key === field);
      if (values.length === 0) continue;
      filled++;
      if (values.every((v) => v.target !== null)) resolved++;
    }
    return { field, filled, total: scope.length, resolved };
  });
}

/** What a note weighs and when it was last touched — from `TFile.stat`, which the graph has no use for. */
export interface NoteRecord {
  path: string;
  title: string;
  size: number;
  /** Milliseconds since the epoch, as Obsidian reports it. */
  mtime: number;
}

export interface ThinOptions extends CoverageOptions {
  /** A note smaller than this is a stub — frontmatter and a heading, with nothing under it. */
  minBytes: number;
}

/** Notes small enough to be a title and little else, smallest first. */
export function thinNotes(records: NoteRecord[], opts: ThinOptions): NoteRecord[] {
  return records
    .filter((r) => inFolders(r.path, opts.folders ?? []) && r.size < opts.minBytes)
    .sort((a, b) => a.size - b.size || a.path.localeCompare(b.path))
    .slice(0, opts.limit ?? Infinity);
}

export interface StaleOptions extends CoverageOptions {
  /** Untouched for longer than this many days. */
  staleDays: number;
  /** Now, in milliseconds — passed in so the result is testable. */
  now: number;
}

/**
 * Notes nothing has touched in a long time, oldest first.
 *
 * Not a fault on its own — a finished note should go quiet — so this is offered next to the thin
 * list rather than as a problem: it is the two together (small *and* untouched for a year) that
 * name a stub nobody ever came back to.
 */
export function staleNotes(records: NoteRecord[], opts: StaleOptions): (NoteRecord & { days: number })[] {
  const cutoff = opts.staleDays * 24 * 60 * 60 * 1000;
  return records
    .filter((r) => inFolders(r.path, opts.folders ?? []) && opts.now - r.mtime > cutoff)
    .map((r) => ({ ...r, days: Math.floor((opts.now - r.mtime) / (24 * 60 * 60 * 1000)) }))
    .sort((a, b) => b.days - a.days || a.path.localeCompare(b.path))
    .slice(0, opts.limit ?? Infinity);
}
