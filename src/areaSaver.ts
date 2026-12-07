// Saving an area of the map on this device, for a tile server that allows it.

import { App, ButtonComponent, Modal, Notice, Setting } from "obsidian";

import { View } from "./cluster";
import type BrewinAtlasPlugin from "./main";
import { requestTile } from "./tileLayer";
import { AREA_LIMIT, SavedArea, TYPICAL_TILE_BYTES, canSaveAreas, countTiles, deepestZoom, formatBytes, isOpenStreetMap, serverKey, tileKey, tilesFor } from "./tiles";

/** Requests in flight at once: a tile server is someone's computer. */
const AT_ONCE = 2;
/** This many failures in a row means the server or the connection has gone. */
const GIVE_UP_AFTER = 5;

export interface AreaJob {
  done: number;
  total: number;
  stop: boolean;
}

/** Fetch every tile of an area into the store. Resolves with how many it got; `failed` when it gave up. */
export async function saveTiles(plugin: BrewinAtlasPlugin, area: SavedArea, job: AreaJob, onProgress: () => void): Promise<{ got: number; failed: boolean }> {
  const { tileUrl, tileUserAgent } = plugin.settings;
  const queue = tilesFor(area.area, area.minZoom, area.maxZoom);
  let next = 0;
  let got = 0;
  let badRun = 0;
  const worker = async () => {
    while (next < queue.length && !job.stop && badRun < GIVE_UP_AFTER) {
      const id = queue[next++];
      const key = tileKey(area.server, id);
      const held = await plugin.tiles.get(key);
      if (held && held.fresh > Date.now()) got++;
      else {
        const url = tileUrl.replace(/\{s\}/g, "a").replace(/\{r\}/g, "").replace(/\{([zxy])\}/g, (_, k: "x" | "y" | "z") => String(id[k]));
        const res = await requestTile(url, tileUserAgent, held, key).catch(() => 0);
        if (typeof res === "number") {
          // No tile there (open sea, past the server's deepest zoom) is an answer; anything else is a failure.
          badRun = res === 404 || res === 204 ? 0 : badRun + 1;
        } else {
          await plugin.tiles.put(res);
          badRun = 0;
          got++;
        }
      }
      job.done++;
      onProgress();
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return { got, failed: badRun >= GIVE_UP_AFTER };
}

/** What is kept on this device: the cache, the saved areas, and saving the area on screen. */
export class OfflineModal extends Modal {
  private job: AreaJob | null = null;

  constructor(
    app: App,
    private plugin: BrewinAtlasPlugin,
    /** What the map is showing, or null away from the map. */
    private onScreen: { area: View; zoom: number } | null
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("The map offline");
    this.modalEl.addClass("brewin-atlas-offline");
    void this.draw();
  }

  onClose(): void {
    if (this.job) this.job.stop = true;
    this.contentEl.empty();
  }

  private async draw(): Promise<void> {
    const { plugin, contentEl } = this;
    const s = plugin.settings;
    const size = await plugin.tiles.size();
    contentEl.empty();

    const kept = new Setting(contentEl)
      .setName(size.tiles === 0 ? "No map kept on this device yet" : `${formatBytes(size.bytes)} of map kept on this device`)
      .setDesc(
        s.tileCache
          ? "The parts of the map you look at are kept, and show without a connection. Coastlines and borders always do."
          : "Keeping the map is switched off in the settings."
      );
    if (size.tiles > 0) {
      kept.addButton((b) =>
        b.setButtonText("Clear").onClick(async () => {
          await plugin.tiles.clear(true);
          await this.draw();
        })
      );
    }

    for (const a of plugin.savedAreas()) {
      new Setting(contentEl)
        .setName(a.name)
        .setDesc(`${a.tiles.toLocaleString("en-GB")} tiles, saved ${new Date(a.saved).toLocaleDateString("en-GB")}`)
        .addExtraButton((b) =>
          b
            .setIcon("trash-2")
            .setTooltip(`Delete ${a.name}`)
            .onClick(async () => {
              plugin.setSavedAreas(plugin.savedAreas().filter((x) => x !== a && x.name !== a.name));
              await plugin.tiles.trim();
              await this.draw();
            })
        );
    }

    if (isOpenStreetMap(s.tileUrl)) {
      contentEl.createDiv({
        cls: "brewin-atlas-modal-empty",
        text: "Whole areas can't be saved from OpenStreetMap's own server: its volunteers ask apps not to. With a tile server that allows it, such as one of your own, set its address in the settings and areas can be saved here.",
      });
      return;
    }
    if (!canSaveAreas(s.tileUrl, s.tileSaving)) {
      contentEl.createDiv({
        cls: "brewin-atlas-modal-empty",
        text: "If your tile server allows saving areas for offline use, say so in the settings (“My tile server allows saving areas”).",
      });
      return;
    }
    if (this.onScreen) this.drawSave(this.onScreen);
  }

  private drawSave(now: { area: View; zoom: number }): void {
    const { plugin, contentEl } = this;
    const minZoom = Math.max(0, Math.floor(now.zoom) - 2);
    const deepest = deepestZoom(now.area, minZoom);
    let maxZoom = Math.min(deepest, Math.floor(now.zoom) + 2);
    let name = "";

    new Setting(contentEl).setName("Save the area on screen").setHeading();
    new Setting(contentEl).setName("Name").addText((t) => t.setPlaceholder("Shetland").onChange((v) => (name = v)));
    const detail = new Setting(contentEl).setName("Detail");
    const tell = () => {
      const n = countTiles(now.area, minZoom, maxZoom);
      const depth = maxZoom - Math.floor(now.zoom);
      const how = depth <= 0 ? "as zoomed in as it is now" : `${depth} zoom ${depth === 1 ? "step" : "steps"} closer than it is now`;
      detail.setDesc(`Down to ${how}: ${n.toLocaleString("en-GB")} tiles, about ${formatBytes(n * TYPICAL_TILE_BYTES)}.${maxZoom === deepest && deepest < 19 ? ` That is as deep as ${AREA_LIMIT.toLocaleString("en-GB")} tiles reach; zoom in for more.` : ""}`);
    };
    if (deepest > minZoom) {
      detail.addSlider((sl) =>
        sl
          .setLimits(minZoom, deepest, 1)
          .setValue(maxZoom)
          .onChange((v) => {
            maxZoom = v;
            tell();
          })
      );
    }
    tell();

    const progress = contentEl.createDiv({ cls: "brewin-atlas-offline-progress" });
    let button: ButtonComponent | null = null;
    const start = async () => {
      if (this.job) {
        this.job.stop = true;
        return;
      }
      const areas = plugin.savedAreas();
      const label = name.trim() || `Area ${areas.length + 1}`;
      const area: SavedArea = { name: label, area: now.area, minZoom, maxZoom, server: serverKey(plugin.settings.tileUrl), tiles: 0, saved: Date.now() };
      // Listed before it is fetched, so the cache does not drop its tiles to make room for themselves.
      plugin.setSavedAreas([...areas.filter((a) => a.name !== label), area]);
      const job: AreaJob = { done: 0, total: countTiles(now.area, minZoom, maxZoom), stop: false };
      this.job = job;
      button?.setButtonText("Stop");
      const { got, failed } = await saveTiles(plugin, area, job, () => progress.setText(`${job.done.toLocaleString("en-GB")} of ${job.total.toLocaleString("en-GB")}`));
      this.job = null;
      const others = plugin.savedAreas().filter((a) => a.name !== label);
      plugin.setSavedAreas(got > 0 ? [...others, { ...area, tiles: got }] : others);
      new Notice(
        got === 0
          ? `Nothing saved: the tile server didn't answer`
          : failed || job.stop
            ? `${label}: saved ${got.toLocaleString("en-GB")} of ${job.total.toLocaleString("en-GB")} tiles${failed ? " before the tile server stopped answering" : ""}`
            : `${label} is saved on this device`
      );
      if (this.modalEl.isConnected) await this.draw();
    };
    new Setting(contentEl).addButton((b) => {
      button = b.setButtonText("Save this area").setCta().onClick(() => void start());
    });
  }
}
