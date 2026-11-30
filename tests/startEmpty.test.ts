import assert from "node:assert/strict";
import test from "node:test";

import { emptyFilterState, toggleSelection, CATEGORY_FIELD } from "../src/facets";
import { applyFilters } from "../src/filter";
import { LinkGraph, Pin } from "../src/types";

const pin = (path: string, category: string): Pin => ({
  path, title: path, coord: { lat: 0, lon: 0 }, category, tags: [], fields: new Map(),
});
const pins = [pin("a.md", "windfarm"), pin("b.md", "solarfarm"), pin("c.md", "port")];
const graph: LinkGraph = { nodes: new Map(), adjacency: new Map(), degree: new Map() };
const run = (state: ReturnType<typeof emptyFilterState>, requireChoice: boolean) =>
  applyFilters({ pins, graph, state, activePath: null, hubCutoff: 60, requireChoice }).visible.map((p) => p.path);

test("a map that starts empty draws nothing until something is chosen", () => {
  assert.deepEqual(run(emptyFilterState(2), true), []);
  // Without the setting, choosing nothing still means everything.
  assert.deepEqual(run(emptyFilterState(2), false), ["a.md", "b.md", "c.md"]);
});

test("choosing a kind draws that kind, as it always has", () => {
  const state = { ...emptyFilterState(2), selections: toggleSelection(new Map(), CATEGORY_FIELD, "windfarm") };
  assert.deepEqual(run(state, true), ["a.md"]);
});

test("Show all pins draws everything for the session; Clear empties the map again", () => {
  assert.deepEqual(run({ ...emptyFilterState(2), showAll: true }, true), ["a.md", "b.md", "c.md"]);
  assert.equal(emptyFilterState(2).showAll, undefined);
});
