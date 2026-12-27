import { strict as assert } from "node:assert";
import { test } from "node:test";

import { checkChanges, logLine, sampleOf, setSpotCheck, spotCheckLine } from "../src/checking";
import { parseTrustRules, stateOf } from "../src/trust";
import { parseSources } from "../src/sources";
import { trustReport } from "../src/trustReport";

test("marking checked writes the day and verified, and keeps the source", () => {
  const r = checkChanges({ source: "GEM, June 2026" }, "2026-12-20");
  assert.deepEqual(r, { ok: true, set: { reviewed: "2026-12-20", trust: "verified" } });
  const c = checkChanges({ source: "GEM, June 2026" }, "2026-12-20", " https://x.org/a ");
  assert.deepEqual(c.ok && c.set["checked-against"], "https://x.org/a");
});

test("a record with no source needs a citation, which becomes its source", () => {
  assert.equal(checkChanges({}, "2026-12-20").ok, false);
  assert.equal(checkChanges({ source: "  " }, "2026-12-20", "").ok, false);
  const r = checkChanges({}, "2026-12-20", "https://x.org/a");
  assert.ok(r.ok && r.set.source === "https://x.org/a");
  // What it writes is exactly what makes the state verified.
  if (r.ok) assert.equal(stateOf({ ...r.set }), "verified");
});

test("a sample is distinct, the right size, reproducible and short lists come back whole", () => {
  const items = Array.from({ length: 100 }, (_, i) => i);
  const a = sampleOf(items, 10, 7);
  assert.equal(new Set(a).size, 10);
  assert.deepEqual(a, sampleOf(items, 10, 7));
  assert.notDeepEqual(a, sampleOf(items, 10, 8));
  assert.equal(sampleOf([1, 2, 3], 10, 1).length, 3);
  assert.equal(items.length, 100);
});

test("a spot check line counts what was compared, and says what was not", () => {
  const v = ["match", "match", "differs", "unsure", "match"] as const;
  const r = spotCheckLine([...v], "2026-12-20");
  assert.equal(r.line, "3 of 4 matched (1 could not be compared), 2026-12-20");
  assert.equal(spotCheckLine(["match", "match"], "2026-12-20").line, "2 of 2 matched, 2026-12-20");
  assert.match(logLine("2026-12-20", "GEM Coal", r, 5, ["Pampahuay"]), /3 of 4 matched, 1 not compared \(sample of 5\)\. Did not match: Pampahuay/);
});

const note = `---
up: x
---
# Sources
\`\`\`yaml
sources:
  - id: gem
    name: GEM
    last_spot_check: never
  - id: osm
    name: OSM
    last_spot_check: never
\`\`\`
`;

test("only the named source's spot check changes", () => {
  const out = setSpotCheck(note, "osm", "9 of 10 matched, 2026-12-20");
  assert.ok(out);
  assert.match(out, /id: gem\n    name: GEM\n    last_spot_check: never/);
  assert.match(out, /id: osm\n    name: OSM\n    last_spot_check: "9 of 10 matched, 2026-12-20"/);
  assert.equal(setSpotCheck(note, "nope", "x"), null);
  const read = parseSources([{ sources: [{ id: "osm", match: "^x", last_spot_check: "9 of 10 matched, 2026-12-20" }] }]);
  assert.equal(read.entries[0].lastSpotCheck, "9 of 10 matched, 2026-12-20");
});

test("the re-check queue holds sourced records past their half-life, the most connected first", () => {
  const rules = parseTrustRules([{ half_life_months: { status: 6, other: 24 } }, { half_life_fields: { status: ["Status"] } }]);
  const recs = [
    { path: "old-quiet", title: "old-quiet", fm: { source: "x", verified: "2024-01-01", Status: "Open" }, data: false },
    { path: "old-busy", title: "old-busy", fm: { source: "x", verified: "2025-06-01", Status: "Open" }, data: false },
    { path: "fresh", title: "fresh", fm: { source: "x", verified: "2026-12-01", Status: "Open" }, data: false },
    { path: "model", title: "model", fm: { source: "model-generated", verified: "2020-01-01", Status: "Open" }, data: false },
  ];
  const r = trustReport(recs, rules, "2026-12-20", null, new Map([["old-busy", 5]]));
  assert.deepEqual(r.recheck.map((x) => x.path), ["old-busy", "old-quiet"]);
  assert.equal(r.recheckCount, 2);
  assert.deepEqual(r.recheck[0].stale, ["status"]);
});
