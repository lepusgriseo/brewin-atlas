// Routes drawn on the map — submarine cables, gas pipelines: reading a route file and deciding which routes a
// tapped place lights up. No Obsidian imports → unit-testable.
//
// A route file is GeoJSON, one feature per route (a cable, or one segment of a pipeline), built by a script outside
// the plugin. Each feature names its note, so nothing here has to match names against note titles — the file
// already says which note a line belongs to.

import { Coord, Pin } from "./types";

export interface Route {
  /** The source's id: TeleGeography's for a cable ("2africa"), GEM's ProjectID for a pipeline segment. */
  id: string;
  name: string;
  /** Vault path of the route's note, or null for one the vault has no note for yet. */
  note: string | null;
  /** "Active", "Operating", "Planned", "Cancelled"… — drawn dashed when not built, faded when gone. */
  status: string | null;
  /** The source's own colour for the route, if it has one (TeleGeography's for cables). */
  colour: string;
  /** Each part is one unbroken line. Routes crossing the date line arrive already split there. */
  parts: Coord[][];
  /** Per part: does it run under the sea? All false when the file does not say. */
  offshore: boolean[];
  /** A kind's own sub-type, if the file gives one: a sea lane's "Major", a power cable's "HVDC", a railway's cargo. */
  type: string | null;
  /** Card rows for a route with no note (disused railway track, say): the file's own facts, in order. */
  facts?: [string, string][];
  /** The vault paths of the places it joins, for a route with no note: an airline route's two airports. */
  ends?: string[];
  /** The place its file is for, when a kind comes as a folder of files, one a country. */
  region?: string;
}

/**
 * Pin fields that name the routes a place belongs to: a cable landing's `Cables:`, a pipeline end's or an LNG
 * terminal's `Pipelines:`, a converter station's `Power cables:`, a mine's or port's `Railways:`, a port's `Shipping routes:`. Matching is by
 * note path, so one field can serve several kinds of route (gas and oil pipelines both use `Pipelines:`).
 */
export const ROUTE_FIELDS = ["Cables", "Pipelines", "Power cables", "Railways", "Shipping routes"];

/** Used for a route whose colour is missing or not a plain hex colour. */
export const DEFAULT_ROUTE_COLOUR = "#808080";

/**
 * Read a route file. Anything malformed is skipped rather than thrown: one bad feature must not leave the map with
 * no routes at all. `properties.offshore` lists the indexes of the parts that lie under the sea.
 * `region` is the place the whole file is for, if it is one of a folder.
 */
export function parseRoutes(text: string, region?: string): Route[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const features = (data as { features?: unknown })?.features;
  if (!Array.isArray(features)) return [];

  const byId = new Map<string, Route>();
  for (const f of features) {
    const props = (f as { properties?: Record<string, unknown> })?.properties;
    const geom = (f as { geometry?: { type?: string; coordinates?: unknown } })?.geometry;
    if (!props || typeof props.id !== "string" || !geom) continue;
    const lines =
      geom.type === "MultiLineString" ? geom.coordinates : geom.type === "LineString" ? [geom.coordinates] : null;
    if (!Array.isArray(lines)) continue;
    const offshoreIdx = new Set(Array.isArray(props.offshore) ? props.offshore.filter((i): i is number => Number.isInteger(i)) : []);

    const parts: Coord[][] = [];
    const offshore: boolean[] = [];
    lines.forEach((line, i) => {
      if (!Array.isArray(line)) return;
      // GeoJSON is [lon, lat]; everything else in the plugin is { lat, lon }.
      const pts = line
        .filter((p): p is [number, number] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
        .map(([lon, lat]) => ({ lat, lon }))
        .filter((c) => Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180);
      if (pts.length < 2) return;
      parts.push(pts);
      offshore.push(offshoreIdx.has(i));
    });
    if (parts.length === 0) continue;

    // A route can arrive as several features; they are one route on the map.
    const existing = byId.get(props.id);
    if (existing) {
      existing.parts.push(...parts);
      existing.offshore.push(...offshore);
      continue;
    }
    const colour = typeof props.colour === "string" && /^#[0-9a-f]{3,8}$/i.test(props.colour) ? props.colour : DEFAULT_ROUTE_COLOUR;
    byId.set(props.id, {
      id: props.id,
      name: typeof props.name === "string" && props.name ? props.name : props.id,
      note: typeof props.note === "string" && props.note ? props.note : null,
      status: typeof props.status === "string" ? props.status : null,
      type: typeof props.type === "string" && props.type ? props.type : null,
      colour,
      parts,
      offshore,
      ...(region ? { region } : {}),
      ...(Array.isArray(props.ends) ? { ends: props.ends.filter((e): e is string => typeof e === "string") } : {}),
      ...(Array.isArray(props.facts)
        ? { facts: props.facts.filter((f): f is [string, string] => Array.isArray(f) && f.length === 2 && f.every((x) => typeof x === "string")) }
        : {}),
    });
  }
  return [...byId.values()];
}

/** Planned, proposed or under construction rather than in service. */
export function isPlannedRoute(route: Route): boolean {
  return /plan|construction|proposed/i.test(route.status ?? "");
}

/** Cancelled, shelved, retired, mothballed or idle: on the record, but carrying nothing. */
export function isGoneRoute(route: Route): boolean {
  return /cancel|shelved|retired|mothball|idle|decommission|abandon|disused|dismantled|closed/i.test(route.status ?? "");
}

/**
 * The routes a pin's note names in `fields` (by default every route field) as route ids, or null when it names none
 * (so the map leaves every route as it is rather than fading them all).
 */
export function routesNamedBy(pin: Pin | undefined, routes: Route[], fields: string | string[] = ROUTE_FIELDS): Set<string> | null {
  const values = [fields].flat().flatMap((f) => pin?.fields.get(f) ?? []);
  if (!values.length) return null;
  const paths = new Set(values.map((v) => v.path).filter((p): p is string => !!p));
  const lit = new Set(routes.filter((r) => r.note && paths.has(r.note)).map((r) => r.id));
  return lit.size > 0 ? lit : null;
}

/** The routes that start or finish at a place, by id. */
export function routesEndingAt(path: string | null, routes: Route[]): Set<string> {
  return new Set(path ? routes.filter((r) => r.ends?.includes(path)).map((r) => r.id) : []);
}

/**
 * The lowest zoom at which a railway of this kind is drawn: main lines from the whole-continent view, the rest as you
 * zoom in. Europe's trams and old trackbeds are hundreds of thousands of points; drawing them while a continent is in
 * view only slows the map down.
 */
export function railMinZoom(type: string | null): number {
  switch (type) {
    case "Dismantled":
    case "Tram":
    case "Funicular":
    case "Monorail":
      return 10;
    case "Disused":
    case "Light rail":
    case "Metro":
      return 9;
    case "Heritage":
      return 8;
    case "Freight only":
      return 7;
    default:
      return 0;
  }
}
