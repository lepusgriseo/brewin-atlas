import { strict as assert } from "node:assert";
import { test } from "node:test";

import { ageLine, ageUnknowns, evidenceAge, shortAge } from "../src/evidenceAge";
import { parseSources } from "../src/sources";
import { parseTrustRules } from "../src/trust";

const register = parseSources([
  {
    sources: [
      { id: "gem", name: "GEM tracker", match: "^Global Energy Monitor", as_of: "record", refresh_months: 12 },
      { id: "sitefinder", name: "Sitefinder", match: "^Ofcom Sitefinder", as_of: "record", refresh_months: 0 },
      { id: "osm", name: "OpenStreetMap", match: "^OpenStreetMap contributors \\(ODbL\\), fetched", as_of: "fetch", refresh_months: 6 },
      { id: "named", name: "Named", match: "(?s).+", as_of: "none" },
    ],
  },
]);
const rules = parseTrustRules([{ half_life_months: { status: 6, other: 24 } }, { half_life_fields: { status: ["Status"] } }]);
const TODAY = "2026-12-20";
const gem = { fm: { source: "Global Energy Monitor, Coal, September 2026 release", verified: "2026-11-03" } };

test("one fresh record: its as-of, nothing stale, nothing to say under Unknowns", () => {
  const a = evidenceAge([gem], TODAY, rules, register);
  assert.equal(a.count, 1);
  assert.equal(a.oldest, "2026-09");
  assert.equal(a.newest, "2026-09");
  assert.equal(a.oldestMonths, 3);
  assert.equal(a.asOf, 1);
  assert.equal(shortAge(a), "(as of Sep 2026)");
  assert.equal(ageLine(a), "Rests on data as of Sep 2026.");
  assert.deepEqual(ageUnknowns(a), []);
});

test("a mix gives the oldest and newest, counts each kind of dating, and says what is left unknown", () => {
  const a = evidenceAge(
    [
      gem,
      { fm: { source: "Ofcom Sitefinder (May 2012), via X", verified: "2026-12-15" } },
      { fm: { source: "The Guardian", verified: "2026-10-01" } },
      { fm: { source: "A paper" } },
      { fm: { source: "model-generated 2026-10-11", verified: "2026-10-11" } },
    ],
    TODAY, rules, register
  );
  assert.equal(a.count, 5);
  assert.equal(a.oldest, "2012-05");
  assert.equal(a.newest, "2026-10-11");
  assert.equal(a.asOf, 2);
  assert.equal(a.fetchedOnly, 2);
  assert.equal(a.undated, 1);
  assert.equal(a.unverified, 1);
  assert.equal(a.stale, 1);
  assert.equal(shortAge(a), "(as of May 2012 to 11 Oct 2026, some by fetch date, some undated)");
  assert.match(ageLine(a), /^Rests on data as of May 2012 to 11 Oct 2026; 2 dated only by when they were fetched; 1 undated; 1 past how long their facts stay fresh; 1 unverified\.$/);
  const u = ageUnknowns(a);
  assert.match(u[0], /oldest evidence is from May 2012 \(14 years old\)/);
  assert.ok(u.some((l) => /1 of 5 records are past how long/.test(l)));
  assert.ok(u.some((l) => /3 of 5 records have no date the source gives/.test(l)));
});

test("sources are counted by name, most records first, and a source due a refresh is counted", () => {
  const old = { fm: { source: "Global Energy Monitor, Coal, November 2025 release", verified: "2026-11-03" } };
  const a = evidenceAge([gem, old, old, { fm: {} }], TODAY, rules, register);
  assert.deepEqual(a.sources.map((s) => [s.name, s.count, s.due]), [["GEM tracker", 3, true], ["no source", 1, false]]);
  assert.equal(a.refreshDue, 2);
  assert.match(ageUnknowns(a).join(" "), /2 of 4 records come from a source that is due a refresh/);
});

test("nothing to date, and no records at all", () => {
  assert.equal(ageLine(evidenceAge([], TODAY)), "No records to date.");
  const a = evidenceAge([{ fm: {} }, { fm: undefined }], TODAY);
  assert.equal(a.oldest, null);
  assert.equal(shortAge(a), "(undated)");
  assert.equal(ageLine(a), "None of the 2 records it rests on has a date.");
});

test("a checked record counts by its as-of date, and day precision beats month precision when both are the oldest", () => {
  const a = evidenceAge([{ fm: { source: "OpenStreetMap contributors (ODbL), fetched 2026-10-23" } }, { fm: { source: "Global Energy Monitor, X, October 2026 release" } }], TODAY, rules, register);
  assert.equal(a.oldest, "2026-10");
  assert.equal(a.newest, "2026-10-23");
});

import { sourcesLine } from "../src/evidenceAge";

test("sources are listed with their date, and a frozen snapshot or a source due a refresh is called out", () => {
  const old = { fm: { source: "Global Energy Monitor, Coal, November 2025 release", verified: "2026-11-03" } };
  const sf = { fm: { source: "Ofcom Sitefinder (May 2012), via X", verified: "2026-12-15" } };
  const a = evidenceAge([gem, old, old, sf], TODAY, rules, register);
  assert.equal(
    sourcesLine(a),
    "From: GEM tracker (3 records, as of Sep 2026, due a refresh); Sitefinder (1 record, as of May 2012, a snapshot that is never refreshed)."
  );
  assert.equal(sourcesLine(evidenceAge([], TODAY)), "");
  assert.match(sourcesLine(evidenceAge([gem, sf, { fm: {} }, { fm: { source: "x" } }], TODAY, rules, register), 2), /; and 2 more\.$/);
});
