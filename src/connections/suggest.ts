// Ranking notes that ought to be linked but aren't. No Obsidian imports → unit-testable.

import { hubFactor } from "./paths";
import { HubOptions, LinkGraph, NodeId, Suggestion, SuggestionReason } from "./types";

export interface SuggestOptions extends HubOptions {
  maxSuggestions: number;
  minSuggestionScore: number;
  weightTfidf: number;
  weightTitleMention: number;
  weightGraph: number;
  weightTags: number;
  weightSibling: number;
  hubDamping: number;
}

export interface SuggestInput {
  /** Text similarity, 0–1, by path. */
  similarity: Map<NodeId, number>;
  /** Notes named in the source's prose but not linked, with the phrase that was found. */
  mentions: Map<NodeId, { phrase: string; alias: boolean }>;
  /** Distinctive terms two notes share, for the reason chip. */
  sharedTerms: (path: NodeId) => string[];
}

/**
 * Notes already connected to `source`, in **either** direction.
 *
 * Undirectedness is the point: if B already links to A, suggesting that A link to B is noise
 * rather than a discovery — the connection exists and is already navigable.
 */
export function alreadyLinked(graph: LinkGraph, source: NodeId): Set<NodeId> {
  const out = new Set<NodeId>([source]);
  for (const adj of graph.adjacency.get(source) ?? []) {
    if (adj.type === "dangling" || adj.type === "tag") continue;
    out.add(adj.to);
  }
  return out;
}

/** Real notes exactly two structural hops away, not expanding through hubs. */
function twoHopNeighbours(graph: LinkGraph, source: NodeId, opts: SuggestOptions): Map<NodeId, number> {
  const shared = new Map<NodeId, number>();
  for (const first of graph.adjacency.get(source) ?? []) {
    if (first.type === "dangling" || first.type === "tag") continue;
    // Going through a 250-link filing note says nothing about the notes on the other side.
    if (hubFactor(graph.degree.get(first.to) ?? 0, opts) > 2) continue;
    for (const second of graph.adjacency.get(first.to) ?? []) {
      if (second.type === "dangling" || second.type === "tag") continue;
      if (second.to === source) continue;
      shared.set(second.to, (shared.get(second.to) ?? 0) + 1);
    }
  }
  return shared;
}

function tagJaccard(a: string[], b: string[]): { score: number; shared: string[] } {
  if (a.length === 0 || b.length === 0) return { score: 0, shared: [] };
  const setB = new Set(b);
  const shared = a.filter((t) => setB.has(t));
  const union = new Set([...a, ...b]).size;
  return { score: union === 0 ? 0 : shared.length / union, shared };
}

function parentOf(graph: LinkGraph, id: NodeId): NodeId | null {
  for (const adj of graph.adjacency.get(id) ?? []) {
    if (adj.type === "up" && adj.dir === "forward") return adj.to;
  }
  return null;
}

/**
 * Rank candidate notes for linking.
 *
 * Every surviving suggestion carries the reasons it was chosen. That is not decoration: a list
 * of bare titles is a black box, and the first bad guess in a black box costs the user their
 * trust in every good one that follows.
 */
export function suggestLinks(
  graph: LinkGraph,
  source: NodeId,
  input: SuggestInput,
  opts: SuggestOptions
): Suggestion[] {
  const sourceNode = graph.nodes.get(source);
  if (!sourceNode) return [];

  const excluded = alreadyLinked(graph, source);
  const twoHop = twoHopNeighbours(graph, source, opts);
  const sourceParent = parentOf(graph, source);

  const candidates = new Set<NodeId>();
  for (const id of input.similarity.keys()) candidates.add(id);
  for (const id of input.mentions.keys()) candidates.add(id);
  for (const id of twoHop.keys()) candidates.add(id);
  for (const tag of sourceNode.tags) {
    for (const adj of graph.adjacency.get("#" + tag) ?? []) candidates.add(adj.to);
  }

  const out: Suggestion[] = [];
  for (const id of candidates) {
    if (excluded.has(id)) continue;
    const node = graph.nodes.get(id);
    if (!node?.real) continue;

    const reasons: SuggestionReason[] = [];

    const mention = input.mentions.get(id);
    const mentionScore = mention ? (mention.alias ? 0.6 : 1) : 0;
    if (mention) reasons.push({ kind: "mention", text: mention.phrase });

    const shared = twoHop.get(id) ?? 0;
    const graphScore = Math.min(1, shared / 4);
    if (shared > 0) reasons.push({ kind: "shared-links", count: shared });

    const similarity = input.similarity.get(id) ?? 0;
    if (similarity > 0) {
      const terms = input.sharedTerms(id);
      if (terms.length) reasons.push({ kind: "terms", terms: terms.slice(0, 3) });
    }

    const tags = tagJaccard(sourceNode.tags, node.tags);
    if (tags.shared.length) reasons.push({ kind: "tags", tags: tags.shared.slice(0, 2) });

    const candidateParent = parentOf(graph, id);
    const sibling = sourceParent !== null && candidateParent === sourceParent;
    if (sibling) {
      const parentTitle = graph.nodes.get(sourceParent as NodeId)?.title ?? "the same parent";
      reasons.push({ kind: "sibling", parent: parentTitle });
    }

    const raw =
      opts.weightTfidf * similarity +
      opts.weightTitleMention * mentionScore +
      opts.weightGraph * graphScore +
      opts.weightTags * tags.score +
      opts.weightSibling * (sibling ? 1 : 0);

    // Damp central notes so they don't head every list, without banning them: `Networking` is
    // often a legitimate suggestion, it just shouldn't be the answer to every question.
    const hub = hubFactor(graph.degree.get(id) ?? 0, opts);
    const normalisedHub = Math.min(1, (hub - 1) / 4);
    const score = raw * (1 - opts.hubDamping * normalisedHub);

    if (score < opts.minSuggestionScore || reasons.length === 0) continue;
    out.push({ path: id, title: node.title, score, reasons });
  }

  return out
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, opts.maxSuggestions);
}
