// Checking a record by hand: what "Mark as checked" writes, how a spot check picks and records its sample.
// No Obsidian imports → unit-testable. Only the person at the keyboard ever sets `verified`; nothing here runs unasked.
import { sourceOf } from "./trust";


export type CheckChanges =
  | { ok: true; set: Record<string, string> }
  | { ok: false; reason: string };

/**
 * The properties to write when someone has compared a record with its source. A record with no source can't be
 * verified against nothing, so a citation (a URL or a name) is needed for it, and becomes its source.
 */
export function checkChanges(fm: Record<string, unknown>, today: string, against = ""): CheckChanges {
  const source = sourceOf(fm);
  const cited = against.trim();
  if (!source && !cited) return { ok: false, reason: "Verified needs a source: give the page or document it was checked against." };
  const set: Record<string, string> = { reviewed: today, trust: "verified" };
  if (!source) set.source = cited;
  else if (cited) set["checked-against"] = cited;
  return { ok: true, set };
}

/** A small seeded generator, so a sample can be reproduced from its seed. */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `n` distinct items chosen at random (all of them when there are fewer). */
export function sampleOf<T>(items: readonly T[], n: number, seed: number): T[] {
  const pool = [...items];
  const rand = generator(seed);
  const take = Math.min(n, pool.length);
  for (let i = 0; i < take; i++) {
    const j = i + Math.floor(rand() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, take);
}

export type Verdict = "match" | "differs" | "unsure";

export interface SpotResult {
  matched: number;
  differed: number;
  unsure: number;
  /** Compared and not equal: the count that matters. */
  line: string;
}

/** "9 of 10 matched, 2026-12-20", with what could not be compared said so. */
export function spotCheckLine(verdicts: Verdict[], date: string): SpotResult {
  const matched = verdicts.filter((v) => v === "match").length;
  const differed = verdicts.filter((v) => v === "differs").length;
  const unsure = verdicts.length - matched - differed;
  const compared = matched + differed;
  const rest = unsure ? ` (${unsure} could not be compared)` : "";
  return { matched, differed, unsure, line: `${matched} of ${compared} matched${rest}, ${date}` };
}

/** The register's text with one source's `last_spot_check` replaced, or null when the entry is not there. */
export function setSpotCheck(text: string, id: string, line: string): string | null {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^\\s*-\\s+id:\\s*["']?${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']?\\s*$`).test(l));
  if (start < 0) return null;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*-\s+id:/.test(lines[i]) || /^```/.test(lines[i])) return null;
    const m = /^(\s*)last_spot_check:/.exec(lines[i]);
    if (m) {
      lines[i] = `${m[1]}last_spot_check: ${JSON.stringify(line)}`;
      return lines.join("\n");
    }
  }
  return null;
}

/** One line of the spot-check log note. */
export function logLine(date: string, source: string, result: SpotResult, total: number, misses: string[]): string {
  const said = `${result.matched} of ${result.matched + result.differed} matched`;
  const unsure = result.unsure ? `, ${result.unsure} not compared` : "";
  const missed = misses.length ? `. Did not match: ${misses.join("; ")}` : "";
  return `- ${date} · ${source} · ${said}${unsure} (sample of ${total})${missed}`;
}
