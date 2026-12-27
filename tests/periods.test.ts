import assert from "node:assert/strict";
import test from "node:test";

import { periodLine, periodOf, readPeriods } from "../src/periods";
import { buildTimeIndex, pinsAt, TIME_FIELD_DEFAULTS } from "../src/timeline";
import { Pin } from "../src/types";

const periods = readPeriods({ periods: [{ period: "neolithic", country: "[[France]]", start: -5850 }, { period: "pictish", country: "[[Scotland]]", start: 300 }, { period: "nuragic" }] });

test("a period is matched with its country, and nothing else", () => {
  assert.equal(periods.size, 2);
  assert.equal(periodOf({ Period: "Neolithic", Country: ["[[France]]"] }, periods)?.start, -5850);
  assert.equal(periodOf({ Period: "neolithic", Country: "[[Spain]]" }, periods), null);
  assert.equal(periodOf({ Period: "prehistoric,neolithic", Country: "[[France]]" }, periods), null);
  assert.equal(periodLine(periods.get("neolithic|France")!), "Neolithic period began about 5850 BC");
  assert.equal(periodLine(periods.get("pictish|Scotland")!), "Pictish period began about AD 300");
});

test("a period dates a site only where its note gives no date of its own", () => {
  const pin = (path: string, fm: Record<string, unknown>): Pin => ({ path, title: path, category: "megalithic", coord: { lat: 0, lon: 0 }, tags: [], links: [], frontmatter: { Period: "neolithic", Country: "[[France]]", ...fm } }) as unknown as Pin;
  const index = buildTimeIndex([pin("a", {}), pin("b", { Built: "1900" })], TIME_FIELD_DEFAULTS, 2026, (fm) => periodOf(fm, periods)?.start ?? null);
  assert.equal(index.dated, 2);
  assert.deepEqual(pinsAt(index, { year: -3000, mode: "standing", undated: false }).map((p) => p.title), ["a"]);
});
