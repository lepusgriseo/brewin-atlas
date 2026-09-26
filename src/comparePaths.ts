// Compare mode for the relations view: several weighted routes between two notes, drawn as lanes.
// No Obsidian imports → unit-testable.
//
// The rings answer "what is near this note"; compare answers "how do these two relate", and the
// two need different pictures. A route may run six hops, so seating routes in the rings would mean
// laying out everything within six hops of the focus — most of the world graph — to show a dozen
// notes, and a route through a note past the ring hub cutoff could not be seated at all. So
// compare draws its own diagram: the focus on the left, the target on the right, one lane per route.

import { glyph } from "./connections/format";
import { GraphPath, PathStep } from "./connections/types";
import { isVirtual } from "./graph";
import { LayoutEdge, LayoutNode, RadialLayout } from "./radialLayout";
import { LinkGraph, NodeId } from "./types";

export interface RouteLaneOptions {
  /** Horizontal distance between steps on the longest route, in world units. */
  stepSpacing: number;
  /** Vertical distance between neighbouring lanes. */
  laneSpacing: number;
}

/** Labels on a lane rise at 45°, so neighbours along the same lane don't run into each other. */
export const LANE_LABEL_ANGLE = -Math.PI / 4;

/** Lane 0 — the cheapest route — runs straight through the middle; later ones alternate above and below. */
export function laneOffset(index: number): number {
  if (index === 0) return 0;
  return (index % 2 === 1 ? -1 : 1) * Math.ceil(index / 2);
}

/** The field that made the edge a step crossed — `Country`, `up`, `link` — which colours it. */
export function stepField(graph: LinkGraph, step: PathStep): string {
  const adj = graph.adjacency.get(step.from)?.find((a) => a.to === step.to && a.type === step.type);
  return adj?.field ?? step.type;
}

function pairKey(a: NodeId, b: NodeId): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * The lane diagram for `routes`, which must all run between the same two notes (as
 * `kShortestPaths` returns them).
 *
 * Every route is stretched across the same width, so a two-hop route and a six-hop one both end
 * at the target. A note on more than one route is placed once, where the first (cheapest) route
 * put it, and the later route crosses over to it. That crossing is the point: it shows that two
 * explanations share a step.
 *
 * Rings are counted along the route that placed a note, with the target on the last ring, so the
 * view's tree-parent walk and keyboard order still run from the focus outwards.
 */
export function routeLanes(graph: LinkGraph, routes: GraphPath[], opts: RouteLaneOptions): RadialLayout {
  if (routes.length === 0) return { nodes: [], edges: [] };
  const from = routes[0].nodes[0];
  const to = routes[0].nodes[routes[0].nodes.length - 1];
  const longest = Math.max(...routes.map((r) => r.steps.length));
  const width = longest * opts.stepSpacing;
  const left = -width / 2;

  const nodes = new Map<NodeId, LayoutNode>();
  const place = (id: NodeId, fields: Omit<LayoutNode, "id" | "title" | "real" | "degree">): void => {
    const node = graph.nodes.get(id);
    nodes.set(id, {
      id,
      title: node?.title ?? id,
      real: node?.real ?? false,
      degree: graph.degree.get(id) ?? 0,
      ...fields,
    });
  };
  // Both ends face outwards, so their labels never lie across the lanes.
  place(from, { ring: 0, angle: Math.PI, x: left, y: 0, endpoint: true });
  place(to, { ring: longest, angle: 0, x: left + width, y: 0, endpoint: true });

  const edges: LayoutEdge[] = [];
  const drawn = new Set<string>();
  routes.forEach((route, lane) => {
    const y = laneOffset(lane) * opts.laneSpacing;
    const n = route.steps.length;
    route.steps.forEach((step, j) => {
      const field = stepField(graph, step);
      if (!nodes.has(step.to)) {
        place(step.to, { ring: j + 1, angle: LANE_LABEL_ANGLE, x: left + (width * (j + 1)) / n, y, field });
      }
      const key = pairKey(step.from, step.to);
      if (drawn.has(key)) return;
      drawn.add(key);
      edges.push({ from: step.from, to: step.to, tree: true, field });
    });
  });

  return { nodes: [...nodes.values()], edges };
}

export interface RouteToken {
  kind: "node" | "connector";
  text: string;
  /** Present on note tokens. */
  id?: NodeId;
}

/**
 * A route as alternating note and connector chips, each connector naming what it crossed:
 * `Tengiz Field —Operators→ Chevron`, `Glencore ←Owner— CMOC` (CMOC's Owner is Glencore),
 * `Strasserism ↑ Fascism`.
 *
 * A bridge through a missing or outside note collapses into one connector, `⇄ Chevron`, as the
 * whole-vault finder does. The bridge is not a note the reader can open, so drawing it as a stop
 * would suggest one that doesn't exist.
 */
export function routeTokens(graph: LinkGraph, route: GraphPath): RouteToken[] {
  const title = (id: NodeId): string => graph.nodes.get(id)?.title ?? id;
  const tokens: RouteToken[] = [{ kind: "node", text: title(route.nodes[0]), id: route.nodes[0] }];

  for (let i = 0; i < route.steps.length; i++) {
    const step = route.steps[i];
    const next = route.steps[i + 1];
    if (isVirtual(step.to) && next) {
      tokens.push({ kind: "connector", text: `⇄ ${title(step.to)}` });
      tokens.push({ kind: "node", text: title(next.to), id: next.to });
      i++; // the pair was consumed as one connector
      continue;
    }
    tokens.push({ kind: "connector", text: connectorText(graph, step) });
    tokens.push({ kind: "node", text: title(step.to), id: step.to });
  }
  return tokens;
}

/** Body links and the hierarchy read fine as bare arrows; a frontmatter field is the relation itself. */
function connectorText(graph: LinkGraph, step: PathStep): string {
  if (step.type !== "fm") return glyph(step);
  const field = stepField(graph, step);
  return step.dir === "forward" ? `—${field}→` : `←${field}—`;
}
