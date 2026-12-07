import assert from "node:assert/strict";
import test from "node:test";

import { OTHER_TOPIC, PlaceNames, buildDigest, digestNote, pinsNaming, topicOf, weekLabel, weekStart, weeksWithNews } from "../src/digest";
import { EntityKind } from "../src/feedTypes";
import { Pin } from "../src/types";
import { article } from "./fixtures";

const pin = (title: string, products: string[] = []): Pin => ({
  path: `Atlas/${title}.md`, title, coord: { lat: 0, lon: 0 }, category: "mine", tags: [],
  fields: new Map([["Products", products.map((p) => ({ key: p.toLowerCase(), label: p, path: null }))]]),
});
const pins = [pin("Silver Hill Mine", ["Cobalt"]), pin("Kamba", ["Cobalt"]), pin("Port Amber", []), pin("New Mine", [])];
const names = new PlaceNames(pins);
const kindOf = (p: string | null): EntityKind | null => (p?.includes("Cobalt") ? "commodity" : p?.includes("Chile") ? "country" : null);
const link = (title: string) => ({ key: title.toLowerCase(), label: title, path: `Atlas/${title}.md` });

test("weeks run Monday to Sunday", () => {
  assert.equal(weekStart("2026-12-07"), "2026-12-07");
  assert.equal(weekStart("2026-12-06"), "2026-11-30");
  assert.equal(weekLabel("2026-12-07"), "7 – 13 Dec 2026");
  assert.equal(weekLabel("2026-11-30"), "30 Nov – 6 Dec 2026");
  assert.equal(weekLabel("2026-12-28"), "28 Dec 2026 – 3 Jan 2027");
});

test("only weeks with articles are offered, newest first, and never the future", () => {
  const list = [article("a", "2026-08-07", []), article("b", "2026-07-20", []), article("c", "2027-01-01", []), article("d", null, [], { retrieved: "2026-08-03" })];
  assert.deepEqual(weeksWithNews(list, "2026-12-07"), ["2026-08-03", "2026-07-20"]);
});

test("a headline names a place only by a name of two words or more, with its capitals", () => {
  assert.deepEqual(names.in("Strike closes Silver Hill Mine for a week").map((p) => p.title), ["Silver Hill Mine"]);
  assert.deepEqual(names.in("Silver Hill's output falls").map((p) => p.title), ["Silver Hill Mine"]);
  assert.deepEqual(names.in("Kamba votes"), []);
  assert.deepEqual(names.in("Minister opens new mine"), []);
  assert.deepEqual(names.in("Port Amber reopens; Silver Hill next").map((p) => p.title).sort(), ["Port Amber", "Silver Hill Mine"]);
});

test("an article goes under the topic it names, then what it is about", () => {
  assert.equal(topicOf(article("x", "2026-08-07", ["Chile", "Cobalt"], { topics: ["artificial intelligence"] }), kindOf), "Artificial intelligence");
  assert.equal(topicOf(article("x", "2026-08-07", [], { tags: ["topic/space-flight"] }), kindOf), "Space flight");
  assert.equal(topicOf(article("x", "2026-08-07", ["Chile", "Cobalt"]), kindOf), "Cobalt");
  assert.equal(topicOf(article("x", "2026-08-07", ["Somebody"]), kindOf), "Somebody");
  assert.equal(topicOf(article("x", "2026-08-07", []), kindOf), OTHER_TOPIC);
});

const feed = [
  article("Silver Hill Mine floods", "2026-08-07", ["Cobalt"]),
  article("Kamba expands", "2026-08-05", ["Cobalt"], { entities: [link("Kamba"), { key: "cobalt", label: "Cobalt", path: "x/Cobalt.md" }] }),
  article("Weather", "2026-08-04", []),
  article("Earlier", "2026-08-01", ["Cobalt"]),
];
const digest = buildDigest("2026-08-03", { articles: feed, pins, names, kindOf });

test("a digest lists the week's articles once each, under topics, the biggest first", () => {
  assert.equal(digest.total, 3);
  assert.equal(digest.previous, 1);
  assert.deepEqual(digest.topics.map((t) => [t.name, t.items.length]), [["Cobalt", 2], [OTHER_TOPIC, 1]]);
});

test("places come from links and headlines; subjects carry how many pins name them", () => {
  assert.deepEqual(digest.places.map((p) => p.title), ["Kamba", "Silver Hill Mine"]);
  assert.deepEqual(digest.subjects.map((x) => [x.label, x.articles, x.pins]), [["Cobalt", 2, 2]]);
  assert.deepEqual(pinsNaming(pins, "cobalt").map((p) => p.title), ["Silver Hill Mine", "Kamba"]);
});

test("the note links every article and place by path", () => {
  const text = digestNote(digest);
  assert.match(text, /^# The feed, 3 – 9 Aug 2026$/m);
  assert.match(text, /\[\[Atlas\/Silver Hill Mine\|Silver Hill Mine\]\]/);
  assert.match(text, /3 articles \(1 the week before\)/);
  assert.equal(text.split("\n").filter((l) => l.startsWith("- [[07_Feed/")).length, 3);
});
