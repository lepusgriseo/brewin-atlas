import assert from "node:assert/strict";
import test from "node:test";

import { EntityIndex, maskExcluded, occursAsWords, shortForm, words } from "../src/entityIndex";

/** A slice of the real vault: names that share common words with each other. */
const ENTITIES = [
  { path: "c/DR Congo.md", title: "DR Congo", aliases: ["Democratic Republic of the Congo"] },
  { path: "c/Chile.md", title: "Chile", aliases: [] },
  { path: "m/Cobalt.md", title: "Cobalt", aliases: [] },
  { path: "m/Copper.md", title: "Copper", aliases: [] },
  { path: "p/Port of Singapore.md", title: "Port of Singapore", aliases: [] },
  { path: "p/Port of Shanghai.md", title: "Port of Shanghai", aliases: [] },
  { path: "p/Kamoto.md", title: "Kamoto", aliases: [] },
  { path: "o/Glencore.md", title: "Glencore", aliases: [] },
];

function index(): EntityIndex {
  const ix = new EntityIndex();
  ix.build(ENTITIES);
  return ix;
}

test("finds the entities an article names", () => {
  const hits = index().find("Glencore cut output at its Kamoto cobalt mine in DR Congo.");
  assert.deepEqual(
    hits.map((h) => h.title).sort(),
    ["Cobalt", "DR Congo", "Glencore", "Kamoto"]
  );
});

test("an alias finds the note the alias belongs to", () => {
  const hits = index().find("Mining in the Democratic Republic of the Congo slowed.");
  assert.equal(hits[0].path, "c/DR Congo.md");
});

test("a shared word does not drag in everything that contains it", () => {
  // "Port of Singapore" and "Port of Shanghai" both contain "port". Anchoring on the rare half
  // is what stops an article about one from matching the other.
  const hits = index().find("Congestion at the Port of Singapore worsened.");
  assert.deepEqual(hits.map((h) => h.title), ["Port of Singapore"]);
});

test("a name is not matched inside a longer word", () => {
  assert.equal(occursAsWords("the coppersmith worked", "copper"), false);
  assert.equal(occursAsWords("the copper price", "copper"), true);
  assert.equal(occursAsWords("chilean exports", "chile"), false);
});

test("matches do not land inside links, code or URLs", () => {
  // Masking rather than stripping, so a match simply cannot occur there.
  const text = "See [[Cobalt]] and `Copper` and https://example.com/chile for detail.";
  assert.deepEqual(index().find(text), []);
});

test("frontmatter is not searched", () => {
  const text = "---\nEntities:\n  - Cobalt\n---\n\nNothing here names anything.";
  assert.deepEqual(index().find(text), []);
});

test("longer names sort first, so the specific beats the general", () => {
  const ix = new EntityIndex();
  ix.build([
    { path: "a.md", title: "Congo", aliases: [] },
    { path: "b.md", title: "DR Congo", aliases: [] },
  ]);
  const hits = ix.find("Output in DR Congo fell.");
  assert.equal(hits[0].title, "DR Congo");
});

test("very short names are not indexed at all", () => {
  // A two-letter name would fire constantly and there is no way to tell a real hit from noise.
  const ix = new EntityIndex();
  ix.build([{ path: "x.md", title: "AI", aliases: [] }]);
  assert.equal(ix.size, 0);
});

test("common words are not treated as names", () => {
  assert.ok(!words("the new report says").includes("the"));
  assert.ok(!words("the new report says").includes("report"));
});

test("masking preserves length so nothing shifts underneath it", () => {
  const text = "a [[Link]] b";
  assert.equal(maskExcluded(text).length, text.length);
});

test("an empty index finds nothing rather than throwing", () => {
  const ix = new EntityIndex();
  ix.build([]);
  assert.deepEqual(ix.find("Cobalt in DR Congo"), []);
});

// ── Two gaps that only showed up against the real vault ───────────────────────

test("a possessive still finds the entity", () => {
  // "Norway's output" tokenises to `norway's`, so without stripping the possessive the anchor
  // `norway` is never looked up and the country is silently missed.
  const ix = new EntityIndex();
  ix.build([{ path: "n.md", title: "Norway", aliases: [] }]);
  assert.deepEqual(ix.find("Norway's output rose.").map((h) => h.title), ["Norway"]);
});

test("the news short name finds the fully named note", () => {
  // The vault says `Tengiz Field`; every headline says `Tengiz`.
  const ix = new EntityIndex();
  ix.build([
    { path: "t.md", title: "Tengiz Field", aliases: [] },
    { path: "j.md", title: "Johan Sverdrup oil field", aliases: [] },
    { path: "s.md", title: "Sudbury Basin", aliases: [] },
  ]);
  assert.equal(ix.find("Output at Tengiz slipped.")[0]?.title, "Tengiz Field");
  assert.equal(ix.find("Johan Sverdrup lifted production.")[0]?.title, "Johan Sverdrup oil field");
  assert.equal(ix.find("Nickel from Sudbury.")[0]?.title, "Sudbury Basin");
});

test("a short form too brief to be safe is not derived", () => {
  // `Mir mine` shortening to `Mir` would fire inside ordinary prose.
  assert.equal(shortForm("Mir mine"), null);
  assert.equal(shortForm("Tengiz Field"), "Tengiz");
  assert.equal(shortForm("Escondida"), null, "nothing generic to strip");
});

test("a derived short form never shadows a note that really has that name", () => {
  const ix = new EntityIndex();
  ix.build([
    { path: "long.md", title: "Carajas Mine", aliases: [] },
    { path: "real.md", title: "Carajas", aliases: [] },
  ]);
  // The real note wins; the derived duplicate is not registered.
  assert.deepEqual(ix.find("Carajas shipped more ore.").map((h) => h.path), ["real.md"]);
});
