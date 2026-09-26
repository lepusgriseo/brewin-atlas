// What sits immediately around one note. No Obsidian imports → unit-testable.
//
// This is the readable answer to "what is this note connected to" that the graph view can't
// give at 2,700 nodes: a handful of named lists rather than a hairball.

import { ancestorsOf, childrenOf } from "./graph";
import { LinkGraph, NodeId } from "./types";

/** Notes reached through one virtual node — a shared missing note, or a shared tag. */
export interface Bridge {
  /** Display text of the bridge: the missing note's name, or the tag. */
  via: string;
  viaId: NodeId;
  notes: NodeId[];
}

export interface Neighbourhood {
  /** Nearest-first `up:` chain, e.g. Networking › Computer Science › 02_Notes. */
  ancestors: NodeId[];
  /** Notes whose `up:` points here. */
  children: NodeId[];
  /** Ordinary links out of this note. */
  outgoing: NodeId[];
  /** Ordinary links into this note. */
  backlinks: NodeId[];
  /** Other notes citing the same missing notes as this one. */
  coCited: Bridge[];
  /** Other notes sharing a tag with this one. */
  sharedTags: Bridge[];
  /** This note's links that resolve to nothing. */
  broken: string[];
}

function sortByTitle(graph: LinkGraph, ids: NodeId[]): NodeId[] {
  return [...new Set(ids)].sort((a, b) =>
    (graph.nodes.get(a)?.title ?? a).localeCompare(graph.nodes.get(b)?.title ?? b)
  );
}

function bridges(graph: LinkGraph, id: NodeId, kind: "dangling" | "tag"): Bridge[] {
  const out: Bridge[] = [];
  for (const adj of graph.adjacency.get(id) ?? []) {
    if (adj.type !== kind) continue;
    const others = (graph.adjacency.get(adj.to) ?? []).map((a) => a.to).filter((n) => n !== id);
    if (others.length === 0) continue;
    out.push({
      via: adj.via ?? graph.nodes.get(adj.to)?.title ?? adj.to,
      viaId: adj.to,
      notes: sortByTitle(graph, others),
    });
  }
  // Most-shared first — a bridge joining six notes says more than one joining two.
  return out.sort((a, b) => b.notes.length - a.notes.length || a.via.localeCompare(b.via));
}

export function neighbourhoodOf(graph: LinkGraph, id: NodeId): Neighbourhood {
  const adjacency = graph.adjacency.get(id) ?? [];
  const plain = (dir: "forward" | "reverse"): NodeId[] =>
    adjacency.filter((a) => a.dir === dir && (a.type === "link" || a.type === "fm")).map((a) => a.to);

  return {
    ancestors: ancestorsOf(graph, id),
    children: sortByTitle(graph, childrenOf(graph, id)),
    outgoing: sortByTitle(graph, plain("forward")),
    backlinks: sortByTitle(graph, plain("reverse")),
    coCited: bridges(graph, id, "dangling"),
    sharedTags: bridges(graph, id, "tag"),
    broken: [...new Set(graph.nodes.get(id)?.dangling ?? [])].sort((a, b) => a.localeCompare(b)),
  };
}

/** Total notes on offer — used for the panel's "nothing here yet" state. */
export function neighbourCount(n: Neighbourhood): number {
  const ids = new Set<NodeId>([...n.ancestors, ...n.children, ...n.outgoing, ...n.backlinks]);
  for (const b of [...n.coCited, ...n.sharedTags]) for (const x of b.notes) ids.add(x);
  return ids.size;
}
