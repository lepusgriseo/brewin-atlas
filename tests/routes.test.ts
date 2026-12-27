import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_ROUTE_COLOUR, isGoneRoute, isPlannedRoute, parseRoutes, routesNamedBy, Route } from "../src/routes";
import { routesEndingAt } from "../src/routes";
import { Pin } from "../src/types";

const feature = (props: Record<string, unknown>, coordinates: unknown, type = "MultiLineString") => ({
  type: "Feature",
  properties: props,
  geometry: { type, coordinates },
});
const file = (...features: unknown[]) => JSON.stringify({ type: "FeatureCollection", features });
const route = (status: string | null): Route => ({ id: "x", name: "x", note: null, status, colour: "#000", parts: [], offshore: [], type: null });

test("a route's [lon, lat] pairs become { lat, lon }, with its note, status and colour", () => {
  const [r] = parseRoutes(
    file(feature({ id: "2africa", name: "2Africa", note: "Cables/2Africa.md", status: "Active", colour: "#ff7f00" }, [[[-9.3, 38.7], [-17.4, 14.7]]]))
  );
  assert.equal(r.id, "2africa");
  assert.equal(r.note, "Cables/2Africa.md");
  assert.equal(r.colour, "#ff7f00");
  assert.deepEqual(r.parts, [[{ lat: 38.7, lon: -9.3 }, { lat: 14.7, lon: -17.4 }]]);
  assert.deepEqual(r.offshore, [false]);
});

test("a pipeline's offshore parts are flagged by index, and stay aligned when bad parts are dropped", () => {
  const [r] = parseRoutes(
    file(feature({ id: "P0001", name: "Nord Stream", offshore: [2] }, [[[30, 60], [29, 60]], [[1, 1]], [[28, 60], [14, 54]]]))
  );
  // The one-point part is dropped; the flag still lands on the stretch it named.
  assert.equal(r.parts.length, 2);
  assert.deepEqual(r.offshore, [false, true]);
});

test("a route split over several features is one route", () => {
  const routes = parseRoutes(
    file(feature({ id: "medloop", name: "Medloop" }, [[[1, 1], [2, 2]]]), feature({ id: "medloop", name: "Medloop", offshore: [0] }, [[[3, 3], [4, 4]]]))
  );
  assert.equal(routes.length, 1);
  assert.equal(routes[0].parts.length, 2);
  assert.deepEqual(routes[0].offshore, [false, true]);
});

test("a route crossing the date line keeps its parts apart, each inside ±180°", () => {
  const [r] = parseRoutes(file(feature({ id: "pac", name: "Pacific" }, [[[170, 0], [180, 1]], [[-180, 1], [-170, 2]]])));
  assert.equal(r.parts.length, 2);
  assert.ok(r.parts.flat().every((c) => Math.abs(c.lon) <= 180));
});

test("bad input gives fewer routes, never an error", () => {
  assert.deepEqual(parseRoutes("not json"), []);
  assert.deepEqual(parseRoutes("{}"), []);
  const routes = parseRoutes(
    file(
      feature({ name: "no id" }, [[[0, 0], [1, 1]]]),
      feature({ id: "one-point" }, [[[0, 0]]]),
      feature({ id: "bad-colour", colour: "orange" }, [[[0, 0], [1, 1]]]),
      feature({ id: "line" }, [[0, 0], [1, 1]], "LineString")
    )
  );
  assert.deepEqual(routes.map((r) => r.id), ["bad-colour", "line"]);
  assert.equal(routes[0].colour, DEFAULT_ROUTE_COLOUR);
  assert.equal(routes[0].note, null);
});

test("planned routes and gone routes are told from built ones by their status", () => {
  for (const s of ["Planned", "Under construction", "Proposed"]) assert.equal(isPlannedRoute(route(s)), true, s);
  for (const s of ["Cancelled", "Shelved", "Retired", "Mothballed", "Idle"]) assert.equal(isGoneRoute(route(s)), true, s);
  for (const s of ["Active", "Operating", null]) {
    assert.equal(isPlannedRoute(route(s)), false, String(s));
    assert.equal(isGoneRoute(route(s)), false, String(s));
  }
});

test("a place lights the routes its note names in the given field; a pin with none lights nothing", () => {
  const routes = parseRoutes(
    file(
      feature({ id: "a", name: "A", note: "Cables/A.md" }, [[[0, 0], [1, 1]]]),
      feature({ id: "b", name: "B", note: "Pipes/B.md" }, [[[0, 0], [1, 1]]]),
      feature({ id: "c", name: "C", note: null }, [[[0, 0], [1, 1]]])
    )
  );
  const pin = (field: string, paths: (string | null)[]): Pin => ({
    path: "Atlas/x.md",
    title: "x",
    coord: { lat: 50.8, lon: -4.5 },
    category: "x",
    tags: [],
    fields: new Map([[field, paths.map((p, i) => ({ key: String(i), label: String(i), path: p }))]]),
  });
  assert.deepEqual([...(routesNamedBy(pin("Cables", ["Cables/A.md", null]), routes, "Cables") ?? [])], ["a"]);
  assert.deepEqual([...(routesNamedBy(pin("Pipelines", ["Pipes/B.md"]), routes, "Pipelines") ?? [])], ["b"]);
  // The field must match: a pipeline point does not light cables.
  assert.equal(routesNamedBy(pin("Pipelines", ["Cables/A.md"]), routes, "Cables"), null);
  assert.equal(routesNamedBy(pin("Cables", []), routes, "Cables"), null);
  assert.equal(routesNamedBy(undefined, routes, "Cables"), null);
  assert.equal(routesNamedBy(pin("Cables", ["Cables/Z.md"]), routes, "Cables"), null);
});

test("a route keeps its kind's own sub-type: a sea lane's rank, a power cable's current", () => {
  const routes = parseRoutes(
    file(feature({ id: "lane-1", type: "Major" }, [[[0, 0], [1, 1]]]), feature({ id: "nsl", name: "North Sea Link", type: "HVDC" }, [[[0, 0], [1, 1]]]), feature({ id: "x" }, [[[0, 0], [1, 1]]]))
  );
  assert.deepEqual(routes.map((r) => r.type), ["Major", "HVDC", null]);
});

test("a place lights routes named in any route field, so one field can serve gas and oil alike", () => {
  const routes = parseRoutes(
    file(
      feature({ id: "gas", note: "Gas/A.md" }, [[[0, 0], [1, 1]]]),
      feature({ id: "oil", note: "Oil/B.md" }, [[[0, 0], [1, 1]]]),
      feature({ id: "rail", note: "Rail/C.md" }, [[[0, 0], [1, 1]]])
    )
  );
  const pin: Pin = {
    path: "Atlas/x.md",
    title: "x",
    coord: { lat: 0, lon: 0 },
    category: "x",
    tags: [],
    fields: new Map([
      ["Pipelines", [{ key: "a", label: "A", path: "Oil/B.md" }]],
      ["Railways", [{ key: "c", label: "C", path: "Rail/C.md" }]],
    ]),
  };
  assert.deepEqual([...(routesNamedBy(pin, routes) ?? [])].sort(), ["oil", "rail"]);
});

test("routes that join two places are found from either end", () => {
  const [r] = parseRoutes(JSON.stringify({ features: [{ properties: { id: "a-b", ends: ["A.md", "B.md"] }, geometry: { type: "LineString", coordinates: [[0, 0], [1, 1]] } }] }));
  assert.deepEqual([...routesEndingAt("B.md", [r])], ["a-b"]);
  assert.equal(routesEndingAt(null, [r]).size, 0);
});
