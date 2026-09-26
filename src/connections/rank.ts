// Connection-aware search ranking. No Obsidian imports → unit-testable.
//
// Title scoring is adapted from brewin-tasks/src/search.ts — subsequence matching so "blhy"
// finds "Bleed hydraulics", but scored so a real prefix always outranks a scattered one.

import { NodeId } from "./types";

export interface RankItem {
  path: NodeId;
  title: string;
  /** Folder path, matched at a discount so "networking" finds notes filed under it. */
  folder: string;
}

export interface RankHit<T extends RankItem> {
  item: T;
  score: number;
  /** Hops from the note the search was run from, or null when unreachable. */
  hops: number | null;
}

const EXACT = 1000;
const PREFIX = 500;
const WORD_START = 300;
const SUBSTRING = 150;
const SUBSEQUENCE = 40;
const FOLDER_MATCH = 60;

function subsequenceScore(text: string, query: string): number | null {
  let ti = 0;
  let runs = 0;
  let lastHit = -2;
  for (let qi = 0; qi < query.length; qi++) {
    const found = text.indexOf(query[qi], ti);
    if (found === -1) return null;
    if (found === lastHit + 1) runs++;
    lastHit = found;
    ti = found + 1;
  }
  return SUBSEQUENCE + runs * 4;
}

/** How well an item's title matches the query. Null means no match at all. */
export function scoreMatch(item: RankItem, rawQuery: string): number | null {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 0;
  const title = item.title.toLowerCase();

  let best: number | null = null;
  const bump = (n: number): void => {
    if (best == null || n > best) best = n;
  };

  if (title === q) bump(EXACT);
  else if (title.startsWith(q)) bump(PREFIX);
  else {
    if (title.split(/[\s\-_/()]+/).some((w) => w.startsWith(q))) bump(WORD_START);
    else if (title.includes(q)) bump(SUBSTRING);
    else {
      const sub = subsequenceScore(title, q);
      if (sub != null) bump(sub);
    }
  }

  if (item.folder.toLowerCase().includes(q)) bump(FOLDER_MATCH);
  if (best == null) return null;
  // Among equal-quality matches, prefer the shorter title — it's the more specific one.
  return best - Math.min(title.length, 99) / 100;
}

/**
 * Combine text relevance with closeness to where the user is.
 *
 * **Multiplicative, deliberately.** Proximity may only reorder things that already match the
 * query; it must never surface a note that doesn't. Search is a filter first, and a note
 * appearing because it happens to sit near the open one would read as a bug.
 */
export function combine(textScore: number, hops: number | null, graphBoost: number): number {
  const proximity = hops === null ? 0 : 1 / (1 + hops);
  return textScore * (1 + graphBoost * proximity);
}

export function rankItems<T extends RankItem>(
  items: T[],
  query: string,
  hopsOf: (path: NodeId) => number | null,
  graphBoost: number,
  limit: number
): RankHit<T>[] {
  const out: RankHit<T>[] = [];
  for (const item of items) {
    const text = scoreMatch(item, query);
    if (text == null) continue;
    const hops = hopsOf(item.path);
    out.push({ item, score: combine(text, hops, graphBoost), hops });
  }
  return out
    .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title))
    .slice(0, limit);
}
