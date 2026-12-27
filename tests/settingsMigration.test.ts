import { test } from "node:test";
import assert from "node:assert/strict";

import { CONNECTIONS_DEFAULTS } from "../src/connections/settings";
import { DEFAULT_SETTINGS, SETTINGS_VERSION, WORLD_PATH_DEFAULTS, migrateSettings } from "../src/settings";

// The shape of the live 1.1.0 data.json: no settingsVersion, no connections block, the old
// default hubCutoff, and a few values the user changed by hand.
const V1 = {
  atlasFolder: "05_Resources/Atlas",
  hubCutoff: 30,
  relationsHops: 1,
  relationsRingSpacing: 260,
  facetFields: ["Country", "Operators", "Partners", "Owner", "Currency", "Products"],
};

// The old Brewin Links plugin's own data.json, which the caller reads on first migration.
const LEGACY_LINKS = {
  excludedFolders: ["_Archive", "_Template", "06_Attachments", "AI Prompts", "00_Systems/Scripts/article_digest"],
  excludedHubNotes: ["Days", "Weeks", "05_Resources", "Dictionary", "Books", "Films", "People", "Home"],
  maxHops: 5,
};

test("migration: a 1.1.0 data.json gains the world scope and adopts the old Links settings", () => {
  const s = migrateSettings(V1, LEGACY_LINKS);
  // A file from before the world graph gets the default scope.
  assert.deepEqual(s.worldFolders, DEFAULT_SETTINGS.worldFolders);
  assert.equal(s.settingsVersion, SETTINGS_VERSION);
  assert.deepEqual(s.connections.excludedHubNotes, LEGACY_LINKS.excludedHubNotes);
  // A key the old Links file never stored still gets its default.
  assert.equal(s.connections.hubSoftDegree, CONNECTIONS_DEFAULTS.hubSoftDegree);
});

test("migration: the stale 'AI Prompts' exclusion follows the folder into 00_Systems", () => {
  const s = migrateSettings(V1, LEGACY_LINKS);
  assert.ok(s.connections.excludedFolders.includes("00_Systems/AI Prompts"));
  assert.ok(!s.connections.excludedFolders.includes("AI Prompts"));
});

test("migration: values the user set by hand survive", () => {
  const s = migrateSettings(V1, LEGACY_LINKS);
  assert.equal(s.relationsHops, 1);
  assert.equal(s.relationsRingSpacing, 260);
  // Kept in the user's order; version 4 only appends the two mobile-mast network fields.
  assert.deepEqual(s.facetFields, [...V1.facetFields, "Networks now", "Networks 2012", "Served by"]);
  assert.equal(s.atlasFolder, "05_Resources/Atlas");
});

test("migration: the old default hub cutoff is raised for the bigger graph, a chosen one is not", () => {
  assert.equal(migrateSettings(V1, null).hubCutoff, 60);
  assert.equal(migrateSettings({ ...V1, hubCutoff: 25 }, null).hubCutoff, 25);
});

test("migration: an already-migrated file keeps its own connections block and ignores the legacy one", () => {
  const migrated = migrateSettings(V1, LEGACY_LINKS);
  const again = migrateSettings(
    { ...migrated, connections: { ...migrated.connections, maxHops: 3 }, hubCutoff: 30 },
    { ...LEGACY_LINKS, maxHops: 9 }
  );
  assert.equal(again.connections.maxHops, 3);
  // Version 2 files are past the cutoff migration, so a 30 set later is respected.
  assert.equal(again.hubCutoff, 30);
});

test("migration: a fresh install gets the defaults", () => {
  const s = migrateSettings(null, null);
  assert.deepEqual(s.worldFolders, DEFAULT_SETTINGS.worldFolders);
  assert.deepEqual(s.connections, { ...CONNECTIONS_DEFAULTS });
  assert.equal(s.hubCutoff, 60);
});

test("migration: a file from before compare routes gets the world route defaults", () => {
  assert.deepEqual(migrateSettings(V1, null).worldPath, WORLD_PATH_DEFAULTS);
});

test("migration: a route setting the user changed survives, and a later-added key gets its default", () => {
  const s = migrateSettings({ ...V1, worldPath: { maxHops: 4 } as never }, null);
  assert.equal(s.worldPath.maxHops, 4);
  assert.equal(s.worldPath.maxPaths, WORLD_PATH_DEFAULTS.maxPaths);
});

test("migration: editing the hub blocklist never edits the defaults", () => {
  const s = migrateSettings(null, null);
  s.worldPath.excludedHubNotes.push("Trading");
  assert.ok(!WORLD_PATH_DEFAULTS.excludedHubNotes.includes("Trading"));
  assert.ok(!DEFAULT_SETTINGS.worldPath.excludedHubNotes.includes("Trading"));
});

test("migration: a saved category list gains categories added since it was written", () => {
  // The live data.json held nine categories while the code had eleven, so Logistics and Country
  // pins were falling back to grey.
  const saved = DEFAULT_SETTINGS.categories.filter((c) => c.id !== "logistics" && c.id !== "military");
  const s = migrateSettings({ ...V1, categories: saved } as never, null);
  assert.deepEqual(
    s.categories.map((c) => c.id),
    DEFAULT_SETTINGS.categories.map((c) => c.id)
  );
});

test("migration: a category the user edited keeps their version", () => {
  const edited = DEFAULT_SETTINGS.categories.map((c) => (c.id === "mine" ? { ...c, label: "Mines and quarries" } : c));
  const s = migrateSettings({ ...V1, categories: edited } as never, null);
  assert.equal(s.categories.find((c) => c.id === "mine")?.label, "Mines and quarries");
  assert.ok(s.categories.some((c) => c.id === "military"));
});

test("migration: a saved category takes the current palette colour and icon", () => {
  // Colours and icons live only in the code, so a data.json written before a re-step must not
  // pin the map to the old palette — while anything the user can actually edit survives.
  const stale = DEFAULT_SETTINGS.categories.map((c) =>
    c.id === "port" ? { ...c, colour: "--color-blue", icon: "", label: "Harbour" } : c
  );
  const s = migrateSettings({ ...V1, categories: stale } as never, null);
  const port = s.categories.find((c) => c.id === "port");
  assert.equal(port?.colour, "--brewin-atlas-cat-port");
  assert.equal(port?.icon, "anchor");
  assert.equal(port?.label, "Harbour", "a label the user set is theirs to keep");
});

test("migration to 3: 'all connections' starts off once, and the viewport leaves synced settings", () => {
  const v2 = { ...V1, settingsVersion: 2, edgesEnabled: true, lastCentre: { lat: 51.5, lon: -0.1 }, lastZoom: 12 };
  const s = migrateSettings(v2 as never, null) as unknown as Record<string, unknown>;
  assert.equal(s.edgesEnabled, false);
  assert.equal("lastCentre" in s, false);
  assert.equal("lastZoom" in s, false);
  assert.equal(s.legacyPluginsKept, false);

  // Once on version 3, the user's own choice stands.
  const again = migrateSettings({ ...(s as object), edgesEnabled: true } as never, null);
  assert.equal(again.edgesEnabled, true);
});

test("migration: the removed drag-to-move switch leaves saved settings, whatever it was set to", () => {
  for (const dragToMove of [true, false]) {
    const s = migrateSettings({ ...V1, settingsVersion: 3, dragToMove } as never, null) as unknown as Record<string, unknown>;
    assert.equal("dragToMove" in s, false);
  }
});

test("1.10 folds the cable and gas route keys into one list of route layers, keeping the user's choices", () => {
  const m = migrateSettings({ ...V1, cablesEnabled: false, gasEnabled: true, gasRoutesPath: "Elsewhere/gas.geojson" } as never, null);
  assert.equal(m.routeLayers.cables.enabled, false);
  assert.equal(m.routeLayers.gas.path, "Elsewhere/gas.geojson");
  // Kinds the saved file never knew get their defaults: off, since no route file ships with the plugin.
  assert.equal(m.routeLayers.power.enabled, false);
  assert.equal(m.routeLayers.sealanes.path, DEFAULT_SETTINGS.routeLayers.sealanes.path);
  for (const k of ["cablesEnabled", "cableRoutesPath", "gasEnabled", "gasRoutesPath"]) assert.ok(!(k in m), k);
});

test("a saved route layer keeps its switch while new kinds are added beside it", () => {
  const m = migrateSettings({ ...V1, routeLayers: { oil: { enabled: false, path: "x.geojson" } } } as never, null);
  assert.deepEqual(m.routeLayers.oil, { enabled: false, path: "x.geojson" });
  assert.equal(m.routeLayers.rail.enabled, false);
  // The defaults themselves are never shared with a migrated copy.
  m.routeLayers.rail.enabled = true;
  assert.equal(DEFAULT_SETTINGS.routeLayers.rail.enabled, false);
});

test("the guide is for new installs: anyone with settings has already found the views", () => {
  assert.equal(migrateSettings(null, null).guideSeen, false);
  assert.equal(migrateSettings(V1, null).guideSeen, true);
  assert.equal(migrateSettings({ ...V1, guideSeen: false }, null).guideSeen, false);
});

test("version 4: a saved facet list gains the mobile mast network fields once, after the user's own", () => {
  const s = migrateSettings({ ...V1, settingsVersion: 3, facetFields: ["Owner", "Country"] } as never, null);
  assert.deepEqual(s.facetFields, ["Owner", "Country", "Networks now", "Networks 2012", "Served by"]);
  // Already at the current version: a list the user trimmed stays trimmed.
  const t = migrateSettings({ ...V1, settingsVersion: 5, facetFields: ["Owner"] } as never, null);
  assert.deepEqual(t.facetFields, ["Owner"]);
  // No duplicates if they were added by hand first.
  const u = migrateSettings({ ...V1, settingsVersion: 3, facetFields: ["Networks now"] } as never, null);
  assert.deepEqual(u.facetFields, ["Networks now", "Networks 2012", "Served by"]);
});

test("version 5: a saved facet list gains Served by once", () => {
  const s = migrateSettings({ ...V1, settingsVersion: 4, facetFields: ["Owner"] } as never, null);
  assert.deepEqual(s.facetFields, ["Owner", "Served by"]);
  const t = migrateSettings({ ...V1, settingsVersion: 5, facetFields: ["Owner"] } as never, null);
  assert.deepEqual(t.facetFields, ["Owner"]);
});
