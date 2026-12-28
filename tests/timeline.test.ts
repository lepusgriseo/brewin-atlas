import assert from "node:assert/strict";
import test from "node:test";

import { TIME_FIELD_DEFAULTS, buildTimeIndex, cleanTime, coverageOf, factsAt, heldIn, pinsAt, routesAt, stopOf, yearIn, yearLabel } from "../src/timeline";
import { applyFilters } from "../src/filter";
import { CATEGORY_FIELD, emptyFilterState } from "../src/facets";
import { Pin } from "../src/types";

const pin = (path: string, frontmatter: Record<string, unknown>, category = "port"): Pin => ({
  path, title: path, coord: { lat: 0, lon: 0 }, category, tags: [], fields: new Map(), frontmatter,
});
const pins = [
  pin("old", { Opened: 1950, Closed: "2000" }),
  pin("new", { opened: "2010" }, "mine"),
  pin("undated", {}),
  pin("dropped", { Opened: 2015, Status: "Cancelled" }),
  pin("future", { Opened: 2032, Status: "Proposed" }),
  pin("ended", { Closed: 1990 }),
];
const index = buildTimeIndex(pins, TIME_FIELD_DEFAULTS, 2026);
const at = (year: number, over = {}) => pinsAt(index, { year, mode: "standing", undated: false, ...over }).map((p) => p.path);

test("a year is read out of whatever form the note gives it", () => {
  assert.equal(yearIn(1998), 1998);
  assert.equal(yearIn("1980s"), 1980);
  assert.equal(yearIn("[[1926]]"), 1926);
  assert.equal(yearIn("2021-11-12"), 2021);
  assert.equal(yearIn("c. 2500 BC"), -2500);
  assert.equal(yearIn(["1970", "1980"]), 1970);
  for (const v of ["soon", "", null, undefined, 12, 99999, "12345", {}]) assert.equal(yearIn(v), null);
});

test("a place stands from its opening to its closing, both years included", () => {
  assert.deepEqual(at(1949), ["ended"]);
  assert.deepEqual(at(1950), ["old", "ended"]);
  assert.deepEqual(at(2000), ["old"]);
  assert.deepEqual(at(2001), []);
  assert.deepEqual(at(2026), ["new"]);
  assert.deepEqual(at(2032), ["new", "future"]);
});

test("something cancelled before it was built never opens", () => {
  assert.ok(!at(2020).includes("dropped"));
});

test("undated places are kept only when asked for", () => {
  assert.deepEqual(at(2010, { undated: true }), ["new", "undated", "dropped"]);
});

test("opened in a year means that year alone", () => {
  assert.deepEqual(at(2010, { mode: "opened" }), ["new"]);
  assert.deepEqual(at(2011, { mode: "opened" }), []);
});

test("the slider stops at the years something happened, and this year", () => {
  assert.deepEqual(index.stops, [1950, 1990, 2000, 2010, 2026, 2032]);
  assert.equal(stopOf(index.stops, 2005), 2);
  assert.equal(stopOf(index.stops, 1800), 0);
  assert.equal(index.dated, 4);
  assert.equal(yearLabel(-2500), "2500 BC");
});

test("the year narrows the map along with the other filters", () => {
  const state = { ...emptyFilterState(2), selections: new Map([[CATEGORY_FIELD, new Set(["port"])]]), time: { year: 1995, mode: "standing" as const, undated: false } };
  const graph = { nodes: new Map(), adjacency: new Map(), degree: new Map() };
  const run = (timeIndex?: typeof index) => applyFilters({ pins, graph, state, activePath: null, hubCutoff: 60, timeIndex }).visible.map((p) => p.path);
  assert.deepEqual(run(index), ["old"]);
  assert.equal(run().length, 5);
});

test("a saved year survives the settings file", () => {
  assert.deepEqual(cleanTime({ year: 1990, mode: "opened", undated: true }), { year: 1990, mode: "opened", undated: true });
  assert.equal(cleanTime({ year: "x" }), undefined);
  assert.equal(cleanTime(null), undefined);
});

test("a place that has since closed looks working before its closing year", () => {
  const closed = [{ ...pin("shut", { Opened: 1950, Closed: 2000 }), state: "gone" as const }];
  const i = buildTimeIndex(closed, TIME_FIELD_DEFAULTS, 2026);
  assert.equal(pinsAt(i, { year: 1990, mode: "standing", undated: false })[0].state, "built");
  assert.equal(pinsAt(i, { year: 2000, mode: "standing", undated: false })[0].state, "gone");
});

test("history changes status and values by year, and dates a place with no opening field", () => {
  const fm = {
    Status: "Operating", MW: 1800,
    history: [
      { field: "Status", value: "Under construction", from: "2010", to: "2014" },
      { field: "Status", from: "2014", to: null },
      { field: "MW", value: 1200, from: "2014", to: "2021-11" },
      { field: "MW", from: "2021-11", to: null },
    ],
  };
  const i = buildTimeIndex([pin("p", fm)], TIME_FIELD_DEFAULTS, 2026);
  const in_ = (year: number) => pinsAt(i, { year, mode: "standing", undated: false })[0];
  assert.equal(in_(2009), undefined);
  assert.equal(in_(2012).state, "planned");
  assert.equal(in_(2015).frontmatter?.MW, 1200);
  assert.equal(in_(2021).frontmatter?.MW, 1800);
  assert.equal(factsAt(fm, 2030).Status, "Operating");
});

test("routes appear by their notes' dates, and dropped ones never do", () => {
  const route = (id: string, status = "Active") => ({ id, name: id, note: `${id}.md`, status, colour: "#000", parts: [], offshore: [], type: null });
  const notes: Record<string, Record<string, unknown>> = { "a.md": { Year: 2001 }, "b.md": { Opened: 1990, Closed: 2005 }, "c.md": {} };
  const at_ = (year: number, undated = false) =>
    routesAt([route("a"), route("b", "Retired"), route("c"), route("d", "Cancelled")], { year, mode: "standing", undated }, TIME_FIELD_DEFAULTS, (p) => notes[p]).map((r) => [r.id, r.status]);
  assert.deepEqual(at_(1995), [["b", null]]);
  assert.deepEqual(at_(2010), [["a", "Active"]]);
  assert.deepEqual(at_(2010, true), [["a", "Active"], ["c", "Active"]]);
  assert.equal(heldIn({ from: "2022-11" }, 2021), false);
  assert.equal(heldIn({ to: "2022" }, 2021), true);
});

test("a country stays on the map in every year, and is not counted as undated", () => {
  const i = buildTimeIndex([pin("France", {}, "country"), pin("port", {})], TIME_FIELD_DEFAULTS, 2026);
  assert.deepEqual(pinsAt(i, { year: 1900, mode: "standing", undated: false }).map((p) => p.path), ["France"]);
  assert.deepEqual(pinsAt(i, { year: 1900, mode: "opened", undated: false }), []);
  assert.equal(i.undatedCount, 1);
  assert.equal(coverageOf(i, i.pins).total, 1);
});
