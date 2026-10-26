// Structural analysis of the world graph — what is central, what is cut off, what holds it
// together. No Obsidian imports → unit-testable.
//
// Everything here takes the same `LinkGraph` the relations view draws, and everything takes
// `ignoreTypes`. That option is not a nicety: `up:` is on nearly every note in 05_Resources, so
// with hierarchy edges counted there are no isolated notes at all and every community is simply
// a folder. Measuring "what is actually related" means measuring without `up`, while "what does
// the vault look like" wants it included — so the caller says which question it is asking.

import { EdgeType, LinkGraph, NodeId } from "./types";

export interface GraphScope {
  /** Edge types not traversed — `["up"]` answers "related to", rather than "filed under". */
  ignoreTypes?: EdgeType[];
}

/** Adjacency with the ignored edge types dropped, as plain neighbour lists. */
export function neighbours(graph: LinkGraph, opts: GraphScope = {}): Map<NodeId, NodeId[]> {
  const ignore = new Set(opts.ignoreTypes ?? []);
  const out = new Map<NodeId, NodeId[]>();
  for (const id of graph.nodes.keys()) out.set(id, []);
  for (const [id, list] of graph.adjacency) {
    const kept = list.filter((a) => !ignore.has(a.type)).map((a) => a.to);
    // A node may appear twice — two fields pointing at the same note — which would let it count
    // twice in every ranking below. One edge between two notes is what "connected" means here.
    out.set(id, [...new Set(kept)]);
  }
  return out;
}

export interface RankedNode {
  id: NodeId;
  title: string;
  real: boolean;
  score: number;
}

function titleOf(graph: LinkGraph, id: NodeId): string {
  return graph.nodes.get(id)?.title ?? id;
}

function rank(graph: LinkGraph, scores: Map<NodeId, number>, limit: number, realOnly: boolean): RankedNode[] {
  const out: RankedNode[] = [];
  for (const [id, score] of scores) {
    if (score <= 0) continue;
    const node = graph.nodes.get(id);
    if (realOnly && !node?.real) continue;
    out.push({ id, title: node?.title ?? id, real: node?.real ?? false, score });
  }
  // Ties broken by id so two runs over the same vault list the same notes in the same order.
  out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return out.slice(0, limit);
}

export interface RankOptions extends GraphScope {
  limit: number;
  /** Leave out bridge nodes — a missing note is not something the user can go and improve. */
  realOnly?: boolean;
  /**
   * Betweenness only: above this many notes, routes are walked from an evenly spaced sample of
   * this many starting notes and scaled up (Brandes and Pich's estimate) instead of from every
   * note. Exact betweenness is quadratic; at 20,000 notes it took long enough to freeze the view.
   */
  maxSources?: number;
}

/** Notes beyond which betweenness is estimated from a sample rather than counted exactly. */
export const BETWEENNESS_MAX_SOURCES = 1500;

/** Will `betweenness` estimate rather than count for a graph of this size? */
export function betweennessIsEstimated(nodeCount: number, maxSources = BETWEENNESS_MAX_SOURCES): boolean {
  return nodeCount > maxSources;
}

/** The most-connected notes. The graph's own degree when nothing is ignored, recounted otherwise. */
export function degreeRanking(graph: LinkGraph, opts: RankOptions): RankedNode[] {
  const adj = neighbours(graph, opts);
  const scores = new Map<NodeId, number>();
  for (const [id, list] of adj) scores.set(id, list.length);
  return rank(graph, scores, opts.limit, opts.realOnly ?? true);
}

export interface Component {
  /** Member ids, sorted, most-connected first. */
  nodes: NodeId[];
  /** The best name for the island: its most-connected real member. */
  label: string;
  /** How many of its members are real notes rather than bridges. */
  real: number;
}

export interface ComponentsResult {
  components: Component[];
  /** Size of the largest — on a healthy vault, nearly everything. */
  largest: number;
  /** Real notes with no edge at all once `ignoreTypes` is applied. */
  isolated: NodeId[];
}

export interface ComponentsOptions extends GraphScope {
  /** Folders whose notes are never reported as isolated — the Dictionary is 170 notes by design. */
  ignoreFolders?: string[];
}

/**
 * Is this note the parent of others — a folder index rather than a note nobody linked?
 *
 * It matters because isolation is measured with `up:` ignored, and an index note's links are
 * almost all `up:` edges from its children. Without this, ignoring the hierarchy would report
 * every section index in the vault as an orphan, which is the opposite of the truth.
 */
export function isIndexNote(graph: LinkGraph, id: NodeId): boolean {
  return (graph.adjacency.get(id) ?? []).some((a) => a.type === "up" && a.dir === "reverse");
}

function inFolders(path: NodeId, folders: string[]): boolean {
  return folders.some((f) => path === f || path.startsWith(f.replace(/\/+$/, "") + "/"));
}

/**
 * Connected islands, and the notes that are on no island at all.
 *
 * "Isolated" is the useful half: a note with links has a place in the vault even if its island is
 * small, while a note with none is one nobody can arrive at. Bridges are traversed but never
 * reported — a missing note is not something the user can go and connect.
 */
export function components(graph: LinkGraph, opts: ComponentsOptions = {}): ComponentsResult {
  const adj = neighbours(graph, opts);
  const ignoreFolders = opts.ignoreFolders ?? [];
  const seen = new Set<NodeId>();
  const found: Component[] = [];
  const isolated: NodeId[] = [];

  // Sorted so the same vault always produces the same order, whatever order the graph was built in.
  for (const id of [...adj.keys()].sort()) {
    if (seen.has(id)) continue;
    const members: NodeId[] = [];
    const stack = [id];
    seen.add(id);
    while (stack.length > 0) {
      const cur = stack.pop() as NodeId;
      members.push(cur);
      for (const next of adj.get(cur) ?? []) {
        if (seen.has(next)) continue;
        seen.add(next);
        stack.push(next);
      }
    }
    const real = members.filter((m) => graph.nodes.get(m)?.real);
    if (members.length === 1) {
      if (real.length === 1 && !inFolders(id, ignoreFolders) && !isIndexNote(graph, id)) isolated.push(id);
      continue;
    }
    if (real.length === 0) continue; // an island of bridges alone is a quirk of the builder, not a finding
    members.sort((a, b) => (adj.get(b)?.length ?? 0) - (adj.get(a)?.length ?? 0) || a.localeCompare(b));
    found.push({
      nodes: members,
      label: titleOf(graph, real.sort((a, b) => (adj.get(b)?.length ?? 0) - (adj.get(a)?.length ?? 0))[0]),
      real: real.length,
    });
  }

  found.sort((a, b) => b.nodes.length - a.nodes.length || a.label.localeCompare(b.label));
  isolated.sort();
  return { components: found, largest: found[0]?.nodes.length ?? 0, isolated };
}

export interface Community {
  label: string;
  nodes: NodeId[];
}

export interface CommunityOptions extends GraphScope {
  /** Passes of label propagation. It settles in well under ten on this vault. */
  passes?: number;
  /** Communities smaller than this are noise rather than a theme. */
  minSize?: number;
}

/**
 * Clusters by label propagation: every node repeatedly takes whichever label most of its
 * neighbours carry.
 *
 * Deterministic on purpose — fixed node order, lowest id wins a tie, no randomness — because a
 * clustering that shuffles between two renders of the same vault reads as a bug rather than an
 * analysis. Louvain would score better and cannot be pinned down this way, so it is not used here.
 */
export function communities(graph: LinkGraph, opts: CommunityOptions = {}): Community[] {
  const adj = neighbours(graph, opts);
  const order = [...adj.keys()].sort();
  const label = new Map<NodeId, NodeId>(order.map((id) => [id, id]));

  for (let pass = 0; pass < (opts.passes ?? 10); pass++) {
    let changed = false;
    for (const id of order) {
      const counts = new Map<NodeId, number>();
      for (const next of adj.get(id) ?? []) {
        const l = label.get(next) as NodeId;
        counts.set(l, (counts.get(l) ?? 0) + 1);
      }
      if (counts.size === 0) continue;
      let best = label.get(id) as NodeId;
      let bestCount = counts.get(best) ?? 0;
      for (const [l, n] of [...counts].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (n > bestCount) {
          best = l;
          bestCount = n;
        }
      }
      if (best !== label.get(id)) {
        label.set(id, best);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const groups = new Map<NodeId, NodeId[]>();
  for (const id of order) {
    if (!graph.nodes.get(id)?.real) continue; // bridges join communities; they do not belong to one
    const l = label.get(id) as NodeId;
    groups.set(l, [...(groups.get(l) ?? []), id]);
  }

  const out: Community[] = [];
  for (const [, nodes] of groups) {
    if (nodes.length < (opts.minSize ?? 3)) continue;
    nodes.sort((a, b) => (adj.get(b)?.length ?? 0) - (adj.get(a)?.length ?? 0) || a.localeCompare(b));
    out.push({ label: titleOf(graph, nodes[0]), nodes });
  }
  out.sort((a, b) => b.nodes.length - a.nodes.length || a.label.localeCompare(b.label));
  return out;
}

export interface CutResult {
  /** Notes whose removal would split the graph — where the vault is held together by one note. */
  articulation: RankedNode[];
  /** Links whose removal would split it, as the pair of notes they join. */
  bridges: { from: NodeId; to: NodeId; fromTitle: string; toTitle: string }[];
}

/**
 * Cut vertices and cut edges, by Tarjan's low-link algorithm.
 *
 * Written with an explicit stack rather than recursion: the depth-first tree over a 2,000-note
 * vault can run hundreds of frames deep, and a plugin that blows the JavaScript stack takes
 * Obsidian's UI down with it.
 */
export function cutPoints(graph: LinkGraph, opts: RankOptions): CutResult {
  const adj = neighbours(graph, opts);
  const order = [...adj.keys()].sort();
  const disc = new Map<NodeId, number>();
  const low = new Map<NodeId, number>();
  const parent = new Map<NodeId, NodeId | null>();
  const articulation = new Set<NodeId>();
  const bridges: { from: NodeId; to: NodeId }[] = [];
  let timer = 0;

  for (const root of order) {
    if (disc.has(root)) continue;
    let rootChildren = 0;
    // Each frame keeps its own cursor into the neighbour list, which is what replaces the
    // recursive call: coming back to a frame resumes where it left off.
    const stack: { id: NodeId; index: number }[] = [{ id: root, index: 0 }];
    disc.set(root, timer);
    low.set(root, timer);
    timer++;
    parent.set(root, null);

    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      const list = adj.get(frame.id) ?? [];
      if (frame.index < list.length) {
        const next = list[frame.index++];
        if (!disc.has(next)) {
          parent.set(next, frame.id);
          disc.set(next, timer);
          low.set(next, timer);
          timer++;
          if (frame.id === root) rootChildren++;
          stack.push({ id: next, index: 0 });
        } else if (next !== parent.get(frame.id)) {
          low.set(frame.id, Math.min(low.get(frame.id) as number, disc.get(next) as number));
        }
        continue;
      }

      stack.pop();
      const up = parent.get(frame.id);
      if (up == null) continue;
      low.set(up, Math.min(low.get(up) as number, low.get(frame.id) as number));
      // The parent holds this subtree on alone when nothing in it reaches back past the parent.
      if ((low.get(frame.id) as number) > (disc.get(up) as number)) bridges.push({ from: up, to: frame.id });
      if (up !== root && (low.get(frame.id) as number) >= (disc.get(up) as number)) articulation.add(up);
    }
    // The root is a cut vertex only when the walk had to restart from it more than once.
    if (rootChildren > 1) articulation.add(root);
  }

  const scores = new Map<NodeId, number>();
  for (const id of articulation) scores.set(id, adj.get(id)?.length ?? 0);
  return {
    articulation: rank(graph, scores, opts.limit, opts.realOnly ?? true),
    bridges: bridges
      // A note with one link is cut off by that link by definition; saying so every time would
      // bury the cut edges that actually join two parts of the vault.
      .filter(({ from, to }) => (adj.get(from)?.length ?? 0) > 1 && (adj.get(to)?.length ?? 0) > 1)
      .filter(({ from, to }) => graph.nodes.get(from)?.real && graph.nodes.get(to)?.real)
      .map(({ from, to }) => ({ from, to, fromTitle: titleOf(graph, from), toTitle: titleOf(graph, to) }))
      .sort((a, b) => a.fromTitle.localeCompare(b.fromTitle) || a.toTitle.localeCompare(b.toTitle))
      .slice(0, opts.limit),
  };
}

/**
 * Betweenness centrality — how often a note lies on the shortest route between two others.
 *
 * Brandes, exact: every node is a source, so this is O(V·E). Written over integer indices and
 * flat arrays rather than the `Map`s the rest of this file uses — at 2,100 nodes the Map version
 * took 3.5 seconds, which is long enough to freeze the pane, and the same work over arrays takes
 * a fraction of that. Unweighted, unlike compare's routes: this measures the graph's own shape,
 * not what a reader should be shown.
 */
export function betweenness(graph: LinkGraph, opts: RankOptions): RankedNode[] {
  const adj = neighbours(graph, opts);
  const ids = [...adj.keys()].sort();
  const n = ids.length;
  const index = new Map<NodeId, number>(ids.map((id, i) => [id, i]));
  const lists = ids.map((id) => (adj.get(id) ?? []).map((to) => index.get(to) as number));

  const score = new Float64Array(n);
  const sigma = new Float64Array(n);
  const delta = new Float64Array(n);
  const dist = new Int32Array(n);
  const queue = new Int32Array(n);
  const stack = new Int32Array(n);
  // One flat predecessor list per source, refilled each round: `predHead[v]` indexes into
  // `predNext`/`predNode`, which is a linked list without the allocation of one array per node.
  const predHead = new Int32Array(n);
  const predNext: number[] = [];
  const predNode: number[] = [];

  // Every note, or an evenly spaced sample of them: the same input always gives the same sample, so
  // the ranking does not shuffle between two renders of an unchanged vault.
  const maxSources = opts.maxSources ?? BETWEENNESS_MAX_SOURCES;
  const k = Math.min(n, maxSources);
  const scale = k > 0 ? n / k : 1;
  for (let s = 0; s < k; s++) {
    const source = k === n ? s : Math.floor((s * n) / k);
    sigma.fill(0);
    delta.fill(0);
    dist.fill(-1);
    predHead.fill(-1);
    predNext.length = 0;
    predNode.length = 0;
    sigma[source] = 1;
    dist[source] = 0;

    let head = 0;
    let tail = 0;
    let top = 0;
    queue[tail++] = source;
    while (head < tail) {
      const v = queue[head++];
      stack[top++] = v;
      for (const w of lists[v]) {
        if (dist[w] < 0) {
          dist[w] = dist[v] + 1;
          queue[tail++] = w;
        }
        if (dist[w] === dist[v] + 1) {
          sigma[w] += sigma[v];
          predNode.push(v);
          predNext.push(predHead[w]);
          predHead[w] = predNode.length - 1;
        }
      }
    }

    while (top > 0) {
      const w = stack[--top];
      for (let e = predHead[w]; e !== -1; e = predNext[e]) {
        const v = predNode[e];
        delta[v] += (sigma[v] / sigma[w]) * (1 + delta[w]);
      }
      if (w !== source) score[w] += delta[w];
    }
  }

  // Halved: every pair is walked from both ends, so each route is counted twice.
  const scores = new Map<NodeId, number>();
  for (let i = 0; i < n; i++) scores.set(ids[i], (score[i] * scale) / 2);
  return rank(graph, scores, opts.limit, opts.realOnly ?? true);
}

/**
 * Betweenness as a share: the fraction of all note pairs whose shortest route runs through a note.
 * The raw score ("695,506") means nothing without the size of the graph behind it; "on 24% of
 * routes" does. `score` is the halved, undirected figure `betweenness` returns.
 */
export function routeShare(score: number, nodeCount: number): number {
  const pairs = ((nodeCount - 1) * (nodeCount - 2)) / 2;
  return pairs > 0 ? Math.min(1, score / pairs) : 0;
}

/** A share as people read one: "24%", "3.4%", "<0.1%". */
export function formatShare(share: number): string {
  const pct = share * 100;
  if (pct >= 10) return `${Math.round(pct)}%`;
  if (pct >= 0.1) return `${pct.toFixed(1).replace(/\.0$/, "")}%`;
  return pct > 0 ? "<0.1%" : "0%";
}

export interface LinkSuggestion {
  a: NodeId;
  b: NodeId;
  aTitle: string;
  bTitle: string;
  /** Neighbours the two already share, most telling first. */
  shared: { id: NodeId; title: string }[];
  /** Shared neighbours as a share of the two notes' own links — 1 means identical neighbourhoods. */
  overlap: number;
}

export interface SuggestOptions extends GraphScope {
  limit: number;
  /** Neighbours two notes must share before the omission is worth reporting. */
  minShared?: number;
  /** A note with more neighbours than this shares them with everyone; it proves nothing. */
  hubCutoff?: number;
}

/**
 * Pairs of notes that share several neighbours but do not link each other.
 *
 * Purely structural, and deliberately so: the whole-vault finder already suggests links from what
 * notes *say* (tf-idf and title mentions), and this answers the different question of what the
 * links themselves imply. Shared neighbours are counted only through notes below `hubCutoff` —
 * two notes both touching `Commodities` have nothing in common worth acting on.
 *
 * Ranked by overlap rather than by the raw count, and hub endpoints are dropped entirely. On the
 * real vault the count alone answered `Crude oil ↔ Natural gas, 98 shared`: true, useless, and it
 * filled every row with the same handful of giant notes. Overlap asks instead what share of each
 * note's links the other one accounts for, which is what makes a missing link worth writing.
 */
export function suggestedLinks(graph: LinkGraph, opts: SuggestOptions): LinkSuggestion[] {
  const adj = neighbours(graph, opts);
  const cutoff = opts.hubCutoff ?? 30;
  const minShared = opts.minShared ?? 3;

  // Counted by walking each connector's members pairwise, rather than comparing every pair of
  // notes in the vault: the vault has ~2,000 notes (2 million pairs) but few busy connectors.
  const linked = new Map<NodeId, Set<NodeId>>();
  for (const [id, list] of adj) linked.set(id, new Set(list));

  const pairs = new Map<string, { a: NodeId; b: NodeId; via: NodeId[] }>();
  for (const [via, list] of adj) {
    if (list.length < 2 || list.length > cutoff) continue;
    const members = [...list].sort();
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const a = members[i];
        const b = members[j];
        if (!graph.nodes.get(a)?.real || !graph.nodes.get(b)?.real) continue;
        // A hub shares neighbours with everything; the pair says nothing about either note.
        if ((adj.get(a)?.length ?? 0) > cutoff || (adj.get(b)?.length ?? 0) > cutoff) continue;
        if (linked.get(a)?.has(b)) continue; // already linked — nothing to suggest
        const key = `${a}|${b}`;
        const entry = pairs.get(key) ?? { a, b, via: [] };
        entry.via.push(via);
        pairs.set(key, entry);
      }
    }
  }

  const out: LinkSuggestion[] = [];
  for (const { a, b, via } of pairs.values()) {
    if (via.length < minShared) continue;
    via.sort((x, y) => (adj.get(x)?.length ?? 0) - (adj.get(y)?.length ?? 0) || x.localeCompare(y));
    // Cosine over the two neighbour sets: shared links divided by the geometric mean of how many
    // each note has, so a small note sharing most of its links outranks a big one sharing a few.
    const overlap = via.length / Math.sqrt((adj.get(a)?.length ?? 1) * (adj.get(b)?.length ?? 1));
    out.push({
      a,
      b,
      aTitle: titleOf(graph, a),
      bTitle: titleOf(graph, b),
      shared: via.map((id) => ({ id, title: titleOf(graph, id) })),
      overlap,
    });
  }
  out.sort(
    (x, y) =>
      y.overlap - x.overlap ||
      y.shared.length - x.shared.length ||
      x.aTitle.localeCompare(y.aTitle) ||
      x.bTitle.localeCompare(y.bTitle)
  );
  return out.slice(0, opts.limit);
}
