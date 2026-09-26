import assert from "node:assert/strict";
import test from "node:test";

import { mentionCounts, movers } from "../src/trends";
import { FEED, TODAY, article } from "./fixtures";

const OPTS = { recentDays: 7, baselineDays: 30, minRecent: 2 };

test("counts articles per entity inside the window, not name repetitions", () => {
  const recent = mentionCounts(FEED, TODAY, 7, 0);
  // Three cobalt stories in the last week.
  assert.equal(recent.get("cobalt")?.count, 3);
  assert.equal(recent.get("dr congo")?.count, 2);
  // Copper's most recent is 9 days old, so it is outside the 7-day window entirely.
  assert.equal(recent.get("copper"), undefined);
});

test("an entity named twice in one article still counts once", () => {
  const twice = [article("Doubled", TODAY, ["Cobalt", "Cobalt"])];
  assert.equal(mentionCounts(twice, TODAY, 7, 0).get("cobalt")?.count, 1);
});

test("cobalt is the mover, because it went from nothing to three", () => {
  const out = movers(FEED, TODAY, OPTS);
  assert.equal(out[0].label, "Cobalt");
  assert.equal(out[0].recent, 3);
  assert.equal(out[0].fresh, true, "no cobalt in the baseline window at all");
});

test("a steady subject does not register as moving", () => {
  // Copper appears three times across the baseline and none this week. It is not news.
  const out = movers(FEED, TODAY, OPTS);
  assert.ok(!out.some((m) => m.label === "Copper"));
});

test("a single mention is noise, not a trend", () => {
  const out = movers(FEED, TODAY, OPTS);
  // Kamoto appears once this week and would otherwise rank top on ratio alone.
  assert.ok(!out.some((m) => m.label === "Kamoto"), "minRecent must hold it back");
  assert.ok(movers(FEED, TODAY, { ...OPTS, minRecent: 1 }).some((m) => m.label === "Kamoto"));
});

test("something new does not divide by zero and tie with everything else new", () => {
  const feed = [
    article("A", "2026-08-07", ["Alpha"]),
    article("B", "2026-08-06", ["Alpha"]),
    article("C", "2026-08-05", ["Alpha"]),
    article("D", "2026-08-07", ["Beta"]),
    article("E", "2026-08-06", ["Beta"]),
  ];
  const out = movers(feed, TODAY, { ...OPTS, minRecent: 2 });
  assert.ok(Number.isFinite(out[0].ratio), "ratio must be a number, not Infinity");
  assert.equal(out[0].label, "Alpha", "three beats two when both are equally fresh");
});

test("a rise against a real baseline outranks a smaller fresh one", () => {
  const feed = [
    // Established, then surging: 4 this week against 2 in the previous 30 days.
    ...["2026-08-07", "2026-08-06", "2026-08-05", "2026-08-04"].map((d, i) => article("S" + i, d, ["Surging"])),
    article("Old1", "2026-07-20", ["Surging"]),
    article("Old2", "2026-07-10", ["Surging"]),
    // Brand new but only two.
    article("N1", "2026-08-07", ["Newish"]),
    article("N2", "2026-08-06", ["Newish"]),
  ];
  const out = movers(feed, TODAY, OPTS);
  assert.equal(out[0].label, "Surging");
});

test("future-dated articles belong to no window", () => {
  // A data fault, not tomorrow's news.
  const feed = [article("Ahead", "2026-09-01", ["Cobalt"]), ...FEED];
  assert.equal(mentionCounts(feed, TODAY, 7, 0).get("cobalt")?.count, 3);
});

test("undated articles are counted nowhere at all", () => {
  const feed = [article("Undated", null, ["Cobalt"]), ...FEED];
  assert.equal(mentionCounts(feed, TODAY, 3650, 0).get("cobalt")?.count, 3);
});

test("an empty feed produces no movers rather than throwing", () => {
  assert.deepEqual(movers([], TODAY, OPTS), []);
});
