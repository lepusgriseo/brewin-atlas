import { test } from "node:test";
import assert from "node:assert/strict";

import { laneOffset, routeLanes, routeTokens } from "../src/comparePaths";
import { kShortestPaths } from "../src/connections/paths";
import { FrontmatterLinkInput, GraphPath, NoteInput } from "../src/connections/types";
import { WORLD_PATH_DEFAULTS } from "../src/settings";
import { buildWorldEngineGraph, toAtlasGraph } from "../src/worldGraph";

const P = (title: string) => `05_Resources/${title}.md`;

function note(
  title: string,
  extra: { fm?: FrontmatterLinkInput[]; links?: string[]; dangling?: string[] } = {}
): NoteInput {
  return {
    path: P(title),
    title,
    aliases: [],
    tags: [],
    frontmatterLinks: extra.fm ?? [],
    links: extra.links ?? [],
    danglingLinks: extra.dangling ?? [],
  };
}

const fm = (key: string, title: string): FrontmatterLinkInput => ({ key, target: P(title), raw: title });

function world(notes: NoteInput[]) {
  const engine = buildWorldEngineGraph({ notes }, { folders: ["05_Resources"], hierarchyField: "up", danglingHubThreshold: 60 });
  return { engine, atlas: toAtlasGraph(engine) };
}

// Two ways from a mining company to an ideology, the shape the real vault answered with:
// through what Glencore sells, and through a mine it owns.
const MINING = world([
  note("Glencore", { fm: [fm("Products", "Coal")] }),
  note("Kamoto", { fm: [fm("Owner", "Glencore"), fm("Country", "DRC")] }),
  note("DRC", { links: [P("Communism")] }),
  note("Coal"),
  note("United States", { links: [P("Coal")] }),
  note("Communism", { links: [P("United States")] }),
]);

const LANES = { stepSpacing: 100, laneSpacing: 80 };

/** A hand-built route of body links, for layout cases the finder would never return. */
function route(...titles: string[]): GraphPath {
  const nodes = titles.map(P);
  const steps = nodes.slice(1).map((to, i) => ({ from: nodes[i], to, type: "link" as const, dir: "forward" as const, cost: 1 }));
  return { nodes, steps, cost: steps.length };
}

function nodeAt(layout: ReturnType<typeof routeLanes>, title: string) {
  const node = layout.nodes.find((n) => n.id === P(title));
  assert.ok(node, `${title} was not placed`);
  return node;
}

test("compare: the finder returns both routes, cheapest first", () => {
  const routes = kShortestPaths(MINING.engine, P("Glencore"), P("Communism"), WORLD_PATH_DEFAULTS);
  assert.deepEqual(
    routes.map((r) => r.nodes),
    [
      [P("Glencore"), P("Coal"), P("United States"), P("Communism")],
      [P("Glencore"), P("Kamoto"), P("DRC"), P("Communism")],
    ]
  );
});

test("lanes: lane 0 runs through the middle, later lanes alternate above and below", () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(laneOffset), [0, -1, 1, -2, 2]);
});

test("lanes: the focus sits left, the target right, and each route gets its own lane", () => {
  const routes = kShortestPaths(MINING.engine, P("Glencore"), P("Communism"), WORLD_PATH_DEFAULTS);
  const layout = routeLanes(MINING.atlas, routes, LANES);

  const focus = nodeAt(layout, "Glencore");
  assert.deepEqual([focus.x, focus.y, focus.ring, focus.endpoint], [-150, 0, 0, true]);
  // Facing left, so the view draws its label on the left, clear of the lanes.
  assert.ok(Math.cos(focus.angle) < 0);
  const target = nodeAt(layout, "Communism");
  assert.deepEqual([target.x, target.y, target.ring, target.endpoint], [150, 0, 3, true]);

  assert.deepEqual([nodeAt(layout, "Coal").x, nodeAt(layout, "Coal").y], [-50, 0]);
  assert.deepEqual([nodeAt(layout, "United States").x, nodeAt(layout, "United States").y], [50, 0]);
  assert.deepEqual([nodeAt(layout, "Kamoto").x, nodeAt(layout, "Kamoto").y], [-50, -80]);
  assert.deepEqual([nodeAt(layout, "DRC").x, nodeAt(layout, "DRC").y], [50, -80]);
  assert.equal(layout.edges.length, 6);
});

test("lanes: every edge and node is coloured by the field that made it", () => {
  const routes = kShortestPaths(MINING.engine, P("Glencore"), P("Communism"), WORLD_PATH_DEFAULTS);
  const layout = routeLanes(MINING.atlas, routes, LANES);
  const edge = (a: string, b: string) =>
    layout.edges.find((e) => (e.from === P(a) && e.to === P(b)) || (e.from === P(b) && e.to === P(a)));
  // Walked against its direction — Kamoto's Owner is Glencore — and still labelled Owner.
  assert.equal(edge("Glencore", "Kamoto")?.field, "Owner");
  assert.equal(edge("Kamoto", "DRC")?.field, "Country");
  assert.equal(edge("DRC", "Communism")?.field, "link");
  assert.equal(nodeAt(layout, "Kamoto").field, "Owner");
});

test("lanes: a note on two routes is placed once, where the cheaper route put it", () => {
  const layout = routeLanes(
    MINING.atlas,
    [route("Glencore", "Coal", "United States", "Communism"), route("Glencore", "Coal", "DRC", "Communism")],
    LANES
  );
  assert.equal(layout.nodes.filter((n) => n.id === P("Coal")).length, 1);
  assert.equal(nodeAt(layout, "Coal").y, 0);
  assert.equal(nodeAt(layout, "DRC").y, -80);
  // The shared Glencore–Coal step is drawn once.
  assert.equal(layout.edges.length, 5);
});

test("lanes: a short route is stretched to the same width as the longest", () => {
  const layout = routeLanes(
    MINING.atlas,
    [route("Glencore", "Coal", "United States", "Communism"), route("Glencore", "Kamoto", "Communism")],
    LANES
  );
  // One step of two, on a diagram three steps wide: halfway across.
  assert.equal(nodeAt(layout, "Kamoto").x, 0);
});

test("lanes: no routes, no diagram", () => {
  assert.deepEqual(routeLanes(MINING.atlas, [], LANES), { nodes: [], edges: [] });
});

test("route tokens: a frontmatter step names its field, pointing the way the link runs", () => {
  const routes = kShortestPaths(MINING.engine, P("Glencore"), P("Communism"), WORLD_PATH_DEFAULTS);
  assert.deepEqual(
    routeTokens(MINING.atlas, routes[0]).map((t) => t.text),
    ["Glencore", "—Products→", "Coal", "←", "United States", "←", "Communism"]
  );
  assert.deepEqual(
    routeTokens(MINING.atlas, routes[1]).map((t) => t.text),
    ["Glencore", "←Owner—", "Kamoto", "—Country→", "DRC", "→", "Communism"]
  );
});

test("route tokens: a bridge through a missing note is one connector, not a stop", () => {
  const g = world([note("Tengiz Field", { dangling: ["Chevron"] }), note("Agbami Field", { dangling: ["Chevron"] })]);
  const [only] = kShortestPaths(g.engine, P("Tengiz Field"), P("Agbami Field"), WORLD_PATH_DEFAULTS);
  const tokens = routeTokens(g.atlas, only);
  assert.deepEqual(
    tokens.map((t) => t.text),
    ["Tengiz Field", "⇄ Chevron", "Agbami Field"]
  );
  assert.deepEqual(
    tokens.filter((t) => t.kind === "node").map((t) => t.id),
    [P("Tengiz Field"), P("Agbami Field")]
  );
});

test("compare defaults: routes stay out of the 05_Resources index unless the blocklist is lifted", () => {
  const up = (title: string): FrontmatterLinkInput => ({ key: "up", target: P("05_Resources"), raw: title });
  const g = world([
    note("05_Resources"),
    note("Fascism", { fm: [up("05_Resources")], links: [P("Italy")] }),
    note("Italy", { links: [P("Mediterranean")] }),
    note("Mediterranean", { links: [P("Cuba")] }),
    note("Cuba", { fm: [up("05_Resources")] }),
  ]);
  const avoided = kShortestPaths(g.engine, P("Fascism"), P("Cuba"), WORLD_PATH_DEFAULTS);
  assert.deepEqual(avoided.map((r) => r.nodes), [[P("Fascism"), P("Italy"), P("Mediterranean"), P("Cuba")]]);

  const allowed = kShortestPaths(g.engine, P("Fascism"), P("Cuba"), { ...WORLD_PATH_DEFAULTS, excludedHubNotes: [] });
  assert.deepEqual(allowed[0].nodes, [P("Fascism"), P("05_Resources"), P("Cuba")]);
});
