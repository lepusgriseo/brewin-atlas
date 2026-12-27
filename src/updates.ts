// The claims as the Updates tab shows them: what a record says now, what it would say, and which have been decided
// already. No Obsidian imports → unit-testable.

import { Claim, ClaimState, Gathered, Report } from "./claims";
import { Change, currentOf } from "./proposals";

type Fm = Record<string, unknown>;

/** Claim key → the newest report's date when it was decided. A later report brings the claim back. */
export type Decisions = Record<string, string>;

export const newestOf = (c: Gathered): string => c.reports.reduce((a, r) => (r.date > a ? r.date : a), "");

/**
 * Drop what has been dealt with. `old` holds the decisions of the earlier review, one per article and claim: those
 * reports count no more.
 */
export function undecided(claims: Gathered[], decided: Decisions, old: Record<string, string>): Gathered[] {
  return claims.flatMap((c) => {
    if ((decided[c.key] ?? "") >= newestOf(c)) return [];
    const reports = c.reports.filter((r) => !old[r.id]);
    return reports.length ? [{ ...c, reports }] : [];
  });
}

/** What a record says now about the thing a change would set; "" when it says nothing, and for an event. */
export function valueNow(change: Change, fm: Fm): string {
  if (change.kind === "relation" || change.kind === "close") return currentOf(fm, change.type).sort().join(", ");
  if (change.kind === "event") return "";
  const v = fm[change.kind === "value" ? change.field : "Status"];
  return typeof v === "string" || typeof v === "number" ? String(v) : "";
}

export interface Row {
  claim: Claim;
  /** The note or thing it is about. */
  name: string;
  /** Null for a claim that only records an event. */
  old: string | null;
  next: string;
}

const nameOf = (path: string): string => path.replace(/^.*\//, "").replace(/\.md$/, "");

export function rowOf(claim: Claim, fm: (note: string) => Fm, title: (target: string) => string = nameOf): Row {
  const c = claim.changes[0];
  if (c.kind === "event") {
    return { claim, name: c.entities.map(title).join(" and "), old: null, next: `New event: ${c.event.replace(/-/g, " ")}, ${c.date}` };
  }
  const old = valueNow(c, fm(c.note));
  const next =
    c.kind === "status" ? c.value : c.kind === "value" ? `${c.value} ${c.unit}` : `${c.type === "owned-by" ? "owned by" : "operated by"} ${title(c.target)}${c.kind === "relation" && c.stake ? ` (${+(c.stake * 100).toFixed(2)}%)` : ""}`;
  return { claim, name: title(c.note), old: old || "nothing recorded", next };
}

export const GROUPS: { state: ClaimState; title: string; folded: boolean }[] = [
  { state: "confirmed", title: "Confirmed", folded: false },
  { state: "conflict", title: "Conflicting", folded: false },
  { state: "waiting", title: "Waiting for a second source", folded: true },
  { state: "older", title: "Older than the record", folded: true },
];

/** The property a row would set, so that claims disputing it are shown together. */
export function propertyOf(claim: Claim): string {
  const c = claim.changes[0];
  if (c.kind === "event") return claim.key;
  return `${c.note}|${c.kind === "status" ? "Status" : c.kind === "value" ? c.field : c.type}`;
}

/** The reports a change is recorded as resting on: a link each, and none that a model wrote unless there is no other. */
export function provenanceFor(reports: Report[]): { source: string | string[]; trust: "sourced" | "unverified" } {
  const real = reports.filter((r) => !r.source.startsWith("model-generated"));
  if (!real.length) return { source: reports[0].source, trust: "unverified" };
  const links = [...new Set(real.map((r) => r.url ?? `[[${nameOf(r.article)}]]`))];
  return { source: links.length === 1 ? links[0] : links, trust: "sourced" };
}
