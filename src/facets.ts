// Turning the pins into the filter panel's contents. No Obsidian imports → unit-testable.
//
// The facets are read off the notes rather than configured by hand, because the interesting axes
// in this folder are already written down: `Country` on 149 notes, `Operators` on 52, `Partners`
// on 31. A filter panel that had to be told about them would go stale the first time a new kind
// of place was added.

import { Facet, FacetValue, FilterState, Pin } from "./types";

/**
 * Pseudo-fields. Category and tags are not frontmatter links, but they are the two axes the user
 * reaches for first, so they are presented alongside the real fields rather than in a separate
 * control that would need its own explanation.
 */
export const CATEGORY_FIELD = "__category";
export const TAG_FIELD = "__tag";

function sortValues(values: Map<string, FacetValue>): FacetValue[] {
  return [...values.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

function tally(
  pins: Pin[],
  valuesOf: (pin: Pin) => { key: string; label: string }[]
): FacetValue[] {
  const values = new Map<string, FacetValue>();
  for (const pin of pins) {
    for (const { key, label } of valuesOf(pin)) {
      const existing = values.get(key);
      if (existing) existing.count++;
      // First spelling seen wins, so the panel does not flicker between `[[ExxonMobil]]` and
      // `[[exxonmobil]]` depending on which note happened to be scanned first.
      else values.set(key, { key, label, count: 1 });
    }
  }
  return sortValues(values);
}

/**
 * Build every facet, counted over `pins`.
 *
 * Counts reflect the pins passed in, so a panel rebuilt from the *filtered* set shows how many
 * results each further choice would leave — which is the number a user is actually asking for
 * when they look at a filter list.
 */
export function buildFacets(
  pins: Pin[],
  fields: string[],
  categoryLabelOf: (id: string) => string
): Facet[] {
  const out: Facet[] = [
    {
      field: CATEGORY_FIELD,
      label: "Kind",
      values: tally(pins, (p) => [{ key: p.category, label: categoryLabelOf(p.category) }]),
    },
    {
      field: TAG_FIELD,
      label: "Tags",
      values: tally(pins, (p) => p.tags.map((t) => ({ key: t, label: t }))),
    },
  ];

  for (const field of fields) {
    const values = tally(pins, (p) => p.fields.get(field) ?? []);
    // A field no pin uses gets no empty section — `Currency` disappears the moment the map is
    // filtered to ports.
    if (values.length > 0) out.push({ field, label: field, values });
  }

  return out;
}

/**
 * Build facets whose counts answer "what would I get if I also chose this?"
 *
 * Each field is counted over the pins surviving every selection *except its own*. Counting over
 * the fully filtered set instead would be a trap: once `Country: Argentina` is chosen, every
 * other country would report zero and the user could never widen to "Argentina or Australia"
 * without first clearing what they had.
 */
export function buildFacetsFor(
  pins: Pin[],
  fields: string[],
  categoryLabelOf: (id: string) => string,
  selections: Map<string, Set<string>>
): Facet[] {
  if (selections.size === 0) return buildFacets(pins, fields, categoryLabelOf);
  return [CATEGORY_FIELD, TAG_FIELD, ...fields].map((f) => facetFor(pins, f, categoryLabelOf, selections)).filter((f) => f.values.length > 0);
}

/** One field's facet, over the pins surviving every selection but its own. */
export function facetFor(pins: Pin[], field: string, categoryLabelOf: (id: string) => string, selections: Map<string, Set<string>>): Facet {
  const without = new Map(selections);
  without.delete(field);
  const scoped = applyFacets(pins, without);
  if (field === CATEGORY_FIELD) return { field, label: "Kind", values: tally(scoped, (p) => [{ key: p.category, label: categoryLabelOf(p.category) }]) };
  if (field === TAG_FIELD) return { field, label: "Tags", values: tally(scoped, (p) => p.tags.map((t) => ({ key: t, label: t }))) };
  return { field, label: field, values: tally(scoped, (p) => p.fields.get(field) ?? []) };
}

/**
 * Facets counted as they are asked for, and again only when their answer can have changed. Counting a field over a
 * quarter-million pins takes a tenth of a second on a desktop and several on a phone, and a panel showing the layer
 * switches needs one field of the eight.
 */
export class FacetCache {
  private known = new Map<string, { key: string; facet: Facet }>();
  private pins: Pin[] | null = null;
  private selections = new Map<string, Set<string>>();

  constructor(private categoryLabelOf: (id: string) => string) {}

  set(pins: Pin[], selections: Map<string, Set<string>>): void {
    if (this.pins !== pins) this.known.clear();
    this.pins = pins;
    this.selections = selections;
  }

  get(field: string): Facet {
    // Its own selection never changes its own counts.
    const key = JSON.stringify([...this.selections].filter(([f]) => f !== field).map(([f, v]) => [f, [...v].sort()]).sort());
    const hit = this.known.get(field);
    if (hit?.key === key) return hit.facet;
    const facet = facetFor(this.pins ?? [], field, this.categoryLabelOf, this.selections);
    this.known.set(field, { key, facet });
    return facet;
  }
}

/** An empty selection means "no opinion", which matches everything. */
function matchesField(pin: Pin, field: string, selected: Set<string>): boolean {
  if (selected.size === 0) return true;
  if (field === CATEGORY_FIELD) return selected.has(pin.category);
  if (field === TAG_FIELD) return pin.tags.some((t) => selected.has(t));
  const values = pin.fields.get(field);
  return values?.some((v) => selected.has(v.key)) ?? false;
}

/**
 * OR within a field, AND across fields.
 *
 * The standard facet semantics, and the ones that match how the questions are actually phrased:
 * "ports in Argentina *or* Australia" widens, "ports *and* operated by Chevron" narrows.
 */
export function applyFacets(pins: Pin[], selections: Map<string, Set<string>>): Pin[] {
  if (selections.size === 0) return pins;
  return pins.filter((pin) => {
    for (const [field, selected] of selections) {
      if (!matchesField(pin, field, selected)) return false;
    }
    return true;
  });
}

/** Selections with nothing chosen are dropped, so `size === 0` reliably means "unfiltered". */
export function pruneSelections(selections: Map<string, Set<string>>): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const [field, values] of selections) {
    if (values.size > 0) out.set(field, new Set(values));
  }
  return out;
}

export function toggleSelection(
  selections: Map<string, Set<string>>,
  field: string,
  key: string
): Map<string, Set<string>> {
  const next = new Map<string, Set<string>>();
  for (const [f, v] of selections) next.set(f, new Set(v));
  const bucket = next.get(field) ?? new Set<string>();
  if (bucket.has(key)) bucket.delete(key);
  else bucket.add(key);
  next.set(field, bucket);
  return pruneSelections(next);
}

export function describeSelection(
  selections: Map<string, Set<string>>,
  facets: Facet[]
): string {
  const parts: string[] = [];
  for (const [field, keys] of selections) {
    const facet = facets.find((f) => f.field === field);
    const labels = [...keys].map(
      // Every kind switched off is kept as a key no pin has (layers.ts).
      (k) => facet?.values.find((v) => v.key === k)?.label ?? (k === "__none" ? "none" : k)
    );
    parts.push(`${facet?.label ?? field}: ${labels.join(" or ")}`);
  }
  return parts.join(" · ");
}

export function emptyFilterState(hops: number): FilterState {
  return { selections: new Map(), focusPath: null, hops, followActive: false };
}
