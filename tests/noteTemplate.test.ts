import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_CATEGORIES } from "../src/categories";
import { buildBody, sanitiseName } from "../src/noteTemplate";

const COORD = { lat: 51.5139, lon: -0.0883 };
const port = DEFAULT_CATEGORIES.find((c) => c.id === "port");
const personal = DEFAULT_CATEGORIES.find((c) => c.id === "personal");

/** The vault's real _Template/Port Template.md, verbatim. */
const PORT_TEMPLATE = `---
tags:
  - Port
location:
Country:
Code:
---
`;

test("the template's empty location is filled in, not appended to", () => {
  const body = buildBody(PORT_TEMPLATE, port, "location", COORD);
  assert.match(body, /^location: 51\.5139,-0\.0883$/m);
  assert.equal(body.match(/^location:/gm)?.length, 1, "must not end up with two location keys");
});

test("the template's other keys and their order survive untouched", () => {
  const body = buildBody(PORT_TEMPLATE, port, "location", COORD);
  const block = body.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
  assert.deepEqual(
    block.split("\n").map((l) => l.split(":")[0]),
    ["tags", "  - Port", "location", "Country", "Code"]
  );
});

test("a template with no location key gets one added", () => {
  const body = buildBody("---\ntags:\n  - Mine\n---\n", undefined, "location", COORD);
  assert.match(body, /^location: 51\.5139,-0\.0883$/m);
  assert.match(body, /^tags:$/m);
});

test("a template with no frontmatter at all still gets a coordinate", () => {
  const body = buildBody("# Notes\n", undefined, "location", COORD);
  assert.match(body, /^---\nlocation: 51\.5139,-0\.0883\n---\n# Notes/);
});

test("with no template, the stub matches the shape of the existing notes", () => {
  assert.equal(
    buildBody(null, port, "location", COORD),
    '---\nup: "[[05_Resources]]"\ntags:\n  - Port\nlocation: 51.5139,-0.0883\n---\n'
  );
});

test("a category with no tag produces a stub with no tags key", () => {
  // The personal pins at the atlas root carry no tag; the stub should not invent one.
  const body = buildBody(null, personal, "location", COORD);
  assert.ok(!body.includes("tags:"));
  assert.match(body, /^location: 51\.5139,-0\.0883$/m);
});

test("a renamed location field is honoured everywhere", () => {
  const body = buildBody(PORT_TEMPLATE, port, "coords", COORD);
  assert.match(body, /^coords: 51\.5139,-0\.0883$/m);
  // The template's own `location:` is a different key now and must be left exactly as it was.
  assert.match(body, /^location:$/m);
});

test("filenames lose the characters Obsidian will not take", () => {
  assert.equal(sanitiseName('Port of "Rotterdam"/Europoort'), "Port of RotterdamEuropoort");
  assert.equal(sanitiseName("  Bahrain  (Bin  Salman)  "), "Bahrain (Bin Salman)");
  assert.equal(sanitiseName("Thursday Island [Torres Strait]"), "Thursday Island Torres Strait");
});

test("a name of nothing but punctuation comes back empty so the caller can refuse it", () => {
  assert.equal(sanitiseName("  ///  "), "");
});
