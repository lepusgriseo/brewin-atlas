// The map cache on disk. A computer writes it after reading all the pins; anything reads it.

import { AreaPin, buildCache, CacheMeta, CACHE_VERSION, Cell, signatureOf } from "./mapCache";
import { IndexFiles } from "./relations/relationIndex";
import { Pin } from "./types";

const areaFile = (key: string): string => `areas/${key.replace(/\//g, "-")}.json`;

export class MapCacheStore {
  private metaCache: CacheMeta | null | undefined;
  private cells = new Map<number, Cell[]>();
  private areas = new Map<string, AreaPin[]>();
  private writing: Promise<void> = Promise.resolve();

  constructor(private files: IndexFiles) {}

  /** What was read last, without waiting: null until `open` has found a cache. */
  peek(): CacheMeta | null {
    return this.metaCache ?? null;
  }

  async open(): Promise<CacheMeta | null> {
    if (this.metaCache !== undefined) return this.metaCache;
    const text = await this.files.read("meta.json");
    const meta = text ? (JSON.parse(text) as CacheMeta) : null;
    this.metaCache = meta?.version === CACHE_VERSION ? meta : null;
    return this.metaCache;
  }

  async overview(zoom: number): Promise<Cell[]> {
    let hit = this.cells.get(zoom);
    if (!hit) {
      const text = await this.files.read(`overview-${zoom}.json`);
      hit = text ? (JSON.parse(text) as Cell[]) : [];
      this.cells.set(zoom, hit);
    }
    return hit;
  }

  async area(key: string): Promise<AreaPin[]> {
    let hit = this.areas.get(key);
    if (hit) return hit;
    const text = await this.files.read(areaFile(key));
    hit = text ? (JSON.parse(text) as AreaPin[]) : [];
    this.areas.set(key, hit);
    // A screenful and the ones just left.
    if (this.areas.size > 24) this.areas.delete(this.areas.keys().next().value as string);
    return hit;
  }

  private async sliced<T>(job: Generator<void, T, void>, breathe: () => Promise<void>): Promise<T> {
    for (;;) {
      const step = job.next();
      if (step.done) return step.value;
      await breathe();
    }
  }

  /** Write the cache again if the pins differ from the ones it was made from. Resolves to whether it wrote. */
  update(pins: Pin[], keep: string[], radius: number, home: unknown, breathe: () => Promise<void>): Promise<boolean> {
    let wrote = false;
    this.writing = this.writing.then(async () => {
      const signature = `${await this.sliced(signatureOf(pins, keep), breathe)}:${radius}`;
      const old = await this.open();
      if (old?.signature === signature) return;
      const cache = await this.sliced(buildCache(pins, keep, radius, signature), breathe);
      // Without its meta a half-written cache reads as none.
      await this.files.remove("meta.json");
      this.metaCache = null;
      this.cells.clear();
      this.areas.clear();
      for (let z = 0; z < cache.overview.length; z++) {
        await this.files.write(`overview-${z}.json`, JSON.stringify(cache.overview[z]));
        await breathe();
      }
      let n = 0;
      for (const [key, list] of cache.areas) {
        await this.files.write(areaFile(key), JSON.stringify(list));
        if (++n % 20 === 0) await breathe();
      }
      const kept = new Set(cache.meta.areas);
      for (const key of old?.areas ?? []) if (!kept.has(key)) await this.files.remove(areaFile(key));
      const meta = { ...cache.meta, home };
      await this.files.write("meta.json", JSON.stringify(meta));
      this.metaCache = meta;
      wrote = true;
    });
    return this.writing.then(() => wrote);
  }
}
