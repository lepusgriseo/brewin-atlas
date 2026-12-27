import { strict as assert } from "node:assert";
import { test } from "node:test";

import { countryOf, HoldingsIndex, linkedTo, namesIn, passing, plainCountry, sizeIn } from "../src/scenarioData";
import type { Pin } from "../src/types";

const pin = (path: string, fm: Record<string, unknown>, fields: [string, { key: string; label: string; path: string | null }[]][] = []): Pin => ({
  path, title: path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, ""), coord: { lat: 0, lon: 0 }, category: "x", tags: [],
  fields: new Map(fields), frontmatter: fm,
});
const uk = [["Country", [{ key: "united kingdom (uk)", label: "United Kingdom (UK)", path: null }]]] as [string, { key: string; label: string; path: string | null }[]][];

test("owner and operator names are read as written, split on semicolons, one lower-case form each", () => {
  assert.deepEqual(namesIn({ Owner: "Northwind Ltd; [[Companies/Southgate|Southgate]]", operators: ["Northwind Ltd", "  "] }).sort(), ["northwind ltd", "southgate"]);
  assert.deepEqual(namesIn({ tags: ["x"] }), []);
});

test("a size comes from the first of the known fields, in its own unit", () => {
  assert.deepEqual(sizeIn({ MW: "1,250" }), { size: 1250, unit: "MW", field: "MW" });
  assert.deepEqual(sizeIn({ "Production Mt": 34.21 }), { size: 34.21, unit: "Mt", field: "Production Mt" });
  assert.equal(sizeIn({ MW: "lots" }), null);
});

test("the same country is one country however it is written", () => {
  assert.equal(plainCountry("United Kingdom (UK)"), "United Kingdom");
  assert.equal(countryOf(pin("a/B.md", { country: "[[France]]" })), "France");
  assert.equal(countryOf(pin("a/B.md", {}, uk)), "United Kingdom");
});

test("the index gives a company its sites by every name, and totals only what is working", () => {
  const pins = [
    pin("p/Wind 1.md", { Owner: "Northwind Ltd", MW: 100, Status: "Operational" }, uk),
    pin("p/Wind 2.md", { Operator: "Northwind Ltd; Northwind Renewables", Owner: "Northwind Ltd", MW: 50 }, uk),
    pin("p/Wind 3.md", { Owner: "Northwind Renewables", MW: 900, Status: "Application Refused" }, uk),
    pin("p/Other.md", { Owner: "Somebody Else", MW: 10 }, uk),
  ];
  const index = HoldingsIndex.build(pins, () => "Wind farm");
  const party = index.party("n", "Northwind Ltd", ["Northwind Renewables"], "United Kingdom");
  assert.deepEqual(party.holdings.map((h) => h.id).sort(), ["p/Wind 1.md", "p/Wind 2.md", "p/Wind 3.md"]);
  assert.equal(index.totals["Wind farm|United Kingdom"], 160);
  assert.equal(index.worldTotal("Wind farm"), 160);
  assert.equal(index.byGroup.get("Wind farm|United Kingdom")!.length, 3);
  assert.equal(index.party("x", "Nobody", []).holdings.length, 0);
});

test("what links to a place, and what passes it", () => {
  const strait = "Chokepoint/Narrows.md";
  const pins = [
    pin("cable/A.md", {}, [["Landing", [{ key: "narrows", label: "Narrows", path: strait }]], ...uk]),
    pin("cable/B.md", {}, [["up", [{ key: "narrows", label: "Narrows", path: strait }]]]),
    pin(strait, {}),
  ];
  const got = linkedTo(pins, strait, () => "Cable");
  assert.deepEqual(got.map((a) => [a.id, a.relation, a.via, a.country]), [["cable/A.md", "link to", "landing", "United Kingdom"]]);
  const routes = passing({ cables: ["x/Cable One.md"] }, { cables: "Submarine cable" });
  assert.deepEqual(routes, [{ id: "x/Cable One.md", title: "Cable One", kind: "Submarine cable", relation: "pass within 60 km of" }]);
});
