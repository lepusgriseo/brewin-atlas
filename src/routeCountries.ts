// Which countries a route belongs to, so that choosing a country narrows the lines on the map as well as the pins.
// No Obsidian imports → unit-testable.
//
// Nothing is worked out from the line's shape. A route belongs to the countries its own data names: the places it
// joins, its note's `Country:`, the places that name it, its file's own facts, or the country its file is for.

import { normalizeLinkpath } from "./frontmatter";
import { Route } from "./routes";
import { Pin } from "./types";

/** The property a place or a route names its country in. */
export const COUNTRY_FIELD = "Country";

/** Fields of a place that name a route whose own note has no country: a trade route is known by its ports. */
const NAMED_BY = ["Shipping routes"];

/** What the map can look up about a route, by vault path. Countries are given as filter keys. */
export interface CountryLookup {
  /** The countries a route's note names. */
  ofNote(path: string): string[];
  /** The countries of the place at a path. */
  ofPlace(path: string): string[];
  /** The countries of the places that name a route's note. */
  ofPlacesOn(note: string): string[];
}

/** A country as a filter key: the same folding the filter panel groups links by, whether or not it is written as one. */
export const countryKey = (value: string): string => normalizeLinkpath(value.replace(/^\s*\[\[|\]\]\s*$/g, ""));

/** The countries in a note's frontmatter value: one, or a list. */
export function countryKeys(value: unknown): string[] {
  return [value].flat().filter((v): v is string => typeof v === "string").map(countryKey).filter((k) => k !== "");
}

/** The countries a route belongs to, or none if nothing says. The first source with an answer is used. */
export function countriesOf(route: Route, look: CountryLookup): string[] {
  if (route.ends?.length) return route.ends.flatMap((e) => look.ofPlace(e));
  if (route.note) {
    const own = look.ofNote(route.note);
    if (own.length) return own;
    const places = look.ofPlacesOn(route.note);
    if (places.length) return places;
  }
  const fact = route.facts?.find(([k]) => k === COUNTRY_FIELD)?.[1];
  if (fact) return countryKeys(fact);
  return route.region ? countryKeys(route.region) : [];
}

/**
 * The routes that belong to any of the chosen countries. One that only passes through on its way elsewhere counts if
 * its data names the country; one whose countries nothing gives (the world's sea lanes) belongs to none of them.
 */
export function routesInCountries(routes: Route[], chosen: ReadonlySet<string> | undefined, look: CountryLookup): Route[] {
  if (!chosen?.size) return routes;
  return routes.filter((r) => countriesOf(r, look).some((c) => chosen.has(c)));
}

/** Look places up in the map's pins. The indexes are built when first asked for: most maps never need them. */
export function pinCountries(pins: Pin[]): Pick<CountryLookup, "ofPlace" | "ofPlacesOn"> {
  const keysOf = (pin: Pin): string[] => (pin.fields.get(COUNTRY_FIELD) ?? []).map((v) => v.key);
  let byPath: Map<string, Pin> | null = null;
  let byRoute: Map<string, Set<string>> | null = null;
  return {
    ofPlace: (path) => {
      byPath ??= new Map(pins.map((p) => [p.path, p]));
      const pin = byPath.get(path);
      return pin ? keysOf(pin) : [];
    },
    ofPlacesOn: (note) => {
      if (!byRoute) {
        byRoute = new Map();
        for (const pin of pins) {
          for (const field of NAMED_BY) {
            for (const { path } of pin.fields.get(field) ?? []) {
              if (!path) continue;
              const at = byRoute.get(path) ?? new Set<string>();
              for (const k of keysOf(pin)) at.add(k);
              byRoute.set(path, at);
            }
          }
        }
      }
      return [...(byRoute.get(note) ?? [])];
    },
  };
}
