import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { figureAt, Figures, findCountry, gdpAt, parse, ranking } from "../src/countryFigures";
import { asksFigures, figuresAnswer, readFigures } from "../src/countryQuestion";

const pop = (v: number) => [[1900, v, "gap"], [1970, v * 2, "un"], [2023, v * 3, "un"]];
const f: Figures = parse([
  { text: JSON.stringify({
    sources: { gap: { name: "Gapminder", estimate: true }, un: { name: "United Nations" } },
    countries: Object.fromEntries((
      [["FRA", "France", 40e6], ["DEU", "Germany", 50e6], ["RUS", "Russia", 70e6], ["GBR", "United Kingdom (UK)", 38e6], ["USA", "United States (US)", 76e6], ["X-SCT", "Scotland", 4e6], ["NER", "Niger", 1e6], ["NGA", "Nigeria", 16e6], ["GIN", "Guinea", 2e6], ["PNG", "Papua New Guinea", 1.5e6], ["COD", "DR Congo", 9e6], ["COG", "Republic of the Congo", 0.8e6]] as [string, string, number][]
    ).map(([c, note, v]) => [c, { note, series: { pop: pop(v), ...(c === "FRA" ? { pop_wb: [[2023, 1, "wb"], [2025, 121e6, "wb"]] } : {}) } }])),
  }) },
  { text: JSON.stringify({ sources: { wb: { name: "World Bank" }, mad: { name: "Maddison", estimate: true } }, countries: {
    FRA: { note: "France", series: { gdp_long: [[1900, 186e9, "mad"], [1970, 900e9, "mad"]], gdp_current: [[1970, 148e9, "wb"]], gdp_pc_current: [[1970, 2870, "wb"]] } },
    DEU: { note: "Germany", series: { gdp_current: [[1970, 215e9, "wb"]], gdp_long: [[1900, 258e9, "mad"]] } },
    RUS: { note: "Russia", series: { gdp_long: [[1970, 1200e9, "mad"]] } },
  } }) },
  { former: true, text: JSON.stringify({ countries: { SUN: { note: "Soviet Union", series: { pop: [[1970, 242e6, "un"]] } } } }) },
]);
const read = (q: string): unknown => {
  const r = readFigures(q, f);
  if (!r) return null;
  if (r.ask !== "value") return r;
  return { ...r, countries: r.countries.map((c) => c.code) };
};
const say = (q: string) => figuresAnswer(readFigures(q, f)!, f, 2026);

test("a country's figure is asked for in many ways", () => {
  const want = { what: "pop", per: "total", year: 1900, ask: "value", countries: ["FRA"] };
  for (const q of ["population of France in 1900", "What was the population of France in 1900?", "France population 1900", "France's population in 1900", "how many people lived in France in 1900?"]) assert.deepEqual(read(q), want, q);
  assert.deepEqual(read("GDP of the UK"), { what: "gdp", per: "total", ask: "value", countries: ["GBR"] });
  assert.deepEqual(read("gdp per capita of the United States in 1970"), { what: "gdp", per: "person", year: 1970, ask: "value", countries: ["USA"] });
  assert.deepEqual(read("population of Germany and France in 1970"), { what: "pop", per: "total", year: 1970, ask: "value", countries: ["DEU", "FRA"] });
  const one = (q: string): string => (read(q) as { countries: string[] }).countries.join();
  assert.deepEqual(["Nigeria", "Niger", "Papua New Guinea", "the Democratic Republic of the Congo", "Republic of the Congo", "the USSR"].map((c) => one(`population of ${c}`)), ["NGA", "NER", "PNG", "COD", "COG", "SUN"]);
});

test("rankings are read, and what does not fit is left alone", () => {
  assert.deepEqual(read("largest economies in 1970"), { what: "gdp", per: "total", year: 1970, ask: "rank", fewest: false, top: 10 });
  assert.deepEqual(read("What are the top 5 countries by population?"), { what: "pop", per: "total", ask: "rank", fewest: false, top: 5 });
  assert.deepEqual(read("poorest countries in 1950"), { what: "gdp", per: "person", year: 1950, ask: "rank", fewest: true, top: 10 });
  assert.deepEqual(read("which country had the most people in 1900"), { what: "pop", per: "total", year: 1900, ask: "rank", fewest: false, top: 10 });
  assert.deepEqual(read("largest economies in Africa"), { what: "gdp", per: "total", ask: "rank", fewest: false, top: 10, region: "Africa" });
  assert.equal((read("largest economies in South America") as { region: string }).region, "South America", "not the United States");
  for (const q of ["largest cities by population in France", "why did the population of France fall", "population of Zorland", "population decline in Germany", "how many copper mines in Chile", "richest gold mines", "largest countries", "was France the largest economy", "population"]) assert.equal(read(q), null, q);
  assert.equal(asksFigures("how many copper mines in Chile"), false, "the files are not read for it");
});

test("answers carry the year, the source and what they leave out", () => {
  const a = say("population of France in 1900");
  assert.equal(a.headline, "France had 40.0 million people in 1900.");
  assert.ok(a.lines.includes("Source: Gapminder.") && a.lines.some((l) => l.includes("estimate")) && a.unknown.some((u) => u.includes("today's borders")));
  assert.match(say("population of France in 1905").lines[0], /no figure for 1905 itself/);
  assert.match(say("population of France in 1950").headline, /^Atlas has no population figure for 1950/, "fifty years is too old to stand in");
  assert.equal(say("GDP of France in 1900").headline, "France's GDP was $186 billion in 1900, in 2011 international dollars.");
  assert.equal(say("GDP of France in 1970").headline, "France's GDP was $148 billion in 1970, in US dollars of the day.");
  assert.ok(say("population of Russia in 1970").lines.some((l) => l.startsWith("The Soviet Union as a whole: 242 million")));
  assert.match(say("population of England in 1900").headline, /no population or GDP figures for England/, "never answered with the United Kingdom");
  assert.match(say("population of France in 2050").unknown[0], /not forecasts/);
  assert.equal(say("population of France").headline, "France had 121 million people in 2025.");
  assert.match(say("GDP of France and Russia in 1970").unknown[0], /Russia has no GDP figure for 1970 in these dollars/);
  const r = say("largest economies in 1970");
  assert.match(r.headline, /^Germany had the largest GDP in 1970, \$215 billion, then France\./);
  assert.ok(r.unknown.some((u) => /countries have no figure.*Russia/.test(u)));
});

test("a ranking leaves out parts and states since gone, and never ranks a gap", () => {
  const r = ranking(f, "pop", 1970);
  assert.deepEqual(r.rows.slice(0, 3).map((x) => [x.rank, x.country.code]), [[1, "USA"], [2, "RUS"], [3, "DEU"]]);
  assert.deepEqual(r.apart.map((a) => a.country.code).sort(), ["SUN", "X-SCT"]);
  assert.equal(ranking(f, "pop", 2023).apart.some((a) => a.country.code === "SUN"), false);
  assert.equal(ranking(f, "gdp_current", 1970).missing[0].code, "USA", "the most populous gap first");
  const fr = findCountry(f, "France")!;
  assert.equal(figureAt(fr, "pop", 2023)?.source, "un", "the newer source only after the line ends");
  assert.equal(gdpAt(fr, "total", 1900)?.id, "gdp_long");
});

test("the real figures, when the vault is here", { skip: !existsSync("../../../05_Resources/Geography/Countries/_data/gdp.json") }, () => {
  const D = "../../../05_Resources/Geography/Countries/_data/";
  const real = parse(["population", "gdp", "former"].map((n) => ({ text: readFileSync(`${D}${n}.json`, "utf8"), former: n === "former" })));
  for (const c of real.countries) for (const q of [`population of ${c.name}`, `What was the GDP of ${c.name} in 1970?`]) {
    const r = readFigures(q, real);
    assert.ok(r?.ask === "value" && r.countries.length === 1 && r.countries[0] === c, q);
    figuresAnswer(r, real, 2026);
  }
});
