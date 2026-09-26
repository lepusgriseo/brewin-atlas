import { Notice, Plugin, TFile, WorkspaceLeaf } from "obsidian";

import { normalizeKey } from "./article";
import { AtlasStore } from "./atlasStore";
import { FALLBACK_CATEGORY, deriveCategory } from "./categories";
import { formatCoord } from "./coords";
import { isoDate } from "./dates";
import { FeedStore } from "./feedStore";
import { findIssues } from "./health";
import { HealthModal } from "./healthPanel";
import { ANALYTICS_VIEW_TYPE, AnalyticsView, LEGACY_INTEL_VIEW_TYPE } from "./analyticsView";
import { ATLAS_VIEW_TYPE, AtlasMapView } from "./mapView";
import { NewPlaceModal, createPlace } from "./noteCreator";
import { RELATIONS_VIEW_TYPE, RelationsView } from "./relationsView";
import { ConnectionsController } from "./connections/controller";
import { kShortestPaths } from "./connections/paths";
import { ConnectionsSettings } from "./connections/settings";
import { GraphPath, LinkGraph as EngineGraph, NoteInput as EngineNote } from "./connections/types";
import { BrewinAtlasSettings, migrateSettings } from "./settings";
import { BrewinAtlasSettingTab } from "./settingsTab";
import { LinkGraph, NodeId } from "./types";
import { CaptureUrlModal, captureUrl } from "./urlCapture";
import { buildWorldEngineGraph, toAtlasGraph } from "./worldGraph";

export default class BrewinAtlasPlugin extends Plugin {
  settings!: BrewinAtlasSettings;
  store!: AtlasStore;
  /** The world-feed snapshot (folded in from Brewin Intel) — a separate cache from the atlas
   *  one, since it reads a different set of folders and has nothing to do with pins or the graph. */
  feedStore!: FeedStore;
  /** The whole-vault link finder, folded in from the Brewin Links plugin. */
  connections!: ConnectionsController;
  /** The world graph in both shapes: Atlas's for drawing, the engine's for weighted routes. */
  private graphCache: { atlas: LinkGraph; engine: EngineGraph } | null = null;
  private entityPaths: Map<string, string> | null = null;
  private refreshQueued = false;

  async onload(): Promise<void> {
    await this.loadSettings();
    this.store = new AtlasStore(this.app, this.settings);
    this.feedStore = new FeedStore(this.app, this.settings);
    this.connections = new ConnectionsController(this, this.settings.connections, () => this.saveSettings());
    this.connections.register();

    this.registerView(ATLAS_VIEW_TYPE, (leaf: WorkspaceLeaf) => new AtlasMapView(leaf, this));
    this.registerView(RELATIONS_VIEW_TYPE, (leaf: WorkspaceLeaf) => new RelationsView(leaf, this));
    this.registerView(ANALYTICS_VIEW_TYPE, (leaf: WorkspaceLeaf) => new AnalyticsView(leaf, this));
    // A workspace saved before the dashboard became Analytics names the old view type; keeping it
    // registered lets that leaf reopen as the new view instead of showing "no view of type".
    this.registerView(LEGACY_INTEL_VIEW_TYPE, (leaf: WorkspaceLeaf) => new AnalyticsView(leaf, this));
    this.addRibbonIcon("map", "Brewin: atlas", () => void this.activateView());
    this.addRibbonIcon("git-fork", "Brewin: relations", () => void this.activateRelationsView());
    this.addRibbonIcon("bar-chart-2", "Brewin: analytics", () => void this.activateAnalyticsView());
    this.registerCommands();
    this.addSettingTab(new BrewinAtlasSettingTab(this.app, this));

    // Any edit can add, move or remove a pin, change the graph, or change what the feed reads.
    // All three snapshots read metadata only — no file contents — so a full rebuild costs
    // milliseconds; the debounce exists to avoid doing it once per keystroke.
    this.registerEvent(this.app.metadataCache.on("changed", () => this.queueRefresh()));
    this.registerEvent(this.app.metadataCache.on("resolved", () => this.queueRefresh()));
    this.registerEvent(this.app.vault.on("create", () => this.queueRefresh()));
    this.registerEvent(this.app.vault.on("delete", () => this.queueRefresh()));
    this.registerEvent(this.app.vault.on("rename", () => this.queueRefresh()));
  }

  onunload(): void {
    // Leaves are cleaned up by Obsidian; AtlasMapView.onClose tears down the Leaflet map.
  }

  private registerCommands(): void {
    this.addCommand({
      id: "brewin-atlas-open",
      name: "Open atlas",
      callback: () => void this.activateView(),
    });
    this.addCommand({
      id: "brewin-atlas-show-active",
      name: "Show active note on the map",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        const pinned = this.store.snapshot().pins.some((p) => p.path === file.path);
        if (!pinned) return false;
        if (!checking) void this.showOnMap(file.path);
        return true;
      },
    });
    this.addCommand({
      id: "brewin-atlas-health",
      name: "Show atlas health report",
      callback: () => this.showHealthReport(),
    });
    this.addCommand({
      id: "brewin-atlas-relations-open",
      name: "Open relations",
      callback: () => void this.activateRelationsView(),
    });
    this.addCommand({
      id: "brewin-atlas-relations-show-active",
      name: "Show relations for the active note",
      checkCallback: (checking) => {
        const path = this.app.workspace.getActiveFile()?.path;
        if (!path || !this.graph().nodes.has(path)) return false;
        if (!checking) void this.showRelationsFor(path);
        return true;
      },
    });
    this.addCommand({
      id: "brewin-atlas-intel-open",
      name: "Open analytics",
      callback: () => void this.activateAnalyticsView(),
    });
    this.addCommand({
      id: "brewin-atlas-intel-capture",
      name: "Add article from URL",
      callback: () => new CaptureUrlModal(this.app, (url) => void this.captureUrl(url)).open(),
    });
  }

  /**
   * The world graph — every note in `worldFolders` and every link between them — rebuilt lazily
   * after any vault change.
   *
   * Cached rather than rebuilt per call because the filter panel and the map both want it on
   * every render. It reads the same vault snapshot as the whole-vault link finder, so the two
   * graphs agree on what links where.
   */
  graph(): LinkGraph {
    return this.worldGraphs().atlas;
  }

  /**
   * Up to `worldPath.maxPaths` distinct routes between two world notes, cheapest first, weighted
   * by the hub penalty. `throughHubs` lifts the blocklist, for when it is the blocklist rather
   * than the vault that leaves two notes unconnected.
   */
  compareRoutes(from: NodeId, to: NodeId, throughHubs = false): GraphPath[] {
    const opts = throughHubs ? { ...this.settings.worldPath, excludedHubNotes: [] } : this.settings.worldPath;
    return kShortestPaths(this.worldGraphs().engine, from, to, opts);
  }

  private worldGraphs(): { atlas: LinkGraph; engine: EngineGraph } {
    if (!this.graphCache) {
      const engine = buildWorldEngineGraph(this.connections.graphStore.snapshot(), {
        folders: this.settings.worldFolders,
        hierarchyField: this.settings.hierarchyField,
        danglingHubThreshold: this.settings.worldDanglingHubThreshold,
      });
      this.graphCache = { atlas: toAtlasGraph(engine), engine };
    }
    return this.graphCache;
  }

  /**
   * The notes the world graph was built from, which keep what the graph discards: fields left
   * empty, and links to notes that were never written. Analytics reads gaps from these.
   */
  worldNotes(): EngineNote[] {
    const folders = this.settings.worldFolders.map((f) => f.replace(/\/+$/, ""));
    return this.connections.graphStore
      .snapshot()
      .notes.filter((n) => folders.some((root) => n.path === root + ".md" || n.path.startsWith(root + "/")));
  }

  /** Drop the cached snapshot and graph. Called when a setting changes what they would contain. */
  invalidate(): void {
    this.store.markDirty();
    this.graphCache = null;
    this.feedStore.markDirty();
    this.entityPaths = null;
    this.refreshViews();
  }

  private queueRefresh(): void {
    if (this.refreshQueued) return;
    this.refreshQueued = true;
    window.setTimeout(() => {
      this.refreshQueued = false;
      this.store.markDirty();
      this.graphCache = null;
      this.feedStore.markDirty();
      this.entityPaths = null;
      this.refreshViews();
    }, 250);
  }

  refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(ATLAS_VIEW_TYPE)) {
      const view = leaf.view;
      if (view instanceof AtlasMapView) view.refresh();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(RELATIONS_VIEW_TYPE)) {
      const view = leaf.view;
      if (view instanceof RelationsView) view.render();
    }
    for (const type of [ANALYTICS_VIEW_TYPE, LEGACY_INTEL_VIEW_TYPE]) {
      for (const leaf of this.app.workspace.getLeavesOfType(type)) {
        const view = leaf.view;
        if (view instanceof AnalyticsView) view.render();
      }
    }
  }

  async activateView(): Promise<AtlasMapView | null> {
    const existing = this.app.workspace.getLeavesOfType(ATLAS_VIEW_TYPE);
    if (existing.length > 0) {
      await this.app.workspace.revealLeaf(existing[0]);
      return existing[0].view instanceof AtlasMapView ? existing[0].view : null;
    }
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: ATLAS_VIEW_TYPE, active: true });
    return leaf.view instanceof AtlasMapView ? leaf.view : null;
  }

  async showOnMap(path: string): Promise<void> {
    const view = await this.activateView();
    view?.focusNote(path);
  }

  /** The relations view's "Show on map" — pushes its whole current neighbourhood into the map's
   *  own hop filter and switches over, rather than panning to a single pin. */
  async showFilterOnMap(path: string, hops: number): Promise<void> {
    const view = await this.activateView();
    view?.setFocusFilter(path, hops);
  }

  async activateRelationsView(): Promise<RelationsView | null> {
    const existing = this.app.workspace.getLeavesOfType(RELATIONS_VIEW_TYPE);
    if (existing.length > 0) {
      await this.app.workspace.revealLeaf(existing[0]);
      return existing[0].view instanceof RelationsView ? existing[0].view : null;
    }
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: RELATIONS_VIEW_TYPE, active: true });
    return leaf.view instanceof RelationsView ? leaf.view : null;
  }

  async showRelationsFor(path: string): Promise<void> {
    const view = await this.activateRelationsView();
    view?.setFocus(path);
  }

  async activateAnalyticsView(): Promise<void> {
    const existing = [
      ...this.app.workspace.getLeavesOfType(ANALYTICS_VIEW_TYPE),
      ...this.app.workspace.getLeavesOfType(LEGACY_INTEL_VIEW_TYPE),
    ];
    if (existing.length > 0) {
      await this.app.workspace.revealLeaf(existing[0]);
      return;
    }
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: ANALYTICS_VIEW_TYPE, active: true });
  }

  /** Entity key to note path, so a name in the feed can become a link to the note. */
  pathForEntity(key: string): string | null {
    if (!this.entityPaths) {
      this.entityPaths = new Map();
      for (const e of this.feedStore.snapshot().entities) {
        this.entityPaths.set(normalizeKey(e.title), e.path);
      }
    }
    return this.entityPaths.get(key) ?? null;
  }

  async captureUrl(url: string): Promise<void> {
    const today = isoDate(new Date()) ?? "1970-01-01";
    const file = await captureUrl(this.app, this.settings, this.feedStore.entityIndex(), url, today);
    if (!file) return;
    this.invalidate();
    await this.app.workspace.getLeaf(false).openFile(file);
  }

  /**
   * Write a dragged pin's new position back to its note.
   *
   * `processFrontMatter` is the supported way to do this, and it re-serialises the whole
   * frontmatter block — so a note whose `location` was written bare comes back quoted, and other
   * keys may be reordered. That is a visible diff on a note the user only meant to nudge, which
   * is why dragging is a setting and why the notice says what happened.
   */
  async writeCoord(path: string, lat: number, lon: number): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(`Brewin Atlas: ${path} is no longer in the vault`);
      return;
    }
    const value = formatCoord({ lat, lon });
    try {
      await this.app.fileManager.processFrontMatter(file, (fm) => {
        fm[this.settings.locationField] = value;
      });
      new Notice(`Moved ${file.basename} to ${value}`);
    } catch (err) {
      new Notice(`Brewin Atlas: could not update ${file.basename} — ${String(err)}`);
    }
    this.store.markDirty();
    this.refreshViews();
  }

  /** Right-click on the map → name it, pick a kind, and it lands in the matching folder. */
  createPlaceAt(lat: number, lon: number): void {
    new NewPlaceModal(this.app, this.settings.categories, { lat, lon }, (place) => {
      void (async () => {
        const file = await createPlace(this.app, this.settings, this.settings.templateFolder, place);
        if (!file) return;
        this.store.markDirty();
        this.graphCache = null;
        this.refreshViews();
        await this.app.workspace.getLeaf(false).openFile(file);
      })();
    }).open();
  }

  /** Read-only report of everything wrong with the data. Never repairs. */
  showHealthReport(): void {
    const issues = findIssues(this.store.snapshot().input, {
      locationField: this.settings.locationField,
      hierarchyField: this.settings.hierarchyField,
      categoryOf: (note) => deriveCategory(note, this.settings.categories),
      fallbackCategory: FALLBACK_CATEGORY,
    });
    new HealthModal(this.app, issues, (text) => void navigator.clipboard.writeText(text)).open();
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as Partial<BrewinAtlasSettings> | null;
    const legacy = loaded?.connections ? null : await this.readLegacyConnections();
    this.settings = migrateSettings(loaded, legacy);
  }

  /** The old Brewin Links plugin's settings, if this vault has them — read once, on migration. */
  private async readLegacyConnections(): Promise<Partial<ConnectionsSettings> | null> {
    const path = `${this.app.vault.configDir}/plugins/brewin-links/data.json`;
    try {
      return JSON.parse(await this.app.vault.adapter.read(path)) as Partial<ConnectionsSettings>;
    } catch {
      return null;
    }
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }
}
