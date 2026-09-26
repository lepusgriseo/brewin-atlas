// Raster tiles, fetched politely.
//
// Leaflet's own TileLayer points an <img> at the tile URL, and an <img> request cannot carry
// headers. The OpenStreetMap tile usage policy requires "a clear, unique User-Agent string that
// names your app" and says traffic with "generic defaults" may be blocked without notice — so
// every tile goes through Obsidian's `requestUrl`, which takes headers and sidesteps CORS.
//
// The same policy forbids "pre-emptive fetching of tiles other than those a user is actively
// viewing". Nothing here fetches ahead of the viewport, and the cache below is a session-scoped
// LRU of tiles already displayed, which is the permitted side of that line.

import { arrayBufferToBase64, requestUrl } from "obsidian";
import * as L from "leaflet";

/** Roughly 400 tiles of ~27 KB base64 — about 11 MB, and enough to make panning back free. */
const MAX_CACHED_TILES = 400;

export interface AtlasTileOptions extends L.TileLayerOptions {
  userAgent: string;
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

export class AtlasTileLayer extends L.TileLayer {
  private cache = new TileCache();
  private userAgent: string;
  /** When the network last failed, or 0. Expires on its own; see RETRY_AFTER_MS. */
  private failedAt = 0;
  /** Logged once per outage rather than once per tile. */
  private reported = false;

  constructor(url: string, options: AtlasTileOptions) {
    super(url, options);
    this.userAgent = options.userAgent;
  }

  createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const tile = document.createElement("img");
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

    if (this.isOffline()) {
      window.setTimeout(() => done(new Error("offline"), tile), 0);
      return tile;
    }

    void this.fetchTile(key, tile, done);
    return tile;
  }

  private async fetchTile(key: string, tile: HTMLImageElement, done: L.DoneCallback): Promise<void> {
    const url = this.getTileUrl(this.keyToCoords(key));
    try {
      const res = await requestUrl({
        url,
        method: "GET",
        headers: { "User-Agent": this.userAgent },
        throw: false,
      });
      if (res.status !== 200 || !res.arrayBuffer) {
        done(new Error(`tile ${key}: HTTP ${res.status}`), tile);
        return;
      }
      const dataUrl = "data:image/png;base64," + arrayBufferToBase64(res.arrayBuffer);
      this.cache.set(key, dataUrl);
      tile.src = dataUrl;
      done(undefined, tile);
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
      done(err instanceof Error ? err : new Error(String(err)), tile);
    }
  }

  private keyToCoords(key: string): L.Coords {
    const [z, x, y] = key.split("/").map(Number);
    return { x, y, z } as L.Coords;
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
