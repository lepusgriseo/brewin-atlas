import assert from "node:assert/strict";
import test from "node:test";

import { inScope, scopeFolders } from "../src/scope";

const settings = {
  atlasFolder: "05_Resources/Atlas",
  pinFolders: ["05_Resources/Geography/Countries/"],
  entityFolders: ["05_Resources/Business and Finance/Companies and Organisations/Entities"],
  worldFolders: ["05_Resources", "07_Feed"],
  feedFolder: "07_Feed",
  entitySources: [{ folder: "05_Resources/Sciences/Geology/Commodities", kind: "commodity" as const }],
};

test("scope collapses to the outermost folders", () => {
  assert.deepEqual(scopeFolders(settings), ["05_Resources", "07_Feed"]);
});

test("a folder outside the world folders still counts", () => {
  const folders = scopeFolders({ ...settings, worldFolders: ["07_Feed"], pinFolders: ["04_Areas/Travel/Places"] });
  assert.ok(folders.includes("04_Areas/Travel/Places"));
  assert.ok(folders.includes("05_Resources/Atlas"));
});

test("only edits inside the folders are in scope", () => {
  const folders = scopeFolders(settings);
  assert.equal(inScope("05_Resources/Atlas/Port/Felixstowe.md", folders), true);
  assert.equal(inScope("07_Feed/2026-08-24 Eurobattery.md", folders), true);
  assert.equal(inScope("00_Systems/Fitness/Sessions/2026-10-12 Daily Tally.md", folders), false);
  assert.equal(inScope("05_Resources Old/Note.md", folders), false, "a prefix is not a folder");
});
