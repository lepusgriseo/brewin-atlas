// Atlas's world graph: every note in the world folders (all of 05_Resources plus the feed), with
// an edge for every link between them — body links, `up:`, and every frontmatter link field.
// No Obsidian imports → unit-testable.
//
// It is built by the whole-vault engine (connections/graph.ts) with the scope narrowed to an
// allow-list, so the two graphs share one resolver and one identity rule for missing notes and
// can never disagree about whether two notes are linked. The adapter then reshapes it into the
// form the relations view, radial layout and map filter were written against.

import { buildGraph } from "./connections/graph";
import { GraphInput, LinkGraph as EngineGraph } from "./connections/types";
import { Adjacent, GraphNode, LinkGraph, NodeId } from "./types";

export interface WorldGraphOptions {
  /** Folders whose notes are in the world. Everything they link to outside becomes a bridge. */
  folders: string[];
  hierarchyField: string;
  /** A bridge (missing or out-of-scope note) cited by more notes than this joins nothing. */
  danglingHubThreshold: number;
}

export function buildWorldGraph(input: GraphInput, opts: WorldGraphOptions): LinkGraph {
  return toAtlasGraph(buildWorldEngineGraph(input, opts));
}

/**
 * The same world graph in the engine's own shape, which keeps each edge's walking direction.
 * The weighted route finder (`kShortestPaths`) needs that to say which way a route crosses an edge.
 */
export function buildWorldEngineGraph(input: GraphInput, opts: WorldGraphOptions): EngineGraph {
  return buildGraph(input, {
    hierarchyField: opts.hierarchyField,
    extraLinkFields: [],
    excludedFolders: [],
    excludedTags: [],
    includedFolders: opts.folders,
    allFrontmatterFields: true,
    bridgeOutOfScope: true,
    useDanglingEdges: true,
    danglingHubThreshold: opts.danglingHubThreshold,
    // A tag says "same kind of thing", not "about the same thing" — see the Atlas memory on why
    // tag edges made "connected to X" return every oil field in the vault.
    useTagEdges: false,
    tagHubThreshold: 0,
  });
}

/** The engine's graph in Atlas's shape: every edge labelled by the field that made it. */
export function toAtlasGraph(engine: EngineGraph): LinkGraph {
  const nodes = new Map<NodeId, GraphNode>();
  for (const [id, n] of engine.nodes) nodes.set(id, { id, title: n.title, real: n.real });

  const adjacency = new Map<NodeId, Adjacent[]>();
  for (const [id, list] of engine.adjacency) {
    adjacency.set(
      id,
      list.map((a) => ({ to: a.to, type: a.type, via: a.via, field: a.field ?? a.type, dir: a.dir }))
    );
  }
  // A note with no edges at all still belongs in the graph, so the relations view can open on it.
  for (const id of nodes.keys()) if (!adjacency.has(id)) adjacency.set(id, []);

  return { nodes, adjacency, degree: new Map(engine.degree) };
}
