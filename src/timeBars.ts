// The bars above the time slider: how many places opened and how many events each stop holds. No Obsidian imports →
// unit-testable.

export interface TimeBarColumn {
  /** The first and last stop it covers, by position. */
  lo: number;
  hi: number;
  places: number;
  events: number;
}

/** One column per stop, neighbours merged when there are more stops than there is room for. */
export function columnsOf(stops: number[], placeYears: Iterable<number>, eventYears: Iterable<number>, max: number): TimeBarColumn[] {
  const size = Math.max(1, Math.ceil(stops.length / max));
  const out: TimeBarColumn[] = [];
  for (let lo = 0; lo < stops.length; lo += size) out.push({ lo, hi: Math.min(stops.length, lo + size) - 1, places: 0, events: 0 });
  const at = new Map(stops.map((year, i) => [year, out[Math.floor(i / size)]]));
  // A year that is no stop (no date, say) is counted nowhere.
  for (const y of placeYears) {
    const column = at.get(y);
    if (column) column.places++;
  }
  for (const y of eventYears) {
    const column = at.get(y);
    if (column) column.events++;
  }
  return out;
}

/** A bar's height out of `full`: by square root, or recent years would flatten the rest. Anything at all shows. */
export function barHeight(n: number, most: number, full: number): number {
  return n > 0 ? Math.max(1.5, Math.sqrt(n / most) * full) : 0;
}
