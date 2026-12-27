import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_CATEGORIES } from "../src/categories";
import { cellCentre, cellOf, cleanDashboard, dashboardJob, FAMILIES, familyIndex, inRuns, leaders, short, sum, treemap, watts } from "../src/dashboard";
import { fromUnit, toUnit, unwrap } from "../src/equalEarth";
import { finish } from "../src/mapCache";
import { recordedState } from "../src/pinState";
import { Pin } from "../src/types";

const pin = (title: string, category: string, country: string, fm: Record<string, unknown> = {}, lat = 0, lon = 0): Pin => ({
  path: `${title}.md`, title, category, tags: [], coord: { lat, lon }, frontmatter: fm,
  fields: new Map([["Country", [{ key: country.toLowerCase(), label: country, path: null }]]]),
});
const pins = [
  pin("A", "windfarm", "Chile", { Status: "Operating", MW: 100, Opened: 2004, Owner: "Big; Small" }),
  pin("B", "windfarm", "Chile", { Status: "Proposed", MW: 50, Opened: 2030 }),
  pin("C", "windfarm", "Peru", { Status: "Cancelled", MW: 70, Opened: 2001 }),
  pin("D", "solarfarm", "Peru", { MW: 5, Opened: "2001-04-01" }, 51.5, -0.1),
  pin("E", "port", "Peru", { Operator: "Big" }),
];
const d = finish(dashboardJob(pins, DEFAULT_CATEGORIES, 2026));
const energy = FAMILIES.indexOf("energy"), transport = FAMILIES.indexOf("transport");

test("kinds are counted by recorded status, and capacity with them", () => {
  const wind = d.kinds.find((k) => k.id === "windfarm")!;
  assert.deepEqual([wind.count, wind.built, wind.planned, wind.gone, wind.unknown], [3, 1, 1, 1, 0]);
  assert.deepEqual([wind.mw, wind.mwPlanned, wind.mwUnknown], [100, 50, 0], "a cancelled farm has no capacity");
  const solar = d.kinds.find((k) => k.id === "solarfarm")!;
  assert.deepEqual([solar.built, solar.unknown, solar.mw, solar.mwUnknown], [0, 1, 0, 5], "no status is not working");
});

test("countries, owners and years are kept per family", () => {
  assert.equal(leaders(d.countries, null, 5)[0].label, "Peru");
  assert.equal(leaders(d.countries, energy, 5)[0].label, "Chile");
  assert.deepEqual(leaders(d.owners, null, 5).map((o) => [o.label, sum(o.by)]), [["Big", 2], ["Small", 1]]);
  assert.deepEqual(leaders(d.owners, transport, 5).map((o) => o.label), ["Big"], "an operator stands in where no owner is given");
  assert.equal(d.years[2001 - d.firstYear][energy], 1, "the cancelled one never opened");
  assert.equal(d.years[2004 - d.firstYear][energy], 1);
  assert.equal(d.years.length, 127, "nothing in the future");
});

test("a place is found again from its cell", () => {
  const { lat, lon } = cellCentre(cellOf(51.5, -0.1));
  assert.ok(Math.abs(lat - 51.5) <= 0.5 && Math.abs(lon + 0.1) <= 0.5);
  assert.equal(cellOf(10, 180), cellOf(10, -180));
  assert.ok(cellOf(-90, 0) < 720 * 360);
  let n = 0;
  for (let i = 0; i < d.cells.length; i += 3) n += d.cells[i + 2];
  assert.equal(n, pins.length);
});

test("figures from an older version are not drawn", () => {
  assert.equal(cleanDashboard(null), null);
  assert.equal(cleanDashboard({ total: 4, categories: [] }), null);
  assert.deepEqual(cleanDashboard(JSON.parse(JSON.stringify(d))), d);
});

test("runs keep every count, and end where the data does", () => {
  const runs = inRuns([[1], [2], [3], [4]], 1998, 5);
  assert.deepEqual(runs, [{ from: 1998, to: 1999, by: [3] }, { from: 2000, to: 2001, by: [7] }]);
});

test("a treemap fills its box and gives each value its share", () => {
  const values = [50, 20, 12, 9, 5, 3, 1];
  const boxes = treemap(values, 600, 300);
  assert.equal(boxes.length, values.length);
  boxes.forEach((b, i) => {
    assert.ok(Math.abs(b.w * b.h - (values[i] / 100) * 180_000) < 1);
    assert.ok(b.x >= -0.01 && b.y >= -0.01 && b.x + b.w <= 600.01 && b.y + b.h <= 300.01);
  });
  assert.deepEqual(treemap([], 10, 10), []);
});

test("Equal Earth goes there and back, and the poles stay in the box", () => {
  for (const [lat, lon] of [[0, 0], [51.5, -0.1], [-33, 151], [80, -170], [-60, 179]]) {
    const u = toUnit(lat, lon);
    const p = fromUnit(u.x, u.y)!;
    assert.ok(Math.abs(p.lat - lat) < 1e-6 && Math.abs(p.lon - lon) < 1e-6, `${lat},${lon}`);
  }
  assert.ok(Math.abs(toUnit(90, 0).y) < 1e-9 && Math.abs(toUnit(0, 180).x - 1) < 1e-9);
  assert.equal(fromUnit(0, 0), null);
});

test("figures are short, and families cover every kind", () => {
  assert.deepEqual([short(950), short(9999), short(41_234), short(411_024), short(2_500_000)], ["950", "9,999", "41.2k", "411k", "2.5m"]);
  assert.deepEqual([watts(5), watts(41_400), watts(3_100_000)], ["5 MW", "41 GW", "3.1 TW"]);
  assert.equal(familyIndex("a kind of the user's own"), FAMILIES.indexOf("places"));
});

test("a status that says neither is never counted as working", () => {
  for (const s of ["Unknown", "Discovered", "Observed", "Listed in 2012; not confirmed since", "", undefined]) assert.equal(recordedState(s), "unknown", String(s));
  for (const s of ["Operating", "Operational", "Active: live link licences, 15 December 2026", "Commissioned"]) assert.equal(recordedState(s), "built", s);
  for (const s of ["Decommissioned", "Inactive", "Mothballed", "Cancelled"]) assert.equal(recordedState(s), "gone", s);
  for (const s of ["Under construction", "Awaiting Construction", "Announced", "In development"]) assert.equal(recordedState(s), "planned", s);
});

test("a coast over the date line is followed, not jumped", () => {
  const ring = [[179, 60], [-179, 61], [-179, 62], [179, 62], [179, 60]];
  const [path, other, ...rest] = unwrap(ring);
  assert.deepEqual(path.map((p) => p[0]), [179, 181, 181, 179, 179]);
  assert.deepEqual(other.map((p) => p[0]), [-181, -179, -179, -181, -181]);
  assert.equal(rest.length, 0);
  assert.equal(unwrap([[1, 1], [2, 2], [1, 1]]).length, 1);
});
