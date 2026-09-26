import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildGraph, danglingId } from "../../src/connections/graph";
import { neighbourCount, neighbourhoodOf } from "../../src/connections/neighbourhood";
import { CONNECTIONS_DEFAULTS } from "../../src/connections/settings";
import { BGP, CS, DICTIONARY, LANS, NETWORKING, ROUTING, SWITCHING, networkingInput } from "./fixtures/networking";

const graph = buildGraph(networkingInput, CONNECTIONS_DEFAULTS);

test("the hierarchy reads as a breadcrumb in both directions", () => {
  const n = neighbourhoodOf(graph, LANS);
  assert.deepEqual(n.ancestors, [NETWORKING, CS], "nearest first");
  assert.deepEqual(neighbourhoodOf(graph, NETWORKING).children.sort(), [LANS, ROUTING, SWITCHING].sort());
  assert.deepEqual(neighbourhoodOf(graph, CS).ancestors, [], "the top of a chain has none");
});

test("hierarchy edges are not repeated as ordinary links", () => {
  // Networking links LANs in its MOC table *and* is its `up:` parent. It belongs under
  // Children once, not under Children and Backlinks both.
  const n = neighbourhoodOf(graph, LANS);
  assert.equal(n.outgoing.includes(NETWORKING), false);
  assert.equal(n.backlinks.includes(NETWORKING), false);
  assert.deepEqual(n.outgoing, [DICTIONARY, SWITCHING].sort((a, b) =>
    graph.nodes.get(a)!.title.localeCompare(graph.nodes.get(b)!.title)
  ));
});

test("co-citation lists the other notes reached through each missing note", () => {
  const n = neighbourhoodOf(graph, LANS);
  const mac = n.coCited.find((b) => b.viaId === danglingId("MAC"));
  assert.ok(mac, "LANs and BGP both link [[MAC]]");
  assert.equal(mac.via, "MAC");
  assert.deepEqual(mac.notes, [BGP]);
  assert.equal(
    n.coCited.some((b) => b.notes.includes(LANS)),
    false,
    "a note is never its own neighbour"
  );
});

test("broken links list everything unresolved, including one-off links that bridge nothing", () => {
  const n = neighbourhoodOf(graph, LANS);
  // [[bus]] is cited only by LANs so it builds no bridge — but it is still a broken link.
  assert.ok(n.broken.includes("bus"));
  assert.ok(n.broken.includes("Routers"));
  assert.equal(n.coCited.some((b) => b.via === "bus"), false);
  assert.deepEqual(
    n.broken,
    [...n.broken].sort((a, b) => a.localeCompare(b)),
    "stable ordering between renders"
  );
});

test("shared tags are listed as a bridge, most-shared first", () => {
  const n = neighbourhoodOf(graph, LANS);
  assert.equal(n.sharedTags.length, 1);
  assert.equal(n.sharedTags[0].via, "ComputerScience/Networking");
  assert.deepEqual(n.sharedTags[0].notes.sort(), [BGP, NETWORKING, SWITCHING].sort());
});

test("an isolated note yields an empty neighbourhood rather than throwing", () => {
  const g = buildGraph(
    { notes: [{ path: "lonely.md", title: "lonely", aliases: [], tags: [], links: [], danglingLinks: [], frontmatterLinks: [] }] },
    CONNECTIONS_DEFAULTS
  );
  const n = neighbourhoodOf(g, "lonely.md");
  assert.equal(neighbourCount(n), 0);
  assert.deepEqual(n.broken, []);
  assert.deepEqual(neighbourhoodOf(g, "does-not-exist.md").ancestors, []);
});
