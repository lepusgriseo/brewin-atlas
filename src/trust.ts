// How far a record can be trusted, worked out from its frontmatter as the Schema Trust note says. No Obsidian
// imports → unit-testable. Nothing is written back to the notes.

import { ageText as age, asOfFor, dueIn, niceDate, NO_SOURCES, SourceRegister } from "./sources";

export type TrustState = "verified" | "sourced" | "unverified";

export interface TrustRules {
  /** Months each kind of fact stays fresh; `other` covers a record with none of the listed fields. */
  halfLife: Record<string, number>;
  /** Kind of fact → the properties that hold it. */
  fields: Record<string, string[]>;
}

/** Without the schema note the states still work; nothing is ever called stale. */
export const NO_RULES: TrustRules = { halfLife: {}, fields: {} };

export interface Trust {
  state: TrustState;
  /** Written by a model, as opposed to merely having no source. */
  model: boolean;
  source: string;
  /** The date its age is counted from: checked, or failing that when its facts were true, or failing that fetched. */
  date: string | null;
  /** When the facts were true, from the source register; null when the source does not say. */
  asOf: string | null;
  /** How old the facts are by the source's own date, whatever has been checked since. */
  asOfMonths: number | null;
  /** The day it came into the vault (the `verified:` property). It is not a check. */
  fetched: string | null;
  /** The day a person compared it with the source (`reviewed:`), or null. */
  checked: string | null;
  /** The register entry it rests on, if the register names one. */
  sourceName: string | null;
  /** Its source's refresh interval has passed since its facts were true. */
  refreshDue: boolean;
  /** How often its source should be looked at again, in months; 0 when never; null with no register entry. */
  refreshMonths: number | null;
  ageMonths: number | null;
  /** The kinds of fact past their half-life. */
  stale: string[];
}

function isMap(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** A date as written: a string, a Date from a yaml parser, or Dataview's own date object. */
function dateText(v: unknown): string | null {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "string") return /^\d{4}(-\d\d){0,2}/.exec(v.trim())?.[0] ?? null;
  if (isMap(v) && typeof v.toISODate === "function") return String((v.toISODate as () => unknown).call(v));
  return null;
}

export function parseTrustRules(blocks: unknown[]): TrustRules {
  const all = blocks.filter(isMap).reduce<Record<string, unknown>>((a, b) => ({ ...a, ...b }), {});
  const rules: TrustRules = { halfLife: {}, fields: {} };
  if (isMap(all.half_life_months)) {
    for (const [k, v] of Object.entries(all.half_life_months)) if (typeof v === "number") rules.halfLife[k] = v;
  }
  if (isMap(all.half_life_fields)) {
    for (const [k, v] of Object.entries(all.half_life_fields)) {
      if (Array.isArray(v)) rules.fields[k] = v.filter((x): x is string => typeof x === "string");
    }
  }
  return rules;
}

export function sourceOf(fm: Record<string, unknown>): string {
  // A list reads as "a; b", as the source register writes several.
  if (Array.isArray(fm.source)) return fm.source.filter((s): s is string => typeof s === "string").map((s) => s.trim()).filter(Boolean).join("; ");
  return typeof fm.source === "string" ? fm.source.trim() : "";
}

/** The state alone: cheap enough to ask for every pin drawn. */
export function stateOf(fm: Record<string, unknown> | undefined): TrustState {
  if (!fm) return "unverified";
  const source = sourceOf(fm);
  const said = typeof fm.trust === "string" ? fm.trust.trim().toLowerCase() : "";
  // "Verified" counts only with a source and the day somebody checked it.
  if (said === "verified") return source && dateText(fm.reviewed) ? "verified" : "sourced";
  if (said === "sourced" || said === "unverified") return said;
  if (source.startsWith("model-generated")) return "unverified";
  return source ? "sourced" : "unverified";
}

export function monthsBetween(from: string, to: string): number {
  const part = (s: string, i: number) => Number(s.split("-")[i] ?? 1);
  return (part(to, 0) - part(from, 0)) * 12 + part(to, 1) - part(from, 1);
}

/** `today` is YYYY-MM-DD. */
export function trustOf(fm: Record<string, unknown> | undefined, rules: TrustRules, today: string, register: SourceRegister = NO_SOURCES): Trust {
  const f = fm ?? {};
  const state = stateOf(fm);
  const source = sourceOf(f);
  const fetched = dateText(f.verified);
  const checked = dateText(f.reviewed);
  const { entry, asOf } = asOfFor(register, source, fetched);
  // Fetching a thing again does not make its facts newer: a 2012 snapshot read yesterday is still a 2012 snapshot.
  const date = checked ?? asOf ?? fetched;
  const ageMonths = date ? Math.max(0, monthsBetween(date, today)) : null;
  const stale: string[] = [];
  // Staleness is about facts that were once good: an unverified one is already not to be relied on.
  if (ageMonths !== null && state !== "unverified") {
    let listed = false;
    for (const [kind, properties] of Object.entries(rules.fields)) {
      if (!properties.some((p) => f[p] !== undefined && f[p] !== null && f[p] !== "")) continue;
      listed = true;
      if (kind in rules.halfLife && ageMonths >= rules.halfLife[kind]) stale.push(kind);
    }
    if (!listed && "other" in rules.halfLife && ageMonths >= rules.halfLife.other) stale.push("other");
  }
  const asOfAge = asOf ? Math.max(0, monthsBetween(asOf, today)) : null;
  const refreshDue = entry !== null && asOfAge !== null && (dueIn(entry, asOfAge) ?? 1) <= 0;
  return {
    state, model: source.startsWith("model-generated"), source, date, asOf, asOfMonths: asOfAge, fetched, checked,
    sourceName: entry?.name ?? null, refreshDue, refreshMonths: entry ? entry.refreshMonths : null, ageMonths, stale,
  };
}

/** The line at the top of a card. */
export function describe(t: Trust): string {
  if (t.state === "unverified") return t.model ? "Unverified: written by a model, not checked" : "Unverified: no source";
  const stale = t.stale.length ? `. Stale: ${t.stale.join(", ")}` : "";
  const head = t.state === "verified" ? "Verified" : "Sourced, not checked";
  if (t.asOf) return `${head}${provenance(t)}${stale}`;
  const when = t.date ? `, ${t.state === "verified" ? "checked" : "data of"} ${t.date} (${age(t.ageMonths ?? 0)})` : ", undated";
  return `${head}${when}${stale}`;
}

/** The three dates, when the register gives an as-of: ", data as of Sep 2026 (3 months old), fetched 3 Nov 2026, checked 1 Dec 2026". */
function provenance(t: Trust): string {
  const parts = [`data as of ${niceDate(t.asOf ?? "")} (${age(t.asOfMonths ?? 0)})`];
  if (t.fetched && t.fetched.slice(0, 7) !== t.asOf?.slice(0, 7)) parts.push(`fetched ${niceDate(t.fetched)}`);
  if (t.checked) parts.push(`checked ${niceDate(t.checked)}`);
  if (t.refreshDue) parts.push("its source is due a refresh");
  return `, ${parts.join(", ")}`;
}

/** A table cell. */
export function shortTrust(t: Trust): string {
  return t.stale.length ? `${t.state}, stale` : t.state;
}

/** One cell for many records: the weakest is what counts. */
export function summarise(states: TrustState[]): string {
  const unverified = states.filter((s) => s === "unverified").length;
  if (unverified) return `${unverified.toLocaleString("en-GB")} unverified`;
  if (states.every((s) => s === "verified")) return "verified";
  return "sourced";
}
