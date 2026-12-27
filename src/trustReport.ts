// The Trust tab's numbers. No Obsidian imports → unit-testable.

import { bySource, NO_SOURCES, SourceRegister, SourceRow } from "./sources";
import { Trust, trustOf, TrustRules } from "./trust";

export interface TrustRecord {
  path: string;
  title: string;
  fm: Record<string, unknown>;
  /** A pin kept as data, with no note. */
  data: boolean;
}

export interface Ties {
  relations: number;
  /** Every relation only says where it is. */
  placeOnly: boolean;
}

export interface TrustReport {
  total: number;
  verified: number;
  sourced: number;
  unverifiedModel: number;
  unverifiedNoSource: number;
  /** The most connected unverified records: the work queue. */
  queue: { path: string; title: string; data: boolean; relations: number; links: number; model: boolean }[];
  stale: { kind: string; count: number }[];
  /** The first day something not yet stale becomes so, as YYYY-MM, or null. */
  nextDue: string | null;
  sources: { source: string; count: number }[];
  /** Sourced records past their half-life, the most connected first: the ones to compare with the source again. */
  recheck: { path: string; title: string; data: boolean; relations: number; links: number; ageMonths: number; stale: string[] }[];
  recheckCount: number;
  /** Every source in the register: how old its facts are and when it falls due, overdue first. */
  bySource: SourceRow[];
  /** Data pins with no relation at all, and how many only say where they are. */
  orphans: { path: string; title: string }[];
  orphanCount: number;
  placeOnlyCount: number;
}

function monthAfter(date: string, months: number): string {
  const [y, m] = date.split("-").map(Number);
  const n = y * 12 + (m || 1) - 1 + months;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
}

export function trustReport(
  records: Iterable<TrustRecord>,
  rules: TrustRules,
  today: string,
  /** Null when there is no relation index: the queue runs on links alone and orphans are not counted. */
  ties: Map<string, Ties> | null,
  links: Map<string, number>,
  limit = 50,
  register: SourceRegister = NO_SOURCES
): TrustReport {
  const out: TrustReport = {
    total: 0, verified: 0, sourced: 0, unverifiedModel: 0, unverifiedNoSource: 0,
    queue: [], stale: [], nextDue: null, sources: [], bySource: [], recheck: [], recheckCount: 0, orphans: [], orphanCount: 0, placeOnlyCount: 0,
  };
  const facts: { source: string; fetched: string | null }[] = [];
  const stale = new Map<string, number>();
  const sources = new Map<string, number>();
  for (const r of records) {
    out.total++;
    const t: Trust = trustOf(r.fm, rules, today, register);
    facts.push({ source: t.source, fetched: t.fetched });
    if (t.state === "verified") out.verified++;
    else if (t.state === "sourced") out.sourced++;
    else if (t.model) out.unverifiedModel++;
    else out.unverifiedNoSource++;
    for (const kind of t.stale) stale.set(kind, (stale.get(kind) ?? 0) + 1);
    if (t.date && t.state !== "unverified") {
      for (const [kind, properties] of Object.entries(rules.fields)) {
        if (!(kind in rules.halfLife) || t.stale.includes(kind) || !properties.some((p) => r.fm[p])) continue;
        const due = monthAfter(t.date, rules.halfLife[kind]);
        if (!out.nextDue || due < out.nextDue) out.nextDue = due;
      }
    }
    if (t.source) sources.set(t.source, (sources.get(t.source) ?? 0) + 1);
    const tie = ties?.get(r.path);
    if (t.state !== "unverified" && t.stale.length) {
      out.recheckCount++;
      out.recheck.push({ path: r.path, title: r.title, data: r.data, relations: tie?.relations ?? 0, links: links.get(r.path) ?? 0, ageMonths: t.ageMonths ?? 0, stale: t.stale });
    }
    if (t.state === "unverified") {
      out.queue.push({ path: r.path, title: r.title, data: r.data, relations: tie?.relations ?? 0, links: links.get(r.path) ?? 0, model: t.model });
    }
    if (ties && r.data) {
      if (!tie?.relations) {
        out.orphanCount++;
        if (out.orphans.length < limit) out.orphans.push({ path: r.path, title: r.title });
      } else if (tie.placeOnly) out.placeOnlyCount++;
    }
  }
  if (register.entries.length) out.bySource = bySource(facts, register, today);
  out.queue.sort((a, b) => b.relations + b.links - (a.relations + a.links) || a.path.localeCompare(b.path));
  out.recheck.sort((a, b) => b.relations + b.links - (a.relations + a.links) || b.ageMonths - a.ageMonths || a.path.localeCompare(b.path));
  out.recheck.length = Math.min(out.recheck.length, limit);
  out.queue.length = Math.min(out.queue.length, limit);
  out.stale = [...stale].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count);
  out.sources = [...sources].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count).slice(0, 12);
  return out;
}
