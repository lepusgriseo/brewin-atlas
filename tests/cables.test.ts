import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_CABLE_COLOUR, cablesLandingAt, isPlannedCable, parseCableRoutes } from "../src/cables";
import { Pin } from "../src/types";

const feature = (props: Record<string, unknown>, coordinates: unknown, type = "MultiLineString") => ({
  type: "Feature",
  properties: props,
  geometry: { type, coordinates },
});
const file = (...features: unknown[]) => JSON.stringify({ type: "FeatureCollection", features });

test("a route's [lon, lat] pairs become { lat, lon }, with its note, status and colour", () => {
  const [r] = parseCableRoutes(
    file(feature({ id: "2africa", name: "2Africa", note: "Cables/2Africa.md", status: "Active", colour: "#ff7f00" }, [[[-9.3, 38.7], [-17.4, 14.7]]]))
  );
  assert.equal(r.id, "2africa");
  assert.equal(r.note, "Cables/2Africa.md");
  assert.equal(r.colour, "#ff7f00");
  assert.deepEqual(r.parts, [[{ lat: 38.7, lon: -9.3 }, { lat: 14.7, lon: -17.4 }]]);
});

test("a cable split over several features is one cable", () => {
  const routes = parseCableRoutes(
    file(
      feature({ id: "medloop", name: "Medloop" }, [[[1, 1], [2, 2]]]),
      feature({ id: "medloop", name: "Medloop" }, [[[3, 3], [4, 4]]])
    )
  );
  assert.equal(routes.length, 1);
  assert.equal(routes[0].parts.length, 2);
});

test("a route crossing the date line keeps its parts apart, each inside ±180°", () => {
  const [r] = parseCableRoutes(file(feature({ id: "pac", name: "Pacific" }, [[[170, 0], [180, 1]], [[-180, 1], [-170, 2]]])));
  assert.equal(r.parts.length, 2);
  assert.ok(r.parts.flat().every((c) => Math.abs(c.lon) <= 180));
});

test("bad input gives fewer cables, never an error", () => {
  assert.deepEqual(parseCableRoutes("not json"), []);
  assert.deepEqual(parseCableRoutes("{}"), []);
  const routes = parseCableRoutes(
    file(
      feature({ name: "no id" }, [[[0, 0], [1, 1]]]),
      feature({ id: "one-point" }, [[[0, 0]]]),
      feature({ id: "bad-colour", colour: "orange" }, [[[0, 0], [1, 1]]]),
      feature({ id: "line" }, [[0, 0], [1, 1]], "LineString")
    )
  );
  assert.deepEqual(routes.map((r) => r.id), ["bad-colour", "line"]);
  assert.equal(routes[0].colour, DEFAULT_CABLE_COLOUR);
  assert.equal(routes[0].note, null);
});

test("planned cables are told from built ones by their status", () => {
  const route = (status: string | null) => ({ id: "x", name: "x", note: null, status, colour: "#000", parts: [] });
  assert.equal(isPlannedCable(route("Planned")), true);
  assert.equal(isPlannedCable(route("Under construction")), true);
  assert.equal(isPlannedCable(route("Active")), false);
  assert.equal(isPlannedCable(route(null)), false);
});

test("a landing lights the cables its note names; a pin with none lights nothing", () => {
  const routes = parseCableRoutes(
    file(
      feature({ id: "a", name: "A", note: "Cables/A.md" }, [[[0, 0], [1, 1]]]),
      feature({ id: "b", name: "B", note: "Cables/B.md" }, [[[0, 0], [1, 1]]]),
      feature({ id: "c", name: "C", note: null }, [[[0, 0], [1, 1]]])
    )
  );
  const pin = (cables: (string | null)[]): Pin => ({
    path: "Atlas/Cable Landing/Bude.md",
    title: "Bude",
    coord: { lat: 50.8, lon: -4.5 },
    category: "cablelanding",
    tags: [],
    fields: new Map([["Cables", cables.map((p, i) => ({ key: String(i), label: String(i), path: p }))]]),
  });
  assert.deepEqual([...(cablesLandingAt(pin(["Cables/A.md", null]), routes) ?? [])], ["a"]);
  assert.equal(cablesLandingAt(pin([]), routes), null);
  assert.equal(cablesLandingAt(undefined, routes), null);
  // A landing whose cables have no route on file lights nothing, rather than fading every cable.
  assert.equal(cablesLandingAt(pin(["Cables/Z.md"]), routes), null);
});
