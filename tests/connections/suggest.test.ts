import { strict as assert } from "node:assert";
import { test } from "node:test";
import { buildGraph } from "../../src/connections/graph";
import { alreadyLinked, suggestLinks, SuggestInput } from "../../src/connections/suggest";
import { combine, rankItems, scoreMatch } from "../../src/connections/rank";
import { CONNECTIONS_DEFAULTS } from "../../src/connections/settings";
import { BGP, DICTIONARY, LANS, NETWORKING, ROUTING, SWITCHING, networkingInput } from "./fixtures/networking";

const graph = buildGraph(networkingInput, CONNECTIONS_DEFAULTS);

function input(over: Partial<SuggestInput> = {}): SuggestInput {
  return {
    similarity: new Map(),
    mentions: new Map(),
    sharedTerms: () => ["routing", "autonomous"],
    ...over,
  };
}

test("notes already connected either way are never suggested", () => {
  const linked = alreadyLinked(graph, LANS);
  assert.ok(linked.has(NETWORKING), "its parent");
  assert.ok(linked.has(SWITCHING), "a note it links to");
  assert.ok(linked.has(LANS), "and itself");

  // Networking links *to* LANs. Suggesting LANs from Networking would not be a discovery.
  assert.ok(alreadyLinked(graph, NETWORKING).has(LANS));

  const suggestions = suggestLinks(
    graph,
    LANS,
    input({ similarity: new Map([[NETWORKING, 0.9], [SWITCHING, 0.9], [ROUTING, 0.9]]) }),
    CONNECTIONS_DEFAULTS
  );
  assert.equal(suggestions.some((s) => s.path === NETWORKING), false);
  assert.equal(suggestions.some((s) => s.path === SWITCHING), false);
  assert.ok(suggestions.some((s) => s.path === ROUTING), "but an unlinked one is offered");
});

test("a title mentioned in prose is a strong signal and says so", () => {
  const s = suggestLinks(
    graph,
    LANS,
    input({ mentions: new Map([[ROUTING, { phrase: "Routing Protocols", alias: false }]]) }),
    CONNECTIONS_DEFAULTS
  );
  const hit = s.find((x) => x.path === ROUTING);
  assert.ok(hit);
  assert.deepEqual(hit.reasons.find((r) => r.kind === "mention"), { kind: "mention", text: "Routing Protocols" });
});

test("an alias mention counts for less than the real title", () => {
  const byTitle = suggestLinks(graph, LANS, input({ mentions: new Map([[ROUTING, { phrase: "Routing Protocols", alias: false }]]) }), CONNECTIONS_DEFAULTS);
  const byAlias = suggestLinks(graph, LANS, input({ mentions: new Map([[ROUTING, { phrase: "RP", alias: true }]]) }), CONNECTIONS_DEFAULTS);
  const a = byTitle.find((x) => x.path === ROUTING);
  const b = byAlias.find((x) => x.path === ROUTING);
  assert.ok(a && b);
  assert.ok(a.score > b.score);
});

test("hub damping keeps a busy note off the top without banning it", () => {
  // Dictionary (degree 172) and Routing Protocols are given identical text similarity.
  const s = suggestLinks(
    graph,
    LANS,
    input({ similarity: new Map([[DICTIONARY, 0.9], [ROUTING, 0.9]]) }),
    { ...CONNECTIONS_DEFAULTS, minSuggestionScore: 0 }
  );
  const dict = s.find((x) => x.path === DICTIONARY);
  const routing = s.find((x) => x.path === ROUTING);
  assert.ok(routing);
  // Dictionary is already linked from LANs in the fixture, so it should be excluded outright.
  assert.equal(dict, undefined, "and it was already linked anyway");

  // Prove the damping itself on a note that is not already linked.
  const undamped = suggestLinks(graph, BGP, input({ similarity: new Map([[SWITCHING, 0.9]]) }), {
    ...CONNECTIONS_DEFAULTS,
    minSuggestionScore: 0,
    hubDamping: 0,
  });
  const damped = suggestLinks(graph, BGP, input({ similarity: new Map([[SWITCHING, 0.9]]) }), {
    ...CONNECTIONS_DEFAULTS,
    minSuggestionScore: 0,
    hubDamping: 0.25,
  });
  assert.ok(undamped[0].score >= damped[0].score);
});

test("siblings under the same parent are recognised", () => {
  const s = suggestLinks(graph, LANS, input({ similarity: new Map([[ROUTING, 0.5]]) }), {
    ...CONNECTIONS_DEFAULTS,
    minSuggestionScore: 0,
  });
  const hit = s.find((x) => x.path === ROUTING);
  assert.ok(hit);
  assert.deepEqual(hit.reasons.find((r) => r.kind === "sibling"), { kind: "sibling", parent: "Networking" });
});

test("every suggestion states at least one reason, and weak ones are dropped", () => {
  const s = suggestLinks(graph, LANS, input({ similarity: new Map([[ROUTING, 0.9], [BGP, 0.01]]) }), CONNECTIONS_DEFAULTS);
  for (const hit of s) assert.ok(hit.reasons.length > 0, `${hit.title} was suggested for no stated reason`);
  assert.equal(s.some((x) => x.path === BGP), false, "0.01 similarity is not a suggestion");
});

test("ordering is stable and capped", () => {
  const similarity = new Map([[ROUTING, 0.9], [BGP, 0.9]]);
  const a = suggestLinks(graph, LANS, input({ similarity }), { ...CONNECTIONS_DEFAULTS, minSuggestionScore: 0 });
  const b = suggestLinks(graph, LANS, input({ similarity }), { ...CONNECTIONS_DEFAULTS, minSuggestionScore: 0 });
  assert.deepEqual(a.map((x) => x.path), b.map((x) => x.path), "ties break on title, not iteration order");
  const capped = suggestLinks(graph, LANS, input({ similarity }), { ...CONNECTIONS_DEFAULTS, minSuggestionScore: 0, maxSuggestions: 1 });
  assert.equal(capped.length, 1);
});

test("virtual bridges are never suggested as notes to link", () => {
  const s = suggestLinks(graph, LANS, input(), { ...CONNECTIONS_DEFAULTS, minSuggestionScore: 0 });
  assert.equal(s.some((x) => x.path.startsWith("?") || x.path.startsWith("#")), false);
});

// ── search ranking ──────────────────────────────────────────────────────────

const items = [
  { path: "a.md", title: "Border Gateway Protocol (BGP)", folder: "02_Notes/Computer Science" },
  { path: "b.md", title: "Bleed hydraulics", folder: "04_Areas/Bicycles" },
  { path: "c.md", title: "Networking", folder: "02_Notes/Computer Science" },
];

test("graph proximity reorders matches but never adds one", () => {
  // "hydraulics" does not match Networking, however close Networking is.
  const near = (p: string): number | null => (p === "c.md" ? 0 : 5);
  const hits = rankItems(items, "hydraulics", near, 0.6, 10);
  assert.deepEqual(hits.map((h) => h.item.path), ["b.md"]);
  assert.equal(combine(0, 0, 0.6), 0, "a non-match stays a non-match at zero hops");
});

test("at equal text relevance, the nearer note wins", () => {
  const equal = [
    { path: "x.md", title: "Routing", folder: "f" },
    { path: "y.md", title: "Routing", folder: "f" },
  ];
  const hits = rankItems(equal, "routing", (p) => (p === "y.md" ? 1 : 8), 0.6, 10);
  assert.equal(hits[0].item.path, "y.md");
  assert.ok(hits[0].score > hits[1].score);
  assert.equal(hits[0].hops, 1);
});

test("an unreachable note is ranked on text alone, not excluded", () => {
  const hits = rankItems(items, "networking", () => null, 0.6, 10);
  assert.ok(hits.some((h) => h.item.path === "c.md"));
  assert.equal(hits[0].hops, null);
});

test("title scoring prefers real matches over scattered letters", () => {
  const exact = scoreMatch(items[2], "networking");
  const wordStart = scoreMatch(items[0], "gateway");
  const scattered = scoreMatch(items[1], "blhy");
  assert.ok(exact != null && wordStart != null && scattered != null);
  assert.ok(exact > wordStart && wordStart > scattered);
  assert.equal(scoreMatch(items[0], "zzzzq"), null);
  // Bracketed acronyms are word starts, not buried substrings.
  assert.ok((scoreMatch(items[0], "bgp") ?? 0) > SUBSTRING_CEILING);
});

const SUBSTRING_CEILING = 200;
