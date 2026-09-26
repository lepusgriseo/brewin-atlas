// Path finding over the link graph. No Obsidian imports → unit-testable.
//
// The make-or-break of this plugin is the hub problem. `Days` is the `up:` parent of 485 notes
// and `05_Resources` of 249, so unweighted traversal makes *everything* two hops apart through
// them and the answer is always true but never useful. Edge weights differ, which also means
// BFS is simply the wrong algorithm — this is Dijkstra.

import { GraphPath, HubOptions, LinkGraph, NodeId, PathOptions, PathStep } from "./types";
import { MinHeap } from "./heap";

/**
 * How much to distrust arriving at a node, by how many notes already touch it.
 *
 * Below `hubSoftDegree` there is no penalty at all; above it the cost grows with the log of
 * degree raised to `hubExponent`. Measured against this vault at the defaults (12, 2): the
 * median note is degree 1 and pays nothing, `Subnetting` (16) pays ×1.2, the `Networking` map
 * (73) ×2.8, `Dictionary` (173) ×4.1 and `05_Resources` (250) ×4.6. So a specific note stays
 * cheap, a topic map is usable but no longer free, and a filing hub effectively drops out —
 * and that ordering falls out of the vault's own shape rather than a hand-kept list.
 */
export function hubFactor(degree: number, opts: HubOptions): number {
  if (!opts.hubPenaltyEnabled) return 1;
  const denom = Math.log2(1 + Math.max(1, opts.hubSoftDegree));
  return Math.max(1, Math.pow(Math.log2(1 + degree) / denom, opts.hubExponent));
}

function baseCost(type: PathStep["type"], opts: PathOptions): number {
  switch (type) {
    case "up":
      return opts.costUp;
    case "link":
      return opts.costLink;
    case "fm":
      return opts.costFrontmatter;
    case "dangling":
      return opts.costDanglingHalfEdge;
    case "tag":
      return opts.costTagHalfEdge;
  }
}

/** Cost is charged for *entering* a node, so an uninformative destination is what you pay for. */
export function edgeCost(graph: LinkGraph, type: PathStep["type"], to: NodeId, opts: PathOptions): number {
  return baseCost(type, opts) * hubFactor(graph.degree.get(to) ?? 0, opts);
}

/**
 * Node ids matching the user's hub blocklist, which may name either a basename or a full path
 * (the latter to disambiguate two notes sharing a name).
 */
export function bannedIntermediates(graph: LinkGraph, names: string[]): Set<NodeId> {
  const wanted = new Set(names);
  const out = new Set<NodeId>();
  if (wanted.size === 0) return out;
  for (const node of graph.nodes.values()) {
    if (wanted.has(node.id) || wanted.has(node.title) || wanted.has(node.id.replace(/\.md$/, ""))) out.add(node.id);
  }
  return out;
}

export interface PathBans {
  /** Never route *through* these (endpoints are always allowed). */
  nodes?: Set<NodeId>;
  /** Traversal keys `a>b` that Yen's algorithm has forbidden for this spur search. */
  traversals?: Set<string>;
}

/**
 * Cheapest route from `from` to `to` using at most `maxHops` edges.
 *
 * Dijkstra runs over (node, hops-used) states rather than plain nodes, so the hop cap stays a
 * true constraint instead of a post-hoc filter — a 3-hop route can win even when a cheaper
 * 6-hop one exists. With ~2,700 nodes and a cap of 5 that is ~16k states: microseconds.
 * The cap is on hops rather than cost deliberately: "six links away" means something to a
 * person and "cost 8.4" does not.
 */
export function shortestPath(
  graph: LinkGraph,
  from: NodeId,
  to: NodeId,
  opts: PathOptions,
  bans: PathBans = {}
): GraphPath | null {
  if (from === to) return { nodes: [from], steps: [], cost: 0 };
  if (!graph.nodes.has(from) || !graph.nodes.has(to)) return null;

  const dist = new Map<string, number>();
  const prev = new Map<string, { state: string; step: PathStep }>();
  const startState = from + "|0";
  dist.set(startState, 0);

  const heap = new MinHeap<{ node: NodeId; hops: number; cost: number }>((s) => s.cost);
  heap.push({ node: from, hops: 0, cost: 0 });

  while (heap.size > 0) {
    const cur = heap.pop() as { node: NodeId; hops: number; cost: number };
    const curState = cur.node + "|" + cur.hops;
    if (cur.cost > (dist.get(curState) ?? Infinity)) continue; // stale heap entry
    if (cur.node === to) return reconstruct(prev, curState, cur.cost);
    if (cur.hops >= opts.maxHops) continue;

    for (const adj of graph.adjacency.get(cur.node) ?? []) {
      if (adj.to !== to && bans.nodes?.has(adj.to)) continue;
      if (bans.traversals?.has(cur.node + ">" + adj.to)) continue;
      const cost = cur.cost + edgeCost(graph, adj.type, adj.to, opts);
      const nextState = adj.to + "|" + (cur.hops + 1);
      if (cost >= (dist.get(nextState) ?? Infinity)) continue;
      dist.set(nextState, cost);
      prev.set(nextState, {
        state: curState,
        step: {
          from: cur.node,
          to: adj.to,
          type: adj.type,
          dir: adj.dir,
          via: adj.via,
          cost: cost - cur.cost,
        },
      });
      heap.push({ node: adj.to, hops: cur.hops + 1, cost });
    }
  }
  return null;
}

function reconstruct(prev: Map<string, { state: string; step: PathStep }>, endState: string, cost: number): GraphPath {
  const steps: PathStep[] = [];
  let state = endState;
  for (;;) {
    const entry = prev.get(state);
    if (!entry) break;
    steps.unshift(entry.step);
    state = entry.state;
  }
  const nodes = steps.length ? [steps[0].from, ...steps.map((s) => s.to)] : [state.slice(0, state.lastIndexOf("|"))];
  return { nodes, steps, cost };
}

function pathKey(p: GraphPath): string {
  return p.nodes.join(">");
}

function intermediates(p: GraphPath): Set<NodeId> {
  return new Set(p.nodes.slice(1, -1));
}

/** How much two routes tell you the same thing — 1 means they pass through the same places. */
export function overlap(a: GraphPath, b: GraphPath): number {
  const sa = intermediates(a);
  const sb = intermediates(b);
  if (sa.size === 0 && sb.size === 0) return 1;
  let shared = 0;
  for (const id of sa) if (sb.has(id)) shared++;
  return shared / (sa.size + sb.size - shared);
}

/**
 * Is `candidate` a different *explanation* from `known`, rather than a rewording of it?
 *
 * Overlap alone is not enough. On the real vault the top five routes between LANs and BGP were
 * all "via Subnetting", differing only by which extra note they detoured through — every one
 * scored under the overlap threshold while saying exactly the same thing. So a candidate that
 * contains everything a known route passes through is rejected outright: it is that route with
 * a detour bolted on, and showing it teaches the reader nothing new.
 */
export function isDistinctRoute(known: GraphPath, candidate: GraphPath, maxOverlap = 0.45): boolean {
  const a = intermediates(known);
  const c = intermediates(candidate);
  if (a.size > 0 && [...a].every((id) => c.has(id))) return false;
  return overlap(known, candidate) <= maxOverlap;
}

function concat(prev: GraphPath, spurIndex: number, spur: GraphPath): GraphPath {
  const steps = [...prev.steps.slice(0, spurIndex), ...spur.steps];
  return {
    nodes: [...prev.nodes.slice(0, spurIndex), ...spur.nodes],
    steps,
    cost: steps.reduce((sum, s) => sum + s.cost, 0),
  };
}

/**
 * Up to `maxPaths` genuinely different routes, via Yen's k-shortest-loopless-paths.
 *
 * The diversity filter matters as much as the algorithm: raw Yen returns five near-identical
 * routes differing by one hop, which reads as noise. What is actually wanted is "via the
 * hierarchy" *and* "via the Networking map" — different explanations, not different spellings
 * of one.
 */
export function kShortestPaths(graph: LinkGraph, from: NodeId, to: NodeId, opts: PathOptions): GraphPath[] {
  const banned = bannedIntermediates(graph, opts.excludedHubNotes);
  const first = shortestPath(graph, from, to, opts, { nodes: banned });
  if (!first) return [];

  // Generation and selection are deliberately separate. Yen expands from the routes it has
  // already produced, so filtering inside the loop starves it: on the real vault the cheapest
  // spur was always another detour around the same note, every one got rejected as a reword,
  // and the search stopped after a single result. So collect a deep pool first, unfiltered,
  // and pick from it afterwards.
  const pool: GraphPath[] = [first];
  const candidates: GraphPath[] = [];
  const seen = new Set<string>([pathKey(first)]);
  const poolTarget = Math.min(Math.max(opts.maxPaths * 4, 8), 24);

  while (pool.length < poolTarget) {
    const prev = pool[pool.length - 1];
    for (let i = 0; i < prev.nodes.length - 1; i++) {
      const spur = prev.nodes[i];
      const root = prev.nodes.slice(0, i + 1);

      // Forbid the first step of every known route that shares this root, so the spur search
      // is forced to find a different way onward.
      const traversals = new Set<string>();
      for (const p of [...pool, ...candidates]) {
        if (p.nodes.length <= i + 1) continue;
        if (root.every((n, j) => p.nodes[j] === n)) traversals.add(p.nodes[i] + ">" + p.nodes[i + 1]);
      }
      const nodeBan = new Set(banned);
      for (let j = 0; j < i; j++) nodeBan.add(root[j]);

      const spurPath = shortestPath(graph, spur, to, opts, { nodes: nodeBan, traversals });
      if (!spurPath) continue;
      const merged = concat(prev, i, spurPath);
      if (merged.steps.length > opts.maxHops) continue;
      const key = pathKey(merged);
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(merged);
    }

    if (candidates.length === 0) break;
    candidates.sort((a, b) => a.cost - b.cost || a.steps.length - b.steps.length);
    pool.push(candidates.shift() as GraphPath);
  }

  // Selection: cheapest first, keeping only routes that say something the others don't.
  const chosen: GraphPath[] = [];
  for (const path of pool) {
    if (chosen.length >= opts.maxPaths) break;
    if (chosen.every((c) => isDistinctRoute(c, path))) chosen.push(path);
  }
  return chosen;
}
