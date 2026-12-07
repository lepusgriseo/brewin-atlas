import assert from "node:assert/strict";
import test from "node:test";

import { FindIndex, FindItem, fold, remember } from "../src/search";

const item = (kind: FindItem["kind"], title: string, detail = "", aliases?: string[]): FindItem => ({ kind, path: `${title}.md`, title, detail, aliases });
const items = [
  item("place", "Rotterdam", "Port · Netherlands"),
  item("place", "Port of Antwerp", "Port · Belgium"),
  item("place", "Rotterdam North Solar Farm", "Solar farm · Netherlands"),
  item("place", "São Paulo", "Country · Brazil"),
  item("company", "Amber Mining", "Companies", ["AMB"]),
  item("place", "Amber Mining Pit", "Mine · Chile"),
  item("article", "Amber Mining strike ends", "The Paper · 2026-08-01"),
  item("topic", "Mining law", "Law"),
];
const find = (q: string, scope: FindItem["kind"] | null = null) => new FindIndex(items).search(q, scope);
const titles = (q: string) => find(q).items.map((i) => i.title);

test("an exact name comes first, then names that start with it", () => {
  assert.deepEqual(titles("rotterdam"), ["Rotterdam", "Rotterdam North Solar Farm"]);
});

test("a port answers to its town", () => {
  assert.equal(titles("antwerp")[0], "Port of Antwerp");
});

test("kind and country are searched with the name", () => {
  assert.equal(titles("port netherlands")[0], "Rotterdam");
  assert.deepEqual(titles("solar netherlands"), ["Rotterdam North Solar Farm"]);
});

test("one query finds every kind, the kind with the best match first, and counts them", () => {
  const r = find("amber mining");
  assert.deepEqual(r.items.map((i) => i.kind), ["company", "place", "article"]);
  assert.deepEqual(r.counts, { place: 1, company: 1, article: 1, topic: 0 });
});

test("a scope keeps to its kind but still counts the rest", () => {
  const r = find("mining", "topic");
  assert.deepEqual(r.items.map((i) => i.title), ["Mining law"]);
  assert.equal(r.counts.place, 1);
});

test("accents, aliases and a dropped letter are forgiven", () => {
  assert.equal(fold("São Paulø"), "sao paulo");
  assert.deepEqual(titles("sao paulo"), ["São Paulo"]);
  assert.deepEqual(titles("amb")[0], "Amber Mining");
  assert.deepEqual(titles("roterdam"), ["Rotterdam", "Rotterdam North Solar Farm"]);
  assert.deepEqual(titles("zzzz"), []);
});

test("typing on narrows, and deleting widens again", () => {
  const index = new FindIndex(items);
  assert.equal(index.search("rot").counts.place, 2);
  assert.equal(index.search("rotterdam n").counts.place, 2, "'n' is also in Netherlands");
  assert.equal(index.search("rotterdam no").counts.place, 1);
  assert.equal(index.search("po").counts.place, 2);
});

test("every matching place can be had for the map", () => {
  assert.deepEqual(new FindIndex(items).places("netherlands"), ["Rotterdam.md", "Rotterdam North Solar Farm.md"]);
  assert.deepEqual(new FindIndex(items).places(" "), []);
});

test("recent finds are kept once each, newest first", () => {
  assert.deepEqual(remember(["a", "b", "c"], "b", 3), ["b", "a", "c"]);
  assert.deepEqual(remember(["a", "b", "c"], "d", 3), ["d", "a", "b"]);
});
