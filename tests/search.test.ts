import assert from "node:assert/strict";
import test from "node:test";

import { searchItems } from "../src/search";
import { LinkGraph, LinkValue, Pin } from "../src/types";

const pin = (path: string, title: string, country?: string): Pin => ({
  path, title, coord: { lat: 0, lon: 0 }, category: "port", tags: [],
  fields: new Map<string, LinkValue[]>(country ? [["Country", [{ key: country.toLowerCase(), label: country, path: null }]]] : []),
});
const graph: LinkGraph = {
  nodes: new Map([
    ["A/Rotterdam.md", { id: "A/Rotterdam.md", title: "Rotterdam", real: true }],
    ["P/Ideologies/Fascism.md", { id: "P/Ideologies/Fascism.md", title: "Fascism", real: true }],
    ["?ExxonMobil", { id: "?ExxonMobil", title: "ExxonMobil", real: false }],
  ]),
  adjacency: new Map(),
  degree: new Map(),
};

test("places come first, with their kind and country; topics carry their folder", () => {
  const items = searchItems([pin("A/Rotterdam.md", "Rotterdam", "Netherlands")], graph, () => "Port");
  assert.deepEqual(items, [
    { kind: "place", id: "A/Rotterdam.md", title: "Rotterdam", detail: "Port · Netherlands" },
    { kind: "topic", id: "P/Ideologies/Fascism.md", title: "Fascism", detail: "Ideologies" },
  ]);
});

test("a note that is both a pin and a topic is offered once, as the place", () => {
  const items = searchItems([pin("A/Rotterdam.md", "Rotterdam")], graph, () => "Port");
  assert.equal(items.filter((i) => i.id === "A/Rotterdam.md").length, 1);
  assert.equal(items[0].detail, "Port", "no country, no trailing separator");
});
