import assert from "node:assert/strict";
import test from "node:test";

import { daysBetween, dayNumber, isoDate, relativeDays } from "../src/dates";

test("reads the string form frontmatter usually gives us", () => {
  assert.equal(isoDate("2026-08-08"), "2026-08-08");
  assert.equal(isoDate("  2026-08-08  "), "2026-08-08");
});

test("reads the Date object Obsidian gives us for an unquoted date", () => {
  // An unquoted 2026-08-08 in YAML is parsed as a Date, a quoted one as a string. Both arrive.
  assert.equal(isoDate(new Date(Date.UTC(2026, 7, 8))), "2026-08-08");
});

test("keeps only the date half of a timestamp", () => {
  assert.equal(isoDate("2026-08-08T14:32:00Z"), "2026-08-08");
});

test("refuses things that are not dates rather than inventing one", () => {
  assert.equal(isoDate(""), null);
  assert.equal(isoDate(null), null);
  assert.equal(isoDate(undefined), null);
  assert.equal(isoDate("soon"), null);
  assert.equal(isoDate(new Date("nonsense")), null);
});

test("refuses a date that does not exist", () => {
  // The guard that stops 31 February silently becoming 3 March.
  assert.equal(isoDate("2026-02-31"), null);
  assert.equal(isoDate("2026-13-01"), null);
});

test("day arithmetic crosses months and years without drama", () => {
  assert.equal(daysBetween("2026-08-01", "2026-08-08"), 7);
  assert.equal(daysBetween("2026-07-31", "2026-08-01"), 1);
  assert.equal(daysBetween("2025-12-31", "2026-01-01"), 1);
  assert.equal(daysBetween("2026-08-08", "2026-08-01"), -7);
});

test("a leap day is a real day", () => {
  assert.equal(isoDate("2024-02-29"), "2024-02-29");
  assert.equal(daysBetween("2024-02-28", "2024-03-01"), 2);
  assert.equal(isoDate("2025-02-29"), null);
});

test("day numbers are timezone-independent", () => {
  // The reason this module works in whole days on strings: an article published today should
  // not read as yesterday for anyone west of Greenwich.
  assert.equal(dayNumber("2026-08-08") - dayNumber("2026-08-07"), 1);
});

test("relative days reads like English", () => {
  assert.equal(relativeDays("2026-08-08", "2026-08-08"), "today");
  assert.equal(relativeDays("2026-08-07", "2026-08-08"), "yesterday");
  assert.equal(relativeDays("2026-08-01", "2026-08-08"), "7 days ago");
  assert.equal(relativeDays("2026-08-09", "2026-08-08"), "tomorrow");
});
