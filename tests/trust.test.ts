import { strict as assert } from "node:assert";
import { test } from "node:test";

import { describe, parseTrustRules, stateOf, summarise, trustOf } from "../src/trust";
import { trustReport } from "../src/trustReport";

const rules = parseTrustRules([{ half_life_months: { status: 6, capacity: 24, other: 24 } }, { half_life_fields: { status: ["Status"], capacity: ["MW"] } }]);

test("state comes from the source, and verified needs a source and a review date", () => {
  assert.equal(stateOf({ source: "Register, 2026", verified: "2026-01-01" }), "sourced");
  assert.equal(stateOf({ source: "model-generated 2026-10-11", verified: "2026-10-11" }), "unverified");
  assert.equal(stateOf({}), "unverified");
  assert.equal(stateOf({ trust: "verified", source: "x" }), "sourced");
  assert.equal(stateOf({ trust: "verified", reviewed: "2026-02-01" }), "sourced");
  assert.equal(stateOf({ trust: "verified", source: "x", reviewed: "2026-02-01" }), "verified");
});

test("stale is per kind of fact, by the age of the check", () => {
  const t = trustOf({ source: "x", verified: "2026-01-10", Status: "Operating", MW: 5 }, rules, "2026-08-01");
  assert.deepEqual(t.stale, ["status"]);
  assert.match(describe(t), /Sourced, not checked, data of 2026-01-10 \(7 months old\). Stale: status/);
  assert.deepEqual(trustOf({ source: "x", verified: "2023-01-01" }, rules, "2026-08-01").stale, ["other"]);
  assert.deepEqual(trustOf({ source: "model-generated", verified: "2020-01-01", Status: "a" }, rules, "2026-08-01").stale, []);
});

test("the weakest record speaks for a group", () => {
  assert.equal(summarise(["sourced", "unverified", "verified"]), "1 unverified");
  assert.equal(summarise(["sourced", "verified"]), "sourced");
  assert.equal(summarise(["verified"]), "verified");
});

test("report: queue by connections, next due month, sources and orphans", () => {
  const rec = (path: string, fm: Record<string, unknown>, data = false) => ({ path, title: path, fm, data });
  const r = trustReport(
    [rec("a", {}), rec("b", { source: "model-generated x" }), rec("c", { source: "S", verified: "2026-10-22", Status: "Operating" }, true), rec("d", { source: "S" }, true)],
    rules,
    "2026-12-16",
    new Map([["b", { relations: 9, placeOnly: false }], ["c", { relations: 1, placeOnly: true }]]),
    new Map([["a", 2]])
  );
  assert.deepEqual(r.queue.map((q) => q.path), ["b", "a"]);
  assert.equal(r.nextDue, "2027-04");
  assert.deepEqual(r.sources[0], { source: "S", count: 2 });
  assert.equal(r.orphanCount, 1);
  assert.equal(r.placeOnlyCount, 1);
});
