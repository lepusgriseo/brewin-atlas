// The vault's pins as the scenario engine's inputs: who holds what, how big, what is linked to a place.
// No Obsidian imports → unit-testable. Names are matched as the relation schema does: lower-case, a note's title or
// one of its aliases, nothing merged on similarity.

import { Affected, Holding, isLive, Party } from "./scenario";
import type { Pin } from "./types";

const OWNER_KEYS = ["owner", "owners", "operator", "operators"];
const SIZE_KEYS: [string, string][] = [["mw", "MW"], ["capacity mw", "MW"], ["capacity mt", "Mt"], ["production mt", "Mt"]];

function lowered(fm: Record<string, unknown>): Map<string, unknown> {
  return new Map(Object.entries(fm).map(([k, v]) => [k.toLowerCase(), v]));
}

const WHOLE_LINK = /^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]$/;

/** The owner and operator names a record gives, lower-case, each once. */
export function namesIn(fm: Record<string, unknown>): string[] {
  const keys = lowered(fm);
  const out = new Set<string>();
  for (const k of OWNER_KEYS) {
    const raw = keys.get(k);
    for (const v of Array.isArray(raw) ? raw : [raw]) {
      if (typeof v !== "string") continue;
      for (const part of v.split(";")) {
        const text = part.trim();
        const m = WHOLE_LINK.exec(text);
        const name = (m ? m[1].slice(m[1].lastIndexOf("/") + 1) : text).trim().toLowerCase();
        if (name) out.add(name);
      }
    }
  }
  return [...out];
}

export function sizeIn(fm: Record<string, unknown>): { size: number; unit: string; field: string } | null {
  const keys = lowered(fm);
  for (const [k, unit] of SIZE_KEYS) {
    const raw = keys.get(k);
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.replace(/,/g, "")) : NaN;
    if (Number.isFinite(n)) return { size: n, unit, field: Object.keys(fm).find((x) => x.toLowerCase() === k) ?? k };
  }
  return null;
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** "United Kingdom (UK)" → "United Kingdom": the same country is written both ways. */
export const plainCountry = (label: string): string => label.replace(/\s*\([A-Z]{2,3}\)$/, "").trim();

export function countryOf(pin: Pin): string | undefined {
  const link = pin.fields.get("country")?.[0] ?? pin.fields.get("Country")?.[0];
  if (link) return plainCountry(link.label);
  const raw = lowered(pin.frontmatter ?? {}).get("country");
  const first: unknown = Array.isArray(raw) ? (raw as unknown[])[0] : raw;
  return typeof first === "string" ? plainCountry(first.replace(/^\[\[|\]\]$/g, "").split("|").pop() ?? "") || undefined : undefined;
}

export function holdingOf(pin: Pin, kind: string): Holding {
  const fm = pin.frontmatter ?? {};
  const keys = lowered(fm);
  const s = sizeIn(fm);
  return {
    id: pin.path,
    title: pin.title,
    kind,
    country: countryOf(pin),
    ...(s ? { size: s.size, unit: s.unit } : {}),
    trust: text(keys.get("trust")),
    status: text(keys.get("status")),
  };
}

export const groupKey = (h: Pick<Holding, "kind" | "country">): string => `${h.kind}|${h.country ?? ""}`;

/** Every place that names an owner or operator, and every place with a size, read once from the pins. */
export class HoldingsIndex {
  /** Lower-case owner or operator name → what it holds. */
  readonly byName = new Map<string, Holding[]>();
  /** `kind|country` → every working place of that kind there, for alternatives. */
  readonly byGroup = new Map<string, Holding[]>();
  /** `kind|country` → the size of what is working there, for shares. */
  readonly totals: Record<string, number> = {};

  static build(pins: Pin[], kindOf: (pin: Pin) => string): HoldingsIndex {
    const index = new HoldingsIndex();
    for (const pin of pins) {
      const fm = pin.frontmatter;
      if (!fm) continue;
      const names = namesIn(fm);
      const sized = sizeIn(fm) !== null;
      if (!names.length && !sized) continue;
      const h = holdingOf(pin, kindOf(pin));
      for (const name of names) {
        const list = index.byName.get(name);
        if (list) list.push(h);
        else index.byName.set(name, [h]);
      }
      if (h.country && isLive(h.status)) {
        const key = groupKey(h);
        const list = index.byGroup.get(key);
        if (list) list.push(h);
        else index.byGroup.set(key, [h]);
        if (typeof h.size === "number") index.totals[key] = (index.totals[key] ?? 0) + h.size;
      }
    }
    return index;
  }

  /** A company by every name it goes by. */
  party(id: string, title: string, names: string[], country?: string): Party {
    const seen = new Set<string>();
    const holdings: Holding[] = [];
    for (const name of new Set([title.toLowerCase(), ...names.map((n) => n.toLowerCase())])) {
      for (const h of this.byName.get(name) ?? []) {
        if (seen.has(h.id)) continue;
        seen.add(h.id);
        holdings.push(h);
      }
    }
    return { id, title, country, holdings };
  }

  /** What the vault records worldwide for a kind: the sum of its countries. */
  worldTotal(kind: string): number {
    let n = 0;
    for (const [k, v] of Object.entries(this.totals)) if (k.startsWith(`${kind}|`)) n += v;
    return n;
  }
}

/** Places whose own fields link to `path`: a cable that lands there, a plant that names it. */
export function linkedTo(pins: Pin[], path: string, kindOf: (pin: Pin) => string): Affected[] {
  const out: Affected[] = [];
  for (const pin of pins) {
    if (pin.path === path) continue;
    for (const [field, values] of pin.fields) {
      if (field.toLowerCase() === "up" || !values.some((v) => v.path === path)) continue;
      out.push({ id: pin.path, title: pin.title, kind: kindOf(pin), country: countryOf(pin), relation: "link to", via: field.toLowerCase() });
      break;
    }
  }
  return out;
}

/** What `chokepoints()` found passing a place: note paths by network. */
export function passing(routes: Record<string, string[]>, labels: Record<string, string>): Affected[] {
  const out: Affected[] = [];
  for (const [network, notes] of Object.entries(routes)) {
    for (const note of notes) out.push({ id: note, title: note.slice(note.lastIndexOf("/") + 1).replace(/\.md$/, ""), kind: labels[network] ?? network, relation: "pass within 60 km of" });
  }
  return out;
}
