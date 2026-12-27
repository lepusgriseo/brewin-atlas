import { strict as assert } from "node:assert";
import { test } from "node:test";

import type { Net } from "../src/chokepoints";
import { countriesIn, farCountries, farFromWords, readGroup } from "../src/regions";
import { groupLoss } from "../src/scenarioGroup";
import type { Pin } from "../src/types";

const COUNTRIES = ["United Kingdom (UK)", "United States (US)", "Canada", "Ireland", "France", "Brazil", "Japan", "Germany", "South Africa", "Portugal"];

test("a country is found by any of its spellings, in the order named", () => {
  const got = (q: string) => countriesIn(q, COUNTRIES).map((c) => c.label);
  assert.deepEqual(got("What if the UK lost its cables to the USA?"), ["United Kingdom (UK)", "United States (US)"]);
  assert.deepEqual(got("Britain and Ireland"), ["United Kingdom (UK)", "Ireland"]);
  assert.deepEqual(got("Nothing here"), []);
  assert.deepEqual(got("south africa"), ["South Africa"]);
});

test("a question about losing a group is read without a model", () => {
  const r = readGroup("what if the UK lost all its trans-atlantic submarine internet cables. What would the UK situation look like?", COUNTRIES);
  assert.equal(r.asked, true);
  assert.equal(r.home, "United Kingdom (UK)");
  assert.equal(r.network, "cables");
  assert.deepEqual(r.far, { kind: "ocean", ocean: "atlantic" });
  assert.deepEqual(r.missing, []);
  const east = readGroup("What if Japan lost its pipelines to Brazil?", COUNTRIES);
  assert.deepEqual([east.home, east.network, east.far], ["Japan", "pipelines", { kind: "country", country: "Brazil" }]);
  assert.equal(readGroup("What if Ireland lost its power cables to Europe?", COUNTRIES).network, "power");
  assert.deepEqual(readGroup("What if the cables were cut?", COUNTRIES).missing.length, 1);
  assert.equal(readGroup("Tell me about cables in the UK", COUNTRIES).asked, false);
});

test("across the Atlantic means the other side of it, whichever side you are on", () => {
  const e = farCountries({ kind: "ocean", ocean: "atlantic" }, "United Kingdom (UK)")!;
  assert.ok(e.includes("United States (US)") && e.includes("Brazil") && !e.includes("France"));
  const w = farCountries({ kind: "ocean", ocean: "atlantic" }, "Canada")!;
  assert.ok(w.includes("Ireland") && w.includes("South Africa") && !w.includes("United States (US)"));
  assert.equal(farCountries(null, "Canada"), null);
  assert.deepEqual(farFromWords("North America", COUNTRIES), { kind: "region", region: "north america" });
  assert.deepEqual(farFromWords("anywhere", COUNTRIES), null);
  assert.equal(farFromWords("the moon", COUNTRIES), undefined);
});

// Cables A (UK–US), B (UK–Canada–US), C (UK–Ireland), D (Ireland–US), E (France–Portugal).
const pin = (path: string, country: string): Pin => ({ path, title: path, coord: [0, 0], category: "c", tags: [], fields: new Map([["Country", [{ label: country, key: country }]]]) }) as unknown as Pin;
const net = (): Net => {
  const places = new Map<string, { pin: Pin; routes: string[] }>();
  const routes = new Map<string, { label: string; places: string[] }>();
  const on = (place: string, country: string, ...ids: string[]): void => {
    places.set(place, { pin: pin(place, country), routes: ids });
  };
  on("Bude", "United Kingdom (UK)", "A", "B");
  on("Skewjack", "United Kingdom (UK)", "C");
  on("Dublin", "Ireland", "C", "D");
  on("Virginia", "United States (US)", "A", "D");
  on("Halifax", "Canada", "B");
  on("NJ", "United States (US)", "B");
  on("Paris", "France", "E");
  on("Lisbon", "Portugal", "E");
  for (const [id, ps] of Object.entries({ A: ["Bude", "Virginia"], B: ["Bude", "Halifax", "NJ"], C: ["Skewjack", "Dublin"], D: ["Dublin", "Virginia"], E: ["Paris", "Lisbon"] })) routes.set(id, { label: `Cable ${id}`, places: ps });
  return { places, routes };
};
const countryOf = (n: Net) => (p: string): string | null => n.places.get(p)?.pin.fields.get("Country")?.[0]?.label ?? null;
const plain = (s: string): string => s.replace(/\s*\([^)]*\)$/, "");
const same = (a: string, b: string): boolean => plain(a) === plain(b);

test("the routes from a country to a far side are lost, and what is left is worked out", () => {
  const n = net();
  const s = groupLoss({ home: "United Kingdom (UK)", networkLabel: "submarine cables", far: farCountries({ kind: "ocean", ocean: "atlantic" }, "United Kingdom (UK)"), net: n, countryOf: countryOf(n), same });
  assert.equal(s.type, "group-loss");
  assert.equal(s.title, "United Kingdom (UK) loses its submarine cables to the Americas");
  const text = [...s.facts, ...s.consequences].map((l) => l.text).join("\n");
  assert.match(text, /3 working submarine cables reaching United Kingdom \(UK\), at 2 places; 3 of them run abroad/);
  assert.match(text, /2 of those run to the Americas: Cable A, Cable B/);
  assert.match(text, /Ireland \(1\)/);
  assert.ok(!/Cable E/.test(text));
  assert.match(text, /1 place in United Kingdom \(UK\) would be left with no submarine cable at all \(1 of 2\): Bude/);
  // Cable C to Ireland remains, and from Dublin cable D reaches the US in two hops.
  assert.match(text, /could still be reached over what remains, but only 2 .* hops away, through Ireland: Skewjack → Dublin → Virginia/);
  assert.match(text, /Everything abroad would then rest on one route: Cable C/);
  assert.deepEqual([...s.show].sort(), ["Bude", "Halifax", "NJ", "Virginia"]);
  assert.ok(s.unknowns.some((u) => /no capacity/.test(u)));
  assert.deepEqual(s.expectations, []);
});

test("nothing recorded, and nothing to lose, are both said plainly", () => {
  const n = net();
  const none = groupLoss({ home: "Japan", networkLabel: "submarine cables", far: null, net: n, countryOf: countryOf(n), same });
  assert.match(none.facts[0].text, /records no submarine cables reaching Japan/);
  const nothing = groupLoss({ home: "France", networkLabel: "submarine cables", far: farCountries({ kind: "country", country: "Brazil" }, "France"), net: n, countryOf: countryOf(n), same });
  assert.match(nothing.consequences[0].text, /Nothing would be lost/);
  const cut = groupLoss({ home: "Ireland", networkLabel: "submarine cables", far: null, net: n, countryOf: countryOf(n), same });
  assert.match(cut.consequences.map((l) => l.text).join("\n"), /no recorded submarine cable to anywhere abroad|Everything abroad/);
});

test("overseas territories filed under a country are told apart from the country itself", () => {
  const n = net();
  n.places.set("Tortola", { pin: pin("Tortola", "United Kingdom (UK)"), routes: ["F"] });
  n.places.set("Miami", { pin: pin("Miami", "United States (US)"), routes: ["F"] });
  n.routes.set("F", { label: "Cable F", places: ["Tortola", "Miami"] });
  const s = groupLoss({ home: "United Kingdom (UK)", networkLabel: "submarine cables", far: farCountries({ kind: "country", country: "United States (US)" }, "United Kingdom (UK)"), net: n, countryOf: countryOf(n), same, territoryOf: (p) => (p === "Tortola" ? "Virgin Islands (U.K.)" : null) });
  assert.match(s.facts.map((l) => l.text).join("\n"), /1 place in United Kingdom \(UK\) itself \(Bude\) and 1 place in its overseas territories \(Virgin Islands \(U\.K\.\)\)/);
  assert.ok(s.unknowns.some((u) => /overseas territories under/.test(u)));
});
