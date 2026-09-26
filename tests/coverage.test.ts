import { test } from "node:test";
import assert from "node:assert/strict";

import { fieldFill, missingTargets, staleNotes, thinNotes } from "../src/coverage";
import { FrontmatterLinkInput, NoteInput } from "../src/connections/types";

function note(
  path: string,
  extra: { fm?: [string, string | null][]; dangling?: string[] } = {}
): NoteInput {
  const fm: FrontmatterLinkInput[] = (extra.fm ?? []).map(([key, target]) => ({
    key,
    target,
    raw: (target ?? "").replace(/^.*\//, "").replace(/\.md$/, "") || "unwritten",
  }));
  return {
    path,
    title: path.replace(/^.*\//, "").replace(/\.md$/, ""),
    aliases: [],
    tags: [],
    frontmatterLinks: fm,
    links: (extra.fm ?? []).map(([, t]) => t).filter((t): t is string => t !== null),
    danglingLinks: extra.dangling ?? [],
  };
}

const KAMOTO = "05_Resources/Atlas/Mine/Kamoto.md";
const MUTANDA = "05_Resources/Atlas/Mine/Mutanda.md";
const ITALY = "05_Resources/Geography/Countries/Europe/Italy.md";
const GLENCORE = "05_Resources/Business and Finance/Companies/Glencore.md";

const raw = (key: string, text: string): FrontmatterLinkInput => ({ key, target: null, raw: text });

const MINES: NoteInput[] = [
  { ...note(KAMOTO, { fm: [["Owner", GLENCORE]] }), frontmatterLinks: [
    { key: "Owner", target: GLENCORE, raw: "Glencore" },
    raw("Operators", "Kamoto Copper Company"),
  ] },
  { ...note(MUTANDA), frontmatterLinks: [raw("Operators", "Kamoto Copper Company"), raw("Owner", "Glencore plc")],
    danglingLinks: ["Kamoto Copper Company"] },
  note(GLENCORE),
];

test("missing targets: the most-cited unwritten note comes first, with who cites it and from where", () => {
  const missing = missingTargets(MINES);
  assert.deepEqual(
    missing.map((m) => [m.label, m.citers.length, m.fields]),
    [
      ["Kamoto Copper Company", 2, ["Operators", "link"]],
      ["Glencore plc", 1, ["Owner"]],
    ]
  );
  assert.deepEqual(
    missing[0].citers.map((c) => c.title),
    ["Kamoto", "Mutanda"]
  );
});

test("missing targets: a note naming the same gap twice still counts once", () => {
  const twice = {
    ...note("05_Resources/Atlas/Mine/Tenke.md"),
    frontmatterLinks: [raw("Owner", "CMOC")],
    danglingLinks: ["CMOC"],
  };
  const [cmoc] = missingTargets([twice]);
  assert.equal(cmoc.citers.length, 1);
  assert.deepEqual(cmoc.fields, ["Owner", "link"]);
});

test("missing targets: spellings fold together, and the commonest one is shown", () => {
  const notes = [
    { ...note("05_Resources/A.md"), frontmatterLinks: [raw("Owner", "Chevron")] },
    { ...note("05_Resources/B.md"), frontmatterLinks: [raw("Owner", "chevron.md")] },
    { ...note("05_Resources/C.md"), frontmatterLinks: [raw("Owner", "Chevron")] },
  ];
  const [only] = missingTargets(notes);
  assert.equal(only.label, "Chevron");
  assert.equal(only.citers.length, 3);
});

test("missing targets: scope and a minimum citation count both narrow the list", () => {
  assert.deepEqual(missingTargets(MINES, { folders: ["05_Resources/Atlas/Mine"], minCiters: 2 }).map((m) => m.label), [
    "Kamoto Copper Company",
  ]);
  assert.deepEqual(missingTargets(MINES, { folders: ["05_Resources/Geography"] }), []);
});

test("field fill: an unfilled field and an unresolved one are counted apart", () => {
  const [owner, currency] = fieldFill(MINES, ["Owner", "Currency"], { folders: ["05_Resources/Atlas/Mine"] });
  assert.deepEqual(owner, { field: "Owner", filled: 2, total: 2, resolved: 1 });
  assert.deepEqual(currency, { field: "Currency", filled: 0, total: 2, resolved: 0 });
});

const RECORDS = [
  { path: KAMOTO, title: "Kamoto", size: 180, mtime: 1_600_000_000_000 },
  { path: MUTANDA, title: "Mutanda", size: 90, mtime: 1_700_000_000_000 },
  { path: ITALY, title: "Italy", size: 8000, mtime: 1_700_000_000_000 },
];

test("thin notes: the smallest stubs first, and only inside the scope asked for", () => {
  assert.deepEqual(
    thinNotes(RECORDS, { minBytes: 400 }).map((r) => r.title),
    ["Mutanda", "Kamoto"]
  );
  assert.deepEqual(
    thinNotes(RECORDS, { minBytes: 400, folders: ["05_Resources/Geography"] }),
    []
  );
});

test("stale notes: measured against a clock the caller passes in", () => {
  const now = 1_700_000_000_000 + 400 * 24 * 60 * 60 * 1000;
  assert.deepEqual(
    staleNotes(RECORDS, { staleDays: 365, now }).map((r) => [r.title, r.days]),
    [
      ["Kamoto", 1557],
      // Same age, so the tie falls to the path — a listing that never reshuffles itself.
      ["Mutanda", 400],
      ["Italy", 400],
    ]
  );
  assert.deepEqual(staleNotes(RECORDS, { staleDays: 2000, now }), []);
});
