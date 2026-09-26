import assert from "node:assert/strict";
import test from "node:test";

import { briefingPrompt, connectionPrompt, existingFor, subjectsFrom } from "../src/briefing";
import { FEED, article, entity } from "./fixtures";

const REQ = { subjects: ["Cobalt"], sinceDays: 14, feedFolder: "07_Feed", existing: [] };

test("the prompt names the subject, the window and the destination", () => {
  const p = briefingPrompt(REQ);
  assert.match(p, /Cobalt/);
  assert.match(p, /last 14 days/);
  assert.match(p, /07_Feed/);
});

test("the prompt carries the schema, so the reply comes back in the right shape", () => {
  const p = briefingPrompt(REQ);
  assert.match(p, /^Entities:$/m);
  assert.match(p, /^published: YYYY-MM-DD$/m);
  assert.match(p, /## Why it matters/);
});

test("what is already held is listed, so the same story is not fetched twice", () => {
  // The part that earns its place: without it the feed fills with near-duplicates.
  const existing = existingFor(FEED, ["Cobalt"]);
  assert.equal(existing.length, 3);
  const p = briefingPrompt({ ...REQ, existing });
  assert.match(p, /Already on file/);
  assert.match(p, /Kamoto output falls/);
  assert.ok(!p.includes("Potash contract settled"), "unrelated articles must not pad the prompt");
});

test("an empty backlog says so rather than leaving a dangling heading", () => {
  const p = briefingPrompt(REQ);
  assert.match(p, /Nothing is on file/);
  assert.ok(!p.includes("Already on file"));
});

test("a long backlog is capped, and says how much it left out", () => {
  const many = Array.from({ length: 40 }, (_, i) =>
    article("Story " + i, "2026-08-01", ["Cobalt"])
  );
  const p = briefingPrompt({ ...REQ, existing: existingFor(many, ["Cobalt"]) });
  assert.match(p, /and 15 older ones/);
});

test("existing coverage matches on identity, not spelling", () => {
  const feed = [article("Lower case", "2026-08-07", ["cobalt"])];
  assert.equal(existingFor(feed, ["Cobalt"]).length, 1);
});

test("several subjects read as a list", () => {
  const p = briefingPrompt({ ...REQ, subjects: ["Cobalt", "Lithium"] });
  assert.match(p, /Cobalt, Lithium/);
});

test("an extra instruction is passed through", () => {
  const p = briefingPrompt({ ...REQ, note: "Focus on export policy." });
  assert.match(p, /Focus on export policy\./);
});

test("the connection prompt asks to connect, not to fetch", () => {
  const p = connectionPrompt("Glencore", "Kamoto", ["Kamoto output falls"]);
  assert.match(p, /Glencore and Kamoto/);
  assert.match(p, /if it is real, record it/);
  assert.match(p, /Kamoto output falls/);
  assert.ok(!/Find what has happened/.test(p), "this is not a fetch request");
});

test("subjects are deduplicated by identity and capped", () => {
  const list = [entity("Cobalt"), entity("cobalt"), entity("Lithium"), entity("Copper")];
  assert.deepEqual(subjectsFrom(list, 10), ["Cobalt", "Lithium", "Copper"]);
  assert.deepEqual(subjectsFrom(list, 2), ["Cobalt", "Lithium"]);
});
