// How old the records an answer rests on are. No Obsidian imports → unit-testable. Used by What if…, group questions and
// Ask Atlas to say "as of Sep 2026" and to list what is stale or undated; nothing here changes a note.

import { ageText, monthsFromTo, niceDate, NO_SOURCES, SourceRegister } from "./sources";
import { NO_RULES, trustOf, TrustRules } from "./trust";

export interface EvidenceAge {
  /** Records looked at. */
  count: number;
  /** Oldest and newest date the facts were true; a record the source does not date counts by its fetch day. */
  oldest: string | null;
  newest: string | null;
  oldestMonths: number | null;
  /** Dated by the source's own wording. */
  asOf: number;
  /** No as-of date, only the day it was fetched. */
  fetchedOnly: number;
  /** No date of either kind. */
  undated: number;
  /** Past how long their kind of fact stays fresh. */
  stale: number;
  /** The source is due a refresh by its own cadence. */
  refreshDue: number;
  unverified: number;
  /** Where the evidence came from, most records first. */
  sources: SourceUse[];
}

export interface SourceUse {
  name: string;
  count: number;
  /** The newest date its records' facts were true (or fetched, where the source gives none). */
  newest: string | null;
  /** Some of its records are due a refresh. */
  due: boolean;
  /** The source is never refreshed: a frozen snapshot. */
  frozen: boolean;
}

export interface EvidenceRecord {
  fm: Record<string, unknown> | undefined;
}

export function evidenceAge(
  records: Iterable<EvidenceRecord>,
  today: string,
  rules: TrustRules = NO_RULES,
  register: SourceRegister = NO_SOURCES
): EvidenceAge {
  const out: EvidenceAge = {
    count: 0, oldest: null, newest: null, oldestMonths: null, asOf: 0, fetchedOnly: 0, undated: 0, stale: 0, refreshDue: 0, unverified: 0, sources: [],
  };
  const used = new Map<string, SourceUse>();
  for (const r of records) {
    out.count++;
    const t = trustOf(r.fm, rules, today, register);
    const date = t.asOf ?? t.fetched;
    if (t.asOf) out.asOf++;
    else if (t.fetched) out.fetchedOnly++;
    else out.undated++;
    if (date) {
      if (!out.oldest || date < out.oldest) out.oldest = date;
      if (!out.newest || date > out.newest) out.newest = date;
    }
    if (t.stale.length) out.stale++;
    if (t.refreshDue) out.refreshDue++;
    if (t.state === "unverified") out.unverified++;
    const name = t.sourceName ?? (t.state === "unverified" ? (t.model ? "written by a model" : "no source") : "other source");
    const u = used.get(name) ?? { name, count: 0, newest: null, due: false, frozen: false };
    u.count++;
    if (date && (!u.newest || date > u.newest)) u.newest = date;
    if (t.refreshDue) u.due = true;
    if (t.refreshMonths === 0 && t.asOf) u.frozen = true;
    used.set(name, u);
  }
  if (out.oldest) out.oldestMonths = monthsFromTo(out.oldest, today);
  out.sources = [...used.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return out;
}

/** The few words that go after a single fact: "(as of Sep 2026)", "(as of Jun 2025 to Sep 2026)", "(undated)". */
export function shortAge(a: EvidenceAge): string {
  if (!a.oldest || !a.newest) return "(undated)";
  const range = a.oldest === a.newest ? niceDate(a.oldest) : `${niceDate(a.oldest)} to ${niceDate(a.newest)}`;
  return `(as of ${range}${a.fetchedOnly ? ", some by fetch date" : ""}${a.undated ? ", some undated" : ""})`;
}

/** The one line at the top of an answer. */
export function ageLine(a: EvidenceAge): string {
  if (!a.count) return "No records to date.";
  if (!a.oldest || !a.newest) return `None of the ${a.count.toLocaleString("en-GB")} records it rests on has a date.`;
  const range = a.oldest === a.newest ? niceDate(a.oldest) : `${niceDate(a.oldest)} to ${niceDate(a.newest)}`;
  const parts = [`Rests on data as of ${range}`];
  if (a.fetchedOnly) parts.push(`${a.fetchedOnly.toLocaleString("en-GB")} dated only by when they were fetched`);
  if (a.undated) parts.push(`${a.undated.toLocaleString("en-GB")} undated`);
  if (a.stale) parts.push(`${a.stale.toLocaleString("en-GB")} past how long their facts stay fresh`);
  if (a.unverified) parts.push(`${a.unverified.toLocaleString("en-GB")} unverified`);
  return `${parts.join("; ")}.`;
}

/** What the age of the evidence leaves unknown: one line each, none when everything is recent, dated and sound. */
export function ageUnknowns(a: EvidenceAge, oldMonths = 24): string[] {
  const n = (x: number) => x.toLocaleString("en-GB");
  const out: string[] = [];
  if (a.oldest && a.oldestMonths !== null && a.oldestMonths >= oldMonths) {
    out.push(`The oldest evidence is from ${niceDate(a.oldest)} (${ageText(a.oldestMonths)}), so anything it says about the present may have changed.`);
  }
  if (a.stale) out.push(`${n(a.stale)} of ${n(a.count)} records are past how long their kind of fact stays fresh.`);
  if (a.refreshDue) out.push(`${n(a.refreshDue)} of ${n(a.count)} records come from a source that is due a refresh.`);
  if (a.undated + a.fetchedOnly) out.push(`${n(a.undated + a.fetchedOnly)} of ${n(a.count)} records have no date the source gives for when the facts were true.`);
  return out;
}

/** Where the evidence came from: "From: TeleGeography Submarine Cable Map (74 records, as of 21 Oct 2026, due a refresh)." */
export function sourcesLine(a: EvidenceAge, max = 4): string {
  if (!a.sources.length) return "";
  const one = (s: SourceUse): string => {
    const bits = [`${s.count.toLocaleString("en-GB")} record${s.count === 1 ? "" : "s"}`];
    if (s.newest) bits.push(`as of ${niceDate(s.newest)}`);
    if (s.frozen) bits.push("a snapshot that is never refreshed");
    else if (s.due) bits.push("due a refresh");
    return `${s.name} (${bits.join(", ")})`;
  };
  const shown = a.sources.slice(0, max).map(one).join("; ");
  const more = a.sources.length > max ? `; and ${a.sources.length - max} more` : "";
  return `From: ${shown}${more}.`;
}
