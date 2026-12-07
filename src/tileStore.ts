// The tiles kept on this device, in the app's own database (IndexedDB): outside the vault, so they are never synced
// and never show up among the notes.

import { CachedTile, SavedArea, keptBy, tilesToDrop } from "./tiles";

export interface StoredTile {
  key: string;
  data: ArrayBuffer;
  type: string;
  etag: string;
  modified: string;
  /** When it must be asked for again, in ms. It is still shown after that when there is no connection. */
  fresh: number;
  used: number;
  size: number;
}

const DB = "brewin-atlas-tiles";
const STORE = "tiles";
/** The last-used time only matters to the day, and writing it on every view would be most of the writing. */
const TOUCH_AFTER = 86_400_000;
/** How many new tiles between checks of the total. */
const CHECK_EVERY = 150;

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("tile store"));
  });
}

export class TileStore {
  private opening: Promise<IDBDatabase | null> | null = null;
  private sinceCheck = 0;

  /** `cap` and `areas` are asked each time, so a changed setting counts at once. */
  constructor(
    private cap: () => number,
    private areas: () => SavedArea[]
  ) {}

  /** The database, or null where the app will not give one: the map then works without a cache. */
  private db(): Promise<IDBDatabase | null> {
    this.opening ??= new Promise((resolve) => {
      try {
        const req = window.indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "key" });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.opening;
  }

  async get(key: string): Promise<StoredTile | null> {
    try {
      const db = await this.db();
      if (!db) return null;
      const hit = await done(db.transaction(STORE).objectStore(STORE).get(key) as IDBRequest<StoredTile | undefined>);
      if (!hit) return null;
      if (Date.now() - hit.used > TOUCH_AFTER) void this.write({ ...hit, used: Date.now() });
      return hit;
    } catch {
      return null;
    }
  }

  async put(tile: StoredTile): Promise<void> {
    await this.write(tile);
    if (++this.sinceCheck >= CHECK_EVERY) {
      this.sinceCheck = 0;
      await this.trim();
    }
  }

  private async write(tile: StoredTile): Promise<void> {
    try {
      const db = await this.db();
      if (db) await done(db.transaction(STORE, "readwrite").objectStore(STORE).put(tile));
    } catch {
      /* a full disk: the map still has the tile, it just is not kept */
    }
  }

  private async list(): Promise<CachedTile[]> {
    const db = await this.db();
    if (!db) return [];
    const out: CachedTile[] = [];
    await new Promise<void>((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).openCursor();
      req.onerror = () => reject(req.error ?? new Error("tile store"));
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve();
        const t = c.value as StoredTile;
        out.push({ key: t.key, size: t.size, used: t.used });
        c.continue();
      };
    });
    return out;
  }

  private async drop(keys: string[]): Promise<void> {
    const db = await this.db();
    if (!db || keys.length === 0) return;
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    await Promise.all(keys.map((k) => done(store.delete(k))));
  }

  /** Get back under the cap. */
  async trim(): Promise<void> {
    try {
      const areas = this.areas();
      await this.drop(tilesToDrop(await this.list(), this.cap(), (k) => keptBy(areas, k)));
    } catch {
      /* tried again after the next batch */
    }
  }

  async size(): Promise<{ tiles: number; bytes: number }> {
    try {
      const all = await this.list();
      return { tiles: all.length, bytes: all.reduce((n, t) => n + t.size, 0) };
    } catch {
      return { tiles: 0, bytes: 0 };
    }
  }

  /** Drop every tile, or only those no saved area holds. */
  async clear(keepAreas: boolean): Promise<void> {
    const areas = keepAreas ? this.areas() : [];
    const all = await this.list();
    await this.drop(all.map((t) => t.key).filter((k) => !keptBy(areas, k)));
  }

  /** Let go of the database when the plugin is switched off. */
  async close(): Promise<void> {
    (await this.opening)?.close();
    this.opening = null;
  }
}
