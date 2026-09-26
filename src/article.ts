// Reading and validating an article's frontmatter. No Obsidian imports → unit-testable.

import { daysBetween, isoDate } from "./dates";
import { Article, EntityRef } from "./feedTypes";

/**
 * Collapse a link to one identity: `[[DR Congo]]`, `[[dr congo]]` and `[[DR Congo#Mining]]` all
 * name the same entity. Same rule as brewin-atlas and brewin-links, and it has to stay the same
 * rule or the three plugins will disagree about what counts as one thing.
 */
export function normalizeKey(raw: string): string {
  let s = raw.trim();
  const pipe = s.indexOf("|");
  if (pipe >= 0) s = s.slice(0, pipe);
  const hash = s.indexOf("#");
  if (hash >= 0) s = s.slice(0, hash);
  const caret = s.indexOf("^");
  if (caret >= 0) s = s.slice(0, caret);
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

/** `Source/Reuters` → `Reuters`. Returns null for any tag that is not a source tag. */
export function sourceFromTag(tag: string, prefix: string): string | null {
  if (!tag.startsWith(prefix + "/")) return null;
  const rest = tag.slice(prefix.length + 1).trim();
  return rest === "" ? null : rest;
}

export type ArticleProblem = "no-date" | "no-entities" | "no-url";

/**
 * What is wrong with this article, if anything.
 *
 * An article with no date cannot appear in any time window, and one with no entities cannot
 * appear against anything it is about — both are invisible rather than merely untidy, which is
 * why they are worth surfacing rather than tolerating quietly.
 */
export function articleProblems(a: Article): ArticleProblem[] {
  const out: ArticleProblem[] = [];
  if (!a.published) out.push("no-date");
  if (a.entities.length === 0) out.push("no-entities");
  if (!a.url) out.push("no-url");
  return out;
}

export const PROBLEM_TEXT: Record<ArticleProblem, string> = {
  "no-date": "no published date — it cannot appear in any time window",
  "no-entities": "no entities — it is not about anything the vault can see",
  "no-url": "no source URL",
};

/** Articles published within `days` of `today`, newest first. Undated articles never qualify. */
export function within(articles: Article[], today: string, days: number): Article[] {
  return articles
    .filter((a) => a.published !== null && daysBetween(a.published, today) < days && daysBetween(a.published, today) >= 0)
    .sort(byNewest);
}

/** Newest first; undated sink to the bottom rather than to the top. */
export function byNewest(a: Article, b: Article): number {
  if (!a.published && !b.published) return a.title.localeCompare(b.title);
  if (!a.published) return 1;
  if (!b.published) return -1;
  if (a.published === b.published) return a.title.localeCompare(b.title);
  return a.published < b.published ? 1 : -1;
}

/** Every distinct entity key across a set of articles, with its best-known label. */
export function entityLabels(articles: Article[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of articles) {
    for (const e of a.entities) if (!out.has(e.key)) out.set(e.key, e.label);
  }
  return out;
}

export function makeRef(link: string, path: string | null): EntityRef {
  const key = normalizeKey(link);
  const label = link.split("|")[0].split("#")[0].trim();
  return { key, label: label || link, path };
}
