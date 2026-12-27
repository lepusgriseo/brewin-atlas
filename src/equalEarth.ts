// The Equal Earth projection (Šavrič, Patterson and Jenny, 2018): a whole world in which every country has its true
// area, so a crowded Europe is not flattered by a stretched one. No Obsidian imports → unit-testable.

const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796;
const M = Math.sqrt(3) / 2;
const RAD = Math.PI / 180;

const yOf = (t: number): number => t * (A1 + A2 * t ** 2 + t ** 6 * (A3 + A4 * t ** 2));
const slope = (t: number): number => A1 + 3 * A2 * t ** 2 + t ** 6 * (7 * A3 + 9 * A4 * t ** 2);

const TOP = yOf(Math.asin(M));
const EDGE = Math.PI / (M * slope(0));
/** Width over height of the whole world. */
export const ASPECT = EDGE / TOP;

/** A place as fractions of the world's box: 0,0 is the top left. */
export function toUnit(lat: number, lon: number): { x: number; y: number } {
  const t = Math.asin(M * Math.sin(lat * RAD));
  return { x: (1 + (lon * RAD * Math.cos(t)) / (M * slope(t)) / EDGE) / 2, y: (1 - yOf(t) / TOP) / 2 };
}

/**
 * A coast that crosses the date line jumps from one edge of the map to the other. Followed past the edge instead, and
 * given again a whole turn away, it is drawn right on both sides. `[lon, lat]` pairs, as GeoJSON has them.
 */
export function unwrap(ring: number[][]): number[][][] {
  let turn = 0, last = ring[0]?.[0] ?? 0;
  const far = new Set<number>();
  const path = ring.map(([lon, lat]) => {
    if (lon - last > 180) turn -= 360;
    else if (lon - last < -180) turn += 360;
    last = lon;
    if (turn !== 0) far.add(turn);
    return [lon + turn, lat];
  });
  return [path, ...Array.from(far, (t) => path.map(([lon, lat]) => [lon - t, lat]))];
}

/** The place under a point of the box, or null outside the world's outline. */
export function fromUnit(x: number, y: number): { lat: number; lon: number } | null {
  const v = (1 - 2 * y) * TOP;
  if (Math.abs(v) > TOP) return null;
  let t = v / A1;
  for (let i = 0; i < 12; i++) t -= (yOf(t) - v) / slope(t);
  const lon = ((2 * x - 1) * EDGE * M * slope(t)) / Math.cos(t) / RAD;
  return Math.abs(lon) <= 180 ? { lat: Math.asin(Math.min(1, Math.max(-1, Math.sin(t) / M))) / RAD, lon } : null;
}
