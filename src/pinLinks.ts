// Which places name a note in their properties: a company's sites. No Obsidian imports → unit-testable.

import { Pin } from "./types";

/** How many places name each note, in any property. A place naming it twice (owner and operator) counts once. */
export function countLinks(pins: Pin[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const pin of pins) {
    const own: string[] = [];
    for (const values of pin.fields.values()) {
      for (const v of values) {
        if (!v.path || own.includes(v.path)) continue;
        own.push(v.path);
        out.set(v.path, (out.get(v.path) ?? 0) + 1);
      }
    }
  }
  return out;
}

export function pinsLinking(pins: Pin[], path: string): Pin[] {
  return pins.filter((p) => [...p.fields.values()].some((values) => values.some((v) => v.path === path)));
}
