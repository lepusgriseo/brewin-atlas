// Node identity and reachability over Atlas's graph. No Obsidian imports → unit-testable.
//
// The graph itself is built by worldGraph.ts from the whole-vault engine. What lives here is how
// Atlas walks it: which nodes are bridges rather than notes, how far "connected to X" reaches,
// and why a bridge cited by too many notes stops a walk (the hub cutoff).

import { normalizeLinkpath } from "./frontmatter";
import { LinkGraph, NodeId } from "./types";

export function danglingId(raw: string): NodeId {
  return "?" + normalizeLinkpath(raw);
}

export function tagId(tag: string): NodeId {
  return "#" + tag;
}

export function isVirtual(id: NodeId): boolean {
  return id.startsWith("?") || id.startsWith("#");
}

export interface ReachOptions {
  /**
   * A bridge cited by more than this many notes joins nothing.
   *
   * The load-bearing setting. `?argentina` carries 16 notes and `#Port` carries 86; traverse
   * those and every pin sits two hops from every other, so the filter answers "everything" and
   * the feature is worthless. brewin-links reaches the same conclusion by a different route —
   * see `hubFactor` in its paths.ts.
   */
  hubCutoff: number;
}

/**
 * Real notes within `hops` steps of `from`.
 *
 * Hops are counted through virtual nodes, so two places sharing an operator are two hops apart,
 * not one. The filter panel says so, because a hop count that quietly meant something else would
 * make the slider feel broken at its lowest setting.
 */
export function reachable(
  graph: LinkGraph,
  from: NodeId,
  hops: number,
  opts: ReachOptions
): Set<NodeId> {
  const seen = new Set<NodeId>([from]);
  const out = new Set<NodeId>();
  if (graph.nodes.get(from)?.real) out.add(from);

  let frontier: NodeId[] = [from];
  for (let depth = 0; depth < hops; depth++) {
    const next: NodeId[] = [];
    for (const id of frontier) {
      // The cutoff is applied when *leaving* a node, so a hub can still be reached and named —
      // it just does not carry you onward to everything else that touches it.
      if (id !== from && (graph.degree.get(id) ?? 0) > opts.hubCutoff) continue;
      for (const adj of graph.adjacency.get(id) ?? []) {
        if (seen.has(adj.to)) continue;
        seen.add(adj.to);
        next.push(adj.to);
        if (graph.nodes.get(adj.to)?.real) out.add(adj.to);
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }

  return out;
}

/** Bridges worth offering as a focus, most-cited first. Excludes the hubs that join everything. */
export function focusCandidates(
  graph: LinkGraph,
  opts: ReachOptions
): { id: NodeId; title: string; cited: number; real: boolean }[] {
  const out: { id: NodeId; title: string; cited: number; real: boolean }[] = [];
  for (const node of graph.nodes.values()) {
    const cited = graph.degree.get(node.id) ?? 0;
    if (!node.real && (cited < 2 || cited > opts.hubCutoff)) continue;
    out.push({ id: node.id, title: node.title, cited, real: node.real });
  }
  return out;
}
