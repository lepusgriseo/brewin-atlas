// What the map needs to draw without reading every pin: cluster counts for the zooms where pins are too many to
// show one by one, and the pins themselves in small areas for the zooms where they are not. No Obsidian imports →
// unit-testable.

import { inView, project, unproject, View } from "./cluster";
import { frontmatterLinks } from "./dataPins";
import { normalizeLinkpath, fieldNameOf } from "./frontmatter";
import { PinState } from "./pinState";
import { stateOf } from "./trust";
import { Coord, LinkValue, Pin } from "./types";

export const CACHE_VERSION = 1;
/** Up to this zoom the map draws counts; beyond it, the pins of the areas in view. */
export const OVERVIEW_MAX_ZOOM = 8;
/** A larger area is cut in four. */
export const AREA_PINS = 1500;
const AREA_MAX_DEPTH = 14;

/** A count in one grid cell of one kind: [cellX, cellY, kind, count, unverified, sumX, sumY], x and y 0…1. */
export type Cell = [number, number, number, number, number, number, number];

/** [path, title, kind, lat, lon, tags, state, facts, data] */
export type AreaPin = [string, string, number, number, number, string[], PinState, Record<string, unknown>, 0 | 1];

export interface CacheMeta {
  version: number;
  signature: string;
  kinds: string[];
  /** Pins of each kind, in `kinds`' order. */
  counts: number[];
  /** Areas holding pins, as "depth/x/y". */
  areas: string[];
  radius: number;
  total: number;
  /** The home screen's figures, as they were. */
  home?: unknown;
}

export interface MapCache {
  meta: CacheMeta;
  overview: Cell[][];
  areas: Map<string, AreaPin[]>;
}

const unit = (c: Coord): { x: number; y: number } => {
  const p = project(c, 0);
  return { x: p.x / 256, y: p.y / 256 };
};

const cellsAcross = (zoom: number, radius: number): number => (256 * 2 ** zoom) / Math.max(1, radius);

/** Pins handled between turns given back to the app. */
const SLICE = 4000;

/** Run a sliced job to its end at once: for tests and anything with no screen to keep alive. */
export function finish<T>(job: Generator<void, T, void>): T {
  for (;;) {
    const step = job.next();
    if (step.done) return step.value;
  }
}

/** Changes when anything the cache holds would. Order of pins does not matter. */
export function* signatureOf(pins: Pin[], keep: string[]): Generator<void, string, void> {
  let sum = 0;
  let done = 0;
  for (const p of pins) {
    if (++done % SLICE === 0) yield;
    let h = 0x811c9dc5;
    const add = (s: string) => {
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    };
    add(p.path);
    add(p.category);
    add(`${p.coord.lat},${p.coord.lon},${p.state ?? ""}`);
    for (const k of keep) {
      const v = p.frontmatter?.[k];
      if (v !== undefined) add(typeof v === "string" ? v : JSON.stringify(v));
    }
    sum = (sum + (h >>> 0)) % Number.MAX_SAFE_INTEGER;
  }
  return `${CACHE_VERSION}:${pins.length}:${sum.toString(36)}`;
}

/** `keep` names the frontmatter a card shows; the rest is left in the notes. */
export function* buildCache(pins: Pin[], keep: string[], radius: number, signature: string): Generator<void, MapCache, void> {
  const kinds: string[] = [];
  const counts: number[] = [];
  const kindAt = new Map<string, number>();
  const overview = Array.from({ length: OVERVIEW_MAX_ZOOM + 1 }, () => new Map<string, Cell>());
  const placed: { x: number; y: number; pin: AreaPin }[] = [];
  let done = 0;
  for (const p of pins) {
    if (++done % SLICE === 0) yield;
    let kind = kindAt.get(p.category);
    if (kind === undefined) {
      kind = kinds.push(p.category) - 1;
      counts.push(0);
      kindAt.set(p.category, kind);
    }
    counts[kind]++;
    const u = unit(p.coord);
    const doubtful = stateOf(p.frontmatter) === "unverified" ? 1 : 0;
    for (let z = 0; z <= OVERVIEW_MAX_ZOOM; z++) {
      const scale = cellsAcross(z, radius);
      const cx = Math.floor(u.x * scale), cy = Math.floor(u.y * scale);
      const key = `${cx},${cy},${kind}`;
      const cell = overview[z].get(key);
      if (cell) {
        cell[3]++;
        cell[4] += doubtful;
        cell[5] += u.x;
        cell[6] += u.y;
      } else overview[z].set(key, [cx, cy, kind, 1, doubtful, u.x, u.y]);
    }
    const facts: Record<string, unknown> = {};
    for (const k of keep) if (p.frontmatter?.[k] !== undefined) facts[k] = p.frontmatter[k];
    placed.push({ ...u, pin: [p.path, p.title, kind, p.coord.lat, p.coord.lon, p.tags, p.state ?? "built", facts, p.data ? 1 : 0] });
  }

  const areas = new Map<string, AreaPin[]>();
  const cut = (list: typeof placed, depth: number, x: number, y: number): void => {
    if (!list.length) return;
    if (list.length <= AREA_PINS || depth >= AREA_MAX_DEPTH) {
      areas.set(`${depth}/${x}/${y}`, list.map((p) => p.pin));
      return;
    }
    const n = 2 ** (depth + 1);
    const quarters: (typeof placed)[] = [[], [], [], []];
    for (const p of list) {
      const right = Math.floor(p.x * n) - x * 2 > 0 ? 1 : 0;
      const down = Math.floor(p.y * n) - y * 2 > 0 ? 1 : 0;
      quarters[down * 2 + right].push(p);
    }
    quarters.forEach((q, i) => cut(q, depth + 1, x * 2 + (i % 2), y * 2 + Math.floor(i / 2)));
  };
  cut(placed, 0, 0, 0);

  return {
    meta: { version: CACHE_VERSION, signature, kinds, counts, areas: [...areas.keys()], radius, total: pins.length },
    overview: overview.map((m) => [...m.values()]),
    areas,
  };
}

/** The areas that touch the view, in any of the world's copies. */
export function areasIn(areas: string[], view: View): string[] {
  const top = unit({ lat: Math.min(view.north, 85), lon: 0 }).y;
  const bottom = unit({ lat: Math.max(view.south, -85), lon: 0 }).y;
  const west = 0.5 + view.west / 360, east = 0.5 + view.east / 360;
  return areas.filter((key) => {
    const [depth, x, y] = key.split("/").map(Number);
    const size = 1 / 2 ** depth;
    if ((y + 1) * size < top || y * size > bottom) return false;
    return east - west >= 1 || [-1, 0, 1].some((copy) => (x + 1) * size + copy >= west && x * size + copy <= east);
  });
}

export interface SummaryCluster {
  key: string;
  coord: Coord;
  count: number;
  unverified: number;
  /** The kind most of them are, and whether that is a clear majority. */
  kind: string;
  mixed: boolean;
}

/** One zoom's cells, narrowed to the kinds switched on and the view. */
export function summaryIn(cells: Cell[], meta: CacheMeta, on: Set<string>, view: View): SummaryCluster[] {
  const merged = new Map<string, { n: number; u: number; x: number; y: number; top: number; kind: number }>();
  for (const [cx, cy, kind, n, u, x, y] of cells) {
    if (!on.has(meta.kinds[kind])) continue;
    const key = `${cx},${cy}`;
    const m = merged.get(key);
    if (!m) merged.set(key, { n, u, x, y, top: n, kind });
    else {
      m.n += n;
      m.u += u;
      m.x += x;
      m.y += y;
      if (n > m.top) {
        m.top = n;
        m.kind = kind;
      }
    }
  }
  const out: SummaryCluster[] = [];
  for (const [key, m] of merged) {
    const coord = unproject({ x: (m.x / m.n) * 256, y: (m.y / m.n) * 256 }, 0);
    if (!inView(coord, view)) continue;
    out.push({ key, coord, count: m.n, unverified: m.u, kind: meta.kinds[m.kind], mixed: m.top < m.n * 0.6 });
  }
  return out;
}

/** An area's pin as the map draws it. Links resolve through `resolve`, as the card needs them. */
export function pinOf(a: AreaPin, meta: CacheMeta, resolve: (link: string, from: string) => string | null): Pin {
  const [path, title, kind, lat, lon, tags, state, facts, data] = a;
  const fields = new Map<string, LinkValue[]>();
  for (const l of frontmatterLinks(facts)) {
    const field = fieldNameOf(l.key);
    const list = fields.get(field) ?? [];
    list.push({ key: normalizeLinkpath(l.link), label: (l.displayText || l.link).trim(), path: resolve(l.link, path) });
    fields.set(field, list);
  }
  return { path, title, coord: { lat, lon }, category: meta.kinds[kind], tags, fields, state, frontmatter: facts, ...(data ? { data: true } : {}) };
}
