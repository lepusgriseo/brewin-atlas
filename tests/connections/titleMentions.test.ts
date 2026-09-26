import { strict as assert } from "node:assert";
import { test } from "node:test";
import { MentionIndex, maskExcluded } from "../../src/connections/titleMentions";

const MIN = 2;

/** Stand-in corpus frequencies: "protocol" is everywhere, "bgp" is not. */
const df = (term: string): number => ({ protocol: 400, border: 90, gateway: 60, network: 300, area: 250, bgp: 3 })[term] ?? 1;

function index(): MentionIndex {
  const idx = new MentionIndex();
  idx.add("bgp.md", "Border Gateway Protocol (BGP)", ["BGP"], df, MIN);
  idx.add("lans.md", "Local Area Networks (LANs)", ["LANs"], df, MIN);
  idx.add("ip.md", "IP", [], df, MIN);
  return idx;
}

test("the anchor is the rarest word in the title, not the first or the longest", () => {
  const idx = new MentionIndex();
  idx.add("bgp.md", "Border Gateway Protocol (BGP)", [], df, MIN);
  // Anchored on "bgp": a note merely saying "protocol" must not drag this candidate in.
  assert.deepEqual(idx.find("we discuss the protocol at length", "other.md", MIN), []);
  assert.equal(idx.find("Border Gateway Protocol (BGP) is the one", "other.md", MIN).length, 1);
});

test("a plain prose mention is found; an existing link is not", () => {
  const idx = index();
  const hits = idx.find("BGP is used between autonomous systems.", "other.md", MIN);
  assert.deepEqual(hits.map((h) => h.path), ["bgp.md"]);

  assert.deepEqual(idx.find("see [[BGP]] for detail", "other.md", MIN), [], "already linked");
  assert.deepEqual(idx.find("see [[Border Gateway Protocol (BGP)|BGP]]", "other.md", MIN), []);
});

test("mentions inside code, frontmatter and URLs do not count", () => {
  const idx = index();
  assert.deepEqual(idx.find("```\nBGP config here\n```", "other.md", MIN), []);
  assert.deepEqual(idx.find("run `BGP` now", "other.md", MIN), []);
  assert.deepEqual(idx.find("---\nup: BGP\n---\nnothing here", "other.md", MIN), []);
  assert.deepEqual(idx.find("read https://example.com/BGP/guide", "other.md", MIN), []);
  assert.deepEqual(idx.find("[label](https://x.com/BGP)", "other.md", MIN), []);
});

test("matching is whole-word, so short titles are safe", () => {
  const idx = index();
  assert.deepEqual(idx.find("the equipment is heavy", "other.md", MIN), [], "IP must not match 'equipment'");
  assert.deepEqual(idx.find("shipping is slow", "other.md", MIN), []);
  assert.deepEqual(idx.find("the IP address", "other.md", MIN).map((h) => h.path), ["ip.md"]);
  assert.deepEqual(idx.find("IP.", "other.md", MIN).map((h) => h.path), ["ip.md"], "punctuation is a boundary");
});

test("aliases are indexed and reported as such", () => {
  const idx = index();
  const hits = idx.find("we deployed LANs across the site", "other.md", MIN);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].path, "lans.md");
  assert.equal(hits[0].alias, true);
  assert.equal(hits[0].phrase, "LANs");
});

test("a note never mentions itself, and exclusions are honoured", () => {
  const idx = index();
  assert.deepEqual(idx.find("BGP is great", "bgp.md", MIN), [], "self");
  assert.deepEqual(idx.find("BGP is great", "other.md", MIN, new Set(["bgp.md"])), [], "already linked elsewhere");
});

test("each note is reported once however often it is named, longest phrase first", () => {
  const idx = index();
  const hits = idx.find("BGP and again BGP and Border Gateway Protocol (BGP) too, plus LANs", "other.md", MIN);
  assert.equal(hits.filter((h) => h.path === "bgp.md").length, 1);
  assert.equal(hits.length, 2);
  assert.ok(hits[0].phrase.length >= hits[1].phrase.length);
});

test("removing a note withdraws its title and its aliases", () => {
  const idx = index();
  idx.remove("bgp.md");
  assert.deepEqual(idx.find("BGP and Border Gateway Protocol", "other.md", MIN), []);
  idx.remove("bgp.md"); // removing twice must not corrupt the anchor lists
  assert.equal(idx.find("we deployed LANs", "other.md", MIN).length, 1);
});

test("re-adding a note replaces rather than duplicates its entry", () => {
  const idx = index();
  idx.add("bgp.md", "Border Gateway Protocol (BGP)", ["BGP"], df, MIN);
  assert.equal(idx.find("BGP here", "other.md", MIN).length, 1);
});

test("masking preserves length so offsets stay valid", () => {
  const text = "before ```\ncode\n``` after [[link]] end";
  assert.equal(maskExcluded(text).length, text.length);
  assert.match(maskExcluded(text), /^before /);
  assert.match(maskExcluded(text), / end$/);
});

test("two-letter acronym titles are kept — whole-word matching is what makes them safe", () => {
  const idx = new MentionIndex();
  idx.add("ip.md", "IP", [], df, MIN);
  assert.deepEqual(idx.find("the IP address is fixed", "other.md", MIN).map((h) => h.path), ["ip.md"]);
  assert.deepEqual(idx.find("the equipment is heavy", "other.md", MIN), []);
  // A single character is too little to go on.
  idx.add("x.md", "X", [], df, MIN);
  assert.deepEqual(idx.find("the X factor", "other.md", MIN), []);
  // A title that is nothing but an English stopword ("AS", "IT") indexes no anchor at all, so
  // it can never be suggested — which is the right outcome for a word that is usually not it.
  idx.add("as.md", "AS", [], df, MIN);
  assert.deepEqual(idx.find("the AS number is 64512", "other.md", MIN), []);
});
