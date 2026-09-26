// What the vault is not hearing about. No Obsidian imports, so this stays unit-testable.
//
// The inverse of trends, and the more useful half. A dashboard that only shows what arrived
// tells you what you already have; the gap between what you said you cared about and what has
// actually come in is the thing worth acting on.

import { daysBetween } from "./dates";
import { Article, Entity } from "./feedTypes";
import { normalizeKey } from "./article";

export interface Gap {
  entity: Entity;
  /** Days since the most recent article naming it, or null if there has never been one. */
  quietFor: number | null;
  /** Total articles ever. */
  everCovered: number;
}

/** Most recent publication date per entity key. */
export function lastSeen(articles: Article[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of articles) {
    if (!a.published) continue;
    for (const e of a.entities) {
      const cur = out.get(e.key);
      if (!cur || a.published > cur) out.set(e.key, a.published);
    }
  }
  return out;
}

/** How many articles name each entity key, ever. */
export function coverageCounts(articles: Article[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of articles) {
    const seen = new Set<string>();
    for (const e of a.entities) {
      if (seen.has(e.key)) continue;
      seen.add(e.key);
      out.set(e.key, (out.get(e.key) ?? 0) + 1);
    }
  }
  return out;
}

/**
 * Watched entities with nothing recent, quietest first.
 *
 * Never-covered entities sort above merely-stale ones: a watch that has produced nothing at all
 * is more likely to be a broken name or a missing source than a genuinely quiet subject, and
 * either way it is the one to look at first.
 */
export function quietWatches(
  entities: Entity[],
  articles: Article[],
  today: string,
  quietAfterDays: number
): Gap[] {
  const seen = lastSeen(articles);
  const counts = coverageCounts(articles);

  const out: Gap[] = [];
  for (const entity of entities) {
    if (!entity.watched) continue;
    const key = normalizeKey(entity.title);
    const last = seen.get(key);
    const quietFor = last ? daysBetween(last, today) : null;
    if (quietFor !== null && quietFor < quietAfterDays) continue;
    out.push({ entity, quietFor, everCovered: counts.get(key) ?? 0 });
  }

  return out.sort((a, b) => {
    if (a.quietFor === null && b.quietFor !== null) return -1;
    if (b.quietFor === null && a.quietFor !== null) return 1;
    return (b.quietFor ?? 0) - (a.quietFor ?? 0) || a.entity.title.localeCompare(b.entity.title);
  });
}

/** Entities no article has ever named. The honest measure of how thin the feed still is. */
export function neverCovered(entities: Entity[], articles: Article[]): Entity[] {
  const counts = coverageCounts(articles);
  return entities.filter((e) => !counts.has(normalizeKey(e.title)));
}
