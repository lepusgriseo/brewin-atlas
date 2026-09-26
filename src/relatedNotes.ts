// What sits one hop from a node, grouped by the bridge that connects it — the list offered from
// a node's right-click menu. No Obsidian imports → unit-testable, matching graph.ts's convention.
//
// Almost every edge in this graph passes through a virtual node (a shared operator, field or
// tag) rather than joining two real notes directly, so "directly related" here means "one hop
// via a shared bridge" as much as it means a literal note-to-note link — the same reading
// brewin-links' neighbourhood.ts settled on for the same shape of graph.

import { isVirtual } from "./graph";
import { LinkGraph, NodeId } from "./types";

export interface RelatedNote {
  id: NodeId;
  title: string;
}

export interface RelatedGroup {
  /** Null for a genuine direct link with no bridge in between. */
  via: string | null;
  notes: RelatedNote[];
}

export interface RelatedOptions {
  /** A bridge cited by more notes than this is a category, not a relationship — see graph.ts. */
  hubCutoff: number;
}

/**
 * Real notes one hop from `from`, grouped by what connects them.
 *
 * A node's own adjacency is always to a real note or a virtual bridge — never bridge-to-bridge,
 * because every edge is built from a real atlas note's frontmatter (see graph.ts's `join`) — so
 * a virtual node's neighbours are already the real notes citing it, and a real note's virtual
 * neighbours need exactly one more step through to reach the notes on the other side.
 */
export function directRelations(graph: LinkGraph, from: NodeId, opts: RelatedOptions): RelatedGroup[] {
  const direct: RelatedNote[] = [];
  const groups: RelatedGroup[] = [];

  for (const adj of graph.adjacency.get(from) ?? []) {
    if (!graph.nodes.has(adj.to)) continue;

    if (!isVirtual(adj.to)) {
      direct.push({ id: adj.to, title: graph.nodes.get(adj.to)?.title ?? adj.to });
      continue;
    }

    // The safety valve applies here too: a bridge broad enough to not carry the map's own hop
    // filter through it should not fill this menu with the same "everything" either.
    if ((graph.degree.get(adj.to) ?? 0) > opts.hubCutoff) continue;

    const notes = (graph.adjacency.get(adj.to) ?? [])
      .filter((a) => a.to !== from && !isVirtual(a.to))
      .map((a) => ({ id: a.to, title: graph.nodes.get(a.to)?.title ?? a.to }));
    if (notes.length === 0) continue;

    groups.push({
      via: adj.via ?? graph.nodes.get(adj.to)?.title ?? adj.to,
      notes: dedupeSorted(notes),
    });
  }

  if (direct.length > 0) groups.unshift({ via: null, notes: dedupeSorted(direct) });

  // Direct links first, then the most-shared bridge — the strongest relation reads at the top.
  return groups.sort((a, b) => {
    if (a.via === null || b.via === null) return a.via === b.via ? 0 : a.via === null ? -1 : 1;
    return b.notes.length - a.notes.length || a.via.localeCompare(b.via);
  });
}

function dedupeSorted(notes: RelatedNote[]): RelatedNote[] {
  const seen = new Set<NodeId>();
  const out: RelatedNote[] = [];
  for (const n of notes) {
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    out.push(n);
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}
