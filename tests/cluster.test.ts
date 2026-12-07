import assert from "node:assert/strict";
import test from "node:test";

import { clusterBy, coversView, inView, padView, project, unproject } from "../src/cluster";
import { Coord } from "../src/types";

const id = (c: Coord) => c;

test("projection round-trips", () => {
  for (const c of [
    { lat: 51.5139, lon: -0.0883 }, // Bank of England
    { lat: -34.8344, lon: 138.59 }, // Adelaide
    { lat: 0, lon: 0 },
    { lat: 70.1824, lon: -148.4357 }, // Prudhoe Bay, once corrected
  ]) {
    const back = unproject(project(c, 8), 8);
    assert.ok(Math.abs(back.lat - c.lat) < 1e-9, `lat ${back.lat} vs ${c.lat}`);
    assert.ok(Math.abs(back.lon - c.lon) < 1e-9, `lon ${back.lon} vs ${c.lon}`);
  }
});

test("the poles project to a finite number rather than infinity", () => {
  // Natural Earth's bounding box reaches -89.999, and an un-clamped Mercator would blow up.
  const p = project({ lat: -89.999, lon: 0 }, 4);
  assert.ok(Number.isFinite(p.y));
});

test("pins far apart on screen stay separate", () => {
  const out = clusterBy(
    [
      { lat: 51.5, lon: -0.1 }, // London
      { lat: -34.8, lon: 138.6 }, // Adelaide
    ],
    id,
    4,
    44
  );
  assert.equal(out.length, 2);
});

test("pins in the same city merge at world zoom and separate when zoomed in", () => {
  // Three Austrian ports within about 40 km of each other.
  const pins = [
    { lat: 48.2082, lon: 16.3738 }, // Wien
    { lat: 48.0, lon: 16.2 },
    { lat: 48.3, lon: 16.5 },
  ];
  assert.equal(clusterBy(pins, id, 3, 44).length, 1, "should be one blob at zoom 3");
  assert.equal(clusterBy(pins, id, 12, 44).length, 3, "should be three pins at zoom 12");
});

test("a cluster is drawn at its members' mean position", () => {
  const out = clusterBy([{ lat: 10, lon: 10 }, { lat: 10.02, lon: 10.02 }], id, 10, 200);
  assert.equal(out.length, 1);
  assert.ok(out[0].coord.lat > 10 && out[0].coord.lat < 10.02);
  assert.ok(out[0].coord.lon > 10 && out[0].coord.lon < 10.02);
});

test("a lone pin keeps its exact coordinates, not a snapped cell centre", () => {
  const exact = { lat: 52.81832799850847, lon: -0.809804627444497 }; // Home 1
  const out = clusterBy([exact], id, 5, 44);
  assert.deepEqual(out[0].coord, exact);
});

test("clustering is stable — same input, same output", () => {
  const pins = [
    { lat: 1, lon: 1 },
    { lat: 1.001, lon: 1.001 },
    { lat: 40, lon: -70 },
  ];
  assert.deepEqual(clusterBy(pins, id, 6, 44), clusterBy(pins, id, 6, 44));
});

test("a zero radius disables clustering entirely", () => {
  const pins = [{ lat: 1, lon: 1 }, { lat: 1.00001, lon: 1.00001 }];
  assert.equal(clusterBy(pins, id, 6, 0).length, 2);
});

test("every input pin ends up in exactly one cluster", () => {
  const pins = Array.from({ length: 200 }, (_, i) => ({
    lat: -60 + (i % 40) * 3,
    lon: -170 + (i % 60) * 5.5,
  }));
  const out = clusterBy(pins, id, 4, 44);
  assert.equal(out.reduce((n, c) => n + c.members.length, 0), pins.length);
});

test("a pin is in view in whichever world copy the view is looking at", () => {
  const pacific = { south: -40, west: 150, north: 10, east: 250 }; // panned east past the date line
  assert.equal(inView({ lat: -17.7, lon: 178.0 }, pacific), true); // Suva
  assert.equal(inView({ lat: -14.3, lon: -170.7 }, pacific), true); // Pago Pago, stored at -170.7
  assert.equal(inView({ lat: 51.5, lon: -0.1 }, pacific), false); // London
  assert.equal(inView({ lat: 21.3, lon: -157.9 }, pacific), false); // Honolulu is north of the view
  assert.equal(inView({ lat: 0, lon: 0 }, { south: -80, west: -400, north: 80, east: 400 }), true);
});

test("the drawn area is the view and half again, and a pan inside it needs no redraw", () => {
  const view = { south: 50, west: -2, north: 52, east: 2 };
  const drawn = padView(view, 0.5);
  assert.deepEqual(drawn, { south: 49, west: -4, north: 53, east: 4 });
  assert.equal(coversView(drawn, { south: 50.5, west: -1, north: 52.5, east: 3 }), true);
  assert.equal(coversView(drawn, { south: 50.5, west: 1, north: 52.5, east: 5 }), false);
  assert.equal(coversView({ south: -80, west: -200, north: 80, east: 200 }, { south: 0, west: 170, north: 10, east: 190 }), true);
});

test("a view takes whole cells, so clusters are the same however the map has panned", () => {
  const spread = Array.from({ length: 900 }, (_, i) => ({ lat: -60 + (i % 30) * 4.1, lon: -175 + Math.floor(i / 30) * 11.7 + (i % 3) }));
  const all = new Map(clusterBy(spread, id, 3, 44).map((c) => [c.key, c.members.length]));
  for (const view of [{ south: 10, west: -20, north: 50, east: 30 }, { south: -30, west: 150, north: 30, east: 215 }, { south: -80, west: -300, north: 80, east: 300 }]) {
    const some = clusterBy(spread, id, 3, 44, view);
    for (const c of some) assert.equal(c.members.length, all.get(c.key));
    const got = new Set(some.flatMap((c) => c.members));
    for (const p of spread) if (inView(p, view)) assert.ok(got.has(p), JSON.stringify(p));
  }
});

test("the pin to keep is gathered wherever the view is", () => {
  const list = [{ lat: 50, lon: 0 }, { lat: -30, lon: 120 }];
  const view = { south: 40, west: -10, north: 60, east: 10 };
  assert.equal(clusterBy(list, id, 5, 44, view).length, 1);
  assert.equal(clusterBy(list, id, 5, 44, view, list[1]).length, 2);
});
