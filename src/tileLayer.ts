// Raster tiles, fetched politely.
//
// Leaflet's own TileLayer points an <img> at the tile URL, and an <img> request cannot carry
// headers. The OpenStreetMap tile usage policy requires "a clear, unique User-Agent string that
// names your app" and says traffic with "generic defaults" may be blocked without notice — so
// every tile goes through Obsidian's `requestUrl`, which takes headers and sidesteps CORS.
//
// The same policy forbids fetching "tiles other than those a user is actively viewing" and asks
// that the ones viewed be kept: for as long as the server's headers say, then checked again with a
// conditional request. So nothing here fetches ahead of the viewport. (Saving an area, which does,
// is areaSaver.ts, and is refused for OpenStreetMap's servers.) A kept tile past its date is
// still shown when there is no connection.

import { arrayBufferToBase64, requestUrl } from "obsidian";
import * as L from "leaflet";

import { TileStore, StoredTile } from "./tileStore";
import { TileId, freshUntil, serverKey, tileKey } from "./tiles";

/** Roughly 400 tiles of ~27 KB base64 — about 11 MB, and enough to make panning back free. */
const MAX_CACHED_TILES = 400;

export interface AtlasTileOptions extends L.TileLayerOptions {
  userAgent: string;
  /** The tiles kept on this device, or null when keeping them is switched off. */
  store: TileStore | null;
}

/**
 * Insertion-ordered Map used as an LRU: re-reading a key moves it to the end, so the oldest
 * entry is always the first one `keys()` yields.
 */
class TileCache {
  private map = new Map<string, string>();

  get(key: string): string | undefined {
    const hit = this.map.get(key);
    if (hit === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, hit);
    return hit;
  }

  set(key: string, value: string): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > MAX_CACHED_TILES) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      this.map.delete(oldest.value);
    }
  }

  clear(): void {
    this.map.clear();
  }
}

/**
 * How long a network failure suppresses further attempts.
 *
 * Long enough that losing the network does not mean a hundred timing-out requests per pan; short
 * enough that getting it back needs nothing from the user but a moment's patience. An earlier
 * version latched this permanently and provided no way to clear it, so a single failure at
 * startup — before the machine's network was up, say — left the map tileless for the whole
 * session with no indication why.
 */
const RETRY_AFTER_MS = 30_000;

/** Ask the server for a tile, or whether the one already held will still do. Throws with no connection. */
export async function requestTile(url: string, userAgent: string, held: StoredTile | null, key: string): Promise<StoredTile | number> {
  const headers: Record<string, string> = { "User-Agent": userAgent };
  if (held?.etag) headers["If-None-Match"] = held.etag;
  if (held?.modified) headers["If-Modified-Since"] = held.modified;
  const res = await requestUrl({ url, method: "GET", headers, throw: false });
  const now = Date.now();
  const got = res.headers ?? {};
  if (res.status === 304 && held) return { ...held, fresh: freshUntil(got, now), used: now };
  if (res.status !== 200 || !res.arrayBuffer) return res.status;
  const header = (name: string) => Object.entries(got).find(([k]) => k.toLowerCase() === name)?.[1] ?? "";
  return {
    key,
    data: res.arrayBuffer,
    type: header("content-type").split(";")[0] || "image/png",
    etag: header("etag"),
    modified: header("last-modified"),
    fresh: freshUntil(got, now),
    used: now,
    size: res.arrayBuffer.byteLength,
  };
}

export class AtlasTileLayer extends L.TileLayer {
  private cache = new TileCache();
  private userAgent: string;
  private store: TileStore | null;
  private server: string;
  /** When the network last failed, or 0. Expires on its own; see RETRY_AFTER_MS. */
  private failedAt = 0;
  /** Logged once per outage rather than once per tile. */
  private reported = false;

  constructor(url: string, options: AtlasTileOptions) {
    super(url, options);
    this.userAgent = options.userAgent;
    this.store = options.store;
    this.server = serverKey(url);
  }

  createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const tile = createEl("img");
    tile.alt = "";
    // Leaflet fades tiles in on load; without this the element never reaches opacity 1.
    tile.setAttribute("role", "presentation");

    const key = `${coords.z}/${coords.x}/${coords.y}`;
    const cached = this.cache.get(key);
    if (cached) {
      tile.src = cached;
      // Deferred so Leaflet has finished wiring the tile up before it is told the tile is ready.
      window.setTimeout(() => done(undefined, tile), 0);
      return tile;
    }

    void this.loadTile({ z: coords.z, x: coords.x, y: coords.y }, this.getTileUrl(coords), key, tile, done);
    return tile;
  }

  private async loadTile(id: TileId, url: string, key: string, tile: HTMLImageElement, done: L.DoneCallback): Promise<void> {
    const storeKey = tileKey(this.server, id);
    const held = (await this.store?.get(storeKey)) ?? null;
    const show = (t: StoredTile) => {
      const dataUrl = `data:${t.type};base64,${arrayBufferToBase64(t.data)}`;
      this.cache.set(key, dataUrl);
      tile.src = dataUrl;
      done(undefined, tile);
    };
    if (held && held.fresh > Date.now()) return show(held);

    if (this.isOffline()) {
      if (held) show(held);
      else done(new Error("offline"), tile);
      return;
    }

    try {
      const got = await requestTile(url, this.userAgent, held, storeKey);
      if (typeof got === "number") {
        // The server is there but won't give this tile; one held from before is better than a gap.
        if (held) show(held);
        else done(new Error(`tile ${key}: HTTP ${got}`), tile);
        return;
      }
      show(got);
      void this.store?.put(got);
    } catch (err) {
      // A DNS or socket failure means there is no network, not that this tile is bad. Suppress
      // further attempts briefly so the rest of the viewport fails instantly rather than each
      // tile waiting out its own timeout.
      this.failedAt = Date.now();
      if (!this.reported) {
        this.reported = true;
        // Once per outage, and with the real message: "no tiles" has several possible causes
        // and guessing between them from a blank map is miserable.
        console.error("brewin-atlas: tile request failed, suppressing for 30s —", err);
      }
      if (held) show(held);
      else done(err instanceof Error ? err : new Error(String(err)), tile);
    }
  }

  /** Clear the suppression and try again now. Wired to the status bar's offline indicator. */
  retry(): void {
    this.failedAt = 0;
    this.reported = false;
    this.redraw();
  }

  /** Drop the cached tiles too. For a tile URL change, where the old images are wrong. */
  reset(): void {
    this.cache.clear();
    this.retry();
  }

  isOffline(): boolean {
    return this.failedAt > 0 && Date.now() - this.failedAt < RETRY_AFTER_MS;
  }
}
