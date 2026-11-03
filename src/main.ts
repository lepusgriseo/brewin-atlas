import { Notice, Plugin, TFile, WorkspaceLeaf, normalizePath } from "obsidian";

import { normalizeKey } from "./article";
import { AtlasStore } from "./atlasStore";
import { Route, parseRoutes } from "./routes";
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
import { inScope, scopeFolders } from "./scope";
import { isShown } from "./visibility";
import { SearchModal } from "./searchModal";
import { searchItems } from "./search";
import { categoryLabel } from "./categories";
import { Coord } from "./types";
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
  private worldNotes_: number | null = null;
  private routeCache = new Map<string, Promise<Route[]>>();
  /** Bumped whenever the route files must be read again; a map view compares it with what it drew. */
  routeVersion = 0;
  private refreshQueued = false;
  /** Folders whose edits can change a snapshot; recomputed when a setting changes them. */
  private scope: string[] = [];
  /** Set until Obsidian next finishes resolving links — after load, or after a file appears, goes or moves. */
  private awaitingResolve = true;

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
    // One way in. The home screen is the launcher — search, then Map / Relations / Analytics /
    // Connections — and every view keeps its own command for hotkeys and the phone toolbar.
    this.addRibbonIcon("map", "Brewin Atlas", () => void this.openHome());
    this.registerCommands();
    this.addSettingTab(new BrewinAtlasSettingTab(this.app, this));

    // Only an edit inside Atlas's folders can change a pin, an edge or the feed. Rebuilding every
    // open view after any edit anywhere — a day note, a task, a workout tally — cost a phone a
    // noticeable stall each time it was done. Creating, deleting or renaming any file still
    // counts, because that changes what links resolve to.
    this.scope = scopeFolders(this.settings);
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => {
        if (inScope(file.path, this.scope)) this.queueRefresh();
      })
    );
    this.registerEvent(
      this.app.metadataCache.on("resolved", () => {
        if (!this.awaitingResolve) return;
        this.awaitingResolve = false;
        this.queueRefresh();
      })
    );
    const structural = () => {
      this.awaitingResolve = true;
      this.queueRefresh();
    };
    // Route files are rebuilt outside Obsidian; when one changes or first appears, the routes are read again.
    const routeFileChanged = (file: { path: string }) => {
      if (!Object.values(this.settings.routeLayers).some((l) => normalizePath(l.path) === file.path)) return;
      this.dropRoutes();
      this.refreshViews();
    };
    this.registerEvent(this.app.vault.on("modify", routeFileChanged));
    this.registerEvent(this.app.vault.on("create", routeFileChanged));
    this.registerEvent(this.app.vault.on("create", structural));
    this.registerEvent(this.app.vault.on("delete", structural));
    this.registerEvent(this.app.vault.on("rename", structural));
    // A view refreshed while it sat in a background tab was only marked stale; draw it when it is seen.
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.renderStaleViews()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.renderStaleViews()));

    this.app.workspace.onLayoutReady(() => window.setTimeout(() => this.offerToRetireLegacyPlugins(), 4000));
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
    this.addCommand({ id: "brewin-atlas-home", name: "Open atlas home", callback: () => void this.openHome() });
    this.addCommand({ id: "brewin-atlas-find", name: "Find a place or topic…", callback: () => this.openSearch() });
    this.addCommand({ id: "brewin-atlas-add-place", name: "Add a place on the map", callback: () => void this.addPlace() });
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
        // A folder test, not `graph().nodes.has`: this runs every time the command palette opens,
        // and building the whole relations graph to decide whether to list one command made the
        // palette wait for it. Every note in a world folder is a node.
        const inWorld = !!path && this.settings.worldFolders.some((f) => path.startsWith(f.replace(/\/+$/, "") + "/"));
        if (!inWorld) return false;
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

  /**
   * The routes in a route file (cables, gas pipelines), read once and kept. A missing or unreadable file gives no
   * routes rather than an error: the map is still a map without them.
   */
  routes(file: string): Promise<Route[]> {
    const path = normalizePath(file);
    let cached = this.routeCache.get(path);
    if (!cached) {
      cached = this.app.vault.adapter
        .read(path)
        .then(parseRoutes)
        .catch(() => [] as Route[]);
      this.routeCache.set(path, cached);
    }
    return cached;
  }

  /** Forget the routes, so the next map refresh reads the files again. */
  dropRoutes(): void {
    this.routeCache.clear();
    this.routeVersion++;
  }

  /** How many notes the world folders hold — the home screen's "notes they relate to". */
  worldNoteCount(): number {
    if (this.worldNotes_ === null) {
      const roots = this.settings.worldFolders.map((f) => f.replace(/\/+$/, "") + "/");
      this.worldNotes_ = this.app.vault.getMarkdownFiles().filter((f) => roots.some((r) => f.path.startsWith(r))).length;
    }
    return this.worldNotes_;
  }

  /** Drop the cached snapshot and graph. Called when a setting changes what they would contain. */
  invalidate(): void {
    this.scope = scopeFolders(this.settings);
    this.dropCaches();
    this.refreshViews();
  }

  private dropCaches(): void {
    this.store.markDirty();
    this.graphCache = null;
    this.feedStore.markDirty();
    this.entityPaths = null;
    this.worldNotes_ = null;
  }

  /**
   * Coalesce a burst of edits into one redraw. The wait grows with what the last rebuild cost: when
   * Obsidian indexes thousands of new notes it reports each one, and a fixed 250 ms meant an open
   * map rebuilt its whole snapshot back to back until indexing ended. At three times the rebuild's
   * own length, rebuilding takes at most a quarter of the time while the burst lasts.
   */
  private queueRefresh(): void {
    if (this.refreshQueued) return;
    this.refreshQueued = true;
    window.setTimeout(() => {
      this.refreshQueued = false;
      this.dropCaches();
      this.refreshViews();
    }, Math.max(250, 3 * this.store.lastBuildMs));
  }

  /**
   * Redraw every open Atlas view that is on screen. One in a background tab is only marked stale
   * and drawn when it is next seen — Analytics' structure tab alone is a few hundred milliseconds,
   * which is a lot to spend on a tab nobody is looking at.
   */
  refreshViews(): void {
    for (const view of this.atlasViews()) {
      if (isShown(view.containerEl)) view.redraw();
      else view.stale = true;
    }
  }

  private renderStaleViews(): void {
    for (const view of this.atlasViews()) {
      if (view.stale && isShown(view.containerEl)) {
        view.stale = false;
        view.redraw();
      }
    }
  }

  private atlasViews(): Array<AtlasMapView | RelationsView | AnalyticsView> {
    const out: Array<AtlasMapView | RelationsView | AnalyticsView> = [];
    for (const type of [ATLAS_VIEW_TYPE, RELATIONS_VIEW_TYPE, ANALYTICS_VIEW_TYPE, LEGACY_INTEL_VIEW_TYPE]) {
      for (const leaf of this.app.workspace.getLeavesOfType(type)) {
        const view = leaf.view;
        if (view instanceof AtlasMapView || view instanceof RelationsView || view instanceof AnalyticsView) out.push(view);
      }
    }
    return out;
  }

  /** The Atlas view on its home screen — the launcher the ribbon opens. */
  async openHome(): Promise<void> {
    const view = await this.activateView();
    view?.showHome();
  }

  /** Every place and every other world note, for "Find a place or topic". */
  openSearch(): void {
    const s = this.settings;
    const items = searchItems(this.store.snapshot().pins, this.graph(), (id) => categoryLabel(id, s.categories));
    new SearchModal(this.app, items, (item) => {
      if (item.kind === "place") void this.revealPlace(item.id);
      else void this.showRelationsFor(item.id);
    }).open();
  }

  /** Fly to a place and open its card, clearing filters first if they would hide it. */
  async revealPlace(path: string): Promise<void> {
    const view = await this.activateView();
    view?.revealPin(path);
  }

  /** Put a note on the map: tap where it is, then save. `start` is where the marker begins. */
  async placeOnMap(path: string, title: string, start: Coord | null): Promise<void> {
    const view = await this.activateView();
    view?.startPlacing({ title, start, onSave: (c) => void this.writeCoord(path, c.lat, c.lon, "Placed") });
  }

  /** A new place: put the marker where it goes, then name it. */
  async addPlace(): Promise<void> {
    const view = await this.activateView();
    view?.startPlacing({ title: "the new place", start: null, onSave: (c) => this.createPlaceAt(c.lat, c.lon) });
  }

  // ── The map's position, per device ──────────────────────────────────────

  private static readonly VIEWPORT_KEY = "brewin-atlas-viewport";

  viewport(): { centre: Coord; zoom: number } | null {
    try {
      const v = this.app.loadLocalStorage(BrewinAtlasPlugin.VIEWPORT_KEY) as { centre?: Coord; zoom?: number } | null;
      return v?.centre && typeof v.zoom === "number" ? { centre: v.centre, zoom: v.zoom } : null;
    } catch {
      return null;
    }
  }

  saveViewport(centre: Coord, zoom: number): void {
    try {
      this.app.saveLocalStorage(BrewinAtlasPlugin.VIEWPORT_KEY, { centre, zoom });
    } catch {
      /* private storage unavailable: the map simply opens at the world view next time */
    }
  }

  // ── The plugins Atlas replaced ───────────────────────────────────────────

  /**
   * Brewin Links and Brewin Intel became parts of Atlas. Left on, each indexes the vault again at
   * every start and adds its own panels. Offer, once per load until answered, to switch them off —
   * through Obsidian's own plugin manager, so community-plugins.json is never edited behind its back.
   */
  private offerToRetireLegacyPlugins(): void {
    if (this.settings.legacyPluginsKept) return;
    const manager = (this.app as unknown as { plugins?: LegacyPluginManager }).plugins;
    const on = (["brewin-links", "brewin-intel"] as const).filter((id) => manager?.enabledPlugins?.has(id));
    if (!manager || on.length === 0) return;
    const names = on.map((id) => (id === "brewin-links" ? "Brewin Links" : "Brewin Intel")).join(" and ");
    let notice: Notice | null = null;
    const body = createFragment((f) => {
      // One block, so the text and its buttons stack whatever layout the notice itself uses.
      const box = f.createDiv({ cls: "brewin-atlas-notice" });
      box.createDiv({
        text: `${names} ${on.length === 1 ? "is" : "are"} still on. Atlas does ${on.length === 1 ? "that job" : "both jobs"} now, so your vault is indexed twice every time Obsidian starts.`,
      });
      const row = box.createDiv({ cls: "brewin-atlas-notice-actions" });
      const off = row.createEl("button", { cls: "mod-cta", text: "Switch off" });
      const keep = row.createEl("button", { text: "Keep them" });
      off.addEventListener("click", () => {
        void (async () => {
          for (const id of on) await manager.disablePluginAndSave(id);
          this.connections.registerLegacyView();
          notice?.hide();
          new Notice(`${names} switched off. Their notes and settings are untouched; turn them back on any time in Community plugins.`, 8000);
        })();
      });
      keep.addEventListener("click", () => {
        this.settings.legacyPluginsKept = true;
        void this.saveSettings();
        notice?.hide();
      });
    });
    notice = new Notice(body, 0);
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
    await this.revealPlace(path);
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
  async writeCoord(path: string, lat: number, lon: number, verb = "Moved"): Promise<void> {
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
      new Notice(`${verb} ${file.basename} at ${value}`);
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

  /** Report of everything wrong with the data. It never writes by itself: placing is a tap on the map. */
  showHealthReport(): void {
    const issues = findIssues(this.store.snapshot().input, {
      locationField: this.settings.locationField,
      hierarchyField: this.settings.hierarchyField,
      categoryOf: (note) => deriveCategory(note, this.settings.categories),
      fallbackCategory: FALLBACK_CATEGORY,
    });
    new HealthModal(this.app, issues, {
      copy: (text) => void navigator.clipboard.writeText(text),
      place: (issue) => void this.placeOnMap(issue.path, issue.title, issue.suggestion ?? null),
    }).open();
  }

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as (Partial<BrewinAtlasSettings> & { lastCentre?: Coord | null; lastZoom?: number | null }) | null;
    const legacy = loaded?.connections ? null : await this.readLegacyConnections();
    // The viewport used to live here; carry it into this device's local storage before the
    // migration drops it, so the first open after updating lands where the map was left.
    if (loaded?.lastCentre && typeof loaded.lastZoom === "number" && !this.viewport()) {
      this.saveViewport(loaded.lastCentre, loaded.lastZoom);
    }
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

/** Obsidian's plugin manager, which is not in the public API but has been stable for years. */
interface LegacyPluginManager {
  enabledPlugins?: Set<string>;
  disablePluginAndSave(id: string): Promise<void>;
}
