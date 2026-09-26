// Layout for the relations view: a focus node at the centre with concentric rings, one per hop.
// No Obsidian imports → unit-testable, matching graph.ts's own convention.
//
// The BFS here deliberately mirrors `reachable()` in graph.ts — same hub-cutoff rule, a node past
// the cutoff can be reached and named but does not carry traversal onward — rather than calling
// it, because the layout needs the BFS tree (parent pointers) that `reachable` throws away once
// it has its answer.

import { isVirtual } from "./graph";
import { LinkGraph, NodeId } from "./types";

/**
 * Minimum spacing between two neighbouring nodes on the same ring, measured as arc length in
 * world units. A ring that would pack its nodes tighter than this is pushed outward until it
 * doesn't — see the ring-radius pass in `radialLayout`. Sized to clear the rendered labels,
 * which the view lays along each node's spoke so adjacent ones fan apart rather than collide.
 */
const MIN_NODE_ARC = 22;

export interface LayoutNode {
  id: NodeId;
  title: string;
  real: boolean;
  /** 0 = the focus itself. */
  ring: number;
  /** Radians, kept mainly for the view to place labels; position is already resolved into x/y. */
  angle: number;
  /** World units — the view scales these to pixels and re-centres. */
  x: number;
  y: number;
  degree: number;
  /**
   * The frontmatter field of the tree edge that first reached this node — `"Operators"`,
   * `"Country"`, `"Tag"` — undefined only for the focus itself, which was not reached via
   * anything. What the view groups and colours nodes by.
   */
  field?: string;
  /**
   * One end of a compare route (comparePaths.ts). Drawn at the focus's size with a straight
   * label, which runs left of the node when `angle` points left.
   */
  endpoint?: boolean;
}

export interface LayoutEdge {
  from: NodeId;
  to: NodeId;
  /**
   * A BFS parent→child edge — the tree the rings are built from — as opposed to an extra link
   * between two nodes the tree already placed. This graph is thick with the second kind (every
   * pair of oil fields sharing an operator is one), so the view draws them fainter and the tree
   * stays the thing the eye follows.
   */
  tree: boolean;
  /** The frontmatter field this specific edge came from. */
  field: string;
}

export interface RadialLayout {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
}

export interface RadialLayoutOptions {
  hops: number;
  hubCutoff: number;
  /** World units between one ring and the next. The view scales this to pixels. */
  ringSpacing: number;
  /**
   * Preferred left-to-right order for the field sectors — normally the view's own legend order,
   * so a field sits at roughly the same clock position across different focuses. A field not
   * listed falls back to alphabetical, after every listed one. Omit for plain alphabetical.
   */
  fieldOrder?: string[];
  /**
   * Fields the user has collapsed in the legend. An edge of one of these fields is never
   * traversed, so a node reachable *only* through a collapsed field — and everything hanging off
   * it — never enters the layout, and the fields that remain reflow to use the whole circle. A
   * node also reachable by a field that is not collapsed stays, connected by that one.
   */
  collapsedFields?: string[];
}

export function radialLayout(graph: LinkGraph, focus: NodeId, opts: RadialLayoutOptions): RadialLayout {
  if (!graph.nodes.has(focus)) return { nodes: [], edges: [] };

  const collapsed = new Set(opts.collapsedFields ?? []);
  const ring = new Map<NodeId, number>([[focus, 0]]);
  const parent = new Map<NodeId, NodeId>();
  const parentField = new Map<NodeId, string>();
  // order[k] = nodes first reached at ring k, in BFS discovery order.
  const order: NodeId[][] = [[focus]];

  let frontier: NodeId[] = [focus];
  for (let depth = 0; depth < opts.hops && frontier.length > 0; depth++) {
    const next: NodeId[] = [];
    for (const id of frontier) {
      // Applied when *leaving* a node, exactly as in reachable(): a hub can still be reached and
      // drawn, it just does not carry the layout onward to everything else that touches it.
      if (id !== focus && (graph.degree.get(id) ?? 0) > opts.hubCutoff) continue;
      for (const adj of graph.adjacency.get(id) ?? []) {
        if (collapsed.has(adj.field) || ring.has(adj.to)) continue;
        ring.set(adj.to, depth + 1);
        parent.set(adj.to, id);
        parentField.set(adj.to, adj.field);
        next.push(adj.to);
      }
    }
    if (next.length > 0) order.push(next);
    frontier = next;
  }

  // Angles are assigned by field, not by parent branch: every node sharing a field gets a
  // contiguous slice of the circle, wide in proportion to how many nodes are in it, so the
  // field-grouping boxes the relations view draws never have to overlap — see computeFieldBoxes.
  // A chain that changes field partway through (an Owner hop followed by a Parent hop, say)
  // crosses from one slice into another as it deepens; that is expected, not a defect the layout
  // is trying to avoid — the earlier parent-branch clustering existed only to reduce crossings,
  // a goal this deliberately trades away for groups that are actually separable at all.
  const angle = new Map<NodeId, number>([[focus, 0]]);
  const placed = order.slice(1).flat();
  if (placed.length > 0) {
    const byField = new Map<string, NodeId[]>();
    for (const id of placed) {
      const field = parentField.get(id) as string;
      const list = byField.get(field) ?? [];
      list.push(id);
      byField.set(field, list);
    }

    const preferred = opts.fieldOrder ?? [];
    const fields = [...byField.keys()].sort((a, b) => {
      const ai = preferred.indexOf(a);
      const bi = preferred.indexOf(b);
      if (ai >= 0 && bi >= 0) return ai - bi;
      if (ai >= 0) return -1;
      if (bi >= 0) return 1;
      return a.localeCompare(b);
    });

    // A visible gap between slices, so a field's box can draw its own edge without touching its
    // neighbour's — the same reason a pie chart's wedges are worth a hairline apart.
    const GAP = fields.length > 1 ? 0.05 : 0;
    const available = 2 * Math.PI - GAP * fields.length;
    let cursor = 0;
    for (const field of fields) {
      const members = byField
        .get(field)!
        .sort((a, b) => (ring.get(a) ?? 0) - (ring.get(b) ?? 0) || titleOf(graph, a).localeCompare(titleOf(graph, b)));
      const span = (members.length / placed.length) * available;
      members.forEach((id, i) => angle.set(id, cursor + (span * (i + 0.5)) / members.length));
      cursor += span + GAP;
    }
  }

  // Ring radii. Normally `ring * ringSpacing`, but a ring whose neighbouring nodes would sit
  // closer together than MIN_NODE_ARC — measured along the ring — is pushed outward until they
  // clear. Zoom scales the labels with the diagram, so it can never relieve a crowded ring; only
  // a bigger radius genuinely buys the room. Each ring is also kept at least `ringSpacing` beyond
  // the one inside it, so an outer ring never crosses a bumped inner one.
  const deepest = order.length - 1;
  const ringRadius: number[] = [0];
  for (let r = 1; r <= deepest; r++) {
    const base = r * opts.ringSpacing;
    const seatAngles = (order[r] ?? []).map((id) => angle.get(id) ?? 0).sort((x, y) => x - y);
    let minGap = Infinity;
    for (let i = 1; i < seatAngles.length; i++) minGap = Math.min(minGap, seatAngles[i] - seatAngles[i - 1]);
    if (seatAngles.length > 1) {
      // The wrap-around gap between the last node and the first, the long way round the circle.
      minGap = Math.min(minGap, 2 * Math.PI - (seatAngles[seatAngles.length - 1] - seatAngles[0]));
    }
    const needed =
      seatAngles.length > 1 && minGap > 1e-6
        ? Math.min(MIN_NODE_ARC / minGap, base + opts.ringSpacing * 6)
        : 0;
    ringRadius[r] = Math.max(base, needed, ringRadius[r - 1] + opts.ringSpacing);
  }

  const nodes: LayoutNode[] = [];
  for (const [id, r] of ring) {
    const node = graph.nodes.get(id);
    const a = angle.get(id) ?? 0;
    const radius = ringRadius[r] ?? r * opts.ringSpacing;
    nodes.push({
      id,
      title: node?.title ?? id,
      real: node?.real ?? false,
      ring: r,
      angle: a,
      x: radius * Math.cos(a),
      y: radius * Math.sin(a),
      degree: graph.degree.get(id) ?? 0,
      field: parentField.get(id),
    });
  }

  // Every adjacency between two placed nodes, each pair drawn once, tree edges flagged so the
  // view can tell "why this ring" from "also related" at a glance.
  const seen = new Set<string>();
  const edges: LayoutEdge[] = [];
  for (const id of ring.keys()) {
    for (const adj of graph.adjacency.get(id) ?? []) {
      if (!ring.has(adj.to) || collapsed.has(adj.field)) continue;
      const key = id < adj.to ? `${id} ${adj.to}` : `${adj.to} ${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const isTree = parent.get(id) === adj.to || parent.get(adj.to) === id;
      edges.push({ from: id, to: adj.to, tree: isTree, field: adj.field });
    }
  }

  return { nodes, edges };
}

function titleOf(graph: LinkGraph, id: NodeId): string {
  return graph.nodes.get(id)?.title ?? id;
}

/**
 * The visible dot's radius for a node — the focus larger and fixed, everything else scaled (and
 * capped) by how many other notes touch it. One formula, used everywhere a node's size matters:
 * drawing it, fitting the view to it, and boxing a field's members around it. It used to be
 * copied at each of those call sites; kept here now so the three could not quietly drift apart.
 */
export function nodeRadius(node: LayoutNode): number {
  return node.ring === 0 || node.endpoint ? 14 : Math.min(12, 5 + Math.sqrt(node.degree) * 1.6);
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * A bounding box per field, grown to cover every node that field connects — the "boxes around
 * each property category" the relations view draws behind the diagram.
 *
 * `extentOf` is supplied by the caller rather than computed here because how far a box needs to
 * reach past a node's own circle depends on the rendered label's width, which is a font-metric
 * question this module has no business answering — see `nodeRadius` for the one piece of that
 * math that *does* belong here.
 *
 * Nothing about a radial layout keeps a field's members physically contiguous — a "Partners"
 * bridge on ring 1 and an unrelated "Partners" node three branches over on ring 3 both count —
 * so a box here is a plain axis-aligned bound, not a hull hugging the members' actual shape. On
 * the graphs this vault produces that is normal, not a bug: the whole reason two nodes share a
 * field is a relationship, not a rule that they should sit near each other.
 */
export function computeFieldBoxes(
  nodes: LayoutNode[],
  extentOf: (node: LayoutNode) => Bounds
): Map<string, Bounds> {
  const boxes = new Map<string, Bounds>();
  for (const node of nodes) {
    if (!node.field) continue; // the focus belongs to no group — it is what every group relates to
    const e = extentOf(node);
    const existing = boxes.get(node.field);
    if (!existing) {
      boxes.set(node.field, { ...e });
    } else {
      existing.minX = Math.min(existing.minX, e.minX);
      existing.minY = Math.min(existing.minY, e.minY);
      existing.maxX = Math.max(existing.maxX, e.maxX);
      existing.maxY = Math.max(existing.maxY, e.maxY);
    }
  }
  return boxes;
}

/**
 * Every node's immediate tree-parent, derived from ring distance rather than stored directly on
 * `LayoutEdge` (which only knows a pair is *a* tree edge, not which end is nearer the focus).
 * Shared by `collapseBridges` and by the relations view's own "show only the connecting path"
 * search behaviour — both need to walk from some node back toward ring 0.
 */
export function treeParents(layout: RadialLayout): Map<NodeId, NodeId> {
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  const parents = new Map<NodeId, NodeId>();
  for (const e of layout.edges) {
    if (!e.tree) continue;
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) continue;
    const [parent, child] = a.ring < b.ring ? [a, b] : [b, a];
    parents.set(child.id, parent.id);
  }
  return parents;
}

/**
 * "Hide bridge nodes": removes every virtual node (past ring 0) from an already-computed layout,
 * rerouting its tree-children to its own tree-parent so two real notes that share an operator or
 * field connect with one direct line instead of a dot in between. Positions are untouched — this
 * is purely how the same layout is drawn, not a different one, so ring/hop distance still means
 * exactly what it always has.
 *
 * The focus is never hidden even when it is itself virtual — pivoting onto a bridge makes it the
 * thing being explored, not something in the way of exploring something else.
 *
 * Non-tree ("extra") edges touching a hidden bridge are dropped rather than rerouted: rerouting
 * every pair of a hub's citers to each other would turn a 25-member country into a ~300-edge
 * mess, which is the opposite of what decluttering is for.
 */
export function collapseBridges(layout: RadialLayout): RadialLayout {
  const hidden = new Set(layout.nodes.filter((n) => n.ring > 0 && isVirtual(n.id)).map((n) => n.id));
  if (hidden.size === 0) return layout;

  // Each hidden bridge's own tree-parent — the real (or at least visible) node standing in for it
  // once it disappears.
  const parentOfHidden = treeParents(layout);

  const nodes = layout.nodes.filter((n) => !hidden.has(n.id));
  const edges: LayoutEdge[] = [];
  for (const e of layout.edges) {
    const fromHidden = hidden.has(e.from);
    const toHidden = hidden.has(e.to);
    if (!fromHidden && !toHidden) {
      edges.push(e);
      continue;
    }
    // An extra edge into a now-invisible node has nowhere sensible to point.
    if (!e.tree) continue;

    const hiddenId = fromHidden ? e.from : e.to;
    const otherId = fromHidden ? e.to : e.from;
    const reroutedParent = parentOfHidden.get(hiddenId);
    // The bridge's own inbound edge (parent → bridge) vanishes along with the bridge itself,
    // rather than becoming a self-loop.
    if (!reroutedParent || reroutedParent === otherId) continue;
    edges.push({ from: reroutedParent, to: otherId, tree: true, field: e.field });
  }

  return { nodes, edges };
}
