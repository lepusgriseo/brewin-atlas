// Puts the age of the evidence on a worked-out scenario: a tag on each fact and consequence, one line for the whole
// answer, and what the age leaves unknown. Pure, so it is tested without Obsidian. The reasoning in scenario.ts is untouched.

import { ageLine, ageUnknowns, evidenceAge, EvidenceAge, EvidenceRecord, shortAge, sourcesLine } from "./evidenceAge";
import type { Line, Scenario } from "./scenario";
import { SourceRegister } from "./sources";
import { TrustRules } from "./trust";

export interface AgeContext {
  /** A record's frontmatter by path: a note's, or a data pin's saved fields. */
  fmOf: (path: string) => Record<string, unknown> | undefined;
  today: string;
  rules: TrustRules;
  register: SourceRegister;
}

/** An event note is dated by the event it records, and history does not go stale: it is left out of the ages. */
function isHistory(fm: Record<string, unknown>): boolean {
  const tags = fm.tags;
  const list = Array.isArray(tags) ? tags : typeof tags === "string" ? [tags] : [];
  return list.some((t) => typeof t === "string" && t.replace(/^#/, "") === "Event") && typeof fm.kind === "string";
}

/** The age of a set of notes by path, for an answer that is not a scenario. `missing` are paths that are not notes. */
export function ageOfPaths(paths: Iterable<string>, c: AgeContext): { age: EvidenceAge | null; missing: number; total: number } {
  const records: EvidenceRecord[] = [];
  const seen = new Set<string>();
  let missing = 0;
  for (const p of paths) {
    if (seen.has(p)) continue;
    seen.add(p);
    const fm = c.fmOf(p);
    if (!fm) missing++;
    else if (!isHistory(fm)) records.push({ fm });
  }
  return { age: records.length ? evidenceAge(records, c.today, c.rules, c.register) : null, missing, total: seen.size };
}

export function withAges(s: Scenario, c: AgeContext): Scenario {
  const cache = new Map<string, EvidenceRecord | null>();
  const missing = new Set<string>();
  const record = (path: string): EvidenceRecord | null => {
    if (!cache.has(path)) {
      const fm = c.fmOf(path);
      if (!fm) missing.add(path);
      cache.set(path, fm && !isHistory(fm) ? { fm } : null);
    }
    return cache.get(path) ?? null;
  };
  const recordsOf = (refs: string[]): EvidenceRecord[] => refs.flatMap((p) => record(p) ?? []);
  const tag = (l: Line): Line => {
    const records = recordsOf(l.full ?? l.refs);
    return records.length ? { ...l, age: shortAge(evidenceAge(records, c.today, c.rules, c.register)) } : l;
  };
  const facts = s.facts.map(tag);
  const consequences = s.consequences.map(tag);
  const all = new Set<string>();
  for (const l of [...s.facts, ...s.consequences]) for (const p of l.full ?? l.refs) all.add(p);
  const records = recordsOf([...all]);
  if (!records.length) {
    // Something was cited but none of it could be dated: say so rather than leave the age looking like nothing.
    const unknowns = all.size ? [...s.unknowns, "None of the records this rests on could be found to date, so how old it is isn't known."] : s.unknowns;
    return { ...s, facts, consequences, unknowns };
  }
  const age = evidenceAge(records, c.today, c.rules, c.register);
  const unknowns = [...s.unknowns, ...ageUnknowns(age)];
  // Routes built from other data (airline routes, say) are not notes: what they rest on has no date here.
  if (missing.size) unknowns.push(`${missing.size.toLocaleString("en-GB")} of the ${all.size.toLocaleString("en-GB")} things this rests on are not notes the vault can date, so the dates above cover only the rest.`);
  return { ...s, facts, consequences, age, ageLine: ageLine(age), ageSources: sourcesLine(age), unknowns };
}
