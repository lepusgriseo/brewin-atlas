import { cardDetails } from "../src/pinState";
import assert from "node:assert/strict";
import test from "node:test";

import { barHeight, columnsOf } from "../src/timeBars";
import { buildTimeIndex, cleanTime, coverageLine, coverageOf, nextStop, parseYear, periodLabel, pinsAt, spanStart, TIME_FIELD_DEFAULTS } from "../src/timeline";
import { byMonth, eventsIn, TimedEvent } from "../src/timelineEvents";
import { Pin } from "../src/types";

test("a column per stop counts places and events, and ignores years that are no stop", () => {
  const cols = columnsOf([1990, 2000, 2010], [1990, 1990, 2010, -32768], [2000], 120);
  assert.deepEqual(cols.map((c) => [c.lo, c.hi, c.places, c.events]), [[0, 0, 2, 0], [1, 1, 0, 1], [2, 2, 1, 0]]);
});

test("too many stops are merged into wider columns that keep every count", () => {
  const stops = Array.from({ length: 205 }, (_, i) => 1800 + i);
  const cols = columnsOf(stops, stops, stops, 40);
  assert.equal(cols.length, 35);
  assert.deepEqual([cols[0].lo, cols[0].hi, cols[34].hi], [0, 5, 204]);
  assert.equal(cols.reduce((n, c) => n + c.places, 0), 205);
});

test("bars scale by square root, and one place still shows", () => {
  assert.equal(barHeight(25, 100, 10), 5);
  assert.equal(barHeight(1, 100000, 10), 1.5);
  assert.equal(barHeight(0, 100, 10), 0);
});

test("a span ends at the chosen year, across a century and across BC into AD", () => {
  assert.equal(spanStart({ year: 2003, span: 10 }), 1994);
  assert.equal(spanStart({ year: 3, span: 5 }), -2);
  assert.equal(spanStart({ year: -10, span: 5 }), -14);
  assert.equal(periodLabel({ year: 3, span: 5 }), "2 BC–3");
  assert.equal(periodLabel({ year: 2012 }), "2012");
});

test("typed years are read, and nonsense is not", () => {
  assert.deepEqual(["1999", " 2500 BC ", "2500bce", "AD 70", "70 CE", "-300"].map(parseYear), [1999, -2500, -2500, 70, 70, -300]);
  assert.deepEqual(["", "0", "soon", "19 99", "9999", "99999 BC"].map(parseYear), [null, null, null, null, null, null]);
});

test("playing moves past the years already shown, then stops on the last", () => {
  const stops = [1990, 1991, 1995, 1996, 2020];
  assert.equal(nextStop(stops, 1990, undefined), 1);
  assert.equal(nextStop(stops, 1990, 5), 2);
  assert.equal(nextStop(stops, 1996, 10), 4);
  assert.equal(nextStop(stops, 2020, 5), null);
});

test("opened then takes in the whole span", () => {
  const pin = (path: string, year: number): Pin => ({ path, title: path, category: "mine", coord: { lat: 0, lon: 0 }, tags: [], links: [], frontmatter: { Opened: year } }) as unknown as Pin;
  const index = buildTimeIndex([pin("a", 2007), pin("b", 2008), pin("c", 2012), pin("d", 2013)], TIME_FIELD_DEFAULTS, 2026);
  const t = { year: 2012, mode: "opened", undated: false } as const;
  assert.deepEqual(pinsAt(index, t).map((p) => p.title), ["c"]);
  assert.deepEqual(pinsAt(index, { ...t, span: 5 }).map((p) => p.title), ["b", "c"]);
});

test("events over a span are grouped by month and year", () => {
  const e = (date: string): TimedEvent => ({ path: date, title: date, kind: "policy", date, year: Number(date.slice(0, 4)), summary: date, confidence: "", sources: [], spot: null });
  const list = eventsIn([e("2011-03-01"), e("2012"), e("2012-03-05"), e("2005")], 2012, 2008);
  assert.deepEqual(byMonth(list).map((g) => g.label), ["March 2012", "2012, month not given", "March 2011"]);
});

test("only spans the chip offers are kept from a saved view", () => {
  assert.equal(cleanTime({ year: 2012, span: 5 })?.span, 5);
  assert.equal(cleanTime({ year: 2012, span: 3 })?.span, undefined);
});

test("coverage counts the dated among the chosen, by kind, and never rounds to all or none", () => {
  const pin = (path: string, category: string, fm: Record<string, unknown>): Pin => ({ path, title: path, category, coord: { lat: 0, lon: 0 }, tags: [], links: [], frontmatter: fm }) as unknown as Pin;
  const pins = [pin("a", "mine", { Opened: 1900 }), pin("b", "mine", {}), pin("c", "port", {}), pin("d", "port", { Closed: 1990 })];
  const of = coverageOf(buildTimeIndex(pins, TIME_FIELD_DEFAULTS, 2026), pins.slice(0, 3));
  assert.deepEqual([of.dated, of.total], [1, 3]);
  assert.deepEqual(of.kinds, [{ kind: "mine", dated: 1, total: 2 }, { kind: "port", dated: 0, total: 1 }]);
  assert.equal(coverageLine(1, 1000), "1 of 1,000 have a date (under 1%)");
  assert.equal(coverageLine(999, 1000), "999 of 1,000 have a date (over 99%)");
});

const place = (path: string, fm: Record<string, unknown>, state = "built"): Pin => ({ path, title: path, category: "mine", coord: { lat: 0, lon: 0 }, tags: [], links: [], state, frontmatter: fm }) as unknown as Pin;
const titles = (pins: Pin[], year: number, more = {}): string[] => pinsAt(buildTimeIndex(pins, TIME_FIELD_DEFAULTS, 2026), { year, mode: "standing", undated: false, ...more }).map((p) => p.title);

test("a planned place shows from this year on and never in the past, dated or not", () => {
  const pins = [place("undated", { Status: "Proposed" }, "planned"), place("late", { Status: "Proposed", Opened: 2020 }, "planned")];
  assert.deepEqual(titles(pins, 2021), []);
  assert.deepEqual(titles(pins, 2026), ["undated", "late"]);
  assert.deepEqual(titles(pins, 2021, { mode: "opened" }), []);
  assert.equal(buildTimeIndex(pins, TIME_FIELD_DEFAULTS, 2026).undatedCount, 0);
});

test("known by a year stands from then, is marked, and is unknown before", () => {
  const pins = [place("mast", { "Known by": 2012 })];
  assert.deepEqual(titles(pins, 2011), []);
  assert.deepEqual(titles(pins, 2011, { undated: true }), ["mast"]);
  assert.equal(pinsAt(buildTimeIndex(pins, TIME_FIELD_DEFAULTS, 2026), { year: 2015, mode: "standing", undated: false })[0].knownBy, true);
  assert.deepEqual(titles(pins, 2012, { mode: "opened" }), []);
});

test("closed with no year is counted, planned is left out of the figures", () => {
  const pins = [place("shut", { Status: "Retired" }, "gone"), place("dated", { Status: "Closed", Closed: 1990 }, "gone"), place("idle", { Status: "Mothballed" }, "gone"), place("new", { Status: "Proposed" }, "planned")];
  const of = coverageOf(buildTimeIndex(pins, TIME_FIELD_DEFAULTS, 2026), pins);
  assert.deepEqual([of.total, of.dated, of.closedUnknown], [3, 1, 1]);
});

test("the card says where a worked-out year came from", () => {
  assert.deepEqual(cardDetails({ "Known by": 2017, "Date from": "its cable" }).slice(-2), [["There by", "2017"], ["Year from", "its cable"]]);
});
