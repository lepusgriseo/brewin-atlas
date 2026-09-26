import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildGraph, danglingId, tagId } from "../../src/connections/graph";
import { hubFactor, isDistinctRoute, kShortestPaths, overlap, shortestPath } from "../../src/connections/paths";
import { CONNECTIONS_DEFAULTS } from "../../src/connections/settings";
import { BGP, DICTIONARY, LANS, NETWORKING, ROUTING, SWITCHING, networkingInput, withoutMocShortcut } from "./fixtures/networking";

const graph = buildGraph(networkingInput, CONNECTIONS_DEFAULTS);

/** Settings with the hub blocklist off, so only the *penalty* can produce a good answer. */
const noBlocklist = { ...CONNECTIONS_DEFAULTS, excludedHubNotes: [] };

test("the motivating example: LANs to BGP is two hops via Networking", () => {
  const path = shortestPath(graph, LANS, BGP, CONNECTIONS_DEFAULTS);
  assert.ok(path);
  assert.deepEqual(path.nodes, [LANS, NETWORKING, BGP]);
  assert.deepEqual(
    path.steps.map((s) => [s.type, s.dir]),
    [
      ["up", "forward"], // LANs ↑ Networking — the hierarchy edge
      ["link", "forward"], // Networking → BGP — the MOC table link
    ]
  );
  assert.equal(path.cost, 2);
});

test("paths are symmetric: reversing the endpoints reverses the route", () => {
  const forward = shortestPath(graph, LANS, BGP, CONNECTIONS_DEFAULTS);
  const back = shortestPath(graph, BGP, LANS, CONNECTIONS_DEFAULTS);
  assert.ok(forward && back);
  assert.deepEqual(back.nodes, [...forward.nodes].reverse());
  assert.deepEqual(
    back.steps.map((s) => s.dir),
    ["reverse", "reverse"],
    "the same edges, walked the other way"
  );
});

test("the hub penalty is what rejects the Dictionary shortcut, not luck", () => {
  // With the MOC's direct link gone, the honest route is three hops while `Dictionary` offers
  // a two-hop shortcut. Isolate the penalty by dropping tag and dangling bridges, which are a
  // separate mechanism with their own tests.
  const opts = { ...noBlocklist, useTagEdges: false, useDanglingEdges: false };
  const g = buildGraph(withoutMocShortcut(), opts);

  const penalised = shortestPath(g, LANS, BGP, opts);
  assert.ok(penalised);
  assert.deepEqual(penalised.nodes, [LANS, NETWORKING, ROUTING, BGP]);
  assert.equal(penalised.cost, 3);

  // Now the decisive half: turn the penalty off and the same graph gives the useless answer.
  const naive = shortestPath(g, LANS, BGP, { ...opts, hubPenaltyEnabled: false });
  assert.ok(naive);
  assert.deepEqual(naive.nodes, [LANS, DICTIONARY, BGP]);
  assert.equal(naive.cost, 2, "two hops, and completely uninformative");
});

test("hubFactor separates a topic hub from a filing hub", () => {
  const f = (deg: number) => hubFactor(deg, CONNECTIONS_DEFAULTS);
  assert.equal(f(3), 1, "an ordinary note is never penalised");
  assert.equal(f(12), 1, "nor is one at the soft threshold");
  assert.ok(f(40) > 1.9 && f(40) < 2.3, "a topic MOC costs about double — still routable");
  assert.ok(f(172) > 3.9 && f(172) < 4.2, "Dictionary costs four times");
  assert.ok(f(485) > 5.5 && f(485) < 6.2, "Days effectively drops out");
  assert.ok(f(485) > f(172) && f(172) > f(40), "monotonic in degree");
  assert.equal(hubFactor(485, { ...CONNECTIONS_DEFAULTS, hubPenaltyEnabled: false }), 1);
});

test("a shared missing note bridges two notes, and beats a broad shared tag", () => {
  const opts = { ...noBlocklist, maxHops: 2 };
  const g = buildGraph(withoutMocShortcut(), opts);
  const path = shortestPath(g, LANS, BGP, opts);
  assert.ok(path);
  // Both notes link [[MAC]] and [[Routers]]; either is a legitimate answer, but the bridge
  // must be a dangling node rather than the tag, which is weaker evidence and costs more.
  assert.equal(path.nodes.length, 3);
  assert.ok([danglingId("MAC"), danglingId("Routers")].includes(path.nodes[1]));
  assert.equal(path.steps[0].type, "dangling");
  assert.ok(path.cost < 2 * CONNECTIONS_DEFAULTS.costTagHalfEdge);
});

test("a shared tag connects notes when nothing else does", () => {
  const opts = { ...noBlocklist, useDanglingEdges: false, maxHops: 2 };
  const g = buildGraph(withoutMocShortcut(), opts);
  const path = shortestPath(g, LANS, BGP, opts);
  assert.ok(path);
  assert.deepEqual(path.nodes, [LANS, tagId("ComputerScience/Networking"), BGP]);
  assert.equal(path.steps[0].via, "ComputerScience/Networking");
});

test("the hop cap is a real constraint, not a filter over the cheapest route", () => {
  const opts = { ...noBlocklist, useTagEdges: false, useDanglingEdges: false };
  const g = buildGraph(withoutMocShortcut(), opts);
  // At three hops the honest route fits. At two, only the expensive Dictionary shortcut does.
  assert.equal(shortestPath(g, LANS, BGP, { ...opts, maxHops: 3 })?.nodes.length, 4);
  assert.deepEqual(shortestPath(g, LANS, BGP, { ...opts, maxHops: 2 })?.nodes, [LANS, DICTIONARY, BGP]);
  assert.equal(shortestPath(g, LANS, BGP, { ...opts, maxHops: 1 }), null);
});

test("unreachable and degenerate cases return cleanly", () => {
  const g = buildGraph(
    { notes: [{ path: "lonely.md", title: "lonely", aliases: [], tags: [], links: [], danglingLinks: [], frontmatterLinks: [] }] },
    CONNECTIONS_DEFAULTS
  );
  assert.equal(shortestPath(g, "lonely.md", "missing.md", CONNECTIONS_DEFAULTS), null);
  assert.equal(shortestPath(graph, LANS, "missing.md", CONNECTIONS_DEFAULTS), null);
  const self = shortestPath(graph, LANS, LANS, CONNECTIONS_DEFAULTS);
  assert.deepEqual(self, { nodes: [LANS], steps: [], cost: 0 });
});

test("blocked hub notes are never routed through, but stay reachable as a destination", () => {
  // `Dictionary` is on the default blocklist.
  const viaDict = shortestPath(graph, LANS, BGP, { ...CONNECTIONS_DEFAULTS, useTagEdges: false, useDanglingEdges: false });
  assert.equal(viaDict?.nodes.includes(DICTIONARY), false);
  assert.ok(shortestPath(graph, LANS, DICTIONARY, CONNECTIONS_DEFAULTS), "still findable as an endpoint");
});

test("k-shortest offers different explanations, not one route with detours", () => {
  const opts = { ...noBlocklist, useTagEdges: false, useDanglingEdges: false };
  const g = buildGraph(networkingInput, opts);
  const paths = kShortestPaths(g, LANS, BGP, opts);

  assert.deepEqual(paths[0].nodes, [LANS, NETWORKING, BGP], "best route first");
  for (let i = 1; i < paths.length; i++) {
    assert.ok(paths[i].cost >= paths[i - 1].cost, "ordered by cost");
  }
  const routes = paths.map((p) => p.nodes.join(">"));
  assert.equal(new Set(routes).size, routes.length, "no duplicates");
  for (const p of paths) assert.ok(p.steps.length <= opts.maxHops);

  // Every route through Networking is the same explanation — "they are both under Networking"
  // — so exactly one of them is shown, and the genuinely different Dictionary route is kept.
  assert.equal(
    routes.filter((r) => r.includes(NETWORKING)).length,
    1,
    "no detours around the route already shown"
  );
  assert.ok(routes.some((r) => r.includes(DICTIONARY)), "a route through somewhere else is kept");
  assert.equal(routes.some((r) => r.includes(SWITCHING) && r.includes(NETWORKING)), false);
});

test("a deep candidate pool is generated before filtering, or the search stalls", () => {
  // Filtering inside Yen's loop starves it: it expands from what it has accepted, so if the
  // cheapest spur is always a reword it is rejected and nothing is left to expand from. This
  // is the shape that caught it on the real vault — one specific route plus a hub route.
  const opts = { ...noBlocklist, useTagEdges: false, useDanglingEdges: false, maxPaths: 5 };
  const g = buildGraph(withoutMocShortcut(), opts);
  const paths = kShortestPaths(g, LANS, BGP, opts);
  assert.ok(paths.length >= 2, "a second explanation must survive, not just the cheapest");
  assert.deepEqual(paths[0].nodes, [LANS, NETWORKING, ROUTING, BGP]);
  assert.ok(
    paths.some((p) => p.nodes.includes(DICTIONARY)),
    "the hub route is a different explanation and is still offered, just not first"
  );
});

test("isDistinctRoute rejects a known route with a detour bolted on", () => {
  const base = { nodes: ["x", "m", "y"], steps: [], cost: 1 };
  const detour = { nodes: ["x", "m", "n", "y"], steps: [], cost: 2 };
  const other = { nodes: ["x", "p", "y"], steps: [], cost: 3 };
  assert.equal(isDistinctRoute(base, detour), false, "superset of the known intermediates");
  assert.equal(isDistinctRoute(base, other), true);
  assert.equal(isDistinctRoute(base, base), false);
});

test("the diversity filter rejects reworded routes", () => {
  const a = { nodes: ["x", "m", "n", "y"], steps: [], cost: 1 };
  const b = { nodes: ["x", "m", "n", "y"], steps: [], cost: 1 };
  const c = { nodes: ["x", "p", "q", "y"], steps: [], cost: 1 };
  const d = { nodes: ["x", "m", "q", "y"], steps: [], cost: 1 };
  assert.equal(overlap(a, b), 1, "identical intermediates");
  assert.equal(overlap(a, c), 0, "nothing in common");
  assert.ok(overlap(a, d) > 0.3 && overlap(a, d) < 0.4, "one of three shared");
});

test("per-step costs are reported so the why? toggle can explain a route", () => {
  const path = shortestPath(graph, LANS, DICTIONARY, CONNECTIONS_DEFAULTS);
  assert.ok(path);
  assert.equal(path.steps.length, 1);
  assert.ok(path.steps[0].cost > 4, "entering a 172-degree note is what the route paid for");
  assert.equal(
    path.steps.reduce((s, x) => s + x.cost, 0),
    path.cost
  );
});
