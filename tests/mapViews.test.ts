import assert from "node:assert/strict";
import test from "node:test";

import { MapNow, captureView, cleanViews, isShowing, moveView, putView, renameView, stateOf } from "../src/mapViews";
import { CATEGORY_FIELD, emptyFilterState } from "../src/facets";

const now = (over: Partial<MapNow> = {}): MapNow => ({
  state: { ...emptyFilterState(2), selections: new Map([[CATEGORY_FIELD, new Set(["windfarm", "battery"])]]) },
  centre: { lat: 56, lon: 3 },
  area: { south: 51, west: -5, north: 61, east: 11 },
  routes: ["power", "cables"],
  ...over,
});

test("a saved view puts the same filters back", () => {
  const view = captureView(" North Sea ", now());
  assert.equal(view.name, "North Sea");
  const state = stateOf(JSON.parse(JSON.stringify(view)));
  assert.deepEqual([...state.selections.get(CATEGORY_FIELD)!], ["battery", "windfarm"]);
  assert.equal(state.focusPath, null);
  assert.equal(state.showAll, undefined);
  assert.equal(stateOf(view, true).followActive, true);
});

test("a view is lit while the map shows its layers over its ground", () => {
  const view = captureView("North Sea", now());
  assert.ok(isShowing(view, now()));
  // A nudge and a taller, narrower screen still count.
  assert.ok(isShowing(view, now({ centre: { lat: 56.5, lon: 3.4 }, area: { south: 44, west: -5, north: 69, east: 11 } })));
  assert.ok(!isShowing(view, now({ centre: { lat: -20, lon: 120 } })));
  assert.ok(!isShowing(view, now({ area: { south: 55.9, west: 2.9, north: 56.1, east: 3.1 } })));
  assert.ok(!isShowing(view, now({ routes: ["cables"] })));
  assert.ok(!isShowing(view, now({ state: emptyFilterState(2) })));
});

test("saving under a name already used replaces that view where it stands", () => {
  const a = captureView("A", now());
  const b = captureView("B", now());
  const again = captureView("a", now({ routes: [] }));
  const out = putView([a, b], again);
  assert.deepEqual(out.map((v) => v.name), ["a", "B"]);
  assert.deepEqual(out[0].routes, []);
});

test("renaming refuses a blank or taken name", () => {
  const views = [captureView("A", now()), captureView("B", now())];
  assert.equal(renameView(views, "A", " "), null);
  assert.equal(renameView(views, "A", "b"), null);
  assert.deepEqual(renameView(views, "A", "a")?.map((v) => v.name), ["a", "B"]);
});

test("moving stops at the ends of the row", () => {
  const views = ["A", "B", "C"].map((n) => captureView(n, now()));
  assert.deepEqual(moveView(views, "C", -1).map((v) => v.name), ["A", "C", "B"]);
  assert.deepEqual(moveView(views, "A", -1), views);
});

test("a damaged settings file loses only the damaged views", () => {
  const good = captureView("Good", now());
  assert.deepEqual(cleanViews([good, { name: "No area" }, null, { ...good, name: "" }, { ...good, name: "good" }]), [good]);
  assert.deepEqual(cleanViews("nonsense"), []);
});
