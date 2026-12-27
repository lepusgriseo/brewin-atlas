import { strict as assert } from "node:assert";
import { test } from "node:test";

import { AREA_PINS, areasIn, buildCache, finish, OVERVIEW_MAX_ZOOM, pinOf, signatureOf, summaryIn } from "../src/mapCache";
import { MapCacheStore } from "../src/mapCacheStore";
import { Pin } from "../src/types";

const pin = (i: number, lat: number, lon: number, category = "port", fm: Record<string, unknown> = { source: "x" }): Pin => ({
  path: `A/${i}.md`, title: `${i}`, coord: { lat, lon }, category, tags: [], fields: new Map(), state: "built", frontmatter: fm,
});
const WORLD = { south: -85, west: -180, north: 85, east: 180 };
const UK = { south: 50, west: -6, north: 56, east: 2 };

const pins = [
  ...Array.from({ length: AREA_PINS + 10 }, (_, i) => pin(i, 51 + (i % 100) / 100, -1 + Math.floor(i / 100) / 100)),
  pin(9000, -33, 151, "mine", { Operators: ["[[Acme]]"], secret: 1 }),
];

test("every pin is in one area, big areas are cut up, and only what a card shows is kept", () => {
  const cache = finish(buildCache(pins, ["Operators", "source"], 44, "s"));
  const all = [...cache.areas.values()].flat();
  assert.equal(all.length, pins.length);
  assert.ok([...cache.areas.values()].every((a) => a.length <= AREA_PINS));
  assert.deepEqual(cache.meta.counts, [AREA_PINS + 10, 1]);
  const mine = all.find((a) => a[1] === "9000")!;
  assert.deepEqual(mine[7], { Operators: ["[[Acme]]"] });
  const back = pinOf(mine, cache.meta, (l) => `${l}.md`);
  assert.equal(back.category, "mine");
  assert.equal(back.fields.get("Operators")?.[0].path, "Acme.md");
});

test("the view picks its areas and its counts", () => {
  const cache = finish(buildCache(pins, ["source"], 44, "s"));
  const near = areasIn(cache.meta.areas, UK).flatMap((k) => cache.areas.get(k)!);
  assert.ok(near.length >= AREA_PINS + 10);
  assert.ok(!areasIn(cache.meta.areas, UK).some((k) => cache.areas.get(k)!.some((a) => a[1] === "9000")));
  const world = summaryIn(cache.overview[2], cache.meta, new Set(["port", "mine"]), WORLD);
  assert.equal(world.reduce((n, c) => n + c.count, 0), pins.length);
  assert.equal(world.reduce((n, c) => n + c.unverified, 0), 1);
  assert.deepEqual(summaryIn(cache.overview[2], cache.meta, new Set(["mine"]), WORLD).map((c) => c.count), [1]);
  assert.equal(cache.overview.length, OVERVIEW_MAX_ZOOM + 1);
});

test("the cache is rewritten only when a pin changes", async () => {
  const files = new Map<string, string>();
  const store = new MapCacheStore({
    read: async (p) => files.get(p) ?? null,
    write: async (p, t) => void files.set(p, t),
    remove: async (p) => void files.delete(p),
  });
  const go = (list: Pin[]) => store.update(list, ["source"], 44, null, async () => {});
  assert.equal(await go(pins), true);
  assert.equal(await go([...pins].reverse()), false);
  assert.equal(await go(pins.slice(1)), true);
  assert.equal((await store.open())?.total, pins.length - 1);
  assert.notEqual(finish(signatureOf([pin(1, 0, 0)], ["source"])), finish(signatureOf([pin(1, 0, 0, "port", { source: "y" })], ["source"])));
});
