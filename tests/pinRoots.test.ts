import assert from "node:assert/strict";
import test from "node:test";

import { pinRoots, rootOf } from "../src/pinRoots";

const ATLAS = "05_Resources/Atlas";
const COUNTRIES = "05_Resources/Geography/Countries";
const ROOTS = pinRoots(ATLAS, [COUNTRIES]);

test("pin roots are ordered longest first, so a nested root wins", () => {
  assert.deepEqual(pinRoots("05_Resources/Atlas", ["05_Resources/Geography/Countries", "05_Resources/Atlas/"]), [
    "05_Resources/Geography/Countries",
    "05_Resources/Atlas",
    "05_Resources/Atlas",
  ]);
  // Empty entries are dropped rather than matching everything.
  assert.deepEqual(pinRoots("", ["", "A"]), ["A"]);
});

test("a note inside the atlas folder is strict — it is meant to be somewhere", () => {
  const hit = rootOf(`${ATLAS}/Mine/Kamoto.md`, ROOTS, ATLAS);
  assert.equal(hit?.root, ATLAS);
  assert.equal(hit?.strict, true);
  assert.equal(hit?.folderNote, false);
});

test("a note in a lax pin folder is not strict — continent pages have no coordinates", () => {
  const hit = rootOf(`${COUNTRIES}/Europe/Europe.md`, ROOTS, ATLAS);
  assert.equal(hit?.root, COUNTRIES);
  assert.equal(hit?.strict, false);
});

test("the atlas folder's own folder note is exempt, though it sits under the strict root", () => {
  // `05_Resources/Atlas.md` is the section's map of content, not a place. Requiring a coordinate of
  // it reported the vault's own index as a broken pin for as long as it existed.
  const hit = rootOf(`${ATLAS}.md`, ROOTS, ATLAS);
  assert.equal(hit?.root, ATLAS);
  assert.equal(hit?.folderNote, true);
  assert.equal(hit?.strict, false, "a folder note must never be required to have coordinates");
});

test("a lax root's folder note is also a folder note, and still not strict", () => {
  const hit = rootOf(`${COUNTRIES}.md`, ROOTS, ATLAS);
  assert.equal(hit?.folderNote, true);
  assert.equal(hit?.strict, false);
});

test("a trailing slash on the configured folder does not break the strict test", () => {
  const hit = rootOf(`${ATLAS}/Port/Dover.md`, pinRoots(`${ATLAS}/`, []), `${ATLAS}/`);
  assert.equal(hit?.strict, true);
});

test("anything outside every pin root is not in scope at all", () => {
  assert.equal(rootOf("04_Areas/People/Alex.md", ROOTS, ATLAS), null);
  // A sibling whose name merely starts with the root is not inside it.
  assert.equal(rootOf("05_Resources/Atlas Notes/Something.md", ROOTS, ATLAS), null);
});
