import assert from "node:assert/strict";
import test from "node:test";

import { articleProblems, byNewest, entityLabels, makeRef, normalizeKey, sourceFromTag, within } from "../src/article";
import { FEED, TODAY, article } from "./fixtures";

test("entity spellings that name the same thing collapse to one key", () => {
  const forms = ["DR Congo", "dr congo", "DR Congo#Mining", "DR Congo|the Congo", "  DR Congo  "];
  assert.equal(new Set(forms.map(normalizeKey)).size, 1);
  assert.equal(normalizeKey(forms[0]), "dr congo");
});

test("the key matches what the Atlas and Links plugins would produce", () => {
  // All three plugins have to agree about what counts as one entity, or the dashboard will
  // report connections the map cannot see.
  assert.equal(normalizeKey("[[ExxonMobil|Exxon]]".replace(/\[\[|\]\]/g, "")), "exxonmobil");
});

test("a ref keeps the display label while grouping on the key", () => {
  const ref = makeRef("DR Congo|the Congo", "05_Resources/x.md");
  assert.equal(ref.key, "dr congo");
  assert.equal(ref.label, "DR Congo");
  assert.equal(ref.path, "05_Resources/x.md");
});

test("the publisher is read off the source tag", () => {
  assert.equal(sourceFromTag("Source/Reuters", "Source"), "Reuters");
  assert.equal(sourceFromTag("Source/Mining.com", "Source"), "Mining.com");
  assert.equal(sourceFromTag("Article", "Source"), null);
  assert.equal(sourceFromTag("Source", "Source"), null);
  assert.equal(sourceFromTag("Source/", "Source"), null);
});

test("problems name the two that make an article invisible", () => {
  assert.deepEqual(articleProblems(article("A", null, [])), ["no-date", "no-entities"]);
  assert.deepEqual(articleProblems(article("B", TODAY, ["Cobalt"])), []);
  assert.deepEqual(articleProblems(article("C", TODAY, ["Cobalt"], { url: null })), ["no-url"]);
});

test("the window keeps recent articles and orders them newest first", () => {
  const recent = within(FEED, TODAY, 7);
  assert.deepEqual(recent.map((a) => a.published), ["2026-08-07", "2026-08-06", "2026-08-04"]);
});

test("undated articles sink rather than float", () => {
  // An undated article sorting to the top would put an unreadable entry at the head of the feed.
  const sorted = [article("Undated", null, []), ...FEED].sort(byNewest);
  assert.equal(sorted[0].published, "2026-08-07");
  assert.equal(sorted[sorted.length - 1].title, "Undated");
});

test("labels are collected once per key, first spelling winning", () => {
  const labels = entityLabels([article("A", TODAY, ["Cobalt"]), article("B", TODAY, ["cobalt"])]);
  assert.equal(labels.size, 1);
  assert.equal(labels.get("cobalt"), "Cobalt");
});
