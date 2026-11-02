// Submarine cable routes: reading the route file and deciding which cables a tapped place lights up.
// No Obsidian imports → unit-testable.
//
// The routes are TeleGeography's drawn lines, one GeoJSON feature per cable, built from their Submarine
// Cable Map by a script outside the plugin. Each feature names the cable's note, so nothing here has to
// match cable names against note titles — the file already says which note a line belongs to.

import { Coord, Pin } from "./types";

export interface CableRoute {
  /** TeleGeography's id ("2africa"). */
  id: string;
  name: string;
  /** Vault path of the cable's note, or null for a cable the vault has no note for yet. */
  note: string | null;
  /** "Active" or "Planned", from the note. A planned cable is drawn dashed. */
  status: string | null;
  /** TeleGeography's own colour for the cable, so neighbours on the map can be told apart. */
  colour: string;
  /** Each part is one unbroken line. Routes crossing the date line arrive already split there. */
  parts: Coord[][];
}

/** Used for a route whose colour is missing or not a plain hex colour. */
export const DEFAULT_CABLE_COLOUR = "#808080";

/**
 * Read a route file. Anything malformed is skipped rather than thrown: one bad feature must not leave
 * the map with no cables at all.
 */
export function parseCableRoutes(text: string): CableRoute[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const features = (data as { features?: unknown })?.features;
  if (!Array.isArray(features)) return [];

  const byId = new Map<string, CableRoute>();
  for (const f of features) {
    const props = (f as { properties?: Record<string, unknown> })?.properties;
    const geom = (f as { geometry?: { type?: string; coordinates?: unknown } })?.geometry;
    if (!props || typeof props.id !== "string" || !geom) continue;
    const lines =
      geom.type === "MultiLineString" ? geom.coordinates : geom.type === "LineString" ? [geom.coordinates] : null;
    if (!Array.isArray(lines)) continue;

    const parts: Coord[][] = [];
    for (const line of lines) {
      if (!Array.isArray(line)) continue;
      // GeoJSON is [lon, lat]; everything else in the plugin is { lat, lon }.
      const pts = line
        .filter((p): p is [number, number] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
        .map(([lon, lat]) => ({ lat, lon }))
        .filter((c) => Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180);
      if (pts.length >= 2) parts.push(pts);
    }
    if (parts.length === 0) continue;

    // A cable can arrive as several features; they are one cable on the map.
    const existing = byId.get(props.id);
    if (existing) {
      existing.parts.push(...parts);
      continue;
    }
    const colour = typeof props.colour === "string" && /^#[0-9a-f]{3,8}$/i.test(props.colour) ? props.colour : DEFAULT_CABLE_COLOUR;
    byId.set(props.id, {
      id: props.id,
      name: typeof props.name === "string" && props.name ? props.name : props.id,
      note: typeof props.note === "string" && props.note ? props.note : null,
      status: typeof props.status === "string" ? props.status : null,
      colour,
      parts,
    });
  }
  return [...byId.values()];
}

/** Planned (or under construction) rather than in service. */
export function isPlannedCable(route: CableRoute): boolean {
  return /plan|construction|proposed/i.test(route.status ?? "");
}

/**
 * The cables a pin's note names in its `Cables:` field — a cable landing's — as route ids, or null when
 * the pin names none (so the map leaves every cable as it is rather than fading them all).
 */
export function cablesLandingAt(pin: Pin | undefined, routes: CableRoute[], field = "Cables"): Set<string> | null {
  const values = pin?.fields.get(field);
  if (!values?.length) return null;
  const paths = new Set(values.map((v) => v.path).filter((p): p is string => !!p));
  const lit = new Set(routes.filter((r) => r.note && paths.has(r.note)).map((r) => r.id));
  return lit.size > 0 ? lit : null;
}
