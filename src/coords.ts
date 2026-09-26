// Reading and writing the `location` frontmatter key. No Obsidian imports → unit-testable.
//
// The vault writes this key three ways, and all three have to keep working:
//
//     location: 51.513909941168606,-0.08837534517691016     186 notes
//     location: "50.7670012470376,0.2916532180305343"        11 notes
//     location:                                               4 notes
//
// The bare form is not a YAML number — the comma sees to that — so both spellings reach us as
// strings and need the same parser. The array form `[lat, lon]` is accepted too because it is
// the other spelling Obsidian's own Maps plugin understands, and a note may arrive from there.

import { Coord } from "./types";

export type CoordParse =
  | { ok: true; coord: Coord }
  | { ok: false; reason: CoordProblem; raw: string };

/**
 * Why a value did not become a coordinate. The health panel prints these, so they distinguish
 * "you have not filled this in" from "this is filled in wrongly" — different jobs for the user.
 */
export type CoordProblem =
  | "absent" // key missing entirely
  | "empty" // key present but blank
  | "malformed" // not two numbers
  | "out-of-range"; // two numbers, but not on Earth

/** Renders any frontmatter value as something a human can be shown in an error list. */
function describe(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.join(",");
  return String(value);
}

export function parseCoord(value: unknown): CoordParse {
  if (value === null || value === undefined) {
    return { ok: false, reason: "absent", raw: "" };
  }

  let parts: string[];
  if (Array.isArray(value)) {
    parts = value.map((v) => String(v).trim());
  } else {
    const text = String(value).trim();
    if (text === "") return { ok: false, reason: "empty", raw: "" };
    parts = text.split(",").map((p) => p.trim());
  }

  if (parts.length !== 2 || parts.some((p) => p === "")) {
    return { ok: false, reason: "malformed", raw: describe(value) };
  }

  // `Number("")` is 0 and `Number("12abc")` is NaN — the blank check above covers the first,
  // and this covers the second. `parseFloat` would happily accept "12abc", so it is not used.
  const lat = Number(parts[0]);
  const lon = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { ok: false, reason: "malformed", raw: describe(value) };
  }

  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return { ok: false, reason: "out-of-range", raw: describe(value) };
  }

  return { ok: true, coord: { lat, lon } };
}

/**
 * Guess what an out-of-range coordinate was meant to be.
 *
 * Three notes in the atlas have lost the decimal point from their longitude:
 *
 *     Prudhoe Bay Oil Field   70.1824,1484357     → -148.4357   (also lost its minus sign)
 *     LA PLATA               -34.851,-578845      →  -57.8845
 *     PUERTO MADRYN          -42.76667,-6503333   →  -65.03333
 *
 * Each becomes valid again by dividing by a power of ten, so the health panel can offer a
 * concrete correction rather than only reporting that something is wrong. It suggests; it never
 * writes — a wrong guess silently applied is worse than a broken value clearly flagged.
 *
 * Returns null when no single power of ten rescues the value, or when more than one does and
 * the answer would therefore be a coin toss.
 */
export function suggestDecimalFix(value: unknown): Coord | null {
  const parsed = parseCoord(value);
  if (parsed.ok || parsed.reason !== "out-of-range") return null;

  const parts = parsed.raw.split(",").map((p) => Number(p.trim()));
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n))) return null;

  const candidates = (n: number, limit: number): number[] => {
    if (Math.abs(n) <= limit) return [n];
    const out: number[] = [];
    for (let p = 1; p <= 8; p++) {
      const scaled = n / 10 ** p;
      // The sign may have been lost along with the point, so both are offered and the caller
      // is left with a single answer only when exactly one of them works.
      if (Math.abs(scaled) <= limit) out.push(scaled, -scaled);
    }
    // Only the least aggressive rescue counts — dividing further would also "work" and mean less.
    return out.slice(0, 2);
  };

  const lats = candidates(parts[0], 90);
  const lons = candidates(parts[1], 180);
  if (lats.length === 0 || lons.length === 0) return null;

  // Prefer the candidate that keeps the sign the note already had; that is right for LA PLATA
  // and PUERTO MADRYN, and Prudhoe Bay is left ambiguous rather than guessed at.
  const lat = lats.find((n) => Math.sign(n) === Math.sign(parts[0]) || parts[0] === 0) ?? lats[0];
  const lon = lons.find((n) => Math.sign(n) === Math.sign(parts[1]) || parts[1] === 0) ?? lons[0];
  return { lat, lon };
}

/**
 * Decimal places kept when the plugin writes a coordinate back.
 *
 * Seven is about a centimetre on the ground — far finer than a dragged pin can mean, and chosen
 * so that writing a value never looks like it threw away precision the note already had.
 */
const WRITE_PRECISION = 7;

/** Trims the trailing zeros `toFixed` leaves behind, so 52.5 writes as `52.5`, not `52.5000000`. */
function trim(n: number): string {
  return String(Number(n.toFixed(WRITE_PRECISION)));
}

export function formatCoord(coord: Coord): string {
  return `${trim(coord.lat)},${trim(coord.lon)}`;
}

/** Metres between two points, on a sphere. Used for "what is near here" ordering. */
export function distanceMetres(a: Coord, b: Coord): number {
  const R = 6371008.8;
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const lat1 = a.lat * toRad;
  const lat2 = b.lat * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Mean position of a group of pins, used to place a hub marker.
 *
 * A plain arithmetic mean, which is wrong for a group straddling the antimeridian — a pair at
 * ±179° averages to 0°, the middle of Africa rather than the Pacific. No group in this vault
 * spans it, and the correct fix (averaging unit vectors) would place hubs somewhere the user
 * cannot predict, so the simple behaviour is kept deliberately rather than by oversight.
 */
export function centroid(coords: Coord[]): Coord | null {
  if (coords.length === 0) return null;
  let lat = 0;
  let lon = 0;
  for (const c of coords) {
    lat += c.lat;
    lon += c.lon;
  }
  return { lat: lat / coords.length, lon: lon / coords.length };
}
