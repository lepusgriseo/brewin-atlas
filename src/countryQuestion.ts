// "Population of France in 1900" and "largest economies in 1970": questions the country figures can answer outright.
// Read by fixed words, like question.ts: anything left over that means something sends the question back unanswered.
// No Obsidian imports → unit-testable.

import {
  bordersMoved, Country, figureAt, Figures, gdpAt, gdpToRank, inWords, isMoney, Measure, measureOf, Per, Point, ranking, shortName, stoodOver,
} from "./countryFigures";
import type { Answer } from "./question";
import { fold } from "./search";

export type FiguresQuery = { what: "pop" | "gdp"; per: Per; year?: number } & (
  | { ask: "value"; countries: Country[] }
  | { ask: "rank"; fewest: boolean; top: number; region?: string }
  /** Part of the United Kingdom with no figures of its own; never answered with the whole. */
  | { ask: "part"; name: string }
);

const PEOPLE = /\bpopulations?\b|\bpopulous\b|\bpopulated\b|\binhabitants\b|\bhow many people\b|\b(?:most|fewest) people\b/;
const EACH = /\b(?:gdp|income|output) (?:per|a) (?:person|capita|head)\b|\bper capita (?:gdp|income)\b/;
const GDP = /\bgdp\b|\bgross domestic product\b|\beconom(?:y|ies)\b/;
const RICH = /\b(?:richest|wealthiest|poorest)\b/;
const NATIONS = /\b(?:countr(?:y|ies)|nations?|economies)\b/;

/** Whether it is worth reading the figures for: a cheap look, before the files are. */
export function asksFigures(question: string): boolean {
  const t = fold(question);
  return PEOPLE.test(t) || EACH.test(t) || GDP.test(t) || (RICH.test(t) && NATIONS.test(t));
}

/** Other ways to write a country's name; the note's own needs none. */
const ALSO: Record<string, string[]> = {
  GBR: ["uk", "u.k.", "britain", "great britain"],
  USA: ["us", "u.s.", "usa", "u.s.a.", "america", "the states"],
  ARE: ["uae"], NLD: ["holland"], KOR: ["korea"], CZE: ["czech republic"], CIV: ["cote d'ivoire"], CPV: ["cabo verde"], TUR: ["turkiye"],
  COD: ["democratic republic of the congo", "democratic republic of congo", "drc", "zaire"], COG: ["congo-brazzaville"],
  MMR: ["burma"], SWZ: ["swaziland"], TLS: ["east timor"], MAC: ["macao"], VAT: ["vatican", "holy see"], SUN: ["ussr", "u.s.s.r."],
};
const PARTS = ["england", "wales", "northern ireland"];
const AMERICAS = /\b(?:in |of |within )?(?:the )?(north america|south america|latin america|central america|americas)\b/;
const REGION = /\b(?:in |of |within )?(?:the )?(middle east|europe|africa|asia|oceania|caribbean|european union|eu)\b/;
const FILLER = new Set(
  (
    "a an the of in on at to for and or by with from is are was were did do does had has have be been there what which who how many much big large size show list give " +
    "tell me us i you please can could would like know find country countries nation nations world worlds world's economy economies population populations gdp people lived live living " +
    "total number figure figures year years ad then now today current currently latest recorded compare compared versus vs between s"
  ).split(" ")
);
const MORE = /\b(?:largest|biggest|highest|greatest|most|top|leading|richest|wealthiest)\b/;
const LESS = /\b(?:smallest|lowest|least|fewest|poorest)\b/;
const NUMBERS: Record<string, number> = { three: 3, five: 5, ten: 10, twenty: 20 };

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cap = (s: string): string => s.replace(/(?:^| )\p{L}/gu, (c) => c.toUpperCase());

export function readFigures(question: string, f: Figures): FiguresQuery | null {
  if (!asksFigures(question)) return null;
  let t = ` ${fold(question).replace(/[’]/g, "'").replace(/[^\p{L}\p{N}&.' -]/gu, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "")} `;
  if (/^ (?:why|when|will|should|explain|describe)\b/.test(t)) return null;
  t = t.replace(/\b(?:tell|show|give) us\b/, " ");
  const takeRegion = (re: RegExp): string | null => {
    const m = re.exec(t);
    if (m) t = `${t.slice(0, m.index)} | ${t.slice(m.index + m[0].length)}`;
    return m && m[1];
  };
  const drop = (re: RegExp): void => void (t = t.replace(re, " "));

  // The names first and the longest of them first, so that Niger is not found in Nigeria's place, nor Guinea in New Guinea.
  const names: [string, Country][] = f.countries.flatMap((c) => [fold(c.name), fold(shortName(c)), ...(ALSO[c.code] ?? [])].map((n): [string, Country] => [n.replace(/[()]/g, ""), c]));
  names.sort((a, b) => b[0].length - a[0].length);
  const part = PARTS.find((p) => new RegExp(`\\b${p}\\b`).test(t));
  // The Americas before the names, or South America is read as the United States; Africa after, or South Africa is.
  const region = takeRegion(AMERICAS);
  const at = new Map<Country, number>();
  for (const [name, c] of names) {
    const m = new RegExp(`(?<![\\p{L}\\p{N}])(?:the )?${esc(name)}(?:'s?)?(?![\\p{L}\\p{N}])`, "u").exec(t);
    if (!m) continue;
    at.set(c, Math.min(at.get(c) ?? Infinity, m.index));
    // Kept to its length, so that what is found later is still in the order it was written.
    t = t.slice(0, m.index) + " |".padEnd(m[0].length, " ") + t.slice(m.index + m[0].length);
  }
  const where = region ?? takeRegion(REGION);
  const countries = [...at].sort((a, b) => a[1] - b[1]).map(([c]) => c);

  const rich = RICH.test(t);
  const per: Per = EACH.test(t) || rich ? "person" : "total";
  const what = PEOPLE.test(t) && per === "total" ? "pop" : "gdp";
  const fewest = LESS.test(t);
  const asRank = fewest || MORE.test(t);
  drop(EACH);
  drop(/\bgross domestic product\b/);
  drop(/\bpopulous\b|\bpopulated\b|\binhabitants\b/);
  let top = 10;
  const some = /\btop (\d{1,2}|three|five|ten|twenty)\b|\b(\d{1,2}|three|five|ten|twenty) (?=(?:largest|biggest|smallest|richest|poorest|most|least)\b)/.exec(t);
  if (some) {
    const said = some[1] ?? some[2];
    top = Math.max(1, Math.min(25, NUMBERS[said] ?? Number(said)));
    t = t.replace(some[0], " largest ");
  }
  drop(new RegExp(MORE.source, "g"));
  drop(new RegExp(LESS.source, "g"));
  let year: number | undefined;
  const y = /\b(\d{1,5}) ?(bce|bc)\b|\b(?:ad )?(\d{3,4})\b(?: ad\b| ce\b)?/.exec(t);
  if (y) {
    year = y[1] ? -Number(y[1]) : Number(y[3]);
    t = t.replace(y[0], " ");
  }
  if (part) drop(new RegExp(`\\b${part}(?:'s)?\\b`));
  const left = t.split(/[^\p{L}\p{N}']+/u).map((w) => w.replace(/^'+|'+$/g, "")).filter((w) => w !== "" && !FILLER.has(w));
  if (left.length) return null;

  const base = { what, per, ...(year === undefined ? {} : { year }) } as const;
  if (part) return asRank ? null : { ...base, ask: "part", name: cap(part) };
  if (countries.length) return asRank || where ? null : { ...base, ask: "value", countries: countries.slice(0, 5) };
  return asRank ? { ...base, ask: "rank", fewest, top, ...(where ? { region: cap(where) } : {}) } : null;
}

// ── Answering ─────────────────────────────────────────────────────────────

const and = (list: string[]): string => (list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);
const THE = /^(?:United |Netherlands|Philippines|Bahamas|Maldives|Gambia|Soviet |Republic |Marshall |Solomon |Faroe |Central African )/;
const called = (c: Country): string => (THE.test(shortName(c)) ? "the " : "") + shortName(c);
const first = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const when = (y: number): string => (y < 0 ? `${-y} BC` : y === 0 ? "year 1" : String(y));
const thing = (id: Measure): string => (id === "pop" ? "population" : measureOf(id).label);

function sourceLines(f: Figures, used: Point[]): string[] {
  const ids = [...new Set(used.map((p) => p.source))];
  const out = [`Source: ${ids.map((id) => f.sources.get(id)?.name ?? id).join("; ")}.`];
  const guess = used.filter((p) => f.sources.get(p.source)?.estimate).length;
  if (guess) out.push(used.length === 1 ? "This is an estimate, worked out by historians or a model, not a count." : guess === used.length ? "These are estimates, worked out by historians or a model, not counts." : "Some of these are estimates, worked out by historians or a model.");
  return out;
}

const borders = (id: Measure): string =>
  id === "pop" ? "This is for the land inside today's borders, not the state or empire of the time." : "Borders were different then, and a GDP source may not follow today's. Check it before relying on this.";

const none = (headline: string, ...unknown: string[]): Answer => ({ headline, lines: [], unknown, places: [] });

export function figuresAnswer(q: FiguresQuery, f: Figures, thisYear: number): Answer {
  const what = q.what === "pop" ? "population" : q.per === "person" ? "GDP per person" : "GDP";
  if (q.ask === "part") return none(`Atlas has no population or GDP figures for ${q.name} on its own.`, "It has them for the United Kingdom as a whole, and for Scotland.");
  if (q.year !== undefined && q.year > thisYear) return none(`Atlas has no ${what} figures for ${q.year}.`, "It holds what has been recorded, not forecasts.");
  const year = q.year ?? thisYear;
  return q.ask === "value" ? valueAnswer(q, q.countries, f, year, what) : rankAnswer(q, f, year, what);
}

function valueAnswer(q: FiguresQuery, countries: Country[], f: Figures, year: number, what: string): Answer {
  // Two countries' dollars must match, so a comparison uses one measure; a country alone gets the best it has.
  const shared = q.what === "pop" ? "pop" : gdpToRank(q.per, year);
  const got = countries.map((c) => {
    if (q.what === "pop" || countries.length > 1) return { c, id: shared, p: figureAt(c, shared, year) };
    const g = gdpAt(c, q.per, year);
    return { c, id: g?.id ?? shared, p: g?.point ?? null };
  });
  const has = got.filter((g): g is { c: Country; id: Measure; p: Point } => !!g.p).sort((a, b) => b.p.value - a.p.value);
  const lacking = got.filter((g) => !g.p).map((g) => called(g.c));
  const asked = q.year === undefined ? "" : ` for ${when(year)}`;
  if (!has.length) return none(`Atlas has no ${what} figure${asked} for ${and(lacking)}.`, "It gives the nearest earlier figure when that is within ten years, and there is none.");
  const id = has[0].id;
  const unit = isMoney(id) ? `, in ${measureOf(id).unit}` : "";
  const lines: string[] = [];
  const say = ({ c, p }: { c: Country; p: Point }): string => (q.what === "pop" ? `${called(c)} had ${inWords(p.value, false)} people in ${when(p.year)}` : `${called(c)}'s ${thing(id)} was ${inWords(p.value, true)} in ${when(p.year)}`);
  if (q.year !== undefined && has.some((h) => h.p.year !== year)) lines.push(`There is no figure for ${when(year)} itself, so this is the nearest before it.`);
  lines.push(...sourceLines(f, has.map((h) => h.p)));
  const unknown: string[] = [];
  if (lacking.length) unknown.push(`${first(and(lacking))} ${lacking.length === 1 ? "has" : "have"} no ${what} figure${asked}${isMoney(id) ? " in these dollars" : ""}.`);
  if (has.some((h) => !h.c.former && bordersMoved(h.p.year))) {
    unknown.push(borders(id));
    for (const x of new Set(has.flatMap((h) => stoodOver(f, h.c, h.p.year)))) {
      const p = figureAt(x, id, year);
      if (p && !countries.includes(x)) lines.push(`${first(called(x))} as a whole: ${inWords(p.value, isMoney(id))} in ${when(p.year)}.`);
    }
  }
  const notes = has.flatMap((h) => (id === "pop" && h.c.note ? [h.c.note] : []));
  unknown.push(...notes);
  return {
    headline: `${first(and(has.map(say)))}${unit}.`,
    lines,
    unknown,
    places: [],
    ...(has.length > 1 ? { table: { head: [`${first(what)}${unit}`, what], rows: has.map((h): [string, string] => [shortName(h.c), inWords(h.p.value, isMoney(id))]), values: has.map((h) => h.p.value) } } : {}),
  };
}

function rankAnswer(q: FiguresQuery & { ask: "rank" }, f: Figures, year: number, what: string): Answer {
  const id: Measure = q.what === "pop" ? "pop" : gdpToRank(q.per, year);
  const all = ranking(f, id, year);
  const rows = (q.fewest ? [...all.rows].reverse() : all.rows).slice(0, q.top);
  if (!rows.length) return none(`Atlas has no ${what} figures for ${when(year)}.`);
  const unit = isMoney(id) ? `, in ${measureOf(id).unit}` : "";
  const lead = rows[0];
  const next = rows.slice(1, 3).map((r) => called(r.country));
  const latest = q.year === undefined;
  const newest = Math.max(...rows.map((r) => r.point.year));
  const unknown: string[] = [];
  if (q.region) unknown.push(`I can't limit this to ${q.region} yet, so it covers the whole world.`);
  if (all.missing.length)
    unknown.push(
      all.missing.length === 1
        ? `${first(called(all.missing[0]))} has no ${latest ? "recent figure" : "figure for then"}, so it isn't ranked.`
        : `${all.missing.length} countries have no ${latest ? "recent figure" : "figure for then"}, so they aren't ranked. The most populous: ${and(all.missing.slice(0, 4).map(called))}.`
    );
  const gone = all.apart.filter((a) => a.country.former);
  if (gone.length) unknown.push(`Only today's countries are ranked. ${first(and(gone.map(({ country, point }) => called(country) + (point ? ` (${inWords(point.value, isMoney(id))})` : ""))))} stood then and ${gone.length === 1 ? "is" : "are"} left out, as ${gone.length === 1 ? "its" : "their"} land belongs to today's countries.`);
  if (bordersMoved(year)) unknown.push(id === "pop" ? borders(id).replace("This is", "These are") : borders(id));
  return {
    headline: `${first(called(lead.country))} had the ${q.fewest ? "smallest" : what === "GDP per person" ? "highest" : "largest"} ${what} in ${when(latest ? lead.point.year : year)}, ${inWords(lead.point.value, isMoney(id))}${next.length ? `, then ${and(next)}` : ""}.`,
    lines: [...(unit ? [`Measured${unit.replace(",", "")}.`] : []), ...sourceLines(f, rows.map((r) => r.point))],
    unknown,
    places: [],
    table: {
      head: [`${q.fewest ? "Smallest" : "Largest"} ${rows.length} of ${all.rows.length} countries with a figure`, what],
      rows: rows.map((r): [string, string] => [`${r.rank}. ${shortName(r.country)}${r.point.year !== (latest ? newest : year) ? ` (${when(r.point.year)})` : ""}`, inWords(r.point.value, isMoney(id))]),
      values: rows.map((r) => r.point.value),
    },
  };
}
