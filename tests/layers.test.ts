import assert from "node:assert/strict";
import test from "node:test";

import { CATEGORY_FIELD, applyFacets, emptyFilterState } from "../src/facets";
import { DEFAULT_CATEGORIES } from "../src/categories";
import { LAYER_FAMILIES, NO_KIND, chooseKinds, familyOfKind, groupLayers, kindShown, kindsOn, routeShown, switchKinds } from "../src/layers";
import { ROUTE_LAYERS } from "../src/settings";
import { Pin } from "../src/types";

const all = ["windfarm", "port", "mine"];
const on = (s: ReturnType<typeof emptyFilterState>, startEmpty = false) => [...kindsOn(s, all, startEmpty)];
const start = emptyFilterState(2);

test("every built-in kind and route belongs to exactly one family", () => {
  for (const c of DEFAULT_CATEGORIES) assert.equal(LAYER_FAMILIES.filter((f) => f.kinds.includes(c.id)).length, 1, c.id);
  for (const r of ROUTE_LAYERS) assert.equal(LAYER_FAMILIES.filter((f) => f.routes.includes(r.id)).length, 1, r.id);
  for (const f of LAYER_FAMILIES) for (const k of f.kinds) assert.ok(DEFAULT_CATEGORIES.some((c) => c.id === k), k);
  assert.equal(familyOfKind("a kind of mine own"), "places");
});

test("switching one kind off leaves the rest; back on is no filter at all", () => {
  const off = switchKinds(start, all, ["port"], false, false);
  assert.deepEqual(on(off), ["windfarm", "mine"]);
  const back = switchKinds(off, all, ["port"], true, false);
  assert.deepEqual(on(back), all);
  assert.equal(back.selections.has(CATEGORY_FIELD), false);
});

test("every kind off draws nothing, rather than everything", () => {
  const none = switchKinds(start, all, all, false, false);
  assert.deepEqual(on(none), []);
  assert.deepEqual([...none.selections.get(CATEGORY_FIELD)!], [NO_KIND]);
  const pin = { category: "port", tags: [], fields: new Map() } as unknown as Pin;
  assert.equal(applyFacets([pin], none.selections).length, 0);
  assert.deepEqual(on(switchKinds(none, all, ["mine"], true, false)), ["mine"]);
});

test("a map that starts empty has every kind off until one is chosen", () => {
  assert.deepEqual(on(start, true), []);
  const one = switchKinds(start, all, ["mine"], true, true);
  assert.deepEqual(on(one, true), ["mine"]);
  // All of them by hand is the same as Show all pins.
  const every = chooseKinds(start, all, new Set(all));
  assert.deepEqual(on(every, true), all);
  assert.equal(every.showAll, true);
});

test("other filters are left as they are", () => {
  const s = { ...start, selections: new Map([["Country", new Set(["chile"])]]) };
  assert.ok(switchKinds(s, all, ["mine"], false, false).selections.has("Country"));
});

test("rows are grouped by family, and empty families left out", () => {
  const groups = groupLayers([{ id: "port", label: "Port", count: 5 }, { id: "windfarm", label: "Wind", count: 1 }, { id: "hydro", label: "Hydro", count: 9 }], [{ id: "gas", label: "Gas pipelines", count: 3 }]);
  assert.deepEqual(groups.map((g) => [g.family.id, g.kinds.map((k) => k.id), g.routes.length, g.count]), [
    ["energy", ["hydro", "windfarm"], 1, 10],
    ["transport", ["port"], 0, 5],
  ]);
});

test("a family switched off takes its kinds and routes with it, and nothing else", () => {
  const off = { energy: false };
  assert.equal(kindShown("windfarm", off), false);
  assert.equal(kindShown("port", off), true);
  assert.equal(kindShown("my own kind", off), true);
  assert.equal(routeShown("gas", off), false);
  assert.equal(routeShown("cables", off), true);
  assert.equal(kindShown("windfarm", {}), true);
});
