// Merging pins that would otherwise sit on top of each other. No Obsidian and no Leaflet
// imports → unit-testable.
//
// 194 pins never needs a heavyweight clustering library, but they are not spread evenly: fifteen
// Austrian ports and twenty-five Australian ones collapse into a few pixels at world zoom, and a
// pin you cannot click is a pin you do not have.
//
// The projection here is Web Mercator, matching Leaflet's default CRS, because clustering has to
// happen in the space the user is actually looking at — two points a degree apart in Norway are
// far closer on screen than two points a degree apart in Kenya.

import { Coord } from "./types";

export interface Cluster<T> {
  /** Its cell in the grid: the same cluster at the same zoom has the same one. */
  key: number;
  /** Where to draw. The mean of the members, in pixel space, projected back to a coordinate. */
  coord: Coord;
  members: T[];
}

const TILE = 256;

/** Web Mercator, in pixels at the given zoom. Leaflet's `project`, without needing a map. */
export function project(coord: Coord, zoom: number): { x: number; y: number } {
  const scale = TILE * 2 ** zoom;
  const sinLat = Math.sin((coord.lat * Math.PI) / 180);
  // Clamped because the poles project to infinity, and Natural Earth's bbox reaches -89.999.
  const clamped = Math.max(-0.9999, Math.min(0.9999, sinLat));
  return {
    x: scale * (0.5 + coord.lon / 360),
    y: scale * (0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI)),
  };
}

export function unproject(point: { x: number; y: number }, zoom: number): Coord {
  const scale = TILE * 2 ** zoom;
  const lon = (point.x / scale - 0.5) * 360;
  const n = Math.PI * (1 - (2 * point.y) / scale);
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
  return { lat, lon };
}

/** Where each of a list's points falls on a map one unit wide, kept for as long as the list is. */
interface Unit {
  x: Float64Array;
  y: Float64Array;
}
const units = new WeakMap<object, Unit>();

/** The sines and logarithms are most of clustering's cost and the same at every zoom, so each list pays them once. */
function unitsOf<T>(items: T[], coordOf: (item: T) => Coord): Unit {
  const known = units.get(items);
  if (known && known.x.length === items.length) return known;
  const x = new Float64Array(items.length), y = new Float64Array(items.length);
  for (let i = 0; i < items.length; i++) {
    const p = project(coordOf(items[i]), 0);
    x[i] = p.x / TILE;
    y[i] = p.y / TILE;
  }
  const unit = { x, y };
  units.set(items, unit);
  return unit;
}

/** Wide enough that a row of cells at the deepest zoom cannot run into the next. */
const ROW = 2 ** 26;

/**
 * Group points that fall within `radius` screen pixels of each other at this zoom.
 *
 * A fixed grid rather than true nearest-neighbour clustering. It is O(n), it is stable — the
 * same input always gives the same output, so pins do not reshuffle when an unrelated note
 * changes — and its one visible flaw, that two pins either side of a cell boundary stay apart,
 * costs the user a single extra zoom step to resolve.
 *
 * With a `view`, only the cells that touch it are gathered, and `keep`'s. A cell is taken whole or not at all, so a
 * cluster never changes as the map pans.
 */
export function clusterBy<T>(
  items: T[],
  coordOf: (item: T) => Coord,
  zoom: number,
  radius: number,
  view?: View,
  keep?: Coord | null
): Cluster<T>[] {
  if (radius <= 0 || items.length === 0) {
    return items.map((item, i) => ({ key: i, coord: coordOf(item), members: [item] })).filter((c) => !view || inView(c.coord, view) || c.coord === keep);
  }

  const { x, y } = unitsOf(items, coordOf);
  const scale = (TILE * 2 ** zoom) / radius;
  const keyAt = (ux: number, uy: number) => Math.floor(ux * scale) * ROW + Math.floor(uy * scale);

  // The view's edges as cells. It can cover up to three copies of the world (see `inView`).
  let spans: [number, number][] | null = null;
  let top = -Infinity, bottom = Infinity;
  let keepKey = NaN;
  if (view) {
    top = Math.floor((project({ lat: Math.min(view.north, 89), lon: 0 }, 0).y / TILE) * scale);
    bottom = Math.floor((project({ lat: Math.max(view.south, -89), lon: 0 }, 0).y / TILE) * scale);
    if (view.east - view.west < 360) {
      spans = [-1, 0, 1].map((copy) => [Math.floor((0.5 + view.west / 360 + copy) * scale), Math.floor((0.5 + view.east / 360 + copy) * scale)]);
      spans = spans.filter(([a, b]) => b >= 0 && a <= scale);
    }
    if (keep) {
      const p = project(keep, 0);
      keepKey = keyAt(p.x / TILE, p.y / TILE);
    }
  }

  const cells = new Map<number, { sumX: number; sumY: number; members: T[] }>();
  for (let i = 0; i < items.length; i++) {
    const cy = Math.floor(y[i] * scale), cx = Math.floor(x[i] * scale);
    const key = cx * ROW + cy;
    if (view && key !== keepKey) {
      if (cy < top || cy > bottom) continue;
      if (spans && !spans.some(([a, b]) => cx >= a && cx <= b)) continue;
    }
    const cell = cells.get(key);
    if (cell) {
      cell.sumX += x[i];
      cell.sumY += y[i];
      cell.members.push(items[i]);
    } else cells.set(key, { sumX: x[i], sumY: y[i], members: [items[i]] });
  }

  const out: Cluster<T>[] = [];
  for (const [key, cell] of cells) {
    // A lone pin keeps its exact position — rounding it to a cell centre would move a pin the
    // user placed by hand, which they would notice and rightly object to.
    if (cell.members.length === 1) {
      out.push({ key, coord: coordOf(cell.members[0]), members: cell.members });
      continue;
    }
    const n = cell.members.length;
    out.push({ key, coord: unproject({ x: (cell.sumX / n) * TILE, y: (cell.sumY / n) * TILE }, 0), members: cell.members });
  }
  return out;
}

/** The part of the map on screen, in degrees. West may exceed east's range when the view crosses ±180°. */
export interface View {
  south: number;
  west: number;
  north: number;
  east: number;
}

/**
 * Is this point inside the view? Longitude is tried in all three world copies, because with
 * `worldCopyJump` the view can run past the date line (west 150°, east 250°) while every pin is
 * stored between -180° and 180°.
 */
export function inView(coord: Coord, view: View): boolean {
  if (coord.lat < view.south || coord.lat > view.north) return false;
  if (view.east - view.west >= 360) return true;
  return [coord.lon, coord.lon + 360, coord.lon - 360].some((lon) => lon >= view.west && lon <= view.east);
}

/** The view grown by `fraction` of its own size on every side, so a short pan needs no redraw. */
export function padView(view: View, fraction: number): View {
  const dLat = (view.north - view.south) * fraction;
  const dLon = (view.east - view.west) * fraction;
  return { south: view.south - dLat, west: view.west - dLon, north: view.north + dLat, east: view.east + dLon };
}

/** Does `outer` cover all of `inner`? */
export function coversView(outer: View, inner: View): boolean {
  if (outer.east - outer.west >= 360) return inner.south >= outer.south && inner.north <= outer.north;
  return inner.south >= outer.south && inner.north <= outer.north && inner.west >= outer.west && inner.east <= outer.east;
}
