import { strict as assert } from "node:assert";
import { test } from "node:test";

import { Line, Scenario } from "../src/scenario";
import { withAges } from "../src/scenarioAge";
import { parseSources } from "../src/sources";
import { parseTrustRules } from "../src/trust";

const register = parseSources([{ sources: [
  { id: "gem", name: "GEM tracker", match: "^Global Energy Monitor", as_of: "record", refresh_months: 12 },
  { id: "sf", name: "Sitefinder", match: "^Ofcom Sitefinder", as_of: "record", refresh_months: 0 },
] }]);
const notes: Record<string, Record<string, unknown>> = {
  a: { source: "Global Energy Monitor, Coal, September 2026 release", verified: "2026-11-03" },
  b: { source: "Ofcom Sitefinder (May 2012), via X", verified: "2026-12-15" },
  c: { source: "x" },
  ev: { tags: ["Event"], kind: "acquired", source: "https://en.wikipedia.org/w/index.php?oldid=1" },
};
const ctx = { fmOf: (p: string) => notes[p], today: "2026-12-20", rules: parseTrustRules([]), register };
const line = (text: string, refs: string[], full?: string[]): Line => ({ text, refs, ...(full ? { full } : {}) });
const base = (): Scenario => ({
  type: "closure", title: "t", expectations: [], unknowns: ["kept"], show: [], detours: [],
  facts: [line("one", ["a"]), line("many", ["a"], ["a", "b"]), line("none", ["missing"]), line("history", ["ev"])],
  consequences: [line("two", ["b", "c"])],
});

test("each fact and consequence gets the age of what it rests on", () => {
  const s = withAges(base(), ctx);
  assert.equal(s.facts[0].age, "(as of Sep 2026)");
  assert.equal(s.consequences[0].age, "(as of May 2012, some undated)");
});

test("a line cut short counts every note it rests on, not just the ones listed", () => {
  assert.equal(withAges(base(), ctx).facts[1].age, "(as of May 2012 to Sep 2026)");
});

test("a line with no resolvable note, or only history, gets no tag", () => {
  const s = withAges(base(), ctx);
  assert.equal(s.facts[2].age, undefined);
  assert.equal(s.facts[3].age, undefined);
});

test("the whole answer gets one line and its Unknowns grow, keeping what was there", () => {
  const s = withAges(base(), ctx);
  assert.equal(s.age?.count, 3);
  assert.match(s.ageLine ?? "", /^Rests on data as of May 2012 to Sep 2026; 1 undated/);
  assert.equal(s.unknowns[0], "kept");
  assert.match(s.unknowns.join("\n"), /oldest evidence is from May 2012 \(14 years old\)/);
  assert.match(s.unknowns.join("\n"), /1 of 3 records have no date/);
});

test("nothing datable leaves the scenario as it was", () => {
  const empty: Scenario = { ...base(), facts: [line("x", ["missing"])], consequences: [] };
  const s = withAges(empty, ctx);
  assert.equal(s.age, undefined);
  assert.equal(s.ageLine, undefined);
  assert.deepEqual(s.unknowns, ["kept", "None of the records this rests on could be found to date, so how old it is isn't known."]);
});

test("sources are named on the answer, and an answer whose records can't be found says so", () => {
  const s = withAges(base(), ctx);
  assert.match(s.ageSources ?? "", /^From: GEM tracker \(1 record, as of Sep 2026\); other source/);
  const lost: Scenario = { ...base(), facts: [line("x", ["missing"])], consequences: [] };
  assert.match(withAges(lost, ctx).unknowns.join("\n"), /could be found to date/);
  assert.deepEqual(withAges({ ...base(), facts: [line("none", [])], consequences: [] }, ctx).unknowns, ["kept"]);
});

test("things that are not notes are counted, so the dates above are not taken for all of it", () => {
  const s = withAges({ ...base(), facts: [line("x", ["a", "m1", "m2"])], consequences: [] }, ctx);
  assert.match(s.unknowns.join("\n"), /2 of the 3 things this rests on are not notes the vault can date/);
  assert.doesNotMatch(withAges({ ...base(), facts: [line("x", ["a"])], consequences: [] }, ctx).unknowns.join("\n"), /not notes/);
});

import { noteText } from "../src/scenarioSpec";

test("a saved scenario records how old its evidence was; one with no age is as before", () => {
  const s = withAges(base(), ctx);
  const spec = { type: "group-loss", where: "UK", network: "cables", far: "North America" } as never;
  assert.match(noteText(spec, s, "2026-12-20", (p) => p), /\nevidence-as-of: "20\d\d-\d\d(-\d\d)?"\nevidence-undated: \d+\nevidence-stale: \d+\n/);
  assert.doesNotMatch(noteText(spec, { ...base(), age: undefined }, "2026-12-20", (p) => p), /evidence-/);
});
