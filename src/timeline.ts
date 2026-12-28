// The map in a given year: which pins stood then, from the dates their notes carry. No Obsidian imports →
// unit-testable.
//
// A note says when a place began and, sometimes, when it ended (`Opened: 1998`, `Closed: 2015`). Which properties
// count is a setting; capitals don't matter. A `history` list (see the Schema Intervals note) says what a value was
// in an earlier year, so a place can be drawn as it was: under construction, then working, then gone. A place that
// shut without a closing date stays on the map from its opening on, drawn faded as its status already has it: the
// note doesn't say when it stopped.

import { closedUnknown, PinState, pinState } from "./pinState";
import { Route } from "./routes";
import { Pin } from "./types";

export interface TimeFilter {
  year: number;
  /** "standing": everything begun by that year and not yet ended. "opened": only what began in it. */
  mode: "standing" | "opened";
  /** Keep the pins whose notes give no date. */
  undated: boolean;
  /** How many years, ending at the chosen one, "opened" and the events cover; absent means one. */
  span?: Span;
  /** False to leave events off; absent means on, as in views saved before there were any. */
  events?: boolean;
}

export type Span = 5 | 10;

/** The first year a span takes in. There is no year 0, so a span across it reaches one further back. */
export function spanStart(t: { year: number; span?: Span }): number {
  const first = t.year - (t.span ?? 1) + 1;
  return t.year > 0 && first <= 0 ? first - 1 : first;
}

/** "2012", or "2008–2012" over a span. */
export function periodLabel(t: { year: number; span?: Span }): string {
  return t.span ? `${yearLabel(spanStart(t))}–${yearLabel(t.year)}` : yearLabel(t.year);
}

/** A typed year: "1999", "2500 BC", "AD 70", "-300". Null when it is not one. */
export function parseYear(text: string): number | null {
  const m = /^\s*(?:(-)\s*(\d{1,5})|(?:ad\s*)?(\d{1,5})\s*(bce|bc|ce|ad)?)\s*$/i.exec(text);
  if (!m) return null;
  const n = Number(m[2] ?? m[3]);
  const year = m[1] || /^bc/i.test(m[4] ?? "") ? -n : n;
  return year === 0 || year > LATEST || year < EARLIEST ? null : year;
}

/** Where playing goes next: the first stop beyond the years now shown, else the last. Null at the end. */
export function nextStop(stops: number[], year: number, span: Span | undefined): number | null {
  const last = stops.length - 1;
  const here = stopOf(stops, year);
  if (here >= last) return null;
  const next = stops.findIndex((y, i) => i > here && y >= year + (span ?? 1));
  return next < 0 ? last : next;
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

interface Spell {
  field: string;
  value: unknown;
  from: number | null;
  to: number | null;
}

const NO_HISTORY: Spell[] = [];

/** The `history` entries that can be placed in time. */
function historyOf(fm: Record<string, unknown>): Spell[] {
  if (!Array.isArray(fm.history)) return NO_HISTORY;
  const out: Spell[] = [];
  for (const raw of fm.history) {
    if (typeof raw !== "object" || raw === null) continue;
    const e = raw as Record<string, unknown>;
    if (typeof e.field !== "string") continue;
    // An entry without a value speaks for the flat field.
    out.push({ field: e.field, value: e.value ?? fm[e.field], from: yearIn(e.from), to: yearIn(e.to) });
  }
  return out;
}

/** The properties as they stood in a year: `from` is included, `to` is not, and the later of two wins. */
export function factsAt(fm: Record<string, unknown>, year: number): Record<string, unknown> {
  if (!Array.isArray(fm.history)) return fm;
  let out = fm;
  const best = new Map<string, number>();
  for (const s of historyOf(fm)) {
    if ((s.from !== null && s.from > year) || (s.to !== null && s.to <= year)) continue;
    const from = s.from ?? EARLIEST;
    if (from < (best.get(s.field) ?? -Infinity)) continue;
    best.set(s.field, from);
    if (out === fm) out = { ...fm };
    out[s.field] = s.value;
  }
  return out;
}

/** When something began and ended. `from` falls back to the first year its history says anything about it. */
function lifeOf(fm: Record<string, unknown>, fields: TimeFields): { from: number; to: number } {
  const status = fm.Status ?? fm.status;
  if (typeof status === "string" && NEVER_BUILT.test(status)) return { from: NONE, to: NONE };
  let from = firstYear(fm, fields.start);
  if (from === NONE) {
    const known = historyOf(fm).filter((s) => s.field === "Status" && s.from !== null).map((s) => s.from as number);
    if (known.length) from = Math.min(...known);
  }
  return { from, to: firstYear(fm, fields.end) };
}

/** How something looked in a year, given how it looks now. */
function stateAt(fm: Record<string, unknown>, then: Record<string, unknown>, year: number, end: number, now: PinState): PinState {
  if (then !== fm && then.Status !== fm.Status) return pinState(then.Status);
  // Closed since: in an earlier year it was still working.
  if (now === "gone" && end !== NONE && year < end) return "built";
  return now;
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
  /** For a pin with no start: the year it is known to have existed by. */
  by: Int16Array;
  /** Not built yet: shown from this year on, never in the past. */
  planned: Uint8Array;
  now: number;
  /** Pins with no date that "Undated too" would add. */
  undatedCount: number;
  /** The year of every event, for the bars above the slider. */
  eventYears?: number[];
}

const KNOWN_BY = ["Known by"];
/** A country note carries no date, and is wanted in every year. */
const timeless = (pin: Pin): boolean => pin.category === "country";

export function buildTimeIndex(
  pins: Pin[],
  fields: TimeFields,
  thisYear: number,
  /** A start year for a place whose note has no date at all, such as that of its period. */
  otherwise?: (fm: Record<string, unknown>) => number | null
): TimeIndex {
  const from = new Int16Array(pins.length).fill(NONE);
  const to = new Int16Array(pins.length).fill(NONE);
  const by = new Int16Array(pins.length).fill(NONE);
  const planned = new Uint8Array(pins.length);
  let undatedCount = 0;
  const years = new Set<number>([thisYear]);
  let dated = 0;
  pins.forEach((pin, i) => {
    const fm = pin.frontmatter;
    if (pin.state === "planned") planned[i] = 1;
    if (!fm) {
      if (!planned[i]) undatedCount++;
      return;
    }
    const life = lifeOf(fm, fields);
    from[i] = life.from === NONE && life.to === NONE ? (otherwise?.(fm) ?? NONE) : life.from;
    to[i] = life.to;
    if (from[i] === NONE) by[i] = firstYear(fm, KNOWN_BY);
    if (by[i] !== NONE) years.add(by[i]);
    if (from[i] === NONE && to[i] === NONE && by[i] === NONE && !planned[i] && !timeless(pin)) undatedCount++;
    for (const s of historyOf(fm)) for (const y of [s.from, s.to]) if (y !== null) years.add(y);
    if (from[i] === NONE && to[i] === NONE) return;
    dated++;
    if (from[i] !== NONE) years.add(from[i]);
    if (to[i] !== NONE) years.add(to[i]);
  });
  return { pins, from, to, by, planned, now: thisYear, undatedCount, stops: [...years].sort((a, b) => a - b), dated };
}

export interface KindCoverage {
  kind: string;
  dated: number;
  total: number;
}

export interface Coverage {
  dated: number;
  /** Places the figure is about: all chosen but the planned, which have no past to date. */
  total: number;
  /** No start, but known to have existed by a year. */
  knownBy: number;
  /** Closed, with no year for it. */
  closedUnknown: number;
  kinds: KindCoverage[];
}

/** How many of the chosen places have any date, in all and by kind, the largest kinds first. */
export function coverageOf(index: TimeIndex, chosen: Pin[]): Coverage {
  const at = new Map<Pin, number>(index.pins.map((pin, i) => [pin, i]));
  const kinds = new Map<string, KindCoverage>();
  const out: Coverage = { dated: 0, total: 0, knownBy: 0, closedUnknown: 0, kinds: [] };
  for (const pin of chosen) {
    const i = at.get(pin);
    if (i === undefined || index.planned[i] || timeless(pin)) continue;
    let k = kinds.get(pin.category);
    if (!k) kinds.set(pin.category, (k = { kind: pin.category, dated: 0, total: 0 }));
    k.total++;
    out.total++;
    if (index.from[i] !== NONE || index.to[i] !== NONE) {
      k.dated++;
      out.dated++;
    }
    if (index.by[i] !== NONE) out.knownBy++;
    if (pin.frontmatter && closedUnknown(pin.frontmatter)) out.closedUnknown++;
  }
  out.kinds = [...kinds.values()].sort((a, b) => b.total - a.total);
  return out;
}

/** The line under the slider. */
export function coverageSummary(c: Coverage): string {
  const n = (x: number): string => x.toLocaleString("en-GB");
  return [coverageLine(c.dated, c.total), c.knownBy ? `${n(c.knownBy)} only known by a year` : "", c.closedUnknown ? `${n(c.closedUnknown)} closed, year unknown` : ""].filter(Boolean).join(" · ");
}

/** "1,203 of 9,000 have a date"; rounding never claims all or none when it is not so. */
export function coverageLine(dated: number, total: number): string {
  const n = (x: number): string => x.toLocaleString("en-GB");
  const share = Math.round((dated / total) * 100);
  const shown = share === 0 && dated > 0 ? "under 1" : share === 100 && dated < total ? "over 99" : String(share);
  return `${n(dated)} of ${n(total)} have a date (${shown}%)`;
}

/** The pins on the map in a year. */
export function pinsAt(index: TimeIndex, t: TimeFilter): Pin[] {
  const { pins, from, to, by, planned, now } = index;
  const out: Pin[] = [];
  const first = spanStart(t);
  for (let i = 0; i < pins.length; i++) {
    const a = from[i];
    const b = to[i];
    // Planned is a fact about today: it has no place in an earlier year, and counts as opening only if still to come.
    if (planned[i]) {
      const shown = t.mode === "opened" ? a !== NONE && a >= now && a >= first && a <= t.year : t.year >= now;
      if (shown) out.push(pins[i]);
      continue;
    }
    if (by[i] !== NONE) {
      // There by then: standing from that year, and unknown before it.
      if (t.mode === "standing" && t.year >= by[i] && (b === NONE || b >= t.year)) out.push({ ...pins[i], knownBy: true });
      else if (t.undated && t.year < by[i]) out.push(pins[i]);
      continue;
    }
    if (a === NONE && b === NONE) {
      // A country is where its figures are read, whatever the year; it did not open in one.
      if (t.undated || (timeless(pins[i]) && t.mode === "standing")) out.push(pins[i]);
      continue;
    }
    if (t.mode === "opened") {
      if (a !== NONE && a >= first && a <= t.year) out.push(asOf(pins[i], t.year, b));
    } else if ((a === NONE || a <= t.year) && (b === NONE || b >= t.year)) {
      out.push(asOf(pins[i], t.year, b));
    }
  }
  return out;
}

/** The pin as it was: the same object when the year changes nothing about it. */
function asOf(pin: Pin, year: number, end: number): Pin {
  const fm = pin.frontmatter!;
  const then = factsAt(fm, year);
  const state = stateAt(fm, then, year, end, pin.state ?? "built");
  return then === fm && state === (pin.state ?? "built") ? pin : { ...pin, state, frontmatter: then };
}

/** Routes in a year, dated by their notes and drawn with the status they had. */
export function routesAt(
  routes: Route[],
  t: TimeFilter,
  fields: TimeFields,
  noteOf: (path: string) => Record<string, unknown> | undefined,
  thisYear = new Date().getFullYear()
): Route[] {
  const out: Route[] = [];
  for (const route of routes) {
    const fm = (route.note && noteOf(route.note)) || {};
    const { from, to } = lifeOf(fm, fields);
    if (pinState(route.status) === "planned") {
      if (t.mode === "opened" ? from !== NONE && from >= thisYear && from >= spanStart(t) && from <= t.year : t.year >= thisYear) out.push(route);
      continue;
    }
    if (from === NONE && to === NONE) {
      // Dropped before it was built is not the same as undated.
      if (t.undated && !NEVER_BUILT.test(route.status ?? "")) out.push(route);
      continue;
    }
    if (t.mode === "opened" ? from === NONE || from < spanStart(t) || from > t.year : !((from === NONE || from <= t.year) && (to === NONE || to >= t.year))) continue;
    const then = factsAt(fm, t.year);
    if (then !== fm && then.Status !== fm.Status) out.push({ ...route, status: typeof then.Status === "string" ? then.Status : route.status });
    else if (to !== NONE && t.year < to) out.push({ ...route, status: null });
    else out.push(route);
  }
  return out;
}

/** Whether a dated relation held in a year. */
export function heldIn(meta: { from?: string; to?: string } | undefined, year: number): boolean {
  if (!meta) return true;
  const from = yearIn(meta.from);
  const to = yearIn(meta.to);
  return (from === null || from <= year) && (to === null || to > year);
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
  return { year: Math.trunc(r.year), mode: r.mode === "opened" ? "opened" : "standing", undated: r.undated === true, ...(r.span === 5 || r.span === 10 ? { span: r.span } : {}), ...(r.events === false ? { events: false } : {}) };
}
