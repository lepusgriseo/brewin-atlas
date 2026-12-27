import { strict as assert } from "node:assert";
import { test } from "node:test";

import { parseEvent, parsePlaybook, Playbook } from "../src/playbooks";
import { acquisition, closure, evidenceOf, Holding, isLive, judgeCondition, parseDetours, Party, supply, toMarkdown } from "../src/scenario";

const book = (title: string, fm: Record<string, unknown>): Playbook => {
  const p = parsePlaybook(title, fm);
  assert.ok(typeof p !== "string", String(p));
  return p as Playbook;
};

const overlapBook = book("Overlap leads to a sale", {
  when: { kind: "acquired", if: ["overlap"] },
  expect: [{ id: "sells-something", kind: "divested", by: "acquirer", within: 24 }],
  research: [],
  source: "invented",
});
const crossBook = book("Foreign buyer keeps the brand", {
  when: { kind: "acquired", if: ["cross-border"] },
  expect: [{ id: "keeps", kind: "renamed", of: "target", within: 12 }],
  source: "invented",
});

const site = (id: string, kind: string, country: string, size?: number): Holding => ({ id, title: id, kind, country, size, unit: "MW" });
const north: Party = { id: "Northwind", title: "Northwind", country: "United Kingdom", holdings: [site("N1", "Wind farm", "United Kingdom", 100), site("N2", "Wind farm", "United Kingdom", 50)] };
const south: Party = {
  id: "Southgate", title: "Southgate", country: "Spain",
  holdings: [site("S1", "Wind farm", "United Kingdom", 50), site("S2", "Solar farm", "Spain", 30)],
};
const ground = { totals: { "Wind farm|United Kingdom": 1000 } };
const parties: Record<string, Party> = { Northwind: north, Southgate: south };
const today = "2026-12-19";

test("an overlap is found, with the buyer's share before and after", () => {
  const s = acquisition({ acquirer: north, target: south, ground, events: [], playbooks: [overlapBook], today, partyOf: (n) => parties[n] ?? null });
  const overlap = s.consequences.find((l) => l.text.startsWith("Both hold Wind farm sites in United Kingdom"));
  assert.ok(overlap, s.consequences.map((l) => l.text).join("\n"));
  assert.match(overlap.text, /200 MW together/);
  assert.match(overlap.text, /from 15% to 20%/);
  assert.deepEqual(overlap.refs.sort(), ["N1", "N2", "S1"]);
  assert.ok(s.consequences.some((l) => /add 1 country/.test(l.text) && /Spain/.test(l.text)));
  assert.ok(s.consequences.some((l) => /Solar farm/.test(l.text)));
});

test("nothing recorded is a gap, not an answer", () => {
  const empty: Party = { id: "Ghost", title: "Ghost", holdings: [] };
  const s = acquisition({ acquirer: north, target: empty, ground, events: [], playbooks: [overlapBook], today, partyOf: () => null });
  assert.ok(s.unknowns.some((u) => /records no sites held by Ghost/.test(u)));
  assert.equal(judgeCondition({ name: "overlap" }, north, empty, ground), null);
  assert.equal(s.expectations[0].fires, null);
  assert.ok(s.unknowns.some((u) => /Can't tell whether "Overlap leads to a sale"/.test(u)));
});

test("a playbook fires only when its conditions hold, and carries its counts", () => {
  const events = [
    parseEvent("e1", { kind: "acquired", date: "2015", acquirer: "[[Northwind]]", target: "[[Eastfield]]", Entities: [] })!,
    parseEvent("e2", { kind: "divested", date: "2016", seller: "[[Northwind]]", target: "[[Eastfield]]", Entities: [] })!,
  ];
  const eastfield: Party = { id: "Eastfield", title: "Eastfield", holdings: [site("E1", "Wind farm", "United Kingdom", 10)] };
  const s = acquisition({
    acquirer: north, target: south, ground, events, playbooks: [overlapBook, crossBook], today,
    partyOf: (n) => (n === "Eastfield" ? eastfield : parties[n] ?? null),
  });
  const o = s.expectations.find((e) => e.playbook === "Overlap leads to a sale")!;
  assert.equal(o.fires, true);
  assert.match(o.outcomes[0].vault, /too few cases \(1\)/);
  assert.equal(s.expectations.find((e) => e.playbook === "Foreign buyer keeps the brand")!.fires, true);
  // England buys England: cross-border is false, so that playbook does not apply.
  const same = acquisition({ acquirer: north, target: { ...south, country: "United Kingdom" }, ground, events, playbooks: [crossBook], today, partyOf: () => null });
  assert.equal(same.expectations[0].fires, false);
});

test("share-over needs sizes, and says nothing when any is missing", () => {
  const c = { name: "share-over", value: 15 };
  assert.equal(judgeCondition(c, north, south, ground), true);
  assert.equal(judgeCondition({ name: "share-over", value: 25 }, north, south, ground), false);
  const blank: Party = { ...south, holdings: [site("S1", "Wind farm", "United Kingdom")] };
  assert.equal(judgeCondition(c, north, blank, ground), null);
});

test("two sites joined, directly or through one place between them", () => {
  const s = acquisition({
    acquirer: north, target: south, ground, events: [], playbooks: [], today, partyOf: () => null,
    links: [{ a: { id: "N1", title: "N1" }, b: { id: "Link X", title: "Link X" }, type: "connects" }, { a: { id: "Link X", title: "Link X" }, b: { id: "S2", title: "S2" }, type: "connects" }],
  });
  assert.ok(s.consequences.some((l) => /already join the two/.test(l.text) && /Link X/.test(l.text)));
});

test("a site named twice counts once, and sizes in different units are not added", () => {
  const twice: Party = { ...north, holdings: [...north.holdings, ...north.holdings, { id: "N3", title: "N3", kind: "Coal mine", country: "United Kingdom", size: 5, unit: "Mt" }] };
  const s = acquisition({ acquirer: twice, target: south, ground, events: [], playbooks: [], today, partyOf: () => null });
  assert.match(s.facts[0].text, /holds 3 recorded sites \(150 MW, 5 Mt where stated\)/);
  assert.match(s.facts[0].text, /2 Wind farm sites in United Kingdom/);
});

test("only working sites count, and the rest are reported as left out", () => {
  assert.deepEqual(["Operational", "Operating", undefined, "Application Refused", "Under Construction", "Retired", "Awaiting Construction"].map((s) => isLive(s)), [true, true, true, false, false, false, false]);
  const planned: Party = { ...south, holdings: [...south.holdings, { ...site("S3", "Wind farm", "United Kingdom", 900), status: "Application Refused" }] };
  const s = acquisition({ acquirer: north, target: planned, ground, events: [], playbooks: [], today, partyOf: () => null });
  assert.match(s.consequences[0].text, /200 MW together/);
  assert.ok(s.unknowns.some((u) => /1 further site of Southgate are recorded as planned, refused, retired or closed/.test(u)));
  const none: Party = { ...south, holdings: [{ ...site("S4", "Wind farm", "United Kingdom", 9), status: "Retired" }] };
  assert.equal(judgeCondition({ name: "overlap" }, north, none, ground), null);
});

test("a closure lists who depends on it, and the longer way round", () => {
  const detours = parseDetours({
    features: [
      { properties: { name: "Asia–Europe, if Suez Canal is closed", route: "R1", closed: "C1", "closed name": "Suez Canal", "base km": 20000, "detour km": 26000, "extra km": 6000, passes: ["Cape of Good Hope"], method: "m", found: true }, geometry: { type: "MultiLineString", coordinates: [[[1, 2], [3, 4]]] } },
      { properties: { name: "Asia–Gulf, if Suez Canal is closed", route: "R2", closed: "C1", "closed name": "Suez Canal", "base km": 10000, "detour km": null, "extra km": null, passes: [], method: "m", found: false } },
      { properties: { nonsense: true } },
    ],
  });
  assert.equal(detours.length, 2);
  assert.equal(detours[0].routeName, "Asia–Europe");
  assert.deepEqual(detours[0].parts, [[[1, 2], [3, 4]]]);
  assert.deepEqual(detours[1].parts, []);
  const s = closure({
    subject: { id: "C1", title: "Suez Canal", kind: "Shipping chokepoint" },
    affected: [
      { id: "A1", title: "Cable 1", kind: "Submarine cable", country: "Egypt", relation: "pass within 60 km of" },
      { id: "A2", title: "Cable 2", kind: "Submarine cable", country: "Egypt", relation: "pass within 60 km of" },
    ],
    exposed: [{ country: "Egypt", through: 2, of: 4 }],
    detours, events: [], playbooks: [], today,
  });
  assert.ok(s.consequences.some((l) => /2 records pass within 60 km of Suez Canal: 2 Submarine cable/.test(l.text)));
  assert.ok(s.consequences.some((l) => /6,000 km longer \(20,000 to 26,000 km, 30%\)/.test(l.text) && l.trust === "unverified"));
  assert.ok(s.consequences.some((l) => /no way through/.test(l.text)));
  assert.ok(s.unknowns.some((u) => /Detours are shortest paths on a modelled sea network/.test(u)));
  assert.ok(s.consequences.some((l) => /50%/.test(l.text) && /Egypt/.test(l.text)));
});

test("a closure nothing depends on says so", () => {
  const s = closure({ subject: { id: "X", title: "Lonely Strait", kind: "Shipping chokepoint" }, affected: [], events: [], playbooks: [], today });
  assert.ok(s.unknowns.some((u) => /can't be traced/.test(u)));
  assert.ok(s.unknowns.some((u) => /No trade route in the vault passes Lonely Strait/.test(u)));
});

test("a supply change gives the share, the takers and what could replace it", () => {
  const s = supply({
    subject: { id: "M1", title: "Deep Mine", kind: "Copper mine", country: "Chile", size: 20, unit: "Mt" },
    totalHere: 100, totalWorld: 400,
    dependents: [{ id: "D1", title: "Smelter", kind: "Smelter", country: "China", relation: "depends-on" }],
    alternatives: [{ id: "M1", title: "Deep Mine" }, { id: "M2", title: "Other Mine", size: 10 }, { id: "M3", title: "Third Mine" }],
    eventKind: "outage", events: [], playbooks: [], today,
  });
  assert.ok(s.consequences.some((l) => /20% of the Copper mine capacity the vault records in Chile/.test(l.text)));
  assert.ok(s.consequences.some((l) => /5% of the vault's recorded Copper mine capacity worldwide/.test(l.text)));
  assert.ok(s.consequences.some((l) => /2 other sources/.test(l.text) && /1 have none/.test(l.text)));
  assert.ok(s.consequences.some((l) => /combined recorded size is 50% of Deep Mine's own/.test(l.text)));
  assert.ok(s.unknowns.some((u) => /No playbook covers "outage"/.test(u)));
});

test("the note body has the four parts, and the evidence is the notes cited", () => {
  const s = acquisition({ acquirer: north, target: south, ground, events: [], playbooks: [overlapBook], today, partyOf: () => null });
  const md = toMarkdown(s, (p) => `[[${p}]]`);
  for (const h of ["# Northwind buys Southgate", "## Facts", "## Consequences", "## Expectations", "## Unknowns"]) assert.ok(md.includes(h), h);
  assert.ok(!/verified\b/.test(md.replace(/unverified/g, "")), "nothing is called verified");
  assert.ok(evidenceOf(s).includes("N1"));
  assert.ok(s.facts.every((l) => l.refs.length <= 12));
});
