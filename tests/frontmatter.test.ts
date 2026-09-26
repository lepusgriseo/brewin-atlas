// The frontmatter conventions Obsidian hands us, and the guards against the ones it mangles.
// `App`, and testing it would mean mocking the metadata cache — which tests Obsidian, not us.

import assert from "node:assert/strict";
import test from "node:test";

import { fieldNameOf, isWellFormedTag, normalizeLinkpath } from "../src/frontmatter";

test("link spellings that name the same target collapse to one key", () => {
  const forms = ["ExxonMobil", "exxonmobil", "ExxonMobil#Assets", "ExxonMobil|Exxon", "  ExxonMobil  "];
  const keys = new Set(forms.map(normalizeLinkpath));
  assert.equal(keys.size, 1, [...keys].join(" / "));
  assert.equal([...keys][0], "exxonmobil");
});

test("block references and runs of whitespace are normalised away", () => {
  assert.equal(normalizeLinkpath("Some Note^block"), "some note");
  assert.equal(normalizeLinkpath("United   Kingdom  (UK)"), "united kingdom (uk)");
});

test("a list field loses its array index, a scalar field is left alone", () => {
  // Obsidian keys list entries as `Country.0`, `Country.1`, … and scalars as plain `Currency`.
  assert.equal(fieldNameOf("Country.0"), "Country");
  assert.equal(fieldNameOf("Country.12"), "Country");
  assert.equal(fieldNameOf("Currency"), "Currency");
});

test("real tags in this vault are accepted", () => {
  for (const t of ["Port", "OilField", "CentralBank", "Mine/Diamond", "Megalithic", "SpanishDeck"]) {
    assert.ok(isWellFormedTag(t), t);
  }
});

test("bracketed or quoted junk is not a tag", () => {
  // Guards the facet panel against anything that is a wikilink wearing a tag's clothes.
  for (const t of ['"[[Aruba]]"', "[[Iran]]", '""[[Islamic Republic of Afghanistan]]""', "a b"]) {
    assert.equal(isWellFormedTag(t), false, t);
  }
});

test("accented and non-Latin tags are accepted", () => {
  // The vault has PARANÃ among its ports; a tag could plausibly follow.
  assert.ok(isWellFormedTag("Paraná"));
  assert.ok(isWellFormedTag("日本"));
});
