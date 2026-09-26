import { strict as assert } from "node:assert";
import { test } from "node:test";
import { ancestorsOf, buildGraph, childrenOf, danglingId, isVirtual, normalizeLinkpath, parentsOf, tagId } from "../../src/connections/graph";
import { CONNECTIONS_DEFAULTS } from "../../src/connections/settings";
import { ARCHIVED, BGP, CS, DICTIONARY, LANS, NETWORKING, ROUTING, SWITCHING, networkingInput } from "./fixtures/networking";

const opts = CONNECTIONS_DEFAULTS;
const graph = buildGraph(networkingInput, opts);

function edgeBetween(a: string, b: string) {
  return graph.edges.filter((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a));
}

test("all three up: spellings resolve to a single typed hierarchy edge", () => {
  // Path+alias (LANs), path-only (Networking), bare name (BGP).
  for (const [child, parent] of [
    [LANS, NETWORKING],
    [NETWORKING, CS],
    [BGP, ROUTING],
  ]) {
    const found = edgeBetween(child, parent);
    assert.equal(found.length, 1, `${child} → ${parent}`);
    assert.equal(found[0].type, "up");
    assert.equal(found[0].from, child, "the edge is stored child → parent");
  }
});

test("a frontmatter link repeated in resolvedLinks still yields exactly one edge", () => {
  // LANs lists Networking in both places, BGP lists Routing Protocols in only one. Both must
  // come out as a single `up` edge, so the undocumented Obsidian behaviour cannot matter.
  assert.equal(edgeBetween(LANS, NETWORKING).length, 1);
  assert.equal(edgeBetween(LANS, NETWORKING)[0].type, "up");
  assert.equal(edgeBetween(BGP, ROUTING).length, 1);
  assert.equal(edgeBetween(BGP, ROUTING)[0].type, "up");
});

test("a body link between two notes that also have a hierarchy edge does not duplicate it", () => {
  const networkingToLans = edgeBetween(NETWORKING, LANS);
  assert.equal(networkingToLans.length, 1);
  assert.equal(networkingToLans[0].type, "up", "the more informative type wins");
});

test("excluded folders drop the note and every edge it brought", () => {
  assert.equal(graph.nodes.has(ARCHIVED), false);
  assert.equal(graph.edges.some((e) => e.from === ARCHIVED || e.to === ARCHIVED), false);
});

test("dangling links collapse to one virtual node per missing note", () => {
  assert.equal(normalizeLinkpath("MAC#Format"), "mac");
  assert.equal(normalizeLinkpath("  Wide Area  Network |WAN "), "wide area network");
  // LANs writes [[MAC]] and [[mac]], BGP writes [[MAC#Format]] — one node, two citers.
  const mac = danglingId("MAC");
  assert.equal(graph.nodes.get(mac)?.real, false);
  const citers = graph.edges.filter((e) => e.to === mac).map((e) => e.from).sort();
  assert.deepEqual(citers, [BGP, LANS].sort());
});

test("a dangling link cited by only one note is not a bridge", () => {
  assert.equal(graph.nodes.has(danglingId("bus")), false, "only LANs links [[bus]]");
  assert.equal(graph.nodes.has(danglingId("AS")), false, "only BGP links [[AS]]");
  assert.equal(graph.nodes.has(danglingId("Routers")), true, "both link [[Routers]]");
});

test("degree counts structural edges only — being tagged is not being a hub", () => {
  // Networking: up from LANs, Routing Protocols and Switching, up to Computer Science,
  // and a body link to BGP. Its tag membership must not inflate this.
  assert.equal(graph.degree.get(NETWORKING), 5);
  assert.equal(graph.degree.get(DICTIONARY), 172, "the real vault degree, reproduced");
  // The tag node itself carries the crowding instead.
  assert.equal(graph.degree.get(tagId("ComputerScience/Networking")), 4);
});

test("tags bridge through one virtual node rather than a clique", () => {
  const id = tagId("ComputerScience/Networking");
  assert.equal(isVirtual(id), true);
  const members = graph.edges.filter((e) => e.to === id).map((e) => e.from).sort();
  assert.deepEqual(members, [BGP, LANS, NETWORKING, SWITCHING].sort());
  // A clique over 4 members would be 6 edges; the star is 4.
  assert.equal(members.length, 4);
});

test("children are derived by reverse up: lookup, and ancestors are cycle-safe", () => {
  assert.deepEqual(parentsOf(graph, LANS), [NETWORKING]);
  assert.deepEqual(childrenOf(graph, NETWORKING).sort(), [LANS, ROUTING, SWITCHING].sort());
  assert.deepEqual(ancestorsOf(graph, BGP), [ROUTING, NETWORKING, CS]);

  const cyclic = buildGraph(
    {
      notes: [
        { path: "a.md", title: "a", aliases: [], tags: [], links: [], danglingLinks: [], frontmatterLinks: [{ key: "up", target: "b.md", raw: "b" }] },
        { path: "b.md", title: "b", aliases: [], tags: [], links: [], danglingLinks: [], frontmatterLinks: [{ key: "up", target: "a.md", raw: "a" }] },
      ],
    },
    opts
  );
  assert.deepEqual(ancestorsOf(cyclic, "a.md"), ["b.md"], "an up: loop must terminate, not hang");
});
