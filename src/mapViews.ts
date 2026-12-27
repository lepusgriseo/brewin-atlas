// Saved map views: which pins and routes are drawn, and the area of the world they are drawn over, under a name.
// No Obsidian and no Leaflet imports → unit-testable.
//
// The area is kept as its edges rather than a zoom level, so a view saved on a desktop shows the same ground on a
// phone: the map works out the zoom that fits the screen it is on.

import { View } from "./cluster";
import { emptyFilterState } from "./facets";
import { TimeFilter, cleanTime } from "./timeline";
import { Coord, FilterState } from "./types";

export interface SavedMapView {
  name: string;
  centre: Coord;
  area: View;
  /** Field → chosen value keys, as the filter panel holds them. */
  selections: Record<string, string[]>;
  focusPath: string | null;
  hops: number;
  /** "Show all pins", on a map that starts empty. */
  showAll: boolean;
  /** The kinds of route switched on. */
  routes: string[];
  /** The year, if the time slider was up. */
  time?: TimeFilter;
}

/** What a map is showing, in the terms a saved view keeps. */
export interface MapNow {
  state: FilterState;
  centre: Coord;
  area: View;
  routes: string[];
}

export function captureView(name: string, now: MapNow): SavedMapView {
  const selections: Record<string, string[]> = {};
  for (const [field, keys] of now.state.selections) if (keys.size > 0) selections[field] = [...keys].sort();
  return {
    name: name.trim(),
    centre: { ...now.centre },
    area: { ...now.area },
    selections,
    focusPath: now.state.focusPath,
    hops: now.state.hops,
    showAll: now.state.showAll === true,
    routes: [...now.routes].sort(),
    ...(now.state.time ? { time: { ...now.state.time } } : {}),
  };
}

/** The filters a saved view puts back. Following the open note is how you are working, not part of the view. */
export function stateOf(view: SavedMapView, followActive = false): FilterState {
  return {
    ...emptyFilterState(view.hops),
    selections: new Map(Object.entries(view.selections).map(([f, keys]) => [f, new Set(keys)])),
    focusPath: view.focusPath,
    followActive,
    ...(view.showAll ? { showAll: true } : {}),
    ...(view.time ? { time: { ...view.time } } : {}),
  };
}

const layersKey = (v: SavedMapView) =>
  JSON.stringify([
    Object.entries(v.selections)
      .map(([f, keys]) => [f, [...keys].sort()])
      .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    v.focusPath,
    v.focusPath ? v.hops : 0,
    v.showAll,
    [...v.routes].sort(),
    v.time ? [v.time.year, v.time.mode, v.time.undated, v.time.events !== false, v.time.span ?? 1] : null,
  ]);

/** Is the map showing this view now: the same layers, over much the same ground? */
export function isShowing(view: SavedMapView, now: MapNow): boolean {
  const current = captureView(view.name, now);
  if (layersKey(view) !== layersKey(current)) return false;
  const height = view.area.north - view.area.south;
  const width = view.area.east - view.area.west;
  // A different screen shows more of one axis, so one of the two spans has to be close, not both.
  const ratio = (a: number, b: number) => a / b > 0.6 && a / b < 1.7;
  const near =
    Math.abs(view.centre.lat - now.centre.lat) <= height * 0.2 && Math.abs(view.centre.lon - now.centre.lon) <= width * 0.2;
  return near && (ratio(now.area.north - now.area.south, height) || ratio(now.area.east - now.area.west, width));
}

/** Add a view, or replace the one with the same name (capitals aside), keeping its place in the row. */
export function putView(views: SavedMapView[], view: SavedMapView): SavedMapView[] {
  const key = view.name.toLowerCase();
  const at = views.findIndex((v) => v.name.toLowerCase() === key);
  return at < 0 ? [...views, view] : views.map((v, i) => (i === at ? view : v));
}

/** Rename, refusing a blank name or one another view already has. Null when refused. */
export function renameView(views: SavedMapView[], from: string, to: string): SavedMapView[] | null {
  const name = to.trim();
  if (!name || views.some((v) => v.name !== from && v.name.toLowerCase() === name.toLowerCase())) return null;
  return views.map((v) => (v.name === from ? { ...v, name } : v));
}

/** Move a view one place along the row. */
export function moveView(views: SavedMapView[], name: string, by: -1 | 1): SavedMapView[] {
  const i = views.findIndex((v) => v.name === name);
  const j = i + by;
  if (i < 0 || j < 0 || j >= views.length) return views;
  const out = [...views];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

const isNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const isObject = (o: unknown): o is Record<string, unknown> => typeof o === "object" && o !== null && !Array.isArray(o);
const strings = (a: unknown): string[] => (Array.isArray(a) ? a.filter((s): s is string => typeof s === "string") : []);

/** Saved views as read from the settings file: anything without a name or an area is dropped. */
export function cleanViews(raw: unknown): SavedMapView[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedMapView[] = [];
  for (const v of raw) {
    if (!isObject(v) || typeof v.name !== "string" || !v.name.trim()) continue;
    const { centre, area } = v;
    if (!isObject(centre) || !isNum(centre.lat) || !isNum(centre.lon)) continue;
    if (!isObject(area) || !isNum(area.south) || !isNum(area.west) || !isNum(area.north) || !isNum(area.east)) continue;
    if (area.north <= area.south || area.east <= area.west) continue;
    if (out.some((o) => o.name.toLowerCase() === (v.name as string).trim().toLowerCase())) continue;
    const selections: Record<string, string[]> = {};
    for (const [f, keys] of Object.entries(isObject(v.selections) ? v.selections : {})) {
      const list = strings(keys);
      if (list.length > 0) selections[f] = list;
    }
    const time = cleanTime(v.time);
    out.push({
      name: v.name.trim(),
      centre: { lat: centre.lat, lon: centre.lon },
      area: { south: area.south, west: area.west, north: area.north, east: area.east },
      selections,
      focusPath: typeof v.focusPath === "string" ? v.focusPath : null,
      hops: isNum(v.hops) ? v.hops : 2,
      showAll: v.showAll === true,
      routes: strings(v.routes),
      ...(time ? { time } : {}),
    });
  }
  return out;
}
