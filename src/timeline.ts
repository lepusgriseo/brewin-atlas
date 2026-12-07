// The map in a given year: which pins stood then, from the dates their notes carry. No Obsidian imports →
// unit-testable.
//
// A note says when a place began and, sometimes, when it ended (`Opened: 1998`, `Closed: 2015`). Which properties
// count is a setting; capitals don't matter. A place that shut without a closing date stays on the map from its
// opening on, drawn faded as its status already has it: the note doesn't say when it stopped.

import { Pin } from "./types";

export interface TimeFilter {
  year: number;
  /** "standing": everything begun by that year and not yet ended. "opened": only what began in it. */
  mode: "standing" | "opened";
  /** Keep the pins whose notes give no date. */
  undated: boolean;
}

export interface TimeFields {
  start: string[];
  end: string[];
}

export const TIME_FIELD_DEFAULTS: TimeFields = {
  start: ["Opened", "Built", "Commissioned", "Established", "Discovery", "Observed", "Year"],
  end: ["Closed", "Decommissioned", "Retired", "Demolished"],
};

/** No date. Outside anything a year can be, and inside a 16-bit integer. */
const NONE = -32768;
/** A note's stray number is not a year. */
const LATEST = 2200;
const EARLIEST = -12000;

/** Turned down or dropped before it was built: it never opened, whatever year was planned for it. */
const NEVER_BUILT = /cancel|shelved|refus|withdr[ae]wn|rejected|expired|revised|superseded/i;

/** The year in a property's value: 1998, "1980s", "[[1926]]", "2021-11-12", "c. 2500 BC". Null when there is none. */
export function yearIn(value: unknown): number | null {
  if (Array.isArray(value)) return value.length > 0 ? yearIn(value[0]) : null;
  if (value instanceof Date) return value.getUTCFullYear();
  let year: number;
  if (typeof value === "number") year = Math.trunc(value);
  else if (typeof value === "string") {
    const bc = /(\d{1,5})\s*(?:bc|bce)\b/i.exec(value);
    const ad = /(?:^|\D)(\d{4})(?!\d)/.exec(value);
    if (bc) year = -Number(bc[1]);
    else if (ad) year = Number(ad[1]);
    else return null;
  } else return null;
  if (!Number.isFinite(year) || year === 0 || year > LATEST || year < EARLIEST) return null;
  // A bare small number is a count or an id, not the year 12.
  if (typeof value === "number" && year > 0 && year < 1000) return null;
  return year;
}

function firstYear(fm: Record<string, unknown>, names: string[]): number {
  for (const name of names) {
    const v = fm[name] ?? fm[name.toLowerCase()];
    if (v === undefined || v === null || v === "") continue;
    const y = yearIn(v);
    if (y !== null) return y;
  }
  return NONE;
}

/** Every pin's first and last year, read once for a set of pins. */
export interface TimeIndex {
  pins: Pin[];
  from: Int16Array;
  to: Int16Array;
  /** The years something began or ended, and this one, in order: the slider's stops. */
  stops: number[];
  /** How many pins have a date at all. */
  dated: number;
}

export function buildTimeIndex(pins: Pin[], fields: TimeFields, thisYear: number): TimeIndex {
  const from = new Int16Array(pins.length).fill(NONE);
  const to = new Int16Array(pins.length).fill(NONE);
  const years = new Set<number>([thisYear]);
  let dated = 0;
  pins.forEach((pin, i) => {
    const fm = pin.frontmatter;
    if (!fm) return;
    const status = fm.Status ?? fm.status;
    if (typeof status === "string" && NEVER_BUILT.test(status)) return;
    from[i] = firstYear(fm, fields.start);
    to[i] = firstYear(fm, fields.end);
    if (from[i] === NONE && to[i] === NONE) return;
    dated++;
    if (from[i] !== NONE) years.add(from[i]);
    if (to[i] !== NONE) years.add(to[i]);
  });
  return { pins, from, to, stops: [...years].sort((a, b) => a - b), dated };
}

/** The pins on the map in a year. */
export function pinsAt(index: TimeIndex, t: TimeFilter): Pin[] {
  const { pins, from, to } = index;
  const out: Pin[] = [];
  for (let i = 0; i < pins.length; i++) {
    const a = from[i];
    const b = to[i];
    if (a === NONE && b === NONE) {
      if (t.undated) out.push(pins[i]);
      continue;
    }
    if (t.mode === "opened") {
      if (a === t.year) out.push(pins[i]);
    } else if ((a === NONE || a <= t.year) && (b === NONE || b >= t.year)) {
      out.push(pins[i]);
    }
  }
  return out;
}

/** The slider's position for a year: the last stop at or before it. */
export function stopOf(stops: number[], year: number): number {
  let at = 0;
  for (let i = 0; i < stops.length && stops[i] <= year; i++) at = i;
  return at;
}

export function yearLabel(year: number): string {
  return year < 0 ? `${-year} BC` : String(year);
}

/** A time filter from a settings file or a saved view; undefined when there is none worth having. */
export function cleanTime(raw: unknown): TimeFilter | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.year !== "number" || !Number.isFinite(r.year)) return undefined;
  return { year: Math.trunc(r.year), mode: r.mode === "opened" ? "opened" : "standing", undated: r.undated === true };
}
