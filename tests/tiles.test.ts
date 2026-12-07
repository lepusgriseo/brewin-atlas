import assert from "node:assert/strict";
import test from "node:test";

import {
  SavedArea, canSaveAreas, countTiles, coversTile, deepestZoom, freshUntil, isOpenStreetMap, keptBy, parseTileKey, tileKey, tilesFor, tilesToDrop,
} from "../src/tiles";

const world = { south: -85, west: -180, north: 85, east: 179.9 };
const shetland = { south: 59.8, west: -2, north: 60.9, east: -0.7 };
const pacific = { south: -20, west: 170, north: 0, east: 200 };

test("an area's tiles are counted as they are listed", () => {
  assert.equal(countTiles(world, 0, 2), 1 + 4 + 16);
  for (const a of [world, shetland, pacific]) assert.equal(tilesFor(a, 0, 6).length, countTiles(a, 0, 6));
  // The tile holding Lerwick (60.155 N, 1.145 W) at zoom 8.
  assert.ok(tilesFor(shetland, 8, 8).some((t) => t.x === 127 && t.y === 74));
});

test("an area across the date line wraps rather than running off the world", () => {
  const xs = new Set(tilesFor(pacific, 4, 4).map((t) => t.x));
  assert.deepEqual([...xs].sort((a, b) => a - b), [0, 15]);
});

test("a saved area holds its own tiles and no others", () => {
  const saved: SavedArea = { name: "p", area: pacific, minZoom: 2, maxZoom: 5, server: "s", tiles: 0, saved: 0 };
  for (const t of tilesFor(pacific, 2, 5)) assert.ok(coversTile(saved, t));
  assert.ok(!coversTile(saved, { z: 6, x: 0, y: 32 }));
  assert.ok(!coversTile(saved, { z: 4, x: 8, y: 8 }));
  assert.ok(keptBy([saved], tileKey("s", { z: 4, x: 15, y: 8 })));
  assert.ok(!keptBy([saved], tileKey("other", { z: 4, x: 15, y: 8 })));
});

test("an area is saved no deeper than the limit allows", () => {
  const z = deepestZoom(shetland, 5, 500);
  assert.ok(countTiles(shetland, 5, z) <= 500);
  assert.ok(countTiles(shetland, 5, z + 1) > 500);
});

test("OpenStreetMap's own server never has areas saved from it, whatever the setting says", () => {
  for (const u of ["https://tile.openstreetmap.org/{z}/{x}/{y}.png", "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", "http://a.tile.openstreetmap.de/{z}/{x}/{y}.png"]) {
    assert.ok(isOpenStreetMap(u));
    assert.ok(!canSaveAreas(u, true));
  }
  const own = "http://tiles.example.test:8080/{z}/{x}/{y}.png";
  assert.ok(!isOpenStreetMap(own));
  assert.ok(canSaveAreas(own, true));
  assert.ok(!canSaveAreas(own, false));
  assert.ok(!isOpenStreetMap("https://notopenstreetmap.org/{z}/{x}/{y}.png"));
});

test("the server's headers say how long a tile lasts, or a week", () => {
  const now = Date.parse("2026-12-07T12:00:00Z");
  assert.equal(freshUntil({ "Cache-Control": "max-age=600, stale-if-error=1", Age: "100" }, now), now + 500_000);
  assert.equal(freshUntil({ Expires: "Tue, 08 Dec 2026 12:00:00 GMT" }, now), now + 86_400_000);
  assert.equal(freshUntil({}, now), now + 7 * 86_400_000);
});

test("a full cache drops the longest unseen, and nothing a saved area holds", () => {
  const t = (key: string, used: number) => ({ key, used, size: 10 });
  const tiles = [t("a", 1), t("b", 2), t("c", 3), t("kept", 0)];
  assert.deepEqual(tilesToDrop(tiles, 30, (k) => k === "kept"), []);
  assert.deepEqual(tilesToDrop(tiles, 20, (k) => k === "kept"), ["a", "b"]);
});

test("a tile's key reads back", () => {
  assert.deepEqual(parseTileKey(tileKey("host/{z}/{x}|odd", { z: 3, x: 4, y: 5 })), { server: "host/{z}/{x}|odd", tile: { z: 3, x: 4, y: 5 } });
  assert.equal(parseTileKey("nonsense"), null);
});
