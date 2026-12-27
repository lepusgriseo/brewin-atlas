// The map's layers: every kind of pin and route, gathered into families, and switching them on and off. No Obsidian
// imports → unit-testable.
//
// The switches and the filters are one thing underneath: the kinds chosen (`selections` under CATEGORY_FIELD). None
// chosen means every kind, as it does for any filter, so "every kind off" needs a mark of its own.

import { CATEGORY_FIELD, pruneSelections } from "./facets";
import { FilterState } from "./types";

export interface LayerFamily {
  id: string;
  label: string;
  icon: string;
  /** Kinds of pin, by category id. */
  kinds: string[];
  /** Kinds of route, by route id. */
  routes: string[];
}

export const LAYER_FAMILIES: LayerFamily[] = [
  {
    id: "energy",
    label: "Energy",
    icon: "zap",
    kinds: [
      "windfarm", "solarfarm", "hydro", "geothermal", "bioenergy", "marine", "nuclear", "battery", "hydrogen",
      "coalplant", "gasplant", "oilfield", "lng", "pipelinepoint", "powercablepoint", "methaneplume",
    ],
    routes: ["gas", "oil", "power"],
  },
  { id: "internet", label: "Internet and mobile", icon: "globe", kinds: ["datacentre", "cablelanding", "ixp", "network", "mobilemast"], routes: ["cables"] },
  { id: "transport", label: "Transport", icon: "ship", kinds: ["port", "logistics", "chokepoint", "railstation", "airport"], routes: ["sealanes", "shipping", "flights", "railnet", "rail"] },
  { id: "industry", label: "Mining and industry", icon: "pickaxe", kinds: ["mine", "processing", "manufacturing", "robotics"], routes: [] },
  { id: "megaliths", label: "Megaliths", icon: "gem", kinds: ["megalithic"], routes: [] },
  { id: "places", label: "Countries and places", icon: "map-pin", kinds: ["country", "bank", "military", "shop", "personal"], routes: [] },
];

/** Where a kind of the user's own, or a pin with no kind at all, is listed. */
export const CATCH_ALL_FAMILY = "places";

export function familyOfKind(kind: string): string {
  return LAYER_FAMILIES.find((f) => f.kinds.includes(kind))?.id ?? CATCH_ALL_FAMILY;
}

export function familyOfRoute(route: string): string {
  return LAYER_FAMILIES.find((f) => f.routes.includes(route))?.id ?? CATCH_ALL_FAMILY;
}

/** Whether a kind's, or a route's, family is switched on in settings. */
export function kindShown(kind: string, families: Record<string, boolean>): boolean {
  return families[familyOfKind(kind)] !== false;
}

export function routeShown(route: string, families: Record<string, boolean>): boolean {
  return families[familyOfRoute(route)] !== false;
}

/** Chosen when every kind is switched off: no pin has it, so nothing is drawn. */
export const NO_KIND = "__none";

/** The kinds drawn now. */
export function kindsOn(state: FilterState, all: string[], startEmpty: boolean): Set<string> {
  const chosen = state.selections.get(CATEGORY_FIELD);
  if (chosen && chosen.size > 0) return new Set(all.filter((k) => chosen.has(k)));
  // A map that starts empty draws nothing until something, of any sort, is chosen.
  if (startEmpty && !state.showAll && state.selections.size === 0 && !state.focusPath && !state.only) return new Set();
  return new Set(all);
}

/** Switch some kinds on or off. */
export function switchKinds(state: FilterState, all: string[], kinds: string[], on: boolean, startEmpty: boolean): FilterState {
  const next = kindsOn(state, all, startEmpty);
  for (const k of kinds) {
    if (on) next.add(k);
    else next.delete(k);
  }
  return chooseKinds(state, all, next);
}

/** Draw exactly these kinds. */
export function chooseKinds(state: FilterState, all: string[], kinds: Set<string>): FilterState {
  const selections = new Map(state.selections);
  const everything = all.every((k) => kinds.has(k));
  if (everything) selections.delete(CATEGORY_FIELD);
  else selections.set(CATEGORY_FIELD, new Set(kinds.size > 0 ? kinds : [NO_KIND]));
  return { ...state, selections: pruneSelections(selections), showAll: everything ? true : undefined };
}

export interface LayerRow {
  id: string;
  label: string;
  count: number;
}

export interface LayerGroup<R extends LayerRow = LayerRow> {
  family: LayerFamily;
  kinds: LayerRow[];
  routes: R[];
  /** Pins in the family. */
  count: number;
}

/** The panel's contents: the kinds and routes that exist, in family order, the most numerous kinds first. */
export function groupLayers<R extends LayerRow>(kinds: LayerRow[], routes: R[]): LayerGroup<R>[] {
  return LAYER_FAMILIES.map((family) => {
    const own = kinds.filter((k) => familyOfKind(k.id) === family.id).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    return {
      family,
      kinds: own,
      routes: routes.filter((r) => familyOfRoute(r.id) === family.id),
      count: own.reduce((n, k) => n + k.count, 0),
    };
  }).filter((g) => g.kinds.length > 0 || g.routes.length > 0);
}
