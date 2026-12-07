// Map tiles kept on this device: which tiles an area needs, how long one may be reused, and which to let go when
// there are too many. No Obsidian and no Leaflet imports → unit-testable.
//
// Two different things, under two different rules:
//
//   the cache        what you have looked at, kept and reused. Every tile server wants this, and OpenStreetMap's
//                    policy requires it.
//   a saved area     every tile of an area fetched ahead of time. OpenStreetMap's own server forbids it outright
//                    ("Offline use is not permitted on tile.openstreetmap.org"), so it is offered only for a
//                    server you say allows it, and never for that one.

import { View } from "./cluster";

export interface TileId {
  z: number;
  x: number;
  y: number;
}

/** An area of the map saved on this device. */
export interface SavedArea {
  name: string;
  area: View;
  minZoom: number;
  maxZoom: number;
  /** Which tile server it came from: a different one's tiles are a different map. */
  server: string;
  tiles: number;
  /** When it was saved, in ms. */
  saved: number;
}

/** A tile in the cache, as far as deciding what to drop is concerned. */
export interface CachedTile {
  key: string;
  size: number;
  /** When it was last shown, in ms. */
  used: number;
}

const DAY = 86_400_000;
/** "Cache each tile for at least 7 days" where the server's headers do not say. */
export const DEFAULT_FRESH_MS = 7 * DAY;
/** Web Mercator stops here. */
const MAX_LAT = 85.0511;
/** The most tiles one saved area may take. */
export const AREA_LIMIT = 4000;
/** A raster tile's usual size, for telling the reader what an area will cost. */
export const TYPICAL_TILE_BYTES = 18_000;

function column(lon: number, z: number): number {
  return Math.floor(((lon + 180) / 360) * 2 ** z);
}

function row(lat: number, z: number): number {
  const r = (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
  return Math.max(0, Math.min(2 ** z - 1, y));
}

function range(area: View, z: number): { x0: number; columns: number; y0: number; rows: number } {
  const x0 = column(area.west, z);
  const y0 = row(area.north, z);
  return {
    x0,
    // An area running past the date line carries on in the next copy of the world, but never round it twice.
    columns: Math.min(2 ** z, column(area.east, z) - x0 + 1),
    y0,
    rows: row(area.south, z) - y0 + 1,
  };
}

export function countTiles(area: View, minZoom: number, maxZoom: number): number {
  let n = 0;
  for (let z = minZoom; z <= maxZoom; z++) {
    const r = range(area, z);
    n += r.columns * r.rows;
  }
  return n;
}

/** Every tile an area needs, the widest zooms first, so a save stopped half-way still shows the whole area. */
export function tilesFor(area: View, minZoom: number, maxZoom: number): TileId[] {
  const out: TileId[] = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const world = 2 ** z;
    const r = range(area, z);
    for (let i = 0; i < r.columns; i++) {
      for (let j = 0; j < r.rows; j++) out.push({ z, x: (((r.x0 + i) % world) + world) % world, y: r.y0 + j });
    }
  }
  return out;
}

export function coversTile(saved: SavedArea, t: TileId): boolean {
  if (t.z < saved.minZoom || t.z > saved.maxZoom) return false;
  const world = 2 ** t.z;
  const r = range(saved.area, t.z);
  if (t.y < r.y0 || t.y >= r.y0 + r.rows) return false;
  return (((t.x - r.x0) % world) + world) % world < r.columns;
}

/** The deepest zoom an area can be saved to without passing the limit. */
export function deepestZoom(area: View, minZoom: number, limit = AREA_LIMIT, max = 19): number {
  let z = minZoom;
  while (z < max && countTiles(area, minZoom, z + 1) <= limit) z++;
  return z;
}

/** OpenStreetMap's own tile servers, which allow a cache but not saving areas. */
export function isOpenStreetMap(url: string): boolean {
  const host = /^https?:\/\/([^/:]+)/i.exec(url.replace(/\{s\}/g, "a"))?.[1].toLowerCase() ?? "";
  return /(^|\.)(openstreetmap\.(org|de|fr)|osm\.org)$/.test(host);
}

/** Whether areas may be saved from this server, given what the user has said about it. */
export function canSaveAreas(url: string, declared: boolean): boolean {
  return declared && !isOpenStreetMap(url);
}

/** Short name for a server, to keep one server's tiles apart from another's. */
export function serverKey(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/[?#].*$/, "");
}

/** When a tile has to be asked for again, from the headers it came with. */
export function freshUntil(headers: Record<string, string>, now: number): number {
  const get = (name: string) => Object.entries(headers).find(([k]) => k.toLowerCase() === name)?.[1] ?? "";
  const maxAge = /max-age=(\d+)/i.exec(get("cache-control"));
  if (maxAge) return now + Math.max(0, Number(maxAge[1]) - (Number(get("age")) || 0)) * 1000;
  const expires = Date.parse(get("expires"));
  if (Number.isFinite(expires) && expires > now) return expires;
  return now + DEFAULT_FRESH_MS;
}

/** The tiles to drop to get under the cap: the longest unseen first, never one a saved area holds. */
export function tilesToDrop(tiles: CachedTile[], capBytes: number, isKept: (key: string) => boolean): string[] {
  let total = 0;
  const loose: CachedTile[] = [];
  for (const t of tiles) {
    if (isKept(t.key)) continue;
    total += t.size;
    loose.push(t);
  }
  if (total <= capBytes) return [];
  loose.sort((a, b) => a.used - b.used);
  const out: string[] = [];
  // A little past the cap, so that the next tile in does not set it off again.
  for (const t of loose) {
    if (total <= capBytes * 0.9) break;
    out.push(t.key);
    total -= t.size;
  }
  return out;
}

export const tileKey = (server: string, t: TileId): string => `${server}|${t.z}/${t.x}/${t.y}`;

export function parseTileKey(key: string): { server: string; tile: TileId } | null {
  const m = /^(.*)\|(\d+)\/(\d+)\/(\d+)$/.exec(key);
  return m ? { server: m[1], tile: { z: Number(m[2]), x: Number(m[3]), y: Number(m[4]) } } : null;
}

/** Is a cached tile part of any saved area? */
export function keptBy(areas: SavedArea[], key: string): boolean {
  const k = parseTileKey(key);
  return !!k && areas.some((a) => a.server === k.server && coversTile(a, k.tile));
}

export function formatBytes(n: number): string {
  if (n < 1_000_000) return `${Math.round(n / 1000)} KB`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)} MB`;
}
