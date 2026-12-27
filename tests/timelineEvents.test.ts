import assert from "node:assert/strict";
import test from "node:test";

import { byMonth, eventsIn, Found, groupOf, placedLine, spotsOf, timedEvent, TimedEvent } from "../src/timelineEvents";
import { cleanTime } from "../src/timeline";

const at = (lat: number) => ({ lat, lon: 0 });
const things: Record<string, Found> = {
  Mine: { title: "Mine", coord: at(1), isCountry: false, country: "Chile" },
  Firm: { title: "Firm", coord: null, isCountry: false, country: "Chile" },
  Buyer: { title: "Buyer", coord: null, isCountry: false, country: null },
  Chile: { title: "Chile", coord: at(2), isCountry: true, country: null },
};
const lookup = (n: string): Found | null => things[n] ?? null;
const event = (fm: Record<string, unknown>, name = "e"): TimedEvent => timedEvent(`Events/${name}.md`, { kind: "acquired", date: "2012-03-04", ...fm }, lookup)!;

test("a thing with its own location beats a country, and the target goes first", () => {
  assert.deepEqual(event({ Entities: ["[[Firm]]", "[[Mine]]"] }).spot, { lat: 1, lon: 0, label: "Mine", how: "place" });
  assert.deepEqual(event({ Entities: ["[[Mine]]"], target: "[[Firm]]", acquirer: "[[Buyer]]" }).spot?.label, "Mine");
  assert.deepEqual(event({ Entities: ["[[Firm]]"] }).spot, { lat: 2, lon: 0, label: "Chile", how: "country" });
  assert.equal(event({ Entities: ["[[Chile]]"] }).spot?.how, "country");
});

test("nothing to go on means no place, never a guess", () => {
  assert.equal(event({ Entities: ["[[Buyer]]", "[[Nobody]]"] }).spot, null);
});

test("dates of every precision, numbers and lists of sources are read", () => {
  assert.equal(event({ date: 2012 }).year, 2012);
  assert.equal(event({ date: "2012-03" }).date, "2012-03");
  assert.equal(event({ date: new Date("2012-03-04T00:00:00Z") }).date, "2012-03-04");
  assert.deepEqual(event({ source: ["https://a", "https://b"] }).sources, ["https://a", "https://b"]);
  assert.deepEqual(event({ source: "https://a" }).sources, ["https://a"]);
  assert.equal(timedEvent("Events/x.md", { date: "2012" }, lookup), null);
});

test("a year's events run newest first under their months, year-only ones last", () => {
  const list = [event({ date: "2012" }, "a"), event({ date: "2012-03" }, "b"), event({ date: "2012-11-02" }, "c"), event({ date: "2011-01-01" }, "d")];
  const year = eventsIn(list, 2012);
  assert.equal(year.length, 3);
  assert.deepEqual(byMonth(year).map((g) => [g.label, g.events.map((e) => e.title)]), [["November", ["c"]], ["March", ["b"]], ["Month not given", ["a"]]]);
});

test("events sharing a spot make one marker, and the unplaced are counted", () => {
  const list = [event({ Entities: ["[[Firm]]"] }, "a"), event({ kind: "policy", Entities: ["[[Chile]]"] }, "b"), event({ Entities: ["[[Buyer]]"] }, "c")];
  const [spot, ...more] = spotsOf(list);
  assert.deepEqual([more.length, spot.events.length, spot.group], [0, 2, "other"]);
  assert.equal(groupOf("divested"), "deals");
  assert.equal(groupOf("something new"), "other");
  assert.equal(placedLine(list), "2 on the map, 1 with no place recorded");
});

test("a view saved before events were on the slider shows them", () => {
  assert.equal(cleanTime({ year: 2012 })?.events, undefined);
  assert.equal(cleanTime({ year: 2012, events: false })?.events, false);
});
