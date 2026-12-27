import { strict as assert } from "node:assert";
import { test } from "node:test";

import { asOfFor, bySource, entryFor, firstDate, niceDate, parseSources } from "../src/sources";
import { describe, parseTrustRules, trustOf } from "../src/trust";
import { trustReport } from "../src/trustReport";

const register = parseSources([
  {
    sources: [
      { id: "gem", name: "GEM tracker", match: "^Global Energy Monitor", publisher: "GEM", as_of: "record", refresh_months: 12, last_spot_check: "never" },
      { id: "sitefinder", name: "Sitefinder", match: "^Ofcom Sitefinder", as_of: "record", refresh_months: 0 },
      { id: "overpass", name: "OSM", match: "^OpenStreetMap contributors \\(ODbL\\), fetched", as_of: "fetch", refresh_months: 6 },
      { id: "page", name: "Page read", match: "(?i)\\bread \\d{1,2} [A-Z][a-z]+ 20\\d\\d|own site", as_of: "fetch", refresh_months: 12 },
      { id: "rev", name: "Revision", match: "^https?://[a-z.]*wikipedia\\.org/w/index\\.php", as_of: "revision" },
      { id: "rest", name: "Named", match: "(?s).+", as_of: "none" },
      { id: "bad", name: "Broken", match: "([", as_of: "none" },
    ],
  },
]);

test("the register reads its entries and drops one whose pattern will not compile", () => {
  assert.deepEqual(register.entries.map((e) => e.id), ["gem", "sitefinder", "overpass", "page", "rev", "rest"]);
  assert.equal(register.entries[0].lastSpotCheck, "never");
});

test("a date is read as precisely as it is written", () => {
  assert.equal(firstDate("Global Energy Monitor, Cement, July 2026 (V1) release"), "2026-07");
  assert.equal(firstDate("UK REPD, Q2 2026 (DESNZ)"), "2026-06");
  assert.equal(firstDate("via Geofabrik, 15 December 2026; from Wikidata"), "2026-12-15");
  assert.equal(firstDate("fetched 2026-10-23"), "2026-10-23");
  assert.equal(firstDate("Nature"), null);
  assert.equal(niceDate("2026-07"), "Jul 2026");
  assert.equal(niceDate("2026-11-03"), "3 Nov 2026");
});

test("the first entry that fits the start of a source wins, and only the first source counts", () => {
  assert.equal(entryFor(register, "Global Energy Monitor, Coal, 2026; OpenStreetMap")?.id, "gem");
  assert.equal(entryFor(register, "Arevon, About, read 22 October 2026")?.id, "page");
  assert.equal(entryFor(register, "The Guardian")?.id, "rest");
  assert.equal(entryFor(register, ""), null);
  assert.equal(entryFor(register, "https://en.wikipedia.org/w/index.php?oldid=1")?.id, "rev");
});

test("as-of comes from the record, from the fetch day, or nowhere", () => {
  assert.equal(asOfFor(register, "Ofcom Sitefinder (May 2012), via X; WTR, 15 December 2026", "2026-12-15").asOf, "2012-05");
  assert.equal(asOfFor(register, "OpenStreetMap contributors (ODbL), fetched", "2026-10-23").asOf, "2026-10-23");
  assert.equal(asOfFor(register, "https://en.wikipedia.org/w/index.php?oldid=1", "2026-10-23").asOf, null);
  assert.equal(asOfFor(register, "The Guardian", "2026-10-23").asOf, null);
});

test("fetching a 2012 snapshot again does not make it new", () => {
  const rules = parseTrustRules([{ half_life_months: { other: 24 } }]);
  const fm = { source: "Ofcom Sitefinder (May 2012), via Edinburgh DataShare", verified: "2026-12-15" };
  const without = trustOf(fm, rules, "2026-12-20");
  assert.equal(without.ageMonths, 0);
  const t = trustOf(fm, rules, "2026-12-20", register);
  assert.equal(t.asOf, "2012-05");
  assert.equal(t.fetched, "2026-12-15");
  assert.equal(t.ageMonths, 175);
  assert.deepEqual(t.stale, ["other"]);
  assert.match(describe(t), /Sourced, not checked, data as of May 2012 \(14 years old\), fetched 15 Dec 2026\. Stale: other/);
});

test("a check resets the age and is shown as its own date", () => {
  const rules = parseTrustRules([{ half_life_months: { other: 24 } }]);
  const fm = { source: "Global Energy Monitor, Coal, June 2025 release", verified: "2026-11-03", trust: "verified", reviewed: "2026-12-01" };
  const t = trustOf(fm, rules, "2026-12-20", register);
  assert.equal(t.state, "verified");
  assert.equal(t.ageMonths, 0);
  assert.equal(t.asOfMonths, 18);
  assert.match(describe(t), /Verified, data as of Jun 2025 \(18 months old\), fetched 3 Nov 2026, checked 1 Dec 2026/);
});

test("without a register the card reads as it did", () => {
  const rules = parseTrustRules([{ half_life_months: { other: 24 } }]);
  assert.match(describe(trustOf({ source: "x", verified: "2026-01-10" }, rules, "2026-08-01")), /Sourced, not checked, data of 2026-01-10 \(7 months old\)/);
});

test("a source due a refresh is said so", () => {
  const t = trustOf({ source: "Global Energy Monitor, Coal, November 2025 release", verified: "2026-11-03" }, parseTrustRules([]), "2026-12-20", register);
  assert.equal(t.refreshDue, true);
  assert.match(describe(t), /its source is due a refresh/);
  assert.equal(trustOf({ source: "Ofcom Sitefinder (May 2012)" }, parseTrustRules([]), "2026-12-20", register).refreshDue, false);
});

test("sources are ordered overdue first, then frozen, then by when they fall due", () => {
  const rows = bySource(
    [
      { source: "Global Energy Monitor, A, November 2025 release", fetched: "2026-11-03" },
      { source: "Global Energy Monitor, A, November 2025 release", fetched: "2026-11-03" },
      { source: "Ofcom Sitefinder (May 2012)", fetched: "2026-12-15" },
      { source: "OpenStreetMap contributors (ODbL), fetched", fetched: "2026-12-15" },
      { source: "The Guardian", fetched: null },
      { source: "", fetched: null },
    ],
    register,
    "2026-12-20"
  );
  assert.deepEqual(rows.map((r) => r.id), ["gem", "sitefinder", "overpass", "rest", "(none)"]);
  assert.equal(rows[0].count, 2);
  assert.equal(rows[0].dueMonths, -1);
  assert.equal(rows[1].ageMonths, 175);
  assert.equal(rows[3].undated, 1);
});

test("the Trust report carries the by-source rows only with a register", () => {
  const rules = parseTrustRules([]);
  const recs = [{ path: "a", title: "a", fm: { source: "Ofcom Sitefinder (May 2012)" }, data: true }];
  assert.equal(trustReport(recs, rules, "2026-12-20", null, new Map()).bySource.length, 0);
  assert.equal(trustReport(recs, rules, "2026-12-20", null, new Map(), 50, register).bySource[0].id, "sitefinder");
});
