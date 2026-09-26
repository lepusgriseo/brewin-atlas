import assert from "node:assert/strict";
import test from "node:test";

import { computeHomeStats } from "../src/homeStats";
import { DEFAULT_CATEGORIES } from "../src/categories";
import { Pin } from "../src/types";

function pin(partial: Partial<Pin>): Pin {
  return {
    path: "x.md",
    title: "x",
    coord: { lat: 0, lon: 0 },
    category: "mine",
    tags: [],
    fields: new Map(),
    ...partial,
  };
}

function fields(entries: Record<string, { key: string; label: string }[]>): Map<string, { key: string; label: string; path: string | null }[]> {
  const m = new Map<string, { key: string; label: string; path: string | null }[]>();
  for (const [field, values] of Object.entries(entries)) {
    m.set(field, values.map((v) => ({ ...v, path: null })));
  }
  return m;
}

test("total counts every pin, regardless of category", () => {
  const pins = [pin({ category: "mine" }), pin({ category: "port" }), pin({ category: "mine" })];
  assert.equal(computeHomeStats(pins, DEFAULT_CATEGORIES).total, 3);
});

test("categories are counted and sorted by count, most first", () => {
  const pins = [
    pin({ category: "port" }),
    pin({ category: "mine" }),
    pin({ category: "mine" }),
    pin({ category: "mine" }),
  ];
  const stats = computeHomeStats(pins, DEFAULT_CATEGORIES);
  assert.equal(stats.categories[0].id, "mine");
  assert.equal(stats.categories[0].count, 3);
  assert.equal(stats.categories[0].label, "Mine");
  assert.equal(stats.categories[1].id, "port");
});

test("a pin present in no category still counts toward the total", () => {
  // The category grouping is derived straight from pin.category, which is never empty — but the
  // aggregation must not silently drop a pin whose category isn't in the rules list.
  const pins = [pin({ category: "ghost-category" })];
  const stats = computeHomeStats(pins, DEFAULT_CATEGORIES);
  assert.equal(stats.total, 1);
  assert.equal(stats.categories[0].label, "Other");
});

test("countries: distinct-value total is independent of topN", () => {
  const pins = [
    pin({ fields: fields({ Country: [{ key: "uk", label: "United Kingdom (UK)" }] }) }),
    pin({ fields: fields({ Country: [{ key: "za", label: "South Africa" }] }) }),
    pin({ fields: fields({ Country: [{ key: "uk", label: "United Kingdom (UK)" }] }) }),
  ];
  const stats = computeHomeStats(pins, DEFAULT_CATEGORIES, { topN: 1 });
  assert.equal(stats.countries.total, 2, "two distinct countries, regardless of topN");
  assert.equal(stats.countries.top.length, 1, "top list respects topN");
  assert.equal(stats.countries.top[0].key, "uk");
  assert.equal(stats.countries.top[0].count, 2);
});

test("a pin with multiple values in one field counts toward each", () => {
  // e.g. Golden Eagle lists Crude oil only, but a field with two products should credit both.
  const pins = [
    pin({
      fields: fields({
        Products: [
          { key: "tin", label: "Tin" },
          { key: "copper", label: "Copper" },
        ],
      }),
    }),
  ];
  const stats = computeHomeStats(pins, DEFAULT_CATEGORIES);
  assert.equal(stats.commodities.total, 2);
});

test("ties in count break alphabetically, so the top list is stable across runs", () => {
  const pins = [
    pin({ fields: fields({ Products: [{ key: "zinc", label: "Zinc" }] }) }),
    pin({ fields: fields({ Products: [{ key: "copper", label: "Copper" }] }) }),
  ];
  const stats = computeHomeStats(pins, DEFAULT_CATEGORIES);
  assert.equal(stats.commodities.top[0].label, "Copper");
  assert.equal(stats.commodities.top[1].label, "Zinc");
});

test("an empty atlas produces zeroed stats, not a throw", () => {
  const stats = computeHomeStats([], DEFAULT_CATEGORIES);
  assert.equal(stats.total, 0);
  assert.deepEqual(stats.categories, []);
  assert.equal(stats.countries.total, 0);
  assert.deepEqual(stats.countries.top, []);
});
