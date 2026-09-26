import { strict as assert } from "node:assert";
import { test } from "node:test";
import { noteTerms, normalizeToken, stripMarkup, tokenize } from "../../src/connections/tokenize";
import { TfIdfIndex } from "../../src/connections/tfidf";
import { CONNECTIONS_DEFAULTS } from "../../src/connections/settings";

const opts = { minTokenLength: CONNECTIONS_DEFAULTS.minTokenLength };

test("markup is stripped but its content is kept", () => {
  assert.match(stripMarkup("see [[a/b/Networking|Networking]] now"), /\bNetworking\b/);
  assert.equal(stripMarkup("see [[a/b/Networking|Networking]]").includes("a/b"), false, "paths are not words");
  assert.match(stripMarkup("see [[Routing Protocols]]"), /Routing Protocols/);
  assert.equal(stripMarkup("x ```js\nconst bgp = 1;\n``` y").includes("const"), false, "code is not prose");
  assert.equal(stripMarkup("a `bgp` b").includes("bgp"), false);
  assert.equal(stripMarkup("go to https://example.com/bgp now").includes("example"), false);
  assert.match(stripMarkup("[the label](https://x.com)"), /the label/);
});

test("acronyms survive: minimum token length is 2, not 3", () => {
  const t = tokenize("A LAN uses IP over an OS", opts);
  assert.ok(t.includes("lan"));
  assert.ok(t.includes("ip"));
  assert.ok(t.includes("os"));
  assert.equal(t.includes("a"), false, "one letter is still too short");
  assert.equal(t.includes("an"), false, "and stopwords go regardless");
});

test("plural folding is deliberately timid", () => {
  assert.equal(normalizeToken("protocols"), "protocol");
  assert.equal(normalizeToken("bus"), "bus", "a stemmer would wreck this");
  assert.equal(normalizeToken("status"), "status");
  assert.equal(normalizeToken("analysis"), "analysis");
  assert.equal(normalizeToken("class"), "class");
  assert.equal(normalizeToken("ip"), "ip", "too short to touch");
});

function terms(text: string, extra: Partial<Parameters<typeof noteTerms>[0]> = {}) {
  return noteTerms({ title: "", aliases: [], headings: [], tags: [], body: text, ...extra }, opts);
}

test("a title match outweighs a body mention", () => {
  const index = new TfIdfIndex();
  index.setDoc("titled.md", terms("filler words about nothing much", { title: "Border Gateway Protocol" }), 40);
  index.setDoc("mentioned.md", terms("the border gateway protocol is mentioned once here among other words"), 40);
  for (let i = 0; i < 8; i++) index.setDoc(`filler${i}.md`, terms(`unrelated content number ${i} apples oranges`), 40);

  const hits = index.query(terms("", { title: "Border Gateway Protocol" }), 5);
  assert.equal(hits[0].path, "titled.md");
  assert.ok(hits[0].score > (hits.find((h) => h.path === "mentioned.md")?.score ?? 0));
});

test("cosine similarity is symmetric and self-similarity is excluded", () => {
  const index = new TfIdfIndex();
  index.setDoc("a.md", terms("routing autonomous system path vector attributes"), 40);
  index.setDoc("b.md", terms("routing autonomous system path vector attributes"), 40);
  index.setDoc("c.md", terms("sourdough bread proving basket flour"), 40);

  const ab = index.similar("a.md", 10).find((s) => s.path === "b.md");
  const ba = index.similar("b.md", 10).find((s) => s.path === "a.md");
  assert.ok(ab && ba);
  assert.ok(Math.abs(ab.score - ba.score) < 1e-9, "symmetric");
  assert.ok(ab.score > 0.99, "identical documents");
  assert.equal(index.similar("a.md", 10).some((s) => s.path === "a.md"), false);
  const ac = index.similar("a.md", 10).find((s) => s.path === "c.md");
  assert.ok(!ac || ac.score < 0.1, "unrelated documents score near zero");
});

/**
 * The single most important invariant in the file. Incremental `df` bookkeeping going wrong
 * corrupts relevance slowly and silently — there is no error, results just quietly get worse.
 */
test("an incrementally updated index equals a full rebuild of the same corpus", () => {
  const corpus: [string, string][] = [
    ["a.md", "routing protocol autonomous system border gateway"],
    ["b.md", "switching vlan trunk spanning tree"],
    ["c.md", "routing ospf link state area border"],
    ["d.md", "sourdough bread proving flour"],
    ["e.md", "routing protocol distance vector rip"],
  ];

  const incremental = new TfIdfIndex();
  // Build it the messy way: add everything, edit two, delete one, re-add it, rename another.
  for (const [p, t] of corpus) incremental.setDoc(p, terms(t), 40);
  incremental.setDoc("b.md", terms("switching vlan trunk spanning tree"), 40);
  incremental.setDoc("x.md", terms("temporary note that will be deleted"), 40);
  incremental.removeDoc("x.md");
  incremental.setDoc("f.md", terms("renamed later"), 40);
  incremental.removeDoc("f.md");
  incremental.setDoc("c.md", terms("routing ospf link state area border"), 40);

  const rebuilt = new TfIdfIndex();
  for (const [p, t] of corpus) rebuilt.setDoc(p, terms(t), 40);

  assert.equal(incremental.size, rebuilt.size);
  for (const [p] of corpus) {
    assert.equal(incremental.documentFrequency("routing"), rebuilt.documentFrequency("routing"));
    assert.deepEqual(
      incremental.similar(p, 10).map((s) => [s.path, s.score.toFixed(10)]),
      rebuilt.similar(p, 10).map((s) => [s.path, s.score.toFixed(10)]),
      `similarity for ${p} must not drift`
    );
    assert.deepEqual(incremental.topTerms(p, 5), rebuilt.topTerms(p, 5));
  }
});

test("document frequency is decremented on delete and not double-counted on replace", () => {
  const index = new TfIdfIndex();
  index.setDoc("a.md", terms("bgp routing"), 40);
  index.setDoc("b.md", terms("bgp switching"), 40);
  assert.equal(index.documentFrequency("bgp"), 2);
  index.setDoc("a.md", terms("bgp routing again"), 40);
  assert.equal(index.documentFrequency("bgp"), 2, "replacing is not adding");
  index.removeDoc("b.md");
  assert.equal(index.documentFrequency("bgp"), 1);
  index.removeDoc("b.md");
  assert.equal(index.documentFrequency("bgp"), 1, "deleting twice is not deleting twice");
  assert.equal(index.size, 1);
});

test("renaming keeps the document and its scores", () => {
  const index = new TfIdfIndex();
  index.setDoc("old.md", terms("bgp routing autonomous"), 40);
  index.setDoc("other.md", terms("bgp routing autonomous"), 40);
  index.renameDoc("old.md", "new.md");
  assert.equal(index.has("new.md"), true);
  assert.equal(index.has("old.md"), false);
  assert.equal(index.similar("other.md", 5)[0].path, "new.md");
});

test("only the strongest terms are kept per note", () => {
  const index = new TfIdfIndex();
  const many = new Map<string, number>();
  for (let i = 0; i < 200; i++) many.set(`term${i}`, i);
  index.setDoc("a.md", many, 40);
  index.setDoc("b.md", new Map([["term199", 1]]), 40);
  assert.equal(index.documentFrequency("term199"), 2, "the heaviest term was kept");
  assert.equal(index.documentFrequency("term0"), 0, "the lightest was dropped");
});

test("an empty index answers rather than throws", () => {
  const index = new TfIdfIndex();
  assert.deepEqual(index.query(terms("anything"), 5), []);
  assert.deepEqual(index.similar("nope.md", 5), []);
  assert.deepEqual(index.topTerms("nope.md", 5), []);
  assert.equal(index.size, 0);
});

test("shared terms name what two notes have in common", () => {
  const index = new TfIdfIndex();
  index.setDoc("a.md", terms("routing autonomous aspath bgp peering"), 40);
  index.setDoc("b.md", terms("routing autonomous aspath ospf areas"), 40);
  for (let i = 0; i < 10; i++) index.setDoc(`f${i}.md`, terms(`filler ${i} bread flour`), 40);
  const shared = index.sharedTerms("a.md", "b.md", 5);
  assert.ok(shared.includes("routing"));
  assert.ok(shared.includes("autonomous"));
  assert.equal(shared.includes("peering"), false, "not shared");
});
