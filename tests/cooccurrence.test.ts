import assert from "node:assert/strict";
import test from "node:test";

import { coOccurring } from "../src/cooccurrence";
import { FEED, article } from "./fixtures";

const OPTS = { minShared: 2, maxUbiquity: 0.6, minTotalForUbiquity: 4, maxArity: 12, maxPairs: 20 };
const nothingLinked = () => false;

test("entities that keep appearing together are proposed", () => {
  const pairs = coOccurring(FEED, nothingLinked, OPTS);
  const cg = pairs.find((p) => p.labelA === "Cobalt" && p.labelB === "Glencore");
  assert.ok(cg, "three articles name both");
  assert.equal(cg.count, 3);
});

test("a pair that shares only one article is coincidence, not a connection", () => {
  const pairs = coOccurring(FEED, nothingLinked, OPTS);
  assert.ok(!pairs.some((p) => p.labelA === "Kamoto" || p.labelB === "Kamoto"));
});

test("pairs already linked in the vault are not proposed again", () => {
  const linked = (a: string, b: string) =>
    (a === "cobalt" && b === "glencore") || (a === "glencore" && b === "cobalt");
  const pairs = coOccurring(FEED, linked, OPTS);
  assert.ok(!pairs.some((p) => p.labelA === "Cobalt" && p.labelB === "Glencore"));
});

test("an entity in nearly every article is background and pairs with nothing", () => {
  // The Atlas learned this the hard way with tags: a value that touches everything connects
  // nothing, and left unchecked it fills the panel with itself.
  // Three entities each, so that removing the ubiquitous one still leaves a real pair behind.
  // An earlier version of this fixture left one entity per article, which made the second
  // assertion pass or fail for reasons that had nothing to do with ubiquity.
  const feed = [
    article("A", "2026-08-07", ["World", "Alpha", "Gamma"]),
    article("B", "2026-08-06", ["World", "Alpha", "Gamma"]),
    article("C", "2026-08-05", ["World", "Beta", "Delta"]),
    article("D", "2026-08-04", ["World", "Beta", "Delta"]),
  ];
  const pairs = coOccurring(feed, nothingLinked, { ...OPTS, maxUbiquity: 0.6 });
  assert.ok(!pairs.some((p) => p.labelA === "World" || p.labelB === "World"));
  assert.ok(pairs.some((p) => p.labelA === "Alpha"), "the real pairs still come through");
});

test("an over-tagged article pairs nothing rather than dominating", () => {
  const many = Array.from({ length: 20 }, (_, i) => "E" + i);
  // The four single-entity fillers exist to dilute ubiquity. Without them each of the twenty
  // appears in 100% of articles and the ubiquity guard removes them all, so the arity cap this
  // test is actually about would never be reached.
  const feed = [
    article("Everything", "2026-08-07", many),
    article("Also", "2026-08-06", many),
    article("F1", "2026-08-05", ["Filler1"]),
    article("F2", "2026-08-04", ["Filler2"]),
    article("F3", "2026-08-03", ["Filler3"]),
    article("F4", "2026-08-02", ["Filler4"]),
  ];
  assert.deepEqual(coOccurring(feed, nothingLinked, OPTS), []);
  assert.ok(coOccurring(feed, nothingLinked, { ...OPTS, maxArity: 25 }).length > 0);
});

test("examples name the articles, so the prompt can cite them", () => {
  const pairs = coOccurring(FEED, nothingLinked, OPTS);
  const cg = pairs.find((p) => p.labelA === "Cobalt" && p.labelB === "Glencore");
  assert.equal(cg?.examples.length, 3);
  assert.ok(cg?.examples.includes("Kamoto output falls"));
});

test("results are capped and ordered by strength", () => {
  const pairs = coOccurring(FEED, nothingLinked, { ...OPTS, maxPairs: 2 });
  assert.equal(pairs.length, 2);
  assert.ok(pairs[0].count >= pairs[1].count);
});

test("an empty feed proposes nothing rather than throwing", () => {
  assert.deepEqual(coOccurring([], nothingLinked, OPTS), []);
});

test("the ubiquity guard stays out of the way until the feed is big enough", () => {
  // Four of six early articles mentioning copper is what a young mining feed looks like, not a
  // subject too broad to connect. Below the minimum, share is not yet a meaningful measure.
  const feed = [
    article("A", "2026-08-07", ["Copper", "Cobalt"]),
    article("B", "2026-08-06", ["Copper", "Cobalt"]),
    article("C", "2026-08-05", ["Copper", "Chile"]),
    article("D", "2026-08-04", ["Copper", "Chile"]),
    article("E", "2026-08-03", ["Nickel"]),
    article("F", "2026-08-02", ["Lithium"]),
  ];
  const small = coOccurring(feed, () => false, { ...OPTS, maxUbiquity: 0.5, minTotalForUbiquity: 10 });
  assert.ok(small.some((p) => p.labelA === "Cobalt" && p.labelB === "Copper"), "must not be suppressed");

  const grown = coOccurring(feed, () => false, { ...OPTS, maxUbiquity: 0.5, minTotalForUbiquity: 4 });
  assert.ok(!grown.some((p) => p.labelA === "Copper" || p.labelB === "Copper"), "suppressed once it can be judged");
});
