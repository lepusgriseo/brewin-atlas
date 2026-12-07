// Composing the three ways of narrowing the map. No Obsidian imports → unit-testable.
//
// Two of them remove pins and one dims them, and the split is deliberate:
//
//   facets      remove   — an explicit choice the user made and can see in the panel
//   hop filter  remove   — likewise explicit, chosen from the picker
//   open note   dim      — implicit, changes every time they click a link, and pins vanishing
//                          underneath them as they navigate would be disorienting rather than
//                          helpful
//
// So "shown" always means "what you asked for", and dimming is reserved for context the map is
// offering rather than context it was told to enforce.

import { applyFacets } from "./facets";
import { reachable } from "./graph";
import { TimeIndex, pinsAt } from "./timeline";
import { FilterState, LinkGraph, Pin } from "./types";

export interface FilterInput {
  pins: Pin[];
  graph: LinkGraph;
  state: FilterState;
  /** Path of the note currently in front, for the follow-active highlight. */
  activePath: string | null;
  hubCutoff: number;
  /**
   * The map starts empty (settings.startEmpty): with nothing chosen it shows nothing, rather than every pin, until
   * a kind, a country, a focus — or "Show all pins" — says what to draw.
   */
  requireChoice?: boolean;
  /** The pins' dates, needed while the state names a year. */
  timeIndex?: TimeIndex;
}

export interface FilterResult {
  visible: Pin[];
  /** Paths to keep bright, or null when nothing is being emphasised. */
  highlighted: Set<string> | null;
}

export function applyFilters(input: FilterInput): FilterResult {
  const { pins, graph, state, activePath, hubCutoff } = input;
  if (input.requireChoice && !state.showAll && !isFiltering(state)) return { visible: [], highlighted: null };

  const standing = state.time && input.timeIndex ? pinsAt(input.timeIndex, state.time) : pins;
  let visible = applyFacets(standing, state.selections);

  if (state.only) {
    const { paths } = state.only;
    visible = visible.filter((p) => paths.has(p.path));
  }

  if (state.focusPath) {
    const within = reachable(graph, state.focusPath, state.hops, { hubCutoff });
    visible = visible.filter((p) => within.has(p.path));
  }

  let highlighted: Set<string> | null = null;
  if (state.followActive && activePath) {
    // One hop from the open note, not `state.hops`: this is "what does this note point at",
    // which is a different and much narrower question than the focus filter's.
    const near = reachable(graph, activePath, 2, { hubCutoff });
    highlighted = new Set(visible.filter((p) => near.has(p.path)).map((p) => p.path));
    // An open note connected to nothing on the map should leave the map alone rather than
    // greying all of it out.
    if (highlighted.size === 0) highlighted = null;
  }

  return { visible, highlighted };
}

/** Does this state narrow anything? Drives whether the panel offers a Clear button. */
export function isFiltering(state: FilterState): boolean {
  return state.selections.size > 0 || state.focusPath !== null || state.only !== undefined;
}
