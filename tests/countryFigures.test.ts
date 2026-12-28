import assert from "node:assert/strict";
import { test } from "node:test";

import { breaks, defaultMoney, findCountry, growth, inSpan, inWords, latestPopulation, moneyId, nearest, onAxis, parse, stretches, ticks, valueAt, yearTicks } from "../src/countryFigures";

const pop = JSON.stringify({
  sources: { old: { name: "Old guesses", licence: "CC BY 4.0", url: "https://example.org", estimate: true }, new: { name: "Counts" }, maddison: { name: "Long run", estimate: true } },
  notes: { AAA: "Without the islands." },
  countries: {
    AAA: { note: "Avaland", series: { pop: [[1900, 100, "old"], [1901, 110, "old"], [1950, 90, "new", "break"], [1951, 99, "new"], [1953, 120, "new"]], pop_wb: [[1954, 130, "new"]] } },
    BBB: { note: "Bevaland", series: { pop: [[1950, 0, "new"], ["1951", 5, "new"], [1952, 7, "new"]] } },
  },
});
const gdp = JSON.stringify({
  sources: {},
  papers: { AAA: [["1800-1900", "A paper"], ["", ""]] },
  countries: { AAA: { note: "Avaland", series: { gdp_long: [[1820, 5, "maddison"], [1850, 6, "maddison"], [1851, 7, "maddison"]], gdp_constant: [[1960, 9, "new"]] } } },
});
const f = parse([{ text: pop }, { text: gdp }, { text: "not json" }, { text: JSON.stringify({ countries: { OLD: { note: "Oldland", series: {} } } }), former: true }]);
const a = findCountry(f, "avaland")!;

test("files for one country are put together and bad rows are left out", () => {
  assert.equal(f.countries.length, 3);
  assert.deepEqual([...a.series.keys()], ["pop", "pop_wb", "gdp_long", "gdp_constant"]);
  assert.deepEqual(a.papers, [["1800-1900", "A paper"]]);
  assert.equal(a.note, "Without the islands.");
  assert.deepEqual(findCountry(f, "BBB")!.series.get("pop")!.map((p) => p.year), [1952]);
  assert.equal(findCountry(f, "Oldland")!.former, true);
  assert.equal(findCountry(f, "Ava"), null);
});

test("a year gives its own figure or the nearest before it, with the real year", () => {
  const s = a.series.get("pop")!;
  assert.equal(valueAt(s, 1950)!.value, 90);
  assert.equal(valueAt(s, 1952)!.year, 1951);
  assert.equal(valueAt(s, 1911)!.year, 1901);
  assert.equal(valueAt(s, 1912), null);
  assert.equal(valueAt(s, 1899), null);
});

test("growth needs both years and no break between them", () => {
  const s = a.series.get("pop")!;
  assert.ok(Math.abs(growth(s, 1950, 1951)! - 10) < 1e-9);
  assert.equal(growth(s, 1901, 1951), null);
  assert.equal(growth(s, 1950, 1952), null);
  assert.deepEqual(breaks(s).map((p) => p.year), [1950]);
});

test("the line is cut at gaps, breaks and where estimates end", () => {
  const cut = stretches(a.series.get("pop")!, f.sources);
  assert.deepEqual(cut.map((c) => [c.dashed, c.points.map((p) => p.year)]), [[true, [1900, 1901]], [false, [1950, 1951]], [false, [1953]]]);
  const long = stretches(a.series.get("gdp_long")!, f.sources);
  assert.deepEqual(long.map((c) => c.points.map((p) => p.year)), [[1820], [1850, 1851]]);
  const joined = parse([{ text: JSON.stringify({ sources: { g: { estimate: true }, u: {} }, countries: { X: { note: "X", series: { pop: [[1948, 1, "g"], [1949, 1, "g"], [1950, 1, "u"], [1951, 1, "u"]] } } } }) }]);
  assert.deepEqual(stretches(joined.countries[0].series.get("pop")!, joined.sources).map((c) => [c.dashed, c.points.map((p) => p.year)]), [[true, [1948, 1949, 1950]], [false, [1950, 1951]]]);
});

test("the measure follows the years on show and what the country has", () => {
  assert.equal(moneyId("long", "person"), "gdp_long_pc");
  assert.equal(moneyId("current", "person"), "gdp_pc_current");
  assert.equal(moneyId("constant", "total"), "gdp_constant");
  assert.equal(defaultMoney(a, "1800", "total"), "long");
  assert.equal(defaultMoney(a, "1950", "total"), "constant");
  assert.equal(defaultMoney(a, "1950", "person"), null);
  assert.equal(latestPopulation(a)!.year, 1954);
  assert.deepEqual(inSpan(a.series.get("pop")!, "1950").map((p) => [p.year, p.isBreak]), [[1950, false], [1951, false], [1953, false]]);
  assert.equal(a.series.get("pop")![2].isBreak, true);
});

test("figures read as words and axes as short ones", () => {
  assert.equal(inWords(68_997_455, false), "69.0 million");
  assert.equal(inWords(3_379_842_729_587, true), "$3.38 trillion");
  assert.equal(inWords(48_985.7, true), "$48,986");
  assert.equal(inWords(999_960_000, false), "1.00 billion");
  assert.equal(inWords(501, false), "501");
  assert.equal(onAxis(2.5e12, true), "$2.5tn");
  assert.equal(onAxis(40_000, true), "$40k");
  assert.equal(onAxis(0, false), "0");
});

test("ticks are round and cover the range", () => {
  assert.deepEqual(ticks(69), [0, 20, 40, 60, 80]);
  assert.deepEqual(ticks(100), [0, 25, 50, 75, 100]);
  assert.deepEqual(ticks(0), [0]);
  assert.deepEqual(yearTicks(1800, 2025, 5), [1800, 1850, 1900, 1950, 2000]);
  assert.deepEqual(yearTicks(1960, 2025, 4), [1960, 1980, 2000, 2020]);
  assert.equal(nearest(a.series.get("pop")!, 1930), 2);
});
