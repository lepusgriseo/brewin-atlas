// About when a named period began in a country, from one register note, so that sites known only by their period
// can be placed on the time slider without writing a year into each. No Obsidian imports → unit-testable.

import { yearIn, yearLabel } from "./timeline";

export const PERIODS_NOTE = "00_Systems/Schema/Megalith Periods.md";

export interface PeriodStart {
  period: string;
  start: number;
}

export type Periods = Map<string, PeriodStart>;

const first = (v: unknown): string => {
  const x: unknown = Array.isArray(v) ? v[0] : v;
  return typeof x === "string" ? x.replace(/^\[\[|\]\]$/g, "").trim() : "";
};
const keyOf = (period: string, country: string): string => `${period.toLowerCase()}|${country}`;

/** The register's `periods` list; entries missing a period, country or year are passed over. */
export function readPeriods(fm: Record<string, unknown> | undefined): Periods {
  const out: Periods = new Map();
  if (!Array.isArray(fm?.periods)) return out;
  for (const raw of fm.periods) {
    const e = (raw ?? {}) as Record<string, unknown>;
    const period = first(e.period);
    const country = first(e.country);
    // In this list a bare 300 is a year, though a stray number in a note is not.
    const start = typeof e.start === "number" && Number.isInteger(e.start) && e.start !== 0 ? e.start : yearIn(e.start);
    if (period && country && start !== null) out.set(keyOf(period, country), { period, start });
  }
  return out;
}

/** The entry for a place: its `Period` and `Country` matched exactly, capitals aside for the period. */
export function periodOf(fm: Record<string, unknown> | undefined, periods: Periods): PeriodStart | null {
  const period = first(fm?.Period ?? fm?.period);
  return period ? (periods.get(keyOf(period, first(fm?.Country))) ?? null) : null;
}

/** "neolithic period began about 4000 BC". */
export function periodLine(p: PeriodStart): string {
  return `${p.period.charAt(0).toUpperCase()}${p.period.slice(1)} period began about ${p.start < 0 ? yearLabel(p.start) : `AD ${p.start}`}`;
}
