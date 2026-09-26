import assert from "node:assert/strict";
import test from "node:test";

import { coverageCounts, lastSeen, neverCovered, quietWatches } from "../src/gaps";
import { FEED, TODAY, entity } from "./fixtures";

const WATCHED = [
  entity("Cobalt", true),
  entity("Potash", true),
  entity("Niobium", true),
  entity("Copper", false),
];

test("last seen is the newest article naming each entity", () => {
  const seen = lastSeen(FEED);
  assert.equal(seen.get("cobalt"), "2026-08-07");
  assert.equal(seen.get("potash"), "2026-05-02");
});

test("coverage counts every article once per entity", () => {
  const counts = coverageCounts(FEED);
  assert.equal(counts.get("cobalt"), 3);
  assert.equal(counts.get("copper"), 3);
  assert.equal(counts.get("kamoto"), 1);
});

test("a watch with recent coverage is not quiet", () => {
  const quiet = quietWatches(WATCHED, FEED, TODAY, 14);
  assert.ok(!quiet.some((g) => g.entity.title === "Cobalt"));
});

test("a watch that has gone stale is reported with how long", () => {
  const quiet = quietWatches(WATCHED, FEED, TODAY, 14);
  const potash = quiet.find((g) => g.entity.title === "Potash");
  assert.ok(potash);
  assert.equal(potash.quietFor, 98);
  assert.equal(potash.everCovered, 1);
});

test("a watch that has never been covered sorts above merely stale ones", () => {
  // Never-covered usually means a wrong name or a missing source, which is the more urgent
  // problem, so it belongs at the top rather than at the bottom of an age sort.
  const quiet = quietWatches(WATCHED, FEED, TODAY, 14);
  assert.equal(quiet[0].entity.title, "Niobium");
  assert.equal(quiet[0].quietFor, null);
  assert.equal(quiet[0].everCovered, 0);
});

test("unwatched entities never appear, however quiet", () => {
  const quiet = quietWatches(WATCHED, FEED, TODAY, 1);
  assert.ok(!quiet.some((g) => g.entity.title === "Copper"));
});

test("the quiet threshold is honoured", () => {
  // `quietAfterDays` is the silence that counts as quiet, so cobalt at one day old is caught by
  // a threshold of 1 and spared by a threshold of 2.
  assert.equal(quietWatches(WATCHED, FEED, TODAY, 2).length, 2, "cobalt is only 1 day old");
  assert.equal(quietWatches(WATCHED, FEED, TODAY, 1).length, 3, "1 day of silence counts as quiet");
  assert.equal(quietWatches(WATCHED, FEED, TODAY, 0).length, 3, "at zero, everything is quiet");
});

test("never-covered lists what the feed has never mentioned", () => {
  const all = [...WATCHED, entity("Tungsten"), entity("Chile")];
  const none = neverCovered(all, FEED).map((e) => e.title).sort();
  assert.deepEqual(none, ["Niobium", "Tungsten"]);
});

test("an empty feed makes every watch quiet, and nothing throws", () => {
  const quiet = quietWatches(WATCHED, [], TODAY, 14);
  assert.equal(quiet.length, 3);
  assert.ok(quiet.every((g) => g.quietFor === null));
});
