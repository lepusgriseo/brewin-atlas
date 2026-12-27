import { strict as assert } from "node:assert";
import { test } from "node:test";

import { chokepoints, deadRoutes, diversity, netOf, singlePoints } from "../src/chokepoints";
import { Route } from "../src/routes";
import { LinkValue, Pin } from "../src/types";

const link = (s: string): LinkValue => ({ key: s, label: s, path: s });
const site = (name: string, country: string, ...cables: string[]): Pin => ({
  path: name, title: name, coord: { lat: 0, lon: 0 }, category: "cablelanding", tags: [], state: "built",
  fields: new Map([["Cables", cables.map(link)], ["Country", [link(country)]]]),
});
// A ring of three, with a tail hanging off C through one cable to D and E.
const pins = [
  site("A", "X", "ab", "ca"), site("B", "Y", "ab", "bc"), site("C", "Y", "bc", "ca", "tail"),
  site("D", "Z", "tail"), site("E", "Z", "tail"), site("F", "Z", "planned"),
];

test("single points are the sites and cables whose loss cuts places off", () => {
  const net = netOf(pins, "Cables", new Set(["planned"]));
  assert.equal(net.places.has("F"), false);
  const points = singlePoints(net);
  assert.deepEqual(points.map((p) => [p.label, p.cut]), [["C", 2], ["tail", 2]]);
  assert.deepEqual([...points[0].lost].sort(), ["D", "E"]);
});

test("a country with one way out says what that way is", () => {
  const net = netOf(pins, "Cables", new Set());
  assert.deepEqual(diversity(net, "Z").single.map((s) => s.label).sort(), ["C", "tail"]);
  // One landing site is itself the single point.
  assert.deepEqual(diversity(net, "X").single.map((s) => s.label), ["A"]);
});

test("a route passing a strait counts even between far-apart points, and exposes countries", () => {
  const route = (note: string, lat: number, status = "Active"): Route => ({
    id: note, name: note, note, status, colour: "#000", offshore: [false], type: null, parts: [[{ lat, lon: -5 }, { lat, lon: 5 }]],
  });
  const routes = [route("ab", 0.1), route("ca", 20), route("tail", 0, "Retired")];
  assert.deepEqual([...deadRoutes(routes)], ["tail"]);
  const [c] = chokepoints([{ path: "s", title: "Strait", coord: { lat: 0, lon: 0 } }], { cables: routes }, netOf(pins, "Cables", new Set()), 50);
  assert.deepEqual(c.routes.cables, ["ab"]);
  assert.deepEqual(c.exposed.map((e) => [e.country, e.through, e.of]), [["X", 1, 2], ["Y", 1, 4]]);
});
