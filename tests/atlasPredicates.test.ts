import { strict as assert } from "node:assert";
import { test } from "node:test";

import { answer, Near, QueryContext } from "../src/atlasPredicates";
import { parseQuery } from "../src/atlasQuery";
import { TIME_FIELD_DEFAULTS } from "../src/timeline";
import { Pin } from "../src/types";

const pin = (path: string, lat: number, lon: number, category = "datacentre", fm: Record<string, unknown> = {}): Pin => ({
  path, title: path, coord: { lat, lon }, category, tags: [], fields: new Map(), frontmatter: fm,
});
const plant = pin("plant", 52, 0, "nuclear", { source: "x" });
const near = pin("near", 52.2, 0, "datacentre", { Status: "Operating", Opened: 2010, source: "x" });
const far = pin("far", 55, 0, "datacentre", { Status: "Proposed", Opened: 2030 });
const undated = pin("undated", 52.1, 0.1, "datacentre", { Status: "Operating" });
const all = [plant, near, far, undated];

const ctx: QueryContext = {
  resolve: (n) => n,
  reach: async (starts) => new Set([...starts, "near"]),
  route: async (p) => (p === "line" ? [[{ lat: 52, lon: -5 }, { lat: 52, lon: 5 }]] : []),
  lifecycle: (s) => (s === "Operating" ? "operational" : "proposed"),
  timeFields: TIME_FIELD_DEFAULTS,
};
const ask = async (text: string) => {
  const { query, errors } = parseQuery(text);
  assert.deepEqual(errors, []);
  const got = await answer(all.filter((p) => !query.kinds.length || query.kinds.includes(p.category)), all, query, ctx);
  return { ...got, names: got.pins.map((p) => p.path) };
};

test("near a kind, along a route and the closest", async () => {
  const got = await ask("kinds: datacentre\nwithin: 50 km of kind:nuclear");
  assert.deepEqual(got.names, ["near", "undated"]);
  assert.ok(Math.abs(got.km.get("near")! - 22.2) < 0.5);
  assert.deepEqual((await ask("kinds: datacentre\nalong: 30 km of [[line]]")).names, ["near", "undated"]);
  assert.deepEqual((await ask("kinds: datacentre\nnearest: 1 of [[plant]]")).names, ["undated"]);
});

test("as of a year leaves out and counts the undated", async () => {
  const got = await ask("kinds: datacentre\nas-of: 2015\nstatus: operational");
  assert.deepEqual(got.names, ["near"]);
  assert.equal(got.undated, 1);
  assert.deepEqual((await ask("kinds: datacentre\nas-of: 2015\nundated: yes")).names, ["near", "undated"]);
  assert.deepEqual((await ask("changed-between: 2025 and 2035")).names, ["far"]);
});

test("ownership goes through the index, and says so without one", async () => {
  const q = parseQuery("owned-by: [[A]], [[B]]\nhops: 2").query;
  assert.deepEqual(q.graph[0].of, ["A", "B"]);
  assert.equal(q.graph[0].depth, 2);
  assert.deepEqual((await ask("owned-by: [[A]]")).names, ["near"]);
  const none = await answer(all, all, q, { ...ctx, reach: async () => null });
  assert.deepEqual(none.pins, []);
  assert.match(none.errors[0], /relation index/);
});

test("near works across the date line", () => {
  const n = new Near(100, [{ a: { lat: 0, lon: 179.8 }, b: { lat: 0, lon: 179.8 } }]);
  assert.ok((n.distance({ lat: 0, lon: -179.8 }) ?? 999) < 50);
});
