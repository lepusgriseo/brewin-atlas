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

/**
 * Group points that fall within `radius` screen pixels of each other at this zoom.
 *
 * A fixed grid rather than true nearest-neighbour clustering. It is O(n), it is stable — the
 * same input always gives the same output, so pins do not reshuffle when an unrelated note
 * changes — and its one visible flaw, that two pins either side of a cell boundary stay apart,
 * costs the user a single extra zoom step to resolve.
 */
export function clusterBy<T>(
  items: T[],
  coordOf: (item: T) => Coord,
  zoom: number,
  radius: number
): Cluster<T>[] {
  if (radius <= 0 || items.length === 0) {
    return items.map((item) => ({ coord: coordOf(item), members: [item] }));
  }

  const cells = new Map<string, { sumX: number; sumY: number; members: T[] }>();
  for (const item of items) {
    const p = project(coordOf(item), zoom);
    const key = `${Math.floor(p.x / radius)}:${Math.floor(p.y / radius)}`;
    const cell = cells.get(key) ?? { sumX: 0, sumY: 0, members: [] };
    cell.sumX += p.x;
    cell.sumY += p.y;
    cell.members.push(item);
    cells.set(key, cell);
  }

  const out: Cluster<T>[] = [];
  for (const cell of cells.values()) {
    // A lone pin keeps its exact position — rounding it to a cell centre would move a pin the
    // user placed by hand, which they would notice and rightly object to.
    if (cell.members.length === 1) {
      out.push({ coord: coordOf(cell.members[0]), members: cell.members });
      continue;
    }
    out.push({
      coord: unproject({ x: cell.sumX / cell.members.length, y: cell.sumY / cell.members.length }, zoom),
      members: cell.members,
    });
  }
  return out;
}
