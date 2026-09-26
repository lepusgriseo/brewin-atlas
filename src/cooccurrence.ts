// Entities the news keeps putting together that the vault keeps apart.
// No Obsidian imports, so this stays unit-testable.
//
// The reasoning is lifted from brewin-links' suggestions: a connection worth proposing is one
// the evidence supports and the vault has not already recorded. Here the evidence is articles
// rather than prose. If six pieces mention Glencore and Kamoto together and neither note links
// the other, that is a link waiting to be made.

import { Article } from "./feedTypes";

export interface Pair {
  a: string;
  b: string;
  labelA: string;
  labelB: string;
  count: number;
  /** Titles of the articles that put them together, for the briefing prompt. */
  examples: string[];
}

export interface CoOptions {
  /** Below this, co-occurrence is coincidence. */
  minShared: number;
  /**
   * Entities appearing in more than this share of all articles are treated as background.
   *
   * Without it a broad subject that shows up everywhere pairs with everything and fills the
   * panel, which is the same failure the Atlas hit when tags were allowed to be graph edges.
   */
  maxUbiquity: number;
  /**
   * Articles needed before the ubiquity share means anything.
   *
   * A proportion of six is not a proportion, it is an accident. Copper appearing in four of the
   * first six articles is what a young feed about mining looks like, not a subject too broad to
   * be worth connecting - and suppressing it there hides exactly the pairs a new feed exists to
   * surface.
   */
  minTotalForUbiquity: number;
  /** An article naming more entities than this is over-tagged and pairs nothing. */
  maxArity: number;
  maxPairs: number;
}

function pairKey(a: string, b: string): string {
  return a < b ? a + " " + b : b + " " + a;
}

export function coOccurring(
  articles: Article[],
  alreadyLinked: (a: string, b: string) => boolean,
  opts: CoOptions
): Pair[] {
  const total = articles.length;
  if (total === 0) return [];

  const frequency = new Map<string, number>();
  for (const article of articles) {
    for (const key of new Set(article.entities.map((e) => e.key))) {
      frequency.set(key, (frequency.get(key) ?? 0) + 1);
    }
  }
  const ubiquitous =
    total < opts.minTotalForUbiquity
      ? () => false
      : (key: string) => (frequency.get(key) ?? 0) / total > opts.maxUbiquity;

  const pairs = new Map<string, Pair>();
  for (const article of articles) {
    const keys = [...new Map(article.entities.map((e) => [e.key, e.label]))]
      .filter(([key]) => !ubiquitous(key))
      .sort();
    // An article naming thirty entities produces 435 pairs and means none of them. Cap the
    // arity rather than let one over-tagged piece dominate the panel.
    if (keys.length > opts.maxArity) continue;

    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const [ka, la] = keys[i];
        const [kb, lb] = keys[j];
        const id = pairKey(ka, kb);
        const existing = pairs.get(id);
        if (existing) {
          existing.count++;
          if (existing.examples.length < 3) existing.examples.push(article.title);
        } else {
          pairs.set(id, { a: ka, b: kb, labelA: la, labelB: lb, count: 1, examples: [article.title] });
        }
      }
    }
  }

  return [...pairs.values()]
    .filter((p) => p.count >= opts.minShared && !alreadyLinked(p.a, p.b))
    .sort((x, y) => y.count - x.count || x.labelA.localeCompare(y.labelA))
    .slice(0, opts.maxPairs);
}
