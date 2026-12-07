// What the homepage shows. Pure aggregation over pins already in memory — no new data source,
// no Obsidian imports, unit-testable like every other pure module in this plugin.

import { CategoryRule, categoryLabel, categoryColour } from "./categories";
import { Pin } from "./types";

export interface CategoryStat {
  id: string;
  label: string;
  colour: string;
  count: number;
}

export interface FieldStat {
  key: string;
  label: string;
  count: number;
}

export interface FieldGroupStat {
  /** Distinct values seen across all pins — "73 countries", "34 commodities". */
  total: number;
  /** The most-represented values, sorted desc, ties broken alphabetically for stability. */
  top: FieldStat[];
}

export interface HomeStats {
  total: number;
  categories: CategoryStat[];
  countries: FieldGroupStat;
  commodities: FieldGroupStat;
}

function groupField(pins: Pin[], field: string, topN: number): FieldGroupStat {
  const counts = new Map<string, FieldStat>();
  for (const pin of pins) {
    for (const value of pin.fields.get(field) ?? []) {
      const existing = counts.get(value.key);
      if (existing) existing.count++;
      else counts.set(value.key, { key: value.key, label: value.label, count: 1 });
    }
  }
  const all = [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return { total: all.length, top: all.slice(0, topN) };
}

export function computeHomeStats(
  pins: Pin[],
  categories: CategoryRule[],
  opts: { countryField?: string; productsField?: string; topN?: number } = {}
): HomeStats {
  const countryField = opts.countryField ?? "Country";
  const productsField = opts.productsField ?? "Products";
  const topN = opts.topN ?? 5;

  const catCounts = new Map<string, number>();
  for (const pin of pins) catCounts.set(pin.category, (catCounts.get(pin.category) ?? 0) + 1);

  const categoryStats: CategoryStat[] = [...catCounts.entries()]
    .map(([id, count]) => ({
      id,
      label: categoryLabel(id, categories),
      colour: categoryColour(id, categories),
      count,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    total: pins.length,
    categories: categoryStats,
    countries: groupField(pins, countryField, topN),
    commodities: groupField(pins, productsField, topN),
  };
}

/** The home screen's figures as kept from last time, or null if they can't be read: shown while new ones are counted. */
export function cleanHomeStats(saved: unknown): HomeStats | null {
  const s = saved as Partial<HomeStats> | null;
  const group = (g: unknown): g is FieldGroupStat => typeof (g as FieldGroupStat | null)?.total === "number" && Array.isArray((g as FieldGroupStat).top);
  return s && typeof s.total === "number" && Array.isArray(s.categories) && group(s.countries) && group(s.commodities) ? (s as HomeStats) : null;
}
