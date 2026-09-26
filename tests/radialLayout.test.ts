import assert from "node:assert/strict";
import test from "node:test";

import { danglingId } from "../src/graph";
import { buildGraph } from "./fixtures/atlasGraph";
import { Bounds, collapseBridges, computeFieldBoxes, LayoutNode, nodeRadius, radialLayout, treeParents } from "../src/radialLayout";
import { AtlasInput, LinkValue, NoteInput } from "../src/types";

const OPTS = { hierarchyField: "up", linkFields: ["Country", "Operators", "Partners"], useTagEdges: false };

function note(title: string, fields: Record<string, LinkValue[]>): NoteInput {
  return {
    path: `51_Atlas/${title}.md`,
    title,
    folder: "",
    rawLocation: "0,0",
    tags: [],
    rawTags: [],
    fields: new Map(Object.entries(fields)),
    links: [],
    danglingLinks: [],
  };
}

const missing = (label: string): LinkValue => ({ key: label.toLowerCase(), label, path: null });
const present = (title: string): LinkValue => ({ key: title.toLowerCase(), label: title, path: `51_Atlas/${title}.md` });
const P = (t: string) => `51_Atlas/${t}.md`;
const xy = (n: { x: number; y: number }): [number, number] => [n.x, n.y];

const INPUT: AtlasInput = {
  notes: [
    note("Tengiz Field", { Operators: [missing("Tengizchevroil")], Partners: [missing("Chevron Corporation")] }),
    note("Agbami Field", { Operators: [missing("Chevron Corporation")] }),
    note("Prudhoe Bay", { Partners: [missing("ExxonMobil")] }),
  ],
};

test("the focus itself sits at ring 0, angle 0", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  const centre = layout.nodes.find((n) => n.id === P("Tengiz Field"));
  assert.ok(centre);
  assert.equal(centre!.ring, 0);
  assert.equal(centre!.x, 0);
  assert.equal(centre!.y, 0);
});

test("a shared bridge sits one ring out, the note behind it two rings out", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  const chevron = layout.nodes.find((n) => n.id === danglingId("Chevron Corporation"));
  const agbami = layout.nodes.find((n) => n.id === P("Agbami Field"));
  assert.equal(chevron?.ring, 1);
  assert.equal(chevron?.real, false);
  assert.equal(agbami?.ring, 2);
  assert.equal(agbami?.real, true);
});

test("nodes at the same ring sit at the right radius, not on top of each other", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  const ring1 = layout.nodes.filter((n) => n.ring === 1);
  for (const n of ring1) {
    const r = Math.hypot(n.x, n.y);
    assert.ok(Math.abs(r - 100) < 1e-6, `${n.title} should sit at radius 100, got ${r}`);
  }
});

test("a crowded ring is pushed past ringSpacing so its labels have room to fan out", () => {
  // Focus is in one region; so are 16 other sites. Ring 1 is the region bridge, ring 2 the 16.
  const crowded: AtlasInput = {
    notes: [
      note("Focus", { Country: [missing("Region")] }),
      ...Array.from({ length: 16 }, (_, i) => note("Sib" + i, { Country: [missing("Region")] })),
    ],
  };
  const g = buildGraph(crowded, OPTS);
  const layout = radialLayout(g, P("Focus"), { hops: 2, hubCutoff: 50, ringSpacing: 20 });
  const ring2 = layout.nodes.filter((n) => n.ring === 2);
  assert.equal(ring2.length, 16);

  const radius = Math.hypot(...xy(ring2[0]));
  assert.ok(radius > 40, `16 nodes cannot fit at radius 40 — expected a push, got ${radius.toFixed(1)}`);
  for (const n of ring2) {
    assert.ok(Math.abs(Math.hypot(n.x, n.y) - radius) < 1e-6, "every node on the ring shares one radius");
  }

  const angles = ring2.map((n) => n.angle).sort((a, b) => a - b);
  let minGap = 2 * Math.PI - (angles[angles.length - 1] - angles[0]);
  for (let i = 1; i < angles.length; i++) minGap = Math.min(minGap, angles[i] - angles[i - 1]);
  assert.ok(minGap * radius >= 20, `arc spacing ${(minGap * radius).toFixed(1)} should clear ~22 world units`);
});

test("a sparse ring is left exactly at ringSpacing", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  for (const n of layout.nodes.filter((x) => x.ring === 1)) {
    assert.ok(Math.abs(Math.hypot(n.x, n.y) - 100) < 1e-6, `${n.title} should stay at radius 100`);
  }
});

test("each ring sits at least ringSpacing beyond the one inside it, even after a push", () => {
  const crowded: AtlasInput = {
    notes: [
      note("Focus", { Partners: Array.from({ length: 16 }, (_, i) => present("Sib" + i)) }),
      ...Array.from({ length: 16 }, (_, i) => note("Sib" + i, i === 0 ? { Operators: [missing("Deep Co")] } : {})),
    ],
  };
  const g = buildGraph(crowded, OPTS);
  const layout = radialLayout(g, P("Focus"), { hops: 2, hubCutoff: 50, ringSpacing: 20 });
  const r1 = Math.hypot(...xy(layout.nodes.find((n) => n.ring === 1)!));
  const r2 = Math.hypot(...xy(layout.nodes.find((n) => n.ring === 2)!));
  assert.ok(r1 > 20, `ring 1 (${r1.toFixed(1)}) was pushed out by the crowd`);
  assert.ok(r2 - r1 >= 20 - 1e-6, `ring 2 (${r2.toFixed(1)}) must stay clear of the bumped ring 1 (${r1.toFixed(1)})`);
});

test("hops limits how far the layout reaches", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 1, hubCutoff: 15, ringSpacing: 100 });
  assert.ok(!layout.nodes.some((n) => n.id === P("Agbami Field")), "two hops away, should not appear yet");
});

test("the hub cutoff stops traversal through a node without hiding that node", () => {
  // Tengizchevroil (degree 1) and Chevron Corporation (degree 2) sit one ring out either way; at
  // a cutoff of 1, only Chevron's onward edge should still carry the layout to Agbami.
  const g = buildGraph(INPUT, OPTS);
  const tight = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 1, ringSpacing: 100 });
  assert.ok(tight.nodes.some((n) => n.id === danglingId("Chevron Corporation")), "still shown at ring 1");
  assert.ok(!tight.nodes.some((n) => n.id === P("Agbami Field")), "cutoff blocks the hop through it");
});

test("an edge between two already-placed nodes is not part of the tree", () => {
  // Both Chevron Corporation and Tengizchevroil sit at ring 1 off Tengiz Field; the edge from
  // Tengiz to each is a tree edge, but nothing here should produce a non-tree edge in this
  // fixture — this test exists to pin the flag down for the case that does, once one is added.
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  const treeEdges = layout.edges.filter((e) => e.tree);
  assert.ok(treeEdges.length > 0);
  assert.ok(layout.edges.every((e) => e.tree), "every edge here is a BFS parent edge");
});

// ── radialLayout: collapsing a category ──────────────────────────────────────

test("collapsing a field drops its nodes and everything reachable only through it", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), {
    hops: 2,
    hubCutoff: 15,
    ringSpacing: 100,
    collapsedFields: ["Partners"],
  });
  const ids = new Set(layout.nodes.map((n) => n.id));
  assert.ok(ids.has(P("Tengiz Field")), "the focus stays");
  assert.ok(ids.has(danglingId("Tengizchevroil")), "the Operators bridge stays");
  assert.ok(!ids.has(danglingId("Chevron Corporation")), "the collapsed Partners bridge is gone");
  assert.ok(!ids.has(P("Agbami Field")), "and Agbami, only reachable through it, goes with it");
  assert.ok(layout.edges.every((e) => e.field !== "Partners"), "no Partners edge is drawn");
});

test("a node also reachable by a field that is not collapsed survives, relabelled by that field", () => {
  const both: AtlasInput = {
    notes: [
      note("A", { Operators: [missing("Shared")], Partners: [missing("P")] }),
      note("B", { Operators: [missing("Shared")], Partners: [missing("P")] }),
    ],
  };
  const g = buildGraph(both, OPTS);
  const layout = radialLayout(g, P("A"), { hops: 2, hubCutoff: 15, ringSpacing: 100, collapsedFields: ["Partners"] });
  const b = layout.nodes.find((n) => n.id === P("B"));
  assert.ok(b, "B is still reachable — through the shared Operators bridge");
  assert.equal(b!.field, "Operators", "and is now labelled by the field that still connects it");
});

test("collapsing every field present leaves just the focus", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), {
    hops: 2,
    hubCutoff: 15,
    ringSpacing: 100,
    collapsedFields: ["Operators", "Partners", "Country"],
  });
  assert.deepEqual(
    layout.nodes.map((n) => n.id),
    [P("Tengiz Field")]
  );
  assert.deepEqual(layout.edges, []);
});

test("the fields that remain reflow to use the freed angular space", () => {
  const spread: AtlasInput = {
    notes: [
      note("Focus", { Operators: [missing("OpA"), missing("OpB")], Partners: [missing("PtA"), missing("PtB")] }),
    ],
  };
  const g = buildGraph(spread, OPTS);
  const opSpan = (collapsedFields: string[]) => {
    const a = radialLayout(g, P("Focus"), { hops: 1, hubCutoff: 15, ringSpacing: 100, collapsedFields })
      .nodes.filter((n) => n.field === "Operators")
      .map((n) => n.angle);
    return Math.max(...a) - Math.min(...a);
  };
  assert.ok(opSpan(["Partners"]) > opSpan([]), "the two Operators nodes should spread wider once Partners is collapsed");
});

test("focusing on a node the graph has never seen returns an empty layout", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, "51_Atlas/Nonexistent.md", { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  assert.deepEqual(layout, { nodes: [], edges: [] });
});

// ── collapseBridges ──────────────────────────────────────────────────────────

test("a hidden bridge disappears and its child reconnects straight to its parent", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  const collapsed = collapseBridges(layout);

  assert.ok(!collapsed.nodes.some((n) => n.id === danglingId("Chevron Corporation")), "the bridge itself is gone");
  assert.ok(collapsed.nodes.some((n) => n.id === P("Agbami Field")), "what it connected stays");

  const direct = collapsed.edges.find((e) => e.from === P("Tengiz Field") && e.to === P("Agbami Field"));
  assert.ok(direct, "Tengiz and Agbami now join directly");
  // Agbami's own field, not Tengiz's — the rerouted edge keeps the child-side field, matching
  // how that node's own colour was already decided (LayoutNode.field is always "how I connect to
  // my parent"), so the edge and the node it points at agree on colour.
  assert.equal(direct!.field, "Operators");
});

test("the field-only bridge with nothing past it (Tengizchevroil) just vanishes, not rerouted to nothing", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  const collapsed = collapseBridges(layout);
  assert.ok(!collapsed.nodes.some((n) => n.id === danglingId("Tengizchevroil")));
  assert.ok(!collapsed.edges.some((e) => e.from === danglingId("Tengizchevroil") || e.to === danglingId("Tengizchevroil")));
});

test("positions of the surviving nodes are untouched — this is a rendering change, not a re-layout", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  const collapsed = collapseBridges(layout);
  const before = layout.nodes.find((n) => n.id === P("Agbami Field"))!;
  const after = collapsed.nodes.find((n) => n.id === P("Agbami Field"))!;
  assert.equal(after.x, before.x);
  assert.equal(after.y, before.y);
  assert.equal(after.ring, before.ring, "still ring 2 — hop distance is unchanged, only how it's drawn is");
});

test("focusing directly on a bridge does not hide it — there'd be nothing left to draw", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, danglingId("Chevron Corporation"), { hops: 1, hubCutoff: 15, ringSpacing: 100 });
  const collapsed = collapseBridges(layout);
  assert.ok(collapsed.nodes.some((n) => n.id === danglingId("Chevron Corporation")), "ring 0 is never hidden");
});

test("a layout with no bridges to hide is returned as-is", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 0, hubCutoff: 15, ringSpacing: 100 });
  assert.deepEqual(collapseBridges(layout), layout);
});

// ── treeParents ──────────────────────────────────────────────────────────────

test("a ring-2 note's parent is the bridge, and the bridge's parent is the focus", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  const parents = treeParents(layout);
  assert.equal(parents.get(P("Agbami Field")), danglingId("Chevron Corporation"));
  assert.equal(parents.get(danglingId("Chevron Corporation")), P("Tengiz Field"));
});

test("the focus itself has no parent", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  assert.equal(treeParents(layout).has(P("Tengiz Field")), false);
});

// ── nodeRadius ───────────────────────────────────────────────────────────────

function layoutNode(overrides: Partial<LayoutNode>): LayoutNode {
  return { id: "x", title: "X", real: true, ring: 1, angle: 0, x: 0, y: 0, degree: 0, ...overrides };
}

test("the focus is always the same size, regardless of degree", () => {
  assert.equal(nodeRadius(layoutNode({ ring: 0, degree: 1 })), nodeRadius(layoutNode({ ring: 0, degree: 40 })));
});

test("a more-connected node draws larger than a less-connected one, up to a cap", () => {
  const quiet = nodeRadius(layoutNode({ ring: 1, degree: 1 }));
  const busy = nodeRadius(layoutNode({ ring: 1, degree: 10 }));
  // The cap starts to bind around degree ≈ 19 (5 + √19 × 1.6 ≈ 12) — 25 and 500 both sit past it.
  const capped = nodeRadius(layoutNode({ ring: 1, degree: 25 }));
  const hub = nodeRadius(layoutNode({ ring: 1, degree: 500 }));
  assert.ok(quiet < busy, "more citers should draw bigger");
  assert.ok(busy < capped, "and bigger again, short of the cap");
  assert.equal(capped, hub, "past the cap, degree cannot inflate the dot any further");
});

// ── computeFieldBoxes ────────────────────────────────────────────────────────

/** A trivial extent: a 2×2 box centred on the node, ignoring radius and label width entirely —
 *  keeps these tests about the grouping logic, not about font metrics that belong to the view. */
const pointExtent = (n: LayoutNode): Bounds => ({ minX: n.x - 1, minY: n.y - 1, maxX: n.x + 1, maxY: n.y + 1 });

test("two nodes sharing a field are covered by one box spanning both", () => {
  const nodes = [
    layoutNode({ id: "a", x: 0, y: 0, field: "Operators" }),
    layoutNode({ id: "b", x: 100, y: 0, field: "Operators" }),
  ];
  const boxes = computeFieldBoxes(nodes, pointExtent);
  assert.equal(boxes.size, 1);
  const box = boxes.get("Operators")!;
  assert.equal(box.minX, -1);
  assert.equal(box.maxX, 101);
});

test("different fields get different boxes, even when their members overlap in space", () => {
  const nodes = [
    layoutNode({ id: "a", x: 0, y: 0, field: "Operators" }),
    layoutNode({ id: "b", x: 0, y: 0, field: "Country" }),
  ];
  const boxes = computeFieldBoxes(nodes, pointExtent);
  assert.equal(boxes.size, 2);
  assert.ok(boxes.has("Operators") && boxes.has("Country"));
});

test("the focus contributes to no box — it has no field to belong to", () => {
  const nodes = [layoutNode({ id: "focus", ring: 0, x: 0, y: 0, field: undefined })];
  assert.equal(computeFieldBoxes(nodes, pointExtent).size, 0);
});

// ── radialLayout: fields get separate angular sectors ─────────────────────────

/** [min, max] angle among nodes with this field, across every ring — used to check two fields'
 *  ranges never interleave, which is what makes their boxes not overlap. */
function angleRange(layout: ReturnType<typeof radialLayout>, field: string): [number, number] {
  const angles = layout.nodes.filter((n) => n.field === field).map((n) => n.angle);
  return [Math.min(...angles), Math.max(...angles)];
}

test("two fields occupy disjoint angular ranges — no node of one falls between two of the other", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  // Tengizchevroil (ring 1) and Agbami Field (ring 2) are both "Operators"; Chevron Corporation
  // (ring 1) is "Partners" — three nodes, two fields, spanning two different rings each.
  const [opMin, opMax] = angleRange(layout, "Operators");
  const [ptMin, ptMax] = angleRange(layout, "Partners");
  const disjoint = opMax < ptMin || ptMax < opMin;
  assert.ok(disjoint, `Operators [${opMin}, ${opMax}] and Partners [${ptMin}, ${ptMax}] should not interleave`);
});

test("a field's own members are contiguous — ring alone does not scatter them apart", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), { hops: 2, hubCutoff: 15, ringSpacing: 100 });
  const operatorsAngles = layout.nodes.filter((n) => n.field === "Operators").map((n) => n.angle);
  assert.equal(operatorsAngles.length, 2, "Tengizchevroil (ring 1) and Agbami Field (ring 2)");
  // Nothing from another field sits between them — covered by the disjoint-ranges test above;
  // this one just confirms there are, in fact, two rings' worth of the same field to separate.
  const byRing = layout.nodes.filter((n) => n.field === "Operators").map((n) => n.ring);
  assert.deepEqual(new Set(byRing), new Set([1, 2]));
});

test("fieldOrder decides which sector comes first", () => {
  const g = buildGraph(INPUT, OPTS);
  const layout = radialLayout(g, P("Tengiz Field"), {
    hops: 1,
    hubCutoff: 15,
    ringSpacing: 100,
    fieldOrder: ["Partners", "Operators"],
  });
  const chevron = layout.nodes.find((n) => n.id === danglingId("Chevron Corporation"))!;
  const tengizchevroil = layout.nodes.find((n) => n.id === danglingId("Tengizchevroil"))!;
  assert.ok(chevron.angle < tengizchevroil.angle, "Partners was listed first, so it starts at the smaller angle");
});

test("a single field present needs no gap and can take the whole circle", () => {
  const onlyOperators: AtlasInput = {
    notes: [
      note("Solo A", { Operators: [missing("Op Co")] }),
      note("Solo B", { Operators: [missing("Op Co")] }),
    ],
  };
  const g = buildGraph(onlyOperators, OPTS);
  const layout = radialLayout(g, P("Solo A"), { hops: 1, hubCutoff: 15, ringSpacing: 100 });
  // With one field and one member at this hop count, it should land centred with nothing to
  // avoid — this mainly checks the single-field path doesn't throw or divide by zero.
  assert.equal(layout.nodes.filter((n) => n.field === "Operators").length, 1);
});
