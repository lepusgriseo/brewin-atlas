// The home dashboard's figures: one pass over the pins, kept per family so that choosing a family redraws every chart
// without counting again. No Obsidian imports → unit-testable.

import { CategoryRule, categoryLabel } from "./categories";
import { CATCH_ALL_FAMILY, familyOfKind, LAYER_FAMILIES } from "./layers";
import { recordedState } from "./pinState";
import { operatorsOf, ownersOf, productsOf } from "./question";
import { yearIn } from "./timeline";
import { Pin } from "./types";

export const DASHBOARD_VERSION = 1;
/** The families, in the order their colours are numbered. */
export const FAMILIES = LAYER_FAMILIES.map((f) => f.id);
const FAMILY = new Map(FAMILIES.map((id, i) => [id, i]));
export const familyIndex = (kind: string): number => FAMILY.get(familyOfKind(kind)) ?? FAMILY.get(CATCH_ALL_FAMILY)!;

/** Half a degree a side. */
export const CELL = 0.5;
const ACROSS = 360 / CELL;
const DOWN = 180 / CELL;
export const cellOf = (lat: number, lon: number): number =>
  Math.min(DOWN - 1, Math.max(0, Math.floor((90 - lat) / CELL))) * ACROSS + (((Math.floor((lon + 180) / CELL) % ACROSS) + ACROSS) % ACROSS);
export const cellCentre = (cell: number): { lat: number; lon: number } => ({
  lat: 90 - (Math.floor(cell / ACROSS) + 0.5) * CELL,
  lon: ((cell % ACROSS) + 0.5) * CELL - 180,
});

export interface KindStat {
  id: string;
  label: string;
  family: number;
  count: number;
  /** By recorded status; `unknown` has none, or one that says neither. */
  built: number;
  planned: number;
  gone: number;
  unknown: number;
  /** Megawatts recorded as working, still to come, and with no status. */
  mw: number;
  mwPlanned: number;
  mwUnknown: number;
}

/** A name and how many places carry it, by family. */
export interface NameStat {
  key: string;
  label: string;
  by: number[];
}

export interface Dashboard {
  version: number;
  total: number;
  kinds: KindStat[];
  countries: NameStat[];
  products: NameStat[];
  owners: NameStat[];
  /** Places not known to have closed, by the year they opened, by family: `years[i]` is `firstYear + i`. */
  firstYear: number;
  years: number[][];
  /** Cell, family, count; three numbers to an entry. */
  cells: number[];
}

const FIRST_YEAR = 1900;
const KEEP_OWNERS = 60;
const SLICE = 6000;
const zeros = (): number[] => FAMILIES.map(() => 0);
export const sum = (by: number[], only: number | null = null): number => (only === null ? by.reduce((a, b) => a + b, 0) : by[only]);

const topPer = (list: NameStat[], keep: number): NameStat[] => {
  const out = new Set<NameStat>();
  for (const only of [null, ...FAMILIES.map((_, i) => i)]) {
    for (const s of [...list].sort((a, b) => sum(b.by, only) - sum(a.by, only)).slice(0, keep)) if (sum(s.by, only) > 0) out.add(s);
  }
  return [...out];
};

/** Sliced, so a quarter of a million pins never hold the screen still. */
export function* dashboardJob(pins: Pin[], categories: CategoryRule[], thisYear: number): Generator<void, Dashboard, void> {
  const kinds = new Map<string, KindStat>();
  const countries = new Map<string, NameStat>(), products = new Map<string, NameStat>(), owners = new Map<string, NameStat>();
  const years = Array.from({ length: thisYear - FIRST_YEAR + 1 }, zeros);
  const cells = new Map<number, number>();
  const add = (map: Map<string, NameStat>, key: string, label: string, family: number): void => {
    let s = map.get(key);
    if (!s) map.set(key, (s = { key, label, by: zeros() }));
    s.by[family]++;
  };
  let i = 0;
  for (const pin of pins) {
    if (++i % SLICE === 0) yield;
    const f = familyIndex(pin.category);
    let k = kinds.get(pin.category);
    if (!k) kinds.set(pin.category, (k = { id: pin.category, label: categoryLabel(pin.category, categories), family: f, count: 0, built: 0, planned: 0, gone: 0, unknown: 0, mw: 0, mwPlanned: 0, mwUnknown: 0 }));
    k.count++;
    const fm = pin.frontmatter;
    const raw = fm?.Status ?? fm?.status;
    const state = recordedState(raw);
    k[state]++;
    const mw = typeof fm?.MW === "number" && fm.MW > 0 ? fm.MW : 0;
    if (mw && state !== "gone") k[state === "unknown" ? "mwUnknown" : state === "planned" ? "mwPlanned" : "mw"] += mw;
    for (const c of pin.fields.get("Country") ?? []) add(countries, c.key, c.label, f);
    if (pin.category === "mine" || pin.category === "processing") {
      for (const p of new Set(productsOf(pin))) add(products, p.toLowerCase(), p, f);
    }
    if (pin.category !== "country") {
      const names = ownersOf(fm);
      for (const o of names.length ? names : operatorsOf(fm)) add(owners, o.toLowerCase(), o, f);
    }
    // One with an opening year and no status is taken to have opened.
    if (state === "built" || state === "unknown") {
      const y = yearIn(fm?.Opened ?? fm?.Commissioned ?? fm?.Built);
      if (y !== null && y >= FIRST_YEAR && y <= thisYear) years[y - FIRST_YEAR][f]++;
    }
    const at = cellOf(pin.coord.lat, pin.coord.lon) * FAMILIES.length + f;
    cells.set(at, (cells.get(at) ?? 0) + 1);
  }
  const flat: number[] = [];
  for (const [at, n] of cells) flat.push(Math.floor(at / FAMILIES.length), at % FAMILIES.length, n);
  return {
    version: DASHBOARD_VERSION,
    total: pins.length,
    kinds: [...kinds.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    countries: [...countries.values()].sort((a, b) => sum(b.by) - sum(a.by) || a.label.localeCompare(b.label)),
    products: [...products.values()].sort((a, b) => sum(b.by) - sum(a.by) || a.label.localeCompare(b.label)),
    owners: topPer([...owners.values()], KEEP_OWNERS),
    firstYear: FIRST_YEAR,
    years,
    cells: flat,
  };
}

/** Figures kept from last time, or null when they can't be read or are of an older shape. */
export function cleanDashboard(saved: unknown): Dashboard | null {
  const d = saved as Partial<Dashboard> | null;
  const lists = [d?.kinds, d?.countries, d?.products, d?.owners, d?.years, d?.cells];
  return d && d.version === DASHBOARD_VERSION && typeof d.total === "number" && lists.every(Array.isArray) ? (d as Dashboard) : null;
}

/** The names with the most places in one family or all of them. */
export function leaders(list: NameStat[], only: number | null, n: number): NameStat[] {
  return list.filter((s) => sum(s.by, only) > 0).sort((a, b) => sum(b.by, only) - sum(a.by, only) || a.label.localeCompare(b.label)).slice(0, n);
}

/** Years gathered into runs, so that a chart has a few dozen points and not a hundred and twenty jagged ones. */
export function inRuns(years: number[][], firstYear: number, size: number): { from: number; to: number; by: number[] }[] {
  const out: { from: number; to: number; by: number[] }[] = [];
  years.forEach((by, i) => {
    const y = firstYear + i;
    const last = out[out.length - 1];
    if (last && Math.floor(last.from / size) === Math.floor(y / size)) {
      last.to = y;
      by.forEach((v, f) => (last.by[f] += v));
    } else out.push({ from: y, to: y, by: [...by] });
  });
  return out;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A squarified treemap: a box for each value, in the order given (largest first), filling `w` by `h`. */
export function treemap(values: number[], w: number, h: number): Box[] {
  const total = values.reduce((a, b) => a + b, 0);
  const out: Box[] = [];
  if (total <= 0) return out;
  const areas = values.map((v) => (v / total) * w * h);
  let x = 0, y = 0, i = 0;
  while (i < areas.length) {
    const side = Math.min(w - x, h - y);
    const worst = (n: number, s: number): number => {
      let bad = 0;
      for (let j = i; j < i + n; j++) {
        const long = s / side;
        const other = areas[j] / long;
        bad = Math.max(bad, long / other, other / long);
      }
      return bad;
    };
    let n = 1, s = areas[i];
    while (i + n < areas.length && worst(n + 1, s + areas[i + n]) <= worst(n, s)) s += areas[i + n++];
    const across = w - x >= h - y;
    const thick = side > 0 ? s / side : 0;
    let along = 0;
    for (let j = i; j < i + n; j++) {
      const len = thick > 0 ? areas[j] / thick : 0;
      out.push(across ? { x, y: y + along, w: thick, h: len } : { x: x + along, y, w: len, h: thick });
      along += len;
    }
    if (across) x += thick;
    else y += thick;
    i += n;
  }
  return out;
}

/** 1,234 · 41.2k · 3.1m, for a label with little room. */
export function short(n: number): string {
  if (n < 10_000) return Math.round(n).toLocaleString("en-GB");
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 100_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}m`;
}

/** Megawatts as people say them. */
export function watts(mw: number): string {
  if (mw >= 1_000_000) return `${(mw / 1_000_000).toFixed(1)} TW`;
  if (mw >= 1000) return `${Math.round(mw / 1000).toLocaleString("en-GB")} GW`;
  return `${Math.round(mw).toLocaleString("en-GB")} MW`;
}
