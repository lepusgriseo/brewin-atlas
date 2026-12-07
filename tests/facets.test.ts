import assert from "node:assert/strict";
import test from "node:test";

import {
  CATEGORY_FIELD,
  TAG_FIELD,
  applyFacets,
  buildFacets,
  FacetCache,
  buildFacetsFor,
  describeSelection,
  toggleSelection,
} from "../src/facets";
import { LinkValue, Pin } from "../src/types";

/** A slice of the real atlas: Argentine and Australian ports, plus two Chevron-ish oil fields. */
function pin(
  title: string,
  category: string,
  tags: string[],
  fields: Record<string, string[]>
): Pin {
  const map = new Map<string, LinkValue[]>();
  for (const [field, values] of Object.entries(fields)) {
    map.set(
      field,
      values.map((v): LinkValue => ({ key: v.toLowerCase(), label: v, path: null }))
    );
  }
  return {
    path: `51_Atlas/${title}.md`,
    title,
    coord: { lat: 0, lon: 0 },
    category,
    tags,
    fields: map,
  };
}

const PINS: Pin[] = [
  pin("LA PLATA", "port", ["Port"], { Country: ["Argentina"] }),
  pin("ROSARIO", "port", ["Port"], { Country: ["Argentina"] }),
  pin("ADELAIDE", "port", ["Port"], { Country: ["Australia"] }),
  pin("Tengiz Field", "oilfield", ["OilField"], {
    Country: ["Kazakhstan"],
    Operators: ["Tengizchevroil"],
    Partners: ["Chevron Corporation", "ExxonMobil"],
  }),
  pin("Agbami Field", "oilfield", ["OilField"], {
    Country: ["Nigeria"],
    Operators: ["Chevron Corporation"],
  }),
  pin("Camilla's Bookshop", "shop", [], {}),
];

const LABELS = (id: string) => ({ port: "Port", oilfield: "Oil Field", shop: "Shop" })[id] ?? id;

test("facets are counted and ordered by how many pins they hold", () => {
  const facets = buildFacets(PINS, ["Country", "Operators"], LABELS);
  const kind = facets.find((f) => f.field === CATEGORY_FIELD);
  assert.deepEqual(
    kind?.values.map((v) => [v.label, v.count]),
    [["Port", 3], ["Oil Field", 2], ["Shop", 1]]
  );
});

test("a field no pin uses produces no empty section", () => {
  // `Currency` only ever appears on central banks; with none in view it should vanish.
  const facets = buildFacets(PINS, ["Country", "Currency"], LABELS);
  assert.ok(!facets.some((f) => f.field === "Currency"));
});

test("the untagged shop still gets a category, and no tag rows", () => {
  const facets = buildFacets(PINS, [], LABELS);
  assert.ok(facets.find((f) => f.field === CATEGORY_FIELD)?.values.some((v) => v.key === "shop"));
  const tags = facets.find((f) => f.field === TAG_FIELD);
  assert.equal(tags?.values.reduce((n, v) => n + v.count, 0), 5, "only the five tagged pins");
});

test("selecting two values in one field widens — OR within a field", () => {
  const sel = new Map([["Country", new Set(["argentina", "australia"])]]);
  assert.equal(applyFacets(PINS, sel).length, 3);
});

test("selecting across two fields narrows — AND across fields", () => {
  const sel = new Map<string, Set<string>>([
    [CATEGORY_FIELD, new Set(["port"])],
    ["Country", new Set(["argentina"])],
  ]);
  assert.deepEqual(
    applyFacets(PINS, sel).map((p) => p.title),
    ["LA PLATA", "ROSARIO"]
  );
});

test("a pin missing the filtered field is excluded, not waved through", () => {
  // The bookshop has no Country at all and must not survive a Country filter.
  const sel = new Map([["Country", new Set(["argentina"])]]);
  assert.ok(!applyFacets(PINS, sel).some((p) => p.title === "Camilla's Bookshop"));
});

test("an empty selection means no opinion, not no results", () => {
  assert.equal(applyFacets(PINS, new Map()).length, PINS.length);
  assert.equal(applyFacets(PINS, new Map([["Country", new Set<string>()]])).length, PINS.length);
});

test("the same value under two fields is matched per field, not globally", () => {
  // Chevron is an Operator of Agbami and a Partner of Tengiz. Filtering Operators must not
  // silently pick up the Partners mention.
  const sel = new Map([["Operators", new Set(["chevron corporation"])]]);
  assert.deepEqual(applyFacets(PINS, sel).map((p) => p.title), ["Agbami Field"]);
});

test("toggling adds, then removes, and leaves no empty field behind", () => {
  let sel = new Map<string, Set<string>>();
  sel = toggleSelection(sel, "Country", "argentina");
  assert.equal(applyFacets(PINS, sel).length, 2);
  sel = toggleSelection(sel, "Country", "argentina");
  assert.equal(sel.size, 0, "an emptied field should be dropped, not left as an empty set");
});

test("toggling does not mutate the state it was given", () => {
  const before = new Map([["Country", new Set(["argentina"])]]);
  const after = toggleSelection(before, "Country", "australia");
  assert.equal(before.get("Country")?.size, 1);
  assert.equal(after.get("Country")?.size, 2);
});

test("the selection reads back in words, using labels rather than keys", () => {
  const facets = buildFacets(PINS, ["Country"], LABELS);
  const sel = new Map<string, Set<string>>([
    [CATEGORY_FIELD, new Set(["port"])],
    ["Country", new Set(["argentina", "australia"])],
  ]);
  const text = describeSelection(sel, facets);
  assert.match(text, /Kind: Port/);
  assert.match(text, /Country: Argentina or Australia/);
});

// ── Faceted counts ────────────────────────────────────────────────────────────

test("choosing one country still leaves the others selectable", () => {
  // The trap this guards against: counting every facet over the fully filtered set would leave
  // Australia at zero the moment Argentina was chosen, and "Argentina or Australia" unreachable.
  const sel = new Map([["Country", new Set(["argentina"])]]);
  const facets = buildFacetsFor(PINS, ["Country"], LABELS, sel);
  const country = facets.find((f) => f.field === "Country");
  assert.equal(country?.values.find((v) => v.key === "australia")?.count, 1);
  assert.equal(country?.values.find((v) => v.key === "argentina")?.count, 2);
});

test("other fields do narrow to the current selection", () => {
  // Kind is not the field being selected, so it should reflect the Argentina filter: two ports
  // and nothing else.
  const sel = new Map([["Country", new Set(["argentina"])]]);
  const facets = buildFacetsFor(PINS, ["Country"], LABELS, sel);
  const kind = facets.find((f) => f.field === CATEGORY_FIELD);
  assert.deepEqual(kind?.values.map((v) => [v.label, v.count]), [["Port", 2]]);
});

test("with nothing selected it matches the plain build", () => {
  assert.deepEqual(
    buildFacetsFor(PINS, ["Country"], LABELS, new Map()),
    buildFacets(PINS, ["Country"], LABELS)
  );
});

test("counts are kept until something other than their own field's choice changes", () => {
  const cache = new FacetCache(LABELS);
  cache.set(PINS, new Map());
  const before = cache.get("Country");
  const value = before.values[0].key;
  cache.set(PINS, new Map([["Country", new Set([value])]]));
  assert.equal(cache.get("Country"), before);
  cache.set(PINS, new Map([["Country", new Set([value])], ["Operators", new Set(["nobody"])]]));
  assert.equal(cache.get("Country").values.length, 0);
  cache.set([...PINS], new Map());
  assert.notEqual(cache.get("Country"), before);
  assert.deepEqual(cache.get("Country"), before);
});
