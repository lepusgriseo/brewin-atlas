import { strict as assert } from "node:assert";
import { test } from "node:test";

import type { AtlasEvent, Playbook } from "../src/playbooks";
import { describeRow, judge, Prediction, predictionsOf, predictionsYaml, readPredictions, scorecard, stampOf, stampYaml, onOldData } from "../src/predictions";
import type { Scenario } from "../src/scenario";

const scenario = (fires: boolean | null): Scenario => ({
  type: "acquisition", title: "A buys B", facts: [], consequences: [], unknowns: [], show: [], detours: [],
  case: { kind: "acquired", acquirer: "A", target: "B", entities: ["A", "B"] },
  expectations: [
    { playbook: "Buyer sells it again", kind: "acquired", fires, outcomes: [{ outcome: "resold", vault: "", ownDeals: null, research: [], within: 12 }] },
    { playbook: "Never applies", kind: "acquired", fires: false, outcomes: [{ outcome: "x", vault: "", ownDeals: null, research: [], within: 6 }] },
  ],
});

const book: Playbook = { title: "Buyer sells it again", kind: "acquired", conditions: [], research: [], source: "", expect: [{ id: "resold", kind: "divested", by: "acquirer", of: "target", within: 12 }] };

test("only a pattern that applies makes a prediction, due when its window ends", () => {
  const ps = predictionsOf(scenario(true), "2026-12-20");
  assert.equal(ps.length, 1);
  assert.deepEqual([ps[0].playbook, ps[0].outcome, ps[0].made, ps[0].due, ps[0].acquirer, ps[0].target], ["Buyer sells it again", "resold", "2026-12-20", "2027-12-20", "A", "B"]);
  assert.equal(predictionsOf(scenario(null), "2026-12-20").length, 0);
  assert.equal(predictionsOf({ ...scenario(true), case: undefined }, "2026-12-20").length, 0);
});

test("predictions survive a round trip through a note's frontmatter", () => {
  const ps = predictionsOf(scenario(true), "2026-12-20");
  const yaml = predictionsYaml(ps).join("\n");
  assert.ok(yaml.startsWith("predictions:\n  - id: ") && yaml.includes('entities: ["A", "B"]'));
  const fm = { predictions: [{ ...ps[0], made: new Date("2026-12-20T00:00:00Z"), mark: "came-true" }, { id: "bad" }, "junk"] };
  const back = readPredictions(fm);
  assert.equal(back.length, 1);
  assert.deepEqual([back[0].made, back[0].mark, back[0].entities], ["2026-12-20", "came-true", ["A", "B"]]);
  assert.deepEqual(readPredictions(null), []);
});

const sale: AtlasEvent = { id: "A sells B", kind: "divested", date: "2027-05", seller: "A", target: "B", entities: ["A", "B"] };
const p0 = (): Prediction => predictionsOf(scenario(true), "2026-12-20")[0];

test("a later matching event inside the window is seen; the clock, then a mark, do the rest", () => {
  assert.equal(judge(p0(), book, [sale], "2026-12-21").state, "seen");
  assert.equal(judge(p0(), book, [sale], "2026-12-21").event?.id, "A sells B");
  assert.equal(judge(p0(), book, [], "2027-06-01").state, "open");
  assert.equal(judge(p0(), book, [], "2028-01-01").state, "to-mark");
  // Outside the window, before it was made, or about someone else: not matched.
  assert.equal(judge(p0(), book, [{ ...sale, date: "2029-01" }], "2030-01-01").state, "to-mark");
  assert.equal(judge(p0(), book, [{ ...sale, date: "2026-06" }], "2030-01-01").state, "to-mark");
  assert.equal(judge(p0(), book, [{ ...sale, seller: "Z", entities: ["Z", "B"] }], "2030-01-01").state, "to-mark");
  assert.equal(judge({ ...p0(), mark: "did-not" }, book, [sale], "2028-01-01").state, "did-not");
  assert.equal(judge(p0(), undefined, [sale], "2026-12-21").state, "open");
});

test("the scorecard counts what came true and flags a pattern that keeps missing", () => {
  const mk = (n: number, mark: "came-true" | "did-not"): { p: Prediction; v: ReturnType<typeof judge> }[] =>
    Array.from({ length: n }, (_, i) => ({ p: { ...p0(), id: `${mark}${i}`, mark }, v: { state: mark } }));
  const rows = scorecard([...mk(1, "came-true"), ...mk(5, "did-not"), { p: p0(), v: { state: "to-mark" } }, { p: p0(), v: { state: "open" } }]);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].made, rows[0].cameTrue, rows[0].didNot, rows[0].toMark, rows[0].open, rows[0].missing], [8, 1, 5, 1, 1, true]);
  assert.equal(describeRow(rows[0]), "1 of 6 calls came true (17%), which keeps missing; 1 to mark, 1 still open");
  const few = scorecard(mk(2, "came-true"));
  assert.equal(describeRow(few[0]), "too few decided (2)");
  assert.equal(few[0].missing, false);
});

test("a call records how old its evidence was, round-trips, and old notes without it still read", () => {
  const stamp = stampOf({ oldest: "2026-06", undated: 1, stale: 3 });
  assert.deepEqual(stamp, { asOf: "2026-06", undated: 1, stale: 3 });
  assert.equal(stampOf(null), undefined);
  assert.deepEqual(stampYaml(stamp), ['evidence-as-of: "2026-06"', "evidence-undated: 1", "evidence-stale: 3"]);
  assert.deepEqual(stampYaml(undefined), []);
  const ps = predictionsOf(scenario(true), "2026-12-20", stamp);
  assert.ok(ps.length);
  assert.deepEqual(ps[0].evidence, stamp);
  const yaml = predictionsYaml(ps).join("\n");
  assert.match(yaml, /evidence-stale: 3/);
  // Read it back from the frontmatter shape those lines parse to.
  const back = readPredictions({ predictions: ps.map((p) => ({ ...p, "evidence-as-of": p.evidence?.asOf, "evidence-undated": p.evidence?.undated, "evidence-stale": p.evidence?.stale, evidence: undefined })) });
  assert.deepEqual(back[0].evidence, stamp);
  assert.equal(readPredictions({ predictions: [{ ...ps[0], evidence: undefined }] })[0].evidence, undefined);
  assert.equal(predictionsOf(scenario(true), "2026-12-20")[0].evidence, undefined);
});

test("the scorecard counts calls made on out-of-date or undated evidence and says so", () => {
  const base = predictionsOf(scenario(true), "2026-12-20")[0];
  const fresh: Prediction = { ...base, evidence: { asOf: "2026-12", undated: 0, stale: 0 } };
  const old: Prediction = { ...base, id: "b", evidence: { asOf: "2024-12", undated: 0, stale: 2 } };
  const unknown: Prediction = { ...base, id: "c" };
  assert.equal(onOldData(fresh), false);
  assert.equal(onOldData(old), true);
  assert.equal(onOldData(unknown), false);
  const rows = scorecard([fresh, old, unknown].map((p) => ({ p, v: { state: "open" as const } })));
  assert.equal(rows[0].onOldData, 1);
  assert.match(describeRow(rows[0]) ?? "", /1 made on out-of-date or undated evidence/);
});
