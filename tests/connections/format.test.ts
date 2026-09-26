import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildGraph, tagId } from "../../src/connections/graph";
import { disambiguateTitles, formatPath, pathSummary, pathTokens, reasonText } from "../../src/connections/format";
import { shortestPath } from "../../src/connections/paths";
import { CONNECTIONS_DEFAULTS } from "../../src/connections/settings";
import { BGP, LANS, NETWORKING, networkingInput, withoutMocShortcut } from "./fixtures/networking";

const graph = buildGraph(networkingInput, CONNECTIONS_DEFAULTS);

test("the motivating example renders exactly as promised", () => {
  const path = shortestPath(graph, LANS, BGP, CONNECTIONS_DEFAULTS);
  assert.ok(path);
  assert.equal(formatPath(graph, path), "Local Area Networks (LANs) ↑ Networking → Border Gateway Protocol (BGP)");
  assert.equal(pathSummary(path), "2 hops · cost 2");
});

test("walking a hierarchy edge the other way renders as a descent", () => {
  const path = shortestPath(graph, BGP, LANS, CONNECTIONS_DEFAULTS);
  assert.ok(path);
  assert.equal(formatPath(graph, path), "Border Gateway Protocol (BGP) ← Networking ↓ Local Area Networks (LANs)");
});

test("a bridge collapses to one connector — a missing note is not a stop on the route", () => {
  const opts = { ...CONNECTIONS_DEFAULTS, excludedHubNotes: [], maxHops: 2 };
  const g = buildGraph(withoutMocShortcut(), opts);
  const path = shortestPath(g, LANS, BGP, opts);
  assert.ok(path);
  const tokens = pathTokens(g, path);
  assert.equal(tokens.length, 3, "note, connector, note — not five");
  assert.deepEqual(tokens.map((t) => t.kind), ["node", "connector", "node"]);
  assert.match(tokens[1].text, /^⇄ (MAC|Routers)$/);
  assert.match(tokens[1].detail ?? "", /both link the missing note/);
  assert.equal(tokens[0].id, LANS);
  assert.equal(tokens[2].id, BGP);
});

test("a tag bridge names the tag", () => {
  const opts = { ...CONNECTIONS_DEFAULTS, excludedHubNotes: [], useDanglingEdges: false, maxHops: 2 };
  const g = buildGraph(withoutMocShortcut(), opts);
  const path = shortestPath(g, LANS, BGP, opts);
  assert.ok(path);
  const tokens = pathTokens(g, path);
  assert.equal(tokens[1].text, "⇄ #ComputerScience/Networking");
  assert.match(tokens[1].detail ?? "", /both tagged/);
  assert.equal(path.nodes[1], tagId("ComputerScience/Networking"));
});

test("every connector explains itself for the why? toggle", () => {
  const path = shortestPath(graph, LANS, BGP, CONNECTIONS_DEFAULTS);
  assert.ok(path);
  const connectors = pathTokens(graph, path).filter((t) => t.kind === "connector");
  assert.deepEqual(connectors.map((c) => c.detail), ["parent of · cost 1", "links to · cost 1"]);
});

test("a route through a hub shows what it paid", () => {
  const opts = { ...CONNECTIONS_DEFAULTS, excludedHubNotes: [], useTagEdges: false, useDanglingEdges: false };
  const g = buildGraph(withoutMocShortcut(), opts);
  const naive = shortestPath(g, LANS, BGP, { ...opts, hubPenaltyEnabled: false, maxHops: 2 });
  assert.ok(naive);
  // Both notes link *to* Dictionary, so the second leg is walked backwards and renders as ←.
  assert.equal(formatPath(g, naive), "Local Area Networks (LANs) → Dictionary ← Border Gateway Protocol (BGP)");
  assert.equal(pathSummary(naive), "2 hops · cost 2");
});

test("a single node path renders as just that node", () => {
  const path = shortestPath(graph, NETWORKING, NETWORKING, CONNECTIONS_DEFAULTS);
  assert.ok(path);
  assert.equal(formatPath(graph, path), "Networking");
  assert.equal(pathSummary(path), "0 hops · cost 0");
});

test("suggestion reasons read as a sentence", () => {
  assert.equal(
    reasonText([
      { kind: "mention", text: "BGP" },
      { kind: "shared-links", count: 3 },
      { kind: "terms", terms: ["routing", "autonomous", "as-path"] },
    ]),
    'mentions "BGP" · 3 shared links · shared terms: routing, autonomous, as-path'
  );
  assert.equal(reasonText([{ kind: "shared-links", count: 1 }]), "1 shared link");
  assert.equal(reasonText([{ kind: "tags", tags: ["ComputerScience/Networking"] }]), "shared tag: ComputerScience/Networking");
  assert.equal(reasonText([{ kind: "sibling", parent: "Networking" }]), "also under Networking");
});

test("same-named notes are told apart by folder, and only those", () => {
  const labels = disambiguateTitles([
    { path: "04_Areas/Learning/Courses/CCNA/VLANs.md", title: "VLANs" },
    { path: "04_Areas/Learning/Courses/CCNA/Flashcards/VLANs.md", title: "VLANs" },
    { path: "02_Notes/Computer Science/Networking/Networking.md", title: "Networking" },
  ]);
  assert.equal(labels.get("04_Areas/Learning/Courses/CCNA/VLANs.md"), "VLANs — 04_Areas/Learning/Courses/CCNA");
  assert.equal(
    labels.get("04_Areas/Learning/Courses/CCNA/Flashcards/VLANs.md"),
    "VLANs — 04_Areas/Learning/Courses/CCNA/Flashcards"
  );
  assert.equal(labels.get("02_Notes/Computer Science/Networking/Networking.md"), "Networking", "unambiguous stays bare");
  assert.equal(disambiguateTitles([{ path: "Root.md", title: "Root" }]).get("Root.md"), "Root");
});
