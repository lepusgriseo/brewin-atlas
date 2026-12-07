import assert from "node:assert/strict";
import test from "node:test";

import { buildHubs, connectionsToDraw, hubsOf, hubsOfPin, spokeCount } from "../src/hubs";
import { LinkValue, Pin } from "../src/types";

function pin(title: string, lat: number, lon: number, fields: Record<string, string[]>): Pin {
  const map = new Map<string, LinkValue[]>();
  for (const [field, values] of Object.entries(fields)) {
    map.set(field, values.map((v): LinkValue => ({ key: v.toLowerCase(), label: v, path: null })));
  }
  return {
    path: `51_Atlas/${title}.md`,
    title,
    coord: { lat, lon },
    category: "oilfield",
    tags: ["OilField"],
    fields: map,
  };
}

const OPTS = { fields: ["Operators", "Partners"], maxGroup: 25 };

const PINS = [
  pin("Tengiz Field", 46.91, 53.23, { Partners: ["ExxonMobil", "Chevron Corporation"] }),
  pin("Prudhoe Bay", 70.18, -148.44, { Partners: ["ExxonMobil"] }),
  pin("Agbami Field", 4.5, 4.2, { Operators: ["Chevron Corporation"] }),
  pin("Lonely Field", 0, 0, { Operators: ["Nobody Ltd"] }),
];

test("a shared value becomes one hub with a spoke to each member", () => {
  const hubs = buildHubs(PINS, OPTS);
  const exxon = hubs.find((h) => h.label === "ExxonMobil");
  assert.ok(exxon);
  assert.equal(exxon.members.length, 2);
  assert.deepEqual(exxon.members.map((m) => m.title).sort(), ["Prudhoe Bay", "Tengiz Field"]);
});

test("a hub sits at its members' centroid", () => {
  const hubs = buildHubs(PINS, OPTS);
  const exxon = hubs.find((h) => h.label === "ExxonMobil");
  assert.ok(exxon);
  assert.ok(Math.abs(exxon.coord.lat - (46.91 + 70.18) / 2) < 1e-9);
  assert.ok(Math.abs(exxon.coord.lon - (53.23 + -148.44) / 2) < 1e-9);
});

test("a value used by only one pin draws nothing", () => {
  const hubs = buildHubs(PINS, OPTS);
  assert.ok(!hubs.some((h) => h.label === "Nobody Ltd"));
});

test("the same company under two fields makes two hubs, not one", () => {
  // Chevron operates Agbami and partners on Tengiz. Those are different claims, and merging
  // them would assert a relationship the notes never made.
  const hubs = buildHubs(PINS, OPTS);
  const chevron = hubs.filter((h) => h.label === "Chevron Corporation");
  assert.equal(chevron.length, 0, "one pin per field, so neither reaches two members");

  const more = buildHubs([...PINS, pin("Extra", 10, 10, { Operators: ["Chevron Corporation"] })], OPTS);
  const operators = more.filter((h) => h.label === "Chevron Corporation");
  assert.equal(operators.length, 1);
  assert.equal(operators[0].field, "Operators");
});

test("a group larger than the cap is a category and is not drawn", () => {
  const many = Array.from({ length: 30 }, (_, i) =>
    pin(`Field ${i}`, i, i, { Operators: ["BigCo"] })
  );
  assert.equal(buildHubs(many, OPTS).length, 0);
  assert.equal(buildHubs(many, { ...OPTS, maxGroup: 30 }).length, 1);
});

test("only the configured fields draw hubs", () => {
  // Country is excluded by default: 149 notes carry it, and it says what the pin's position
  // already shows.
  const pins = [
    pin("A", 0, 0, { Country: ["Argentina"] }),
    pin("B", 1, 1, { Country: ["Argentina"] }),
  ];
  assert.equal(buildHubs(pins, OPTS).length, 0);
  assert.equal(buildHubs(pins, { ...OPTS, fields: ["Country"] }).length, 1);
});

test("hubs come back largest first", () => {
  const pins = [
    pin("A", 0, 0, { Operators: ["Big"], Partners: ["Small"] }),
    pin("B", 1, 1, { Operators: ["Big"], Partners: ["Small"] }),
    pin("C", 2, 2, { Operators: ["Big"] }),
  ];
  const hubs = buildHubs(pins, OPTS);
  assert.deepEqual(hubs.map((h) => h.members.length), [3, 2]);
});

test("spoke count is what would actually be drawn", () => {
  const hubs = buildHubs(PINS, OPTS);
  assert.equal(spokeCount(hubs), hubs.reduce((n, h) => n + h.members.length, 0));
});

test("hubs redraw from whatever pins are passed, so filtering changes them", () => {
  // Filtering to just the Arctic leaves ExxonMobil with one member and no hub at all.
  const filtered = PINS.filter((p) => p.title === "Prudhoe Bay");
  assert.equal(buildHubs(filtered, OPTS).length, 0);
});

test("a pin's hubs are the groups it belongs to", () => {
  const hubs = buildHubs(PINS, OPTS);
  // Chevron partners Tengiz but operates Agbami: two different claims, so no shared hub.
  assert.deepEqual(hubsOf(hubs, "51_Atlas/Tengiz Field.md").map((h) => h.label), ["ExxonMobil"]);
  assert.deepEqual(hubsOf(hubs, "51_Atlas/Lonely Field.md"), [], "a value nobody else shares is not a hub");
});

test("an unfiltered map draws nothing until a pin is tapped", () => {
  const hubs = buildHubs(PINS, OPTS);
  const idle = connectionsToDraw(hubs, { showAll: false, filtered: false, selected: null });
  assert.deepEqual([idle.hubs.length, idle.lit], [0, null]);

  const tapped = connectionsToDraw(hubs, { showAll: false, filtered: false, selected: "51_Atlas/Prudhoe Bay.md" });
  assert.deepEqual(tapped.hubs.map((h) => h.label), ["ExxonMobil"]);
  assert.deepEqual([...tapped.lit!].sort(), ["51_Atlas/Prudhoe Bay.md", "51_Atlas/Tengiz Field.md"]);
});

test("a filtered map, or 'all connections', draws every hub among what is shown", () => {
  const hubs = buildHubs(PINS, OPTS);
  assert.equal(connectionsToDraw(hubs, { showAll: false, filtered: true, selected: null }).hubs.length, hubs.length);
  const all = connectionsToDraw(hubs, { showAll: true, filtered: false, selected: "51_Atlas/Prudhoe Bay.md" });
  assert.equal(all.hubs.length, hubs.length);
  assert.deepEqual(all.selected.map((h) => h.label), ["ExxonMobil"], "the tapped pin's own still stand out");
});

test("a pin with no shared values lights nothing up", () => {
  const hubs = buildHubs(PINS, OPTS);
  const r = connectionsToDraw(hubs, { showAll: false, filtered: false, selected: "51_Atlas/Lonely Field.md" });
  assert.deepEqual([r.hubs.length, r.lit], [0, null]);
});

test("one pin's hubs alone are the same as its share of everyone's", () => {
  const all = buildHubs(PINS, OPTS);
  for (const p of PINS) assert.deepEqual(hubsOfPin(PINS, p, OPTS), hubsOf(all, p.path));
});
