import assert from "node:assert/strict";
import test from "node:test";

import { colorForField } from "../src/fieldColors";

const KNOWN = ["Operators", "Partners", "Owner", "Country", "Products", "Currency", "Tag"];

test("the same field in the same known order always gets the same colour", () => {
  assert.equal(colorForField("Operators", KNOWN), colorForField("Operators", KNOWN));
});

test("every colour is a variable the stylesheet sets, with a plain colour behind it", () => {
  for (const field of [...KNOWN, "SomethingNotConfigured"]) {
    assert.match(colorForField(field, KNOWN), /^var\(--atlas-link-\d, #[0-9a-f]{6}\)$/);
  }
});

test("every field in the vault's actual, small vocabulary gets a distinct colour", () => {
  // The whole reason this indexes rather than hashes: with an 8-colour palette and a 7-field
  // vocabulary, a hash collides often enough to be the normal case (Owner and Partners landed on
  // the same green under the first implementation) — indexing guarantees it does not.
  const colors = KNOWN.map((f) => colorForField(f, KNOWN));
  assert.equal(new Set(colors).size, KNOWN.length);
});

test("a field the vault order doesn't know about still gets a colour, just not a guaranteed-unique one", () => {
  const color = colorForField("SomeCustomField", KNOWN);
  assert.match(color, /^var\(--atlas-link-\d, #[0-9a-f]{6}\)$/);
});

test("changing the known order can change a field's colour — it is order-indexed, not name-hashed", () => {
  const reordered = ["Country", "Operators", "Partners", "Owner", "Products", "Currency", "Tag"];
  assert.notEqual(colorForField("Operators", KNOWN), colorForField("Operators", reordered));
});
