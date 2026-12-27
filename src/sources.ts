// The sources register (the Sources note): which source a record rests on, the date its facts were true, how often
// the source should be looked at again. No Obsidian imports → unit-testable. Nothing is written back to the notes.

export type AsOfRule = "record" | "fetch" | "revision" | "none";

export interface SourceEntry {
  id: string;
  name: string;
  match: RegExp;
  publisher: string;
  asOf: AsOfRule;
  licence: string;
  /** How often the source should be looked at again; 0 when never or not possible. */
  refreshMonths: number;
  refresh: string;
  /** What the last spot check said, as written in the register ("9 of 10 matched, 2026-12-20"), or "never". */
  lastSpotCheck: string;
}

export interface SourceRegister {
  entries: SourceEntry[];
}

export const NO_SOURCES: SourceRegister = { entries: [] };

function isMap(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const str = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

/** A pattern as the register writes it. A leading (?i) or (?s), which yaml authors reach for, becomes a flag. */
export function compileMatch(text: string): RegExp | null {
  const lead = /^\(\?([is]+)\)/.exec(text);
  try {
    return lead ? new RegExp(text.slice(lead[0].length), lead[1]) : new RegExp(text);
  } catch {
    return null;
  }
}

export function parseSources(blocks: unknown[]): SourceRegister {
  const entries: SourceEntry[] = [];
  for (const block of blocks) {
    if (!isMap(block) || !Array.isArray(block.sources)) continue;
    for (const raw of block.sources) {
      if (!isMap(raw)) continue;
      const match = compileMatch(str(raw.match));
      const id = str(raw.id);
      if (!match || !id) continue;
      const rule = str(raw.as_of);
      entries.push({
        id,
        name: str(raw.name) || id,
        match,
        publisher: str(raw.publisher),
        asOf: rule === "record" || rule === "fetch" || rule === "revision" ? rule : "none",
        licence: str(raw.licence),
        refreshMonths: typeof raw.refresh_months === "number" ? raw.refresh_months : 0,
        refresh: str(raw.refresh),
        lastSpotCheck: str(raw.last_spot_check) || "never",
      });
    }
  }
  return { entries };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MON = `(${MONTHS.join("|")})`;
const monthNumber = (name: string): string => String(MONTHS.indexOf(name) + 1).padStart(2, "0");

/** The first date written in a source's wording, as precise as it is written: YYYY-MM-DD, YYYY-MM, or null. */
export function firstDate(text: string): string | null {
  let m = new RegExp(`(\\d{1,2})\\s+${MON}\\s+(\\d{4})`).exec(text);
  if (m) return `${m[3]}-${monthNumber(m[2])}-${m[1].padStart(2, "0")}`;
  m = /(\d{4}-\d{2}-\d{2})/.exec(text);
  if (m) return m[1];
  m = new RegExp(`${MON}\\s+(\\d{4})`).exec(text);
  if (m) return `${m[2]}-${monthNumber(m[1])}`;
  m = /\bQ([1-4])\s+(\d{4})/.exec(text);
  if (m) return `${m[2]}-${String(Number(m[1]) * 3).padStart(2, "0")}`;
  return null;
}

/** The first of a record's sources: the others are only as current as the oldest dated part, which this does not track. */
export function headOf(source: string): string {
  return source.split(/;\s+/)[0]?.trim() ?? "";
}

/** The entry a `source` text belongs to: the first whose pattern fits its start. Null when it has no source. */
export function entryFor(register: SourceRegister, source: string): SourceEntry | null {
  const head = headOf(source);
  if (!head) return null;
  return register.entries.find((e) => e.match.test(head)) ?? null;
}

export interface Dates {
  entry: SourceEntry | null;
  /** When the facts were true, as far as the source says. */
  asOf: string | null;
}

/** `fetched` is the `verified:` property: the day it came in, and the as-of date of a live source that does not say. */
export function asOfFor(register: SourceRegister, source: string, fetched: string | null): Dates {
  const entry = entryFor(register, source);
  if (!entry) return { entry: null, asOf: null };
  const written = firstDate(headOf(source));
  if (entry.asOf === "record") return { entry, asOf: written };
  if (entry.asOf === "fetch") return { entry, asOf: written ?? fetched };
  return { entry, asOf: null };
}

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-09" → "Sep 2026"; "2026-11-03" → "3 Nov 2026". */
export function niceDate(date: string): string {
  const [y, m, d] = date.split("-");
  const month = SHORT[Number(m) - 1];
  if (!month) return y ?? date;
  return d ? `${Number(d)} ${month} ${y}` : `${month} ${y}`;
}

export function ageText(months: number): string {
  if (months < 1) return "this month";
  if (months < 24) return `${months} month${months === 1 ? "" : "s"} old`;
  return `${Math.floor(months / 12)} years old`;
}

/** A source's cadence against its age: negative when overdue, null when it has none. */
export function dueIn(entry: SourceEntry, ageMonths: number): number | null {
  return entry.refreshMonths > 0 ? entry.refreshMonths - ageMonths : null;
}

export interface SourceRow {
  id: string;
  name: string;
  count: number;
  /** The newest and oldest as-of date among its records, or null when none says. */
  newest: string | null;
  oldest: string | null;
  ageMonths: number | null;
  refreshMonths: number;
  /** Months until it falls due, negative when overdue, null when it has no cadence or no date. */
  dueMonths: number | null;
  lastSpotCheck: string;
  /** Records with no date the source can give. */
  undated: number;
}

export interface RecordFacts {
  source: string;
  fetched: string | null;
}

/** Whole months from one date to another (YYYY-MM or YYYY-MM-DD), never below zero. */
export function monthsFromTo(from: string, to: string): number {
  const part = (s: string, i: number) => Number(s.split("-")[i] ?? 1);
  return Math.max(0, (part(to, 0) - part(from, 0)) * 12 + part(to, 1) - part(from, 1));
}

/** One row per source (and one for records with no source), most urgent first. */
export function bySource(records: Iterable<RecordFacts>, register: SourceRegister, today: string): SourceRow[] {
  const rows = new Map<string, SourceRow>();
  const none = "(none)";
  for (const r of records) {
    const { entry, asOf } = asOfFor(register, r.source, r.fetched);
    const key = entry?.id ?? none;
    let row = rows.get(key);
    if (!row) {
      row = {
        id: key, name: entry?.name ?? "No source", count: 0, newest: null, oldest: null, ageMonths: null,
        refreshMonths: entry?.refreshMonths ?? 0, dueMonths: null, lastSpotCheck: entry?.lastSpotCheck ?? "", undated: 0,
      };
      rows.set(key, row);
    }
    row.count++;
    if (!asOf) row.undated++;
    else {
      if (!row.newest || asOf > row.newest) row.newest = asOf;
      if (!row.oldest || asOf < row.oldest) row.oldest = asOf;
    }
  }
  const out = [...rows.values()];
  for (const row of out) {
    if (!row.newest) continue;
    row.ageMonths = monthsFromTo(row.newest, today);
    const entry = register.entries.find((e) => e.id === row.id);
    row.dueMonths = entry ? dueIn(entry, row.ageMonths) : null;
  }
  // Overdue first, then sources that never refresh but are old, then the rest by how soon they fall due.
  const rank = (r: SourceRow): number => (r.dueMonths !== null && r.dueMonths < 0 ? 0 : r.ageMonths !== null && r.refreshMonths === 0 ? 1 : r.dueMonths !== null ? 2 : 3);
  return out.sort((a, b) => rank(a) - rank(b) || (a.dueMonths ?? 0) - (b.dueMonths ?? 0) || (b.ageMonths ?? 0) - (a.ageMonths ?? 0) || b.count - a.count);
}
