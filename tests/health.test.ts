import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_CATEGORIES, FALLBACK_CATEGORY, deriveCategory } from "../src/categories";
import { findIssues, isBlocking } from "../src/health";
import { AtlasInput, LinkValue, NoteInput } from "../src/types";

function note(partial: Partial<NoteInput> & { title: string }): NoteInput {
  return {
    path: `51_Atlas/${partial.title}.md`,
    folder: "",
    rawLocation: "51.5,-0.08",
    tags: [],
    rawTags: undefined,
    fields: new Map(),
    links: [],
    // A note relates to *something* by default, same spirit as the valid-location default above
    // — tests about location, tags or category should not incidentally also trip the "unlinked"
    // check unless that is the thing under test, which overrides this explicitly.
    danglingLinks: ["Some Company"],
    ...partial,
  };
}

const OPTS = {
  locationField: "location",
  hierarchyField: "up",
  categoryOf: (n: NoteInput) => deriveCategory(n, DEFAULT_CATEGORIES),
  fallbackCategory: FALLBACK_CATEGORY,
};

/** The four real coordinate faults in the vault, verbatim. */
const REAL: AtlasInput = {
  notes: [
    note({ title: "CCNP", folder: "Port", tags: ["Port"], rawLocation: undefined }),
    note({ title: "Kirkuk Field", folder: "Oil Field", tags: ["OilField"], rawLocation: "" }),
    note({
      title: "Prudhoe Bay Oil Field",
      folder: "Oil Field",
      tags: ["OilField"],
      rawLocation: "70.1824,1484357",
    }),
    note({ title: "LA PLATA", folder: "Port", tags: ["Port"], rawLocation: "-34.851,-578845" }),
  ],
};

test("each kind of broken coordinate is reported as its own kind", () => {
  const kinds = findIssues(REAL, OPTS).map((i) => i.kind);
  assert.ok(kinds.includes("location-absent"));
  assert.ok(kinds.includes("location-empty"));
  assert.equal(kinds.filter((k) => k === "location-out-of-range").length, 2);
});

test("a lost decimal point comes with a suggested correction", () => {
  const issue = findIssues(REAL, OPTS).find((i) => i.title === "LA PLATA");
  assert.ok(issue?.suggestion);
  assert.ok(Math.abs(issue.suggestion.lon - -57.8845) < 1e-9);
  assert.match(issue.detail, /lost decimal point/);
});

test("the out-of-range notes come first — they are the ones that look fine but are not", () => {
  const issues = findIssues(REAL, OPTS);
  assert.equal(issues[0].kind, "location-out-of-range");
});

test("a wikilink typed into tags is reported, and does not crash on a scalar", () => {
  const input: AtlasInput = {
    notes: [
      note({ title: "Central of Aruba", folder: "Bank", rawTags: ['"[[Aruba]]"', "CentralBank"] }),
      note({ title: "Da Afghanistan Bank", folder: "Bank", rawTags: "CentralBank" }),
    ],
  };
  const issues = findIssues(input, OPTS).filter((i) => i.kind === "tag-malformed");
  assert.equal(issues.length, 1);
  assert.match(issues[0].detail, /\[\[Aruba\]\]/);
});

test("a note with neither tag nor known folder is flagged as uncategorised", () => {
  const input: AtlasInput = { notes: [note({ title: "Somewhere", folder: "Lighthouses" })] };
  const issues = findIssues(input, OPTS);
  assert.deepEqual(issues.map((i) => i.kind), ["uncategorised"]);
});

test("the untagged shops and personal pins are NOT flagged — the folder covers them", () => {
  // This is the check that the folder fallback earns its place: 18 notes would otherwise all
  // appear in this report as problems, when nothing is wrong with them.
  const input: AtlasInput = {
    notes: [
      note({ title: "Camilla's Bookshop", folder: "Shops" }),
      note({ title: "Home 1", folder: "" }),
    ],
  };
  assert.deepEqual(findIssues(input, OPTS), []);
});

test("a healthy note produces nothing at all", () => {
  const input: AtlasInput = {
    notes: [note({ title: "ADELAIDE", folder: "Port", tags: ["Port"], rawLocation: "-34.83,138.59" })],
  };
  assert.deepEqual(findIssues(input, OPTS), []);
});

test("only location faults keep a note off the map", () => {
  assert.equal(isBlocking("location-out-of-range"), true);
  assert.equal(isBlocking("location-absent"), true);
  assert.equal(isBlocking("tag-malformed"), false);
  assert.equal(isBlocking("uncategorised"), false);
  assert.equal(isBlocking("unlinked"), false);
});

// ── requiresLocation: not every note in a lax pin-folder is a place ──────────

test("a lax pin-folder note with no location at all is not flagged — it might not be a place", () => {
  // A continent MOC or a country's sub-region page: exactly what AtlasStore already treats as
  // fine to skip when deciding what becomes a pin.
  const input: AtlasInput = {
    notes: [note({ title: "Europe", rawLocation: undefined, requiresLocation: false })],
  };
  assert.deepEqual(findIssues(input, OPTS), []);
});

test("a lax note with a broken (not merely absent) location is still flagged", () => {
  const input: AtlasInput = {
    notes: [note({ title: "Bad Country", rawLocation: "definitely not a coord", requiresLocation: false })],
  };
  const issues = findIssues(input, OPTS);
  assert.deepEqual(issues.map((i) => i.kind), ["location-malformed"]);
});

test("the strict atlas folder still flags an absent location — requiresLocation defaults to true", () => {
  const input: AtlasInput = { notes: [note({ title: "No Coords Mine", rawLocation: undefined })] };
  const issues = findIssues(input, OPTS);
  assert.deepEqual(issues.map((i) => i.kind), ["location-absent"]);
});

// ── unlinked: the atlas exists to trace relations, so a note with none is a fault ────────────

test("a note with no wikilinks anywhere — no fields, no links, no dangling links — is flagged", () => {
  const input: AtlasInput = {
    notes: [note({ title: "Nadezhda Metallurgical Plant", danglingLinks: [] })],
  };
  assert.deepEqual(findIssues(input, OPTS).map((i) => i.kind), ["unlinked"]);
});

test("a dangling link still counts as a link — it is a bridge, not nothing", () => {
  const input: AtlasInput = {
    notes: [note({ title: "Bank of England", danglingLinks: ["Sterling"] })],
  };
  assert.deepEqual(findIssues(input, OPTS), []);
});

test("a resolved body link counts too", () => {
  const input: AtlasInput = {
    notes: [note({ title: "Boulby Mine", danglingLinks: [], links: ["Some/Path/ICL.md"] })],
  };
  assert.deepEqual(findIssues(input, OPTS), []);
});

test("a link-valued frontmatter field counts even with no body links at all", () => {
  const products: LinkValue[] = [{ key: "polyhalite", label: "Polyhalite", path: null }];
  const input: AtlasInput = {
    notes: [note({ title: "Woodsmith Mine", danglingLinks: [], fields: new Map([["Products", products]]) })],
  };
  assert.deepEqual(findIssues(input, OPTS), []);
});

test("the hierarchy field alone does not count as a relation — every note points 'up' at something", () => {
  // AtlasStore already strips the resolved `up:` target out of `links`; this checks the other
  // half — `fields` still carries an `up` entry, and it must not count either, or this check
  // would never fire at all, since every note in scope has one.
  const upLink: LinkValue[] = [{ key: "asia", label: "Asia", path: "05_Resources/Geography/Countries/Asia.md" }];
  const input: AtlasInput = {
    notes: [note({ title: "Isolated Country", danglingLinks: [], fields: new Map([["up", upLink]]) })],
  };
  assert.deepEqual(findIssues(input, OPTS).map((i) => i.kind), ["unlinked"]);
});

test("unlinked is about places: a lax folder's non-place note is never flagged", () => {
  const region = note({ title: "Africa", rawLocation: undefined, requiresLocation: false, danglingLinks: [] });
  const capital = note({ title: "Lagos", requiresLocation: false, danglingLinks: [] });
  const site = note({ title: "Awali Oil Field", danglingLinks: [] });
  const kinds = (n: NoteInput) =>
    findIssues({ notes: [n] }, { locationField: "location", hierarchyField: "up", categoryOf: () => "port", fallbackCategory: FALLBACK_CATEGORY }).map((i) => i.kind);
  assert.deepEqual(kinds(region), [], "a continent page is not a place");
  assert.deepEqual(kinds(capital), ["unlinked"], "a lax note with coordinates is a place");
  assert.deepEqual(kinds(site), ["unlinked"], "a strict-folder site always is");
});
