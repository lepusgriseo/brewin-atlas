// Population and GDP through time for one country, read from the JSON files beside the country notes. No Obsidian here.
//
// A figure keeps its real year and its source all the way to the screen. Nothing is filled in between two figures, and
// the three GDP measures are never joined, because their dollars differ.

export interface Point {
  year: number;
  value: number;
  source: string;
  /** The line does not carry on from the figure before: another source, or a jump the sources don't agree on. */
  isBreak: boolean;
}

export interface FigureSource {
  name: string;
  licence: string;
  url: string;
  asOf: string;
  /** Worked out by a historian or a model, not counted. */
  estimate: boolean;
}

export interface Country {
  code: string;
  name: string;
  former: boolean;
  series: Map<string, Point[]>;
  /** What the publisher asks to be named when its figures are drawn: the period, then the paper. */
  papers: [string, string][];
  note?: string;
}

export interface Figures {
  sources: Map<string, FigureSource>;
  countries: Country[];
}

export type Per = "total" | "person";
export type Money = "constant" | "current" | "long";
export type Span = "1800" | "1950" | "all";

export const MONEY: { id: Money; label: string; unit: string }[] = [
  { id: "constant", label: "Inflation removed", unit: "2015 US dollars" },
  { id: "current", label: "Dollars of the day", unit: "US dollars of the day" },
  { id: "long", label: "Long run", unit: "2011 international dollars" },
];

const record = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const text = (x: unknown): string => (typeof x === "string" ? x : "");

function points(raw: unknown): Point[] {
  if (!Array.isArray(raw)) return [];
  const out: Point[] = [];
  for (const p of raw as unknown[]) {
    if (!Array.isArray(p)) continue;
    const [year, value, source, mark] = p as unknown[];
    if (!Number.isInteger(year) || typeof value !== "number" || !(value > 0) || typeof source !== "string") continue;
    out.push({ year: year as number, value, source, isBreak: mark === "break" });
  }
  return out.sort((a, b) => a.year - b.year);
}

/** Several files make one set: a country's population and its GDP are kept apart on disk. */
export function parse(files: { text: string; former?: boolean }[]): Figures {
  const sources = new Map<string, FigureSource>();
  const byCode = new Map<string, Country>();
  for (const file of files) {
    let root: Record<string, unknown>;
    try {
      root = record(JSON.parse(file.text));
    } catch {
      continue;
    }
    for (const [id, raw] of Object.entries(record(root.sources))) {
      const s = record(raw);
      sources.set(id, { name: text(s.name) || id, licence: text(s.licence), url: text(s.url), asOf: text(s.asOf), estimate: s.estimate === true });
    }
    const papers = record(root.papers);
    const notes = record(root.notes);
    for (const [code, raw] of Object.entries(record(root.countries))) {
      const c = record(raw);
      const at = byCode.get(code) ?? { code, name: text(c.note), former: file.former === true, series: new Map<string, Point[]>(), papers: [] };
      for (const [id, list] of Object.entries(record(c.series))) at.series.set(id, points(list));
      if (Array.isArray(papers[code]))
        at.papers = (papers[code] as unknown[]).flatMap((p): [string, string][] => (Array.isArray(p) && text(p[1]) ? [[text(p[0]), text(p[1])]] : []));
      if (text(notes[code])) at.note = text(notes[code]);
      byCode.set(code, at);
    }
  }
  return { sources, countries: [...byCode.values()] };
}

/** By code or by the exact name of its note; never by a likeness. */
export function findCountry(f: Figures, asked: string): Country | null {
  const want = asked.trim().toLowerCase();
  return f.countries.find((c) => c.code.toLowerCase() === want || c.name.toLowerCase() === want) ?? null;
}

/** The figure for a year, or the nearest one before it, with its own year. Nothing when that is over ten years older. */
export function valueAt(series: Point[], year: number, within = 10): Point | null {
  let best: Point | null = null;
  for (const p of series) {
    if (p.year > year) break;
    best = p;
  }
  return best && year - best.year <= within ? best : null;
}

/** Growth a year, as a percentage, between two years that both have a figure and no break between them. */
export function growth(series: Point[], from: number, to: number): number | null {
  const a = series.find((p) => p.year === from);
  const b = series.find((p) => p.year === to);
  if (!a || !b || to <= from || breaks(series).some((p) => p.year > from && p.year <= to)) return null;
  return (Math.pow(b.value / a.value, 1 / (to - from)) - 1) * 100;
}

export const breaks = (series: Point[]): Point[] => series.filter((p) => p.isBreak);

/** The latest population: the World Bank's when it is newer than the long-run line. */
export function latestPopulation(c: Country): Point | null {
  const a = c.series.get("pop")?.at(-1) ?? null;
  const b = c.series.get("pop_wb")?.at(-1) ?? null;
  return a && b ? (b.year > a.year ? b : a) : a ?? b;
}

export const moneyId = (m: Money, per: Per): string => `gdp_${per === "person" && m !== "long" ? "pc_" : ""}${m}${per === "person" && m === "long" ? "_pc" : ""}`;

/** The measure that suits the years on show: the long run from 1800, inflation removed since 1950, else what there is. */
export function defaultMoney(c: Country, span: Span, per: Per): Money | null {
  const order: Money[] = span === "1950" ? ["constant", "current", "long"] : ["long", "constant", "current"];
  return order.find((m) => (c.series.get(moneyId(m, per)) ?? []).length > 0) ?? null;
}

export const firstYear = (span: Span): number => (span === "all" ? -Infinity : Number(span));
/** The figures in the years on show. The first has nothing before it on the chart, so it can't be a break there. */
export function inSpan(series: Point[], span: Span): Point[] {
  const out = series.filter((p) => p.year >= firstYear(span));
  if (out[0]?.isBreak) out[0] = { ...out[0], isBreak: false };
  return out;
}

/** How far apart a source's own figures usually are. A longer wait than that is a gap, and is drawn as one. */
const STEP: Record<string, number> = { hyde: 100, cso: 15, gapminder: 10, "gapminder-sg": 10, maddison: 10 };

export interface Stretch {
  points: Point[];
  dashed: boolean;
}

/** The line cut wherever it may not be drawn: at a gap, at a break, and where estimates give way to counted figures. */
export function stretches(series: Point[], sources: Map<string, FigureSource>): Stretch[] {
  const out: Stretch[] = [];
  const guess = (p: Point): boolean => sources.get(p.source)?.estimate === true;
  series.forEach((p, i) => {
    const prev = series[i - 1];
    const joined = prev && !p.isBreak && p.year - prev.year <= Math.max(STEP[prev.source] ?? 1, STEP[p.source] ?? 1);
    if (!joined) {
      out.push({ points: [p], dashed: guess(p) });
      return;
    }
    const last = out[out.length - 1];
    const dashed = guess(prev) || guess(p);
    if (last.points.length === 1) last.dashed = dashed;
    if (last.dashed === dashed) last.points.push(p);
    else out.push({ points: [prev, p], dashed });
  });
  return out;
}

const cut = (x: number): string => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

/** "69.0 million", "$3.38 trillion", "$49,000". */
export function inWords(x: number, money: boolean): string {
  const sign = money ? "$" : "";
  // The bounds sit half a step low, so that 999.96 million is written as 1.00 billion and not as 1000 million.
  if (x >= 9.995e11) return `${sign}${cut(x / 1e12)} trillion`;
  if (x >= 9.995e8) return `${sign}${cut(x / 1e9)} billion`;
  if (x >= 9.995e5) return `${sign}${cut(x / 1e6)} million`;
  return sign + Math.round(x).toLocaleString("en-GB");
}

/** For an axis: "60m", "$3tn", "$40k". */
export function onAxis(x: number, money: boolean): string {
  const sign = money ? "$" : "";
  const by = (d: number, unit: string): string => `${sign}${Number((x / d).toFixed(2))}${unit}`;
  if (x >= 1e12) return by(1e12, "tn");
  if (x >= 1e9) return by(1e9, "bn");
  if (x >= 1e6) return by(1e6, "m");
  if (x >= 1e3) return by(1e3, "k");
  return `${sign}${Number(x.toFixed(2))}`;
}

/** Round steps from zero to past the top. */
export function ticks(max: number, about = 4): number[] {
  if (!(max > 0)) return [0];
  const rough = max / about;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough - pow * 1e-9) ?? 10 * pow;
  const out: number[] = [];
  for (let i = 0; i === 0 || out[i - 1] < max; i++) out.push(i * step);
  return out;
}

/** Round years inside a range, as many as fit. */
export function yearTicks(from: number, to: number, fit: number): number[] {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => (to - from) / s <= Math.max(1, fit)) ?? 2000;
  const out: number[] = [];
  for (let y = Math.ceil(from / step) * step; y <= to; y += step) out.push(y);
  return out;
}

/** The figure nearest a year on either side, for a pointer on the chart. */
export function nearest(series: Point[], year: number): number {
  let best = 0;
  series.forEach((p, i) => {
    if (Math.abs(p.year - year) < Math.abs(series[best].year - year)) best = i;
  });
  return best;
}

// ── A year, and one country beside another ────────────────────────────────

export type Measure = "pop" | "gdp_current" | "gdp_constant" | "gdp_long" | "gdp_pc_current" | "gdp_pc_constant" | "gdp_long_pc";

export const MEASURES: { id: Measure; label: string; unit: string }[] = [
  { id: "pop", label: "Population", unit: "" },
  ...(["total", "person"] as Per[]).flatMap((per) =>
    MONEY.map((m) => ({ id: moneyId(m.id, per) as Measure, label: per === "person" ? "GDP per person" : "GDP", unit: m.unit }))
  ),
];
export const measureOf = (id: Measure): { id: Measure; label: string; unit: string } => MEASURES.find((m) => m.id === id) ?? MEASURES[0];
export const isMoney = (id: Measure): boolean => id !== "pop";

/** "United Kingdom (UK)" → "United Kingdom". */
export const shortName = (c: Country): string => c.name.replace(/\s*\([^)]*\)\s*$/, "");

/** A measure's line. The World Bank's newer population counts differently from the line it follows, so it starts anew. */
export function lineOf(c: Country, id: Measure): Point[] {
  const line = c.series.get(id) ?? [];
  if (id !== "pop") return line;
  const last = line.at(-1)?.year ?? -Infinity;
  return [...line, ...(c.series.get("pop_wb") ?? []).filter((p) => p.year > last).map((p, i) => (i || !line.length ? p : { ...p, isBreak: true }))];
}

export const figureAt = (c: Country, id: Measure, year: number): Point | null => valueAt(lineOf(c, id), year);

/** The GDP to give for a year: dollars of the day where there are any, else the long run. The same everywhere. */
export function gdpAt(c: Country, per: Per, year: number): { id: Measure; point: Point } | null {
  for (const m of ["current", "long", "constant"] as Money[]) {
    const id = moneyId(m, per) as Measure;
    const point = figureAt(c, id, year);
    if (point) return { id, point };
  }
  return null;
}
/** The one measure to rank everybody by in a year, since their dollars must match. */
export const gdpToRank = (per: Per, year: number): Measure => moneyId(year >= 1960 ? "current" : "long", per) as Measure;

/** States that are gone, while they stood, and the countries of today on their land. */
export const FORMER: Record<string, { from: number; to: number; now: string[] }> = {
  SUN: { from: 1922, to: 1991, now: ["RUS", "UKR", "BLR", "MDA", "EST", "LVA", "LTU", "GEO", "ARM", "AZE", "KAZ", "UZB", "TKM", "KGZ", "TJK"] },
  YUG: { from: 1918, to: 1991, now: ["SRB", "HRV", "SVN", "BIH", "MNE", "MKD", "XKX"] },
  CSK: { from: 1918, to: 1992, now: ["CZE", "SVK"] },
  DDR: { from: 1949, to: 1990, now: ["DEU"] },
  FRG: { from: 1949, to: 1990, now: ["DEU"] },
};
/** Notes of their own for part of a country that has one too. */
export const PART_OF: Record<string, string> = { "X-SCT": "United Kingdom", "X-ABD": "United Arab Emirates" };

/** Today's borders are not those of the time before this. */
export const bordersMoved = (year: number): boolean => year < 1993;

/** The former states that held a country's land in a year. Their borders settled only after the war. */
export const stoodOver = (f: Figures, c: Country, year: number): Country[] =>
  f.countries.filter((x) => {
    const was = FORMER[x.code];
    return !!was && was.now.includes(c.code) && year >= Math.max(1946, was.from) && year <= was.to;
  });

export interface Ranked {
  country: Country;
  point: Point;
  rank: number;
}

export interface Ranking {
  rows: Ranked[];
  /** No figure for then: the most populous first. Never ranked as nothing. */
  missing: Country[];
  /** Counted already within others: states since gone, and parts of a country. */
  apart: { country: Country; point: Point | null }[];
}

export function ranking(f: Figures, id: Measure, year: number): Ranking {
  const out: Ranking = { rows: [], missing: [], apart: [] };
  for (const country of f.countries) {
    const point = figureAt(country, id, year);
    const was = FORMER[country.code];
    if (country.former || PART_OF[country.code]) {
      if (!was || (year >= was.from && year <= was.to)) out.apart.push({ country, point });
    } else if (point) out.rows.push({ country, point, rank: 0 });
    else out.missing.push(country);
  }
  out.rows.sort((a, b) => b.point.value - a.point.value);
  out.rows.forEach((r, i) => (r.rank = i + 1));
  const people = new Map(out.missing.map((c) => [c, figureAt(c, "pop", year)?.value ?? 0]));
  out.missing.sort((a, b) => people.get(b)! - people.get(a)! || a.name.localeCompare(b.name));
  return out;
}
