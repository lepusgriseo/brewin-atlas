import { getAllTags, Menu, parseYaml, stringifyYaml, Platform, Notice, Plugin, TFile, WorkspaceLeaf, normalizePath } from "obsidian";

import { normalizeKey } from "./article";
import { AtlasStore } from "./atlasStore";
import { DataPinSource } from "./dataSource";
import { Chokepoint, chokepoints, deadRoutes, Net, netOf } from "./chokepoints";
import { CHOKEPOINT_KM } from "./analyticsView";
import { Answer, answer } from "./atlasPredicates";
import { AtlasQuery, parseQuery, selectPins } from "./atlasQuery";
import { SavedQueryModal } from "./savedQueries";
import { MapTheme, nextMapTheme, parseMapTheme } from "./mapTheme";
import { Updates } from "./updatesHost";
import { MapCacheStore } from "./mapCacheStore";
import { folderFiles } from "./relations/files";
import { CARD_FIELDS } from "./pinState";
import { ROUTE_FIELDS } from "./routes";
import { Dashboard, dashboardJob } from "./dashboard";
import type { Place } from "./shell";
import { describe } from "./trust";
import type { AgeContext } from "./scenarioAge";
import { CheckModal, SpotCheckModal } from "./checkModal";
import { checkChanges, logLine, sampleOf, setSpotCheck, spotCheckLine, Verdict } from "./checking";
import { entryFor, NO_SOURCES, parseSources, SourceEntry, SourceRegister } from "./sources";
import { NO_RULES, parseTrustRules, shortTrust, sourceOf, trustOf, TrustRules } from "./trust";
import { yamlBlocks } from "./relations/vocabulary";
import { trustReport, TrustRecord, TrustReport } from "./trustReport";
import { cardRelations, RelationsListModal } from "./relations/panel";
import { RelationService } from "./relations/service";
import { DataDetailsModal } from "./dataDetails";
import { AtlasBlock } from "./atlasBlock";
import { CountryBlock } from "./countryBlock";
import { CountryStore } from "./countryStore";
import { DataviewLike, pagesWithData } from "./dataviewApi";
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
import { EXPLORE_VIEW_TYPE, ExploreView } from "./exploreView";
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
import { OfflineModal } from "./areaSaver";
import { MapViewModal, SearchModal } from "./searchModal";
import { FindIndex, FindItem, FindKind, remember } from "./search";
import { categoryLabel } from "./categories";
import { Scenario } from "./scenario";
import { PickModal, ScenarioModal } from "./scenarioModal";
import { ScenarioRunner } from "./scenarioRunner";
import { AskRunner } from "./askRunner";
import { QuestionRunner } from "./questionRunner";
import { AskModal } from "./askModal";
import { Named as Target, noteName, noteText, ScenarioSpec } from "./scenarioSpec";
import { Coord, Pin } from "./types";
import { buildWorldEngineGraph, toAtlasGraph } from "./worldGraph";
import { notesInAll } from "./notesIn";
import { Digest, PlaceNames, addDays, buildDigest, digestName, digestNote, weekStart, weeksWithNews } from "./digest";
import { countLinks, pinsLinking } from "./pinLinks";
import { GuideModal } from "./guide";
import { TileStore } from "./tileStore";
import { SavedArea } from "./tiles";


export default class BrewinAtlasPlugin extends Plugin {
  settings!: BrewinAtlasSettings;
  store!: AtlasStore;
  countries!: CountryStore;
  data!: DataPinSource;
  relations!: RelationService;
  mapCache!: MapCacheStore;
  private cacheTimer: number | null = null;
  private loadedAt = 0;
  /** Milliseconds from the plugin loading to each stage, the first time each is reached. */
  private timings = new Map<string, number>();
  /** From the trust rules note; until it is read, states still work and nothing is called stale. */
  trustRules: TrustRules = NO_RULES;
  sources: SourceRegister = NO_SOURCES;
  scenarios = new ScenarioRunner(this);
  asker = new AskRunner(this);
  updates = new Updates(this);
  questions = new QuestionRunner(this);
  /**
   * For other plugins and scripts. `pages(dv, folder)` gives a Dataview script the pins under a folder, notes and data
   * pins alike (see dataviewApi.ts); `pins()` the map's pins.
   */
  api = {
    pages: async (dv: DataviewLike, folder: string): Promise<unknown> => {
      await this.store.prepare();
      return pagesWithData(dv, folder, this.store.snapshot().pins, {
        resolve: (link, from) => this.app.metadataCache.getFirstLinkpathDest(link, from)?.path ?? null,
        mtime: (path) => this.data.get(path)?.mtime ?? 0,
      });
    },
    pins: async (): Promise<Pin[]> => {
      await this.store.prepare();
      return this.store.snapshot().pins;
    },
    /** "verified", "sourced" or "unverified" (with ", stale") for a Dataview page or any frontmatter. */
    trust: (page: Record<string, unknown>): string =>
      shortTrust(trustOf(page, this.trustRules, new Date().toISOString().slice(0, 10), this.sources)),
    /**
     * How old a record is, for a script or a block: its source, the date its facts were true, when it was fetched,
     * when a person checked it, and a line of words. Takes a note path, a data pin's path or frontmatter.
     */
    trustOf: (what: string | Record<string, unknown>) => {
      const fm = typeof what === "string" ? this.frontmatterAt(what) : what;
      const t = trustOf(fm, this.trustRules, new Date().toISOString().slice(0, 10), this.sources);
      return {
        state: t.state, source: t.sourceName, asOf: t.asOf, asOfMonths: t.asOfMonths, fetched: t.fetched, checked: t.checked,
        stale: t.stale, refreshDue: t.refreshDue, line: describe(t),
      };
    },
    /** Resolves once the pins (data pins included) have been read; after it, `pagesNow` answers at once. */
    ready: (): Promise<void> => this.store.prepare(),
    /** `pages` without waiting, for use inside a script's callbacks once `ready()` has resolved. */
    pagesNow: (dv: DataviewLike, folder: string): unknown =>
      pagesWithData(dv, folder, this.store.snapshot().pins, {
        resolve: (link, from) => this.app.metadataCache.getFirstLinkpathDest(link, from)?.path ?? null,
        mtime: (path) => this.data.get(path)?.mtime ?? 0,
      }),
  };
  /** The world-feed snapshot (folded in from Brewin Intel) — a separate cache from the atlas
   *  one, since it reads a different set of folders and has nothing to do with pins or the graph. */
  feedStore!: FeedStore;
  /** The whole-vault link finder, folded in from the Brewin Links plugin. */
  connections!: ConnectionsController;
  /** The map tiles kept on this device. */
  tiles = new TileStore(
    () => this.settings.tileCacheMb * 1_000_000,
    () => this.savedAreas()
  );
  /** The world graph in both shapes: Atlas's for drawing, the engine's for weighted routes. */
  private graphCache: { atlas: LinkGraph; engine: EngineGraph } | null = null;
  /** The headline names of the pins, for the digest: kept until the pins change. */
  private placeNames: { pins: Pin[]; names: PlaceNames } | null = null;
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
    // Pins kept as data are read when the map first needs them; when they arrive, every view draws again with them.
    this.data = new DataPinSource(this.app, () => this.settings.atlasFolder, () => {
      this.dropCaches();
      this.refreshViews();
    });
    this.store = new AtlasStore(this.app, this.settings, this.data);
    this.countries = new CountryStore(this.app, () => this.settings.countryFiguresFolder);
    for (const on of ["modify", "create", "delete"] as const) this.registerEvent(this.app.vault.on(on as "modify", (f) => this.countries.changed(f)));
    this.relations = new RelationService(this.app, () => this.settings, `${this.manifest.dir}/index`);
    this.registerRelations();
    this.registerMapCache();
    this.app.workspace.onLayoutReady(() => void this.loadTrustRules());
    this.registerEvent(
      this.app.metadataCache.on("changed", (f) => {
        if (f.basename === this.settings.trustNote || f.basename === this.settings.sourcesNote) void this.loadTrustRules();
      })
    );
    this.feedStore = new FeedStore(this.app, this.settings);
    this.connections = new ConnectionsController(this, this.settings.connections, () => this.saveSettings());
    this.connections.register();

    this.registerView(ATLAS_VIEW_TYPE, (leaf: WorkspaceLeaf) => new AtlasMapView(leaf, this));
    this.registerView(RELATIONS_VIEW_TYPE, (leaf: WorkspaceLeaf) => new RelationsView(leaf, this));
    this.registerView(EXPLORE_VIEW_TYPE, (leaf: WorkspaceLeaf) => new ExploreView(leaf, this));
    this.registerView(ANALYTICS_VIEW_TYPE, (leaf: WorkspaceLeaf) => new AnalyticsView(leaf, this));
    // A workspace saved before the dashboard became Analytics names the old view type; keeping it
    // registered lets that leaf reopen as the new view instead of showing "no view of type".
    this.registerView(LEGACY_INTEL_VIEW_TYPE, (leaf: WorkspaceLeaf) => new AnalyticsView(leaf, this));
    // One way in. The home screen is the launcher — search, then Map / Relations / Analytics /
    // Connections — and every view keeps its own command for hotkeys and the phone toolbar.
    this.addRibbonIcon("map", "Brewin Atlas", () => void this.openHome());
    this.registerCommands();
    this.app.workspace.onLayoutReady(() => void this.primeCompanies());
    // A note's own menu: a company's, or a place's.
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file, source) => {
        if (!(file instanceof TFile) || file.extension !== "md" || source === "brewin-atlas") return;
        const company = this.companyPaths.has(file.path);
        const place = file.path.startsWith(this.settings.atlasFolder.replace(/\/+$/, "") + "/");
        if (!company && !place) return;
        menu.addItem((i) => i.setTitle("What if…").setIcon("help-circle").onClick(() => (company ? this.whatIfCompany(file) : this.whatIfPlace(file.path))));
      })
    );
    this.addSettingTab(new BrewinAtlasSettingTab(this.app, this));
    // Lists and counts of pins inside notes, for what Dataview cannot see (the pins kept as data).
    this.registerMarkdownCodeBlockProcessor("brewin-atlas", (source, el, ctx) => {
      ctx.addChild(new AtlasBlock(el, this, source, ctx.sourcePath));
    });
    this.registerMarkdownCodeBlockProcessor("brewin-atlas-country", (source, el, ctx) => {
      ctx.addChild(new CountryBlock(el, this, source, ctx.sourcePath));
    });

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
      const hit = (l: { path: string }) => {
        const p = normalizePath(l.path);
        return p === file.path || file.path.startsWith(p + "/");
      };
      if (!Object.values(this.settings.routeLayers).some(hit)) return;
      this.dropRoutes();
      this.refreshViews();
    };
    this.registerEvent(this.app.vault.on("modify", routeFileChanged));
    this.registerEvent(this.app.vault.on("create", routeFileChanged));
    this.registerEvent(this.app.vault.on("create", structural));
    // The data files are not notes, so Obsidian's metadata events never mention them.
    const dataFileChanged = (file: { path: string }, oldPath?: string) => {
      if (!this.data.isDataFile(file.path) && !(oldPath && this.data.isDataFile(oldPath))) return;
      this.data.markDirty();
      this.queueRefresh();
    };
    this.registerEvent(this.app.vault.on("modify", (f) => dataFileChanged(f)));
    this.registerEvent(this.app.vault.on("create", (f) => dataFileChanged(f)));
    this.registerEvent(this.app.vault.on("delete", (f) => dataFileChanged(f)));
    this.registerEvent(this.app.vault.on("rename", (f, old) => dataFileChanged(f, old)));
    // Following a link to a data pin by its path (a Dataview table's, say) makes Obsidian create an empty note there,
    // which would hide the pin. Give the new note the pin's own text instead, as "Make a note" would.
    this.registerEvent(
      this.app.vault.on("create", (f) => {
        if (!(f instanceof TFile) || f.extension !== "md" || !this.data.has(f.path)) return;
        window.setTimeout(() => void this.fillFromData(f), 50);
      })
    );
    this.registerEvent(this.app.vault.on("delete", structural));
    this.registerEvent(this.app.vault.on("rename", structural));
    // A view refreshed while it sat in a background tab was only marked stale; draw it when it is seen.
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.renderStaleViews()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.renderStaleViews()));

    this.app.workspace.onLayoutReady(() => window.setTimeout(() => this.offerToRetireLegacyPlugins(), 4000));
    // Once, and only after the opening rush: reading the pins' names is work a starting phone does not need.
    // Writing it reads every pin, which a phone should not do unasked.
    if (this.settings.digestAuto && !Platform.isMobile) {
      this.app.workspace.onLayoutReady(() => this.register(clearing(window.setTimeout(() => void this.autoDigest(), 60_000))));
    }
  }

  onunload(): void {
    // Leaves are cleaned up by Obsidian; AtlasMapView.onClose tears down the Leaflet map.
    void this.tiles.close();
  }

  /** Keep the saved relation index in step with the vault, once one has been built. */
  private registerRelations(): void {
    const touch = (f: { path: string }, old?: string) => {
      this.relations.touch(f.path);
      if (old) this.relations.touch(old);
    };
    // Obsidian's own events only, after the opening rush, so a start is not read as every file being new.
    this.app.workspace.onLayoutReady(() => {
      this.registerEvent(this.app.metadataCache.on("changed", (f) => touch(f)));
      this.registerEvent(this.app.vault.on("modify", (f) => f.path.endsWith(".json") && touch(f)));
      this.registerEvent(this.app.vault.on("create", (f) => touch(f)));
      this.registerEvent(this.app.vault.on("delete", (f) => touch(f)));
      this.registerEvent(this.app.vault.on("rename", (f, old) => touch(f, old)));
      this.register(clearing(window.setTimeout(() => void this.relations.catchUp(), 30_000)));
    });
    this.register(() => this.relations.stop());
    this.addCommand({
      id: "relations-rebuild",
      name: "Rebuild the relation index",
      checkCallback: (checking) => {
        if (!Platform.isDesktopApp) return false;
        if (!checking) void this.relations.rebuild();
        return true;
      },
    });
    this.addCommand({
      id: "relations-typed",
      name: "Typed relations of the open note",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) this.showTypedRelations(file.path);
        return true;
      },
    });
  }

  cardRelations(path: string, el: HTMLElement, year?: number): Promise<void> {
    return cardRelations(el, this.relations, path, (id) => this.showTypedRelations(id), year);
  }

  showTypedRelations(id: string): void {
    new RelationsListModal(this.app, this.relations, id, {
      openNote: (path) => void this.openOrMake(path, false),
      showOnMap: (path) => void this.revealPlace(path),
      // Asked of what is already built: opening a list should not read every pin.
      isPlace: (path) =>
        this.data.has(path) || this.app.metadataCache.getCache(path)?.frontmatter?.[this.settings.locationField] != null,
    }).open();
  }

  /** The Trust tab's figures, over every note Atlas reads and every data record. */
  async trustReport(today: string): Promise<TrustReport> {
    await this.loadTrustRules();
    const records = await this.trustRecords();
    const links = new Map<string, number>();
    for (const targets of Object.values(this.app.metadataCache.resolvedLinks)) {
      for (const target of Object.keys(targets)) links.set(target, (links.get(target) ?? 0) + 1);
    }
    return trustReport(records, this.trustRules, today, await this.relations.degrees(), links, 50, this.sources);
  }

  /** Every note Atlas reads and every data record, as the Trust tab and a spot check see them. */
  private async trustRecords(): Promise<TrustRecord[]> {
    await this.data.load();
    const records: TrustRecord[] = [];
    const seen = new Set<string>();
    for (const file of notesInAll(this.app, scopeFolders(this.settings))) {
      seen.add(file.path);
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
      records.push({ path: file.path, title: file.basename, fm, data: false });
    }
    for (const entry of this.data.all()) {
      if (!seen.has(entry.path)) records.push({ path: entry.path, title: entry.record.name, fm: entry.record.fm, data: true });
    }
    return records;
  }

  /** The window for "Mark as checked", on a note or a data pin. */
  checkRecord(path: string, title: string, onDone: () => void = () => undefined): void {
    new CheckModal(this.app, this, path, title, onDone).open();
  }

  /**
   * Write that a person compared this record with its source. A data pin gets its note first, because the data files
   * are rewritten whenever a layer is rebuilt. Returns what went wrong, or null.
   */
  async markChecked(path: string, against: string): Promise<string | null> {
    const file = this.app.vault.getAbstractFileByPath(path) ?? (this.data.has(path) ? await this.makeNote(path) : null);
    if (!(file instanceof TFile)) return `${path} is no longer in the vault`;
    const today = isoDate(new Date()) ?? "1970-01-01";
    let problem: string | null = null;
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      const r = checkChanges(fm, today, against);
      if (!r.ok) problem = r.reason;
      else Object.assign(fm, r.set);
    });
    return problem;
  }

  /** Ten records (or `n`) chosen at random from one source. */
  async spotCheckSample(entry: SourceEntry, n = 10): Promise<TrustRecord[]> {
    const all = (await this.trustRecords()).filter((r) => sourceOf(r.fm) !== "" && entryFor(this.sources, sourceOf(r.fm))?.id === entry.id);
    return sampleOf(all, n, Date.now());
  }

  async spotCheck(entry: SourceEntry, onDone: () => void): Promise<void> {
    const sample = await this.spotCheckSample(entry);
    new SpotCheckModal(this.app, this, entry, sample, onDone).open();
  }

  /** Put a spot check's result in the register and the log. It marks nothing as verified. Returns what went wrong, or null. */
  async recordSpotCheck(entry: SourceEntry, verdicts: Verdict[], misses: string[]): Promise<string | null> {
    const date = isoDate(new Date()) ?? "1970-01-01";
    const result = spotCheckLine(verdicts, date);
    const register = this.app.metadataCache.getFirstLinkpathDest(this.settings.sourcesNote, "");
    if (!register) return `there is no note called ${this.settings.sourcesNote}`;
    let found = true;
    await this.app.vault.process(register, (text) => {
      const out = setSpotCheck(text, entry.id, result.line);
      found = out !== null;
      return out ?? text;
    });
    if (!found) return `${entry.id} is not in the ${this.settings.sourcesNote} note`;
    const folder = register.parent?.path ?? "";
    const logPath = normalizePath(`${folder}/Spot checks.md`);
    const line = logLine(date, entry.name, result, verdicts.length, misses);
    const log = this.app.vault.getFileByPath(logPath);
    if (log) await this.app.vault.process(log, (text) => `${text.replace(/\n*$/, "")}\n${line}\n`);
    else await this.app.vault.create(logPath, `---\nup: "[[Atlas Schema]]"\n---\n# Spot checks\nEach is a sample of one source, compared by hand with it. Nothing here marks a record verified.\n\n${line}\n`);
    await this.loadTrustRules();
    new Notice(`Brewin Atlas: ${entry.name}: ${result.line}`);
    return null;
  }

  async loadTrustRules(): Promise<void> {
    const file = this.app.metadataCache.getFirstLinkpathDest(this.settings.trustNote, "");
    if (file) {
      const blocks = yamlBlocks(await this.app.vault.cachedRead(file));
      this.trustRules = parseTrustRules(blocks.map((b) => parseYaml(b) as unknown));
    }
    const register = this.app.metadataCache.getFirstLinkpathDest(this.settings.sourcesNote, "");
    if (register) {
      const blocks = yamlBlocks(await this.app.vault.cachedRead(register));
      this.sources = parseSources(blocks.map((b) => parseYaml(b) as unknown));
    }
  }

  /** What the age of evidence is worked out from: the notes, the trust rules and the sources register. */
  ageContext(): AgeContext {
    return { fmOf: (path) => this.findFrontmatter(path), today: isoDate(new Date()) ?? "1970-01-01", rules: this.trustRules, register: this.sources };
  }

  /** A note's frontmatter, or a data pin's saved fields, by path. */
  frontmatterAt(path: string): Record<string, unknown> {
    return this.findFrontmatter(path) ?? {};
  }

  /** Like `frontmatterAt`, but undefined when there is no such note or data pin, so a missing record is not read as an undated one. */
  findFrontmatter(path: string): Record<string, unknown> | undefined {
    const file = this.app.vault.getFileByPath(path);
    if (file) return this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    return this.data.get(path)?.record.fm;
  }

  private registerMapCache(): void {
    this.loadedAt = performance.now();
    this.mapCache = new MapCacheStore(folderFiles(this.app, `${this.manifest.dir}/mapcache`));
    this.store.onBuilt = () => {
      this.timing("every pin read");
      // Only a computer writes it, and only once things have settled.
      if (!Platform.isDesktopApp || !this.data.isLoaded()) return;
      if (this.cacheTimer !== null) window.clearTimeout(this.cacheTimer);
      this.cacheTimer = window.setTimeout(() => void this.writeMapCache(), 10_000);
    };
    this.register(() => {
      if (this.cacheTimer !== null) window.clearTimeout(this.cacheTimer);
    });
    this.addCommand({
      id: "load-times",
      name: "How long the map took to load",
      callback: () => {
        const lines = [...this.timings].map(([what, ms]) => `${what}: ${(ms / 1000).toFixed(1)} s`);
        new Notice(lines.length ? `Since Atlas started\n${lines.join("\n")}` : "Nothing has been loaded yet.", 15_000);
      },
    });
  }

  timing(stage: string): void {
    if (!this.timings.has(stage)) this.timings.set(stage, performance.now() - this.loadedAt);
  }

  private counted: { pins: Pin[]; dashboard: Dashboard } | null = null;
  private counting: { pins: Pin[]; job: Promise<Dashboard> } | null = null;

  /** The home screen's figures for the pins as they are now, if they have been worked out. */
  dashboardNow(): Dashboard | null {
    return this.store.isReady() && this.counted?.pins === this.store.snapshot().pins ? this.counted.dashboard : null;
  }

  /** Those figures, worked out a slice at a time. */
  async dashboard(): Promise<Dashboard> {
    await this.store.prepare();
    const { pins } = this.store.snapshot();
    if (this.counted?.pins === pins) return this.counted.dashboard;
    if (this.counting?.pins !== pins) {
      const run = async (): Promise<Dashboard> => {
        const job = dashboardJob(pins, this.settings.categories, new Date().getFullYear());
        for (;;) {
          const step = job.next();
          if (step.done) {
            this.counted = { pins, dashboard: step.value };
            this.counting = null;
            return step.value;
          }
          await new Promise((r) => window.setTimeout(r, 0));
        }
      };
      this.counting = { pins, job: run() };
    }
    return this.counting.job;
  }

  /** The navigation bar's buttons. */
  async goTo(place: Place): Promise<void> {
    if (place === "home") await this.openHome();
    else if (place === "explore") await this.openExplore();
    else if (place === "map") await this.openMap();
    else if (place === "relations") await this.activateRelationsView();
    else await this.activateAnalyticsView();
  }

  private async writeMapCache(): Promise<void> {
    if (!this.store.isReady()) return;
    const { pins } = this.store.snapshot();
    const keep = [
      ...new Set([
        ...CARD_FIELDS.map((f) => f.key),
        ...this.settings.facetFields,
        ...ROUTE_FIELDS,
        ...Object.values(this.trustRules.fields).flat(),
        "source", "verified", "reviewed", "trust",
      ]),
    ];
    try {
      await this.mapCache.update(pins, keep, this.settings.clusterRadius, await this.dashboard(), () =>
        new Promise((r) => window.setTimeout(r, 0))
      );
    } catch (err) {
      console.error("Brewin Atlas: map cache", err);
    }
  }

  /** A query's harder questions, asked with what the vault knows. */
  async answer(pins: Pin[], all: Pin[], q: AtlasQuery, here: string): Promise<Answer> {
    const titles = new Map<string, string>();
    for (const p of all) if (!titles.has(p.title.toLowerCase())) titles.set(p.title.toLowerCase(), p.path);
    const lifecycle = await this.lifecycle();
    return answer(pins, all, q, {
      resolve: (name) =>
        this.app.metadataCache.getFirstLinkpathDest(name, here)?.path ?? titles.get(name.toLowerCase()) ?? `name:${name.toLowerCase()}`,
      reach: (starts, hops, depth) => this.relations.reach(starts, hops, depth),
      route: async (path) => {
        const out: Coord[][] = [];
        for (const layer of Object.values(this.settings.routeLayers)) {
          for (const r of await this.routes(layer.path)) if (r.note === path) out.push(...r.parts);
        }
        return out;
      },
      lifecycle: (status) => lifecycle.get(status.toLowerCase()) ?? null,
      timeFields: this.settings.timeFields,
    });
  }

  /** Status spelling → lifecycle state, from the schema note. */
  private async lifecycle(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const file = this.app.metadataCache.getFirstLinkpathDest(this.settings.lifecycleNote, "");
    if (!file) return out;
    for (const block of yamlBlocks(await this.app.vault.cachedRead(file))) {
      const states = (parseYaml(block) as { states?: Record<string, unknown> } | null)?.states;
      for (const [state, spellings] of Object.entries(states ?? {})) {
        if (Array.isArray(spellings)) for (const s of spellings) out.set(String(s).toLowerCase(), state);
      }
    }
    return out;
  }

  /** The notes tagged `AtlasQuery`: each is a saved question, its first block the question itself. */
  private savedQueries(): TFile[] {
    return this.app.vault.getMarkdownFiles().filter((f) => {
      const cache = this.app.metadataCache.getFileCache(f);
      return !!cache && (getAllTags(cache) ?? []).includes("#AtlasQuery");
    });
  }

  pickSavedQuery(): void {
    const files = this.savedQueries();
    if (!files.length) {
      new Notice("No saved queries yet. Tag a note AtlasQuery and put a brewin-atlas block in it.");
      return;
    }
    new SavedQueryModal(this.app, files, (file) => void this.showQuery(file)).open();
  }

  /** Run a saved query and draw what it finds as the map's only pins. */
  async showQuery(file: TFile): Promise<void> {
    const source = /```brewin-atlas\r?\n([\s\S]*?)```/.exec(await this.app.vault.cachedRead(file))?.[1];
    if (source === undefined) {
      new Notice(`${file.basename} has no brewin-atlas block`);
      return;
    }
    const { query: q, errors } = parseQuery(source);
    if (errors.length) {
      new Notice(`${file.basename}: ${errors.join("; ")}`);
      return;
    }
    new Notice(`Running “${file.basename}”…`);
    await this.store.prepare();
    const all = this.store.snapshot().pins;
    const atlas = this.settings.atlasFolder.replace(/\/+$/, "") + "/";
    const folderOf = (p: Pin) => (p.path.startsWith(atlas) ? p.path.slice(atlas.length, p.path.lastIndexOf("/")) : "");
    const got = await this.answer(selectPins(all, q, file.path, folderOf), all, q, file.path);
    if (got.errors.length || !got.pins.length) {
      new Notice(`${file.basename}: ${got.errors.join("; ") || "nothing matches"}`);
      return;
    }
    await this.showOnlyOnMap(file.basename, got.pins);
  }

  /** The networks and what passes each chokepoint, for the Chokepoints tab. */
  async exposure(): Promise<{ chokepoints: Chokepoint[]; nets: { cables: Net; pipelines: Net } }> {
    await this.store.prepare();
    const { pins } = this.store.snapshot();
    const routes: Record<string, Route[]> = {};
    for (const id of ["cables", "gas", "oil", "shipping"]) {
      const layer = this.settings.routeLayers[id];
      if (layer?.path) routes[id] = await this.routes(layer.path);
    }
    const cables = netOf(pins, "Cables", deadRoutes(routes.cables ?? []));
    const pipelines = netOf(pins, "Pipelines", deadRoutes([...(routes.gas ?? []), ...(routes.oil ?? [])]));
    const points = pins.filter((p) => p.category === "chokepoint");
    return { chokepoints: chokepoints(points, routes, cables, CHOKEPOINT_KM), nets: { cables, pipelines } };
  }

  /** Draw just these places. */
  async showPaths(label: string, paths: string[]): Promise<void> {
    await this.store.prepare();
    const wanted = new Set(paths);
    await this.showOnlyOnMap(label, this.store.snapshot().pins.filter((p) => wanted.has(p.path)));
  }

  /** Open the Updates tab and read the feed into it. */
  async reviewFeed(): Promise<void> {
    this.settings.analytics.lastTab = "updates";
    await this.saveSettings();
    await this.activateAnalyticsView();
    this.redrawUpdates();
    await this.updates.find();
  }

  redrawUpdates(): void {
    if (this.settings.analytics.lastTab !== "updates") return;
    for (const leaf of this.app.workspace.getLeavesOfType(ANALYTICS_VIEW_TYPE)) {
      if (leaf.view instanceof AnalyticsView) leaf.view.redraw();
    }
  }

  private registerCommands(): void {
    this.addCommand({ id: "feed-proposals", name: "Feed: review proposed changes", callback: () => void this.reviewFeed() });
    this.addCommand({ id: "what-if", name: "What if…", callback: () => this.askWhatIf() });
    // Computer only: the model runs on this machine, and a phone has none.
    this.addCommand({
      id: "mark-checked",
      name: "Mark this note as checked against its source",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) this.checkRecord(file.path, file.basename);
        return true;
      },
    });
    this.addCommand({
      id: "ask-atlas",
      name: "Ask Atlas…",
      checkCallback: (checking) => {
        if (!Platform.isDesktopApp) return false;
        if (!checking) {
          const why = this.asker.unavailable();
          if (why) new Notice(why);
          else new AskModal(this.app, this).open();
        }
        return true;
      },
    });
    this.addCommand({
      id: "what-if-note",
      name: "What if… for this note",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) (this.companyPaths.has(file.path) ? this.whatIfCompany(file) : this.whatIfPlace(file.path));
        return true;
      },
    });
    this.addCommand({ id: "map-theme", name: "Map: switch between light, dark and Obsidian's own", callback: () => this.setMapTheme(nextMapTheme(this.mapTheme())) });
    this.addCommand({ id: "saved-query", name: "Show a saved query on the map…", callback: () => this.pickSavedQuery() });
    this.addCommand({
      id: "open",
      name: "Open atlas",
      callback: () => void this.activateView(),
    });
    this.addCommand({ id: "home", name: "Open atlas home", callback: () => void this.openHome() });
    this.addCommand({ id: "find", name: "Search places, companies and articles…", callback: () => this.openSearch() });
    this.addCommand({ id: "explore", name: "What would you like to know?", callback: () => void this.openExplore() });
    this.addCommand({ id: "guide", name: "What each view is for", callback: () => this.openGuide() });
    this.addCommand({ id: "add-place", name: "Add a place on the map", callback: () => void this.addPlace() });
    this.addCommand({
      id: "map-view-open",
      name: "Open a saved map view…",
      checkCallback: (checking) => {
        if (this.settings.mapViews.length === 0) return false;
        if (!checking) {
          new MapViewModal(this.app, this.settings.mapViews.map((v) => v.name), (name) => void this.openMapView(name)).open();
        }
        return true;
      },
    });
    this.addCommand({
      id: "map-view-save",
      name: "Save this map view…",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(AtlasMapView);
        if (!view) return false;
        if (!checking) view.saveCurrentView();
        return true;
      },
    });
    this.addCommand({
      id: "offline",
      name: "The map offline: what is kept on this device",
      callback: () => {
        const view = this.app.workspace.getActiveViewOfType(AtlasMapView);
        new OfflineModal(this.app, this, view?.onScreen() ?? null).open();
      },
    });
    this.addCommand({
      id: "show-active",
      name: "Show active note on the map",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        // Asked every time the command palette opens, so it reads the one note rather than building the map.
        if (this.app.metadataCache.getFileCache(file)?.frontmatter?.[this.settings.locationField] == null) return false;
        if (!checking) void this.showOnMap(file.path);
        return true;
      },
    });
    this.addCommand({
      id: "health",
      name: "Show atlas health report",
      callback: () => this.showHealthReport(),
    });
    this.addCommand({
      id: "relations-open",
      name: "Open relations",
      callback: () => void this.activateRelationsView(),
    });
    this.addCommand({
      id: "relations-show-active",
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
      id: "intel-open",
      name: "Open analytics",
      callback: () => void this.activateAnalyticsView(),
    });
    this.addCommand({
      id: "feed-digest",
      name: "Feed digest: the latest week as a note",
      callback: () => {
        const weeks = weeksWithNews(this.feedStore.snapshot().articles, isoDate(new Date()) ?? "1970-01-01");
        if (weeks.length === 0) new Notice("No articles in the feed yet.");
        else void this.openDigest(weeks[0]);
      },
    });
    this.addCommand({
      id: "intel-capture",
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
      cached = this.readRoutes(path).catch(() => [] as Route[]);
      this.routeCache.set(path, cached);
    }
    return cached;
  }

  /**
   * A route file, or a folder of them: Europe's railways come one file per country, since one file for the whole
   * continent would be too big to read at once. A folder's .geojson files are read in name order and joined.
   */
  private async readRoutes(path: string): Promise<Route[]> {
    const adapter = this.app.vault.adapter;
    const stat = await adapter.stat(path);
    if (stat?.type !== "folder") return parseRoutes(await adapter.read(path));
    const listed = await adapter.list(path);
    const files = listed.files.filter((f) => f.toLowerCase().endsWith(".geojson")).sort();
    const out: Route[] = [];
    for (const f of files) {
      out.push(...parseRoutes(await adapter.read(f), f.slice(f.lastIndexOf("/") + 1, f.lastIndexOf("."))));
      // A turn for the app between files: the biggest country's is several megabytes.
      await new Promise((r) => window.setTimeout(r, 0));
    }
    return out;
  }

  /** Forget the routes, so the next map refresh reads the files again. */
  dropRoutes(): void {
    this.routeCache.clear();
    this.routeVersion++;
  }

  /** How many notes the world folders hold — the home screen's "notes they relate to". */
  worldNoteCount(): number {
    if (this.worldNotes_ === null) {
      this.worldNotes_ = notesInAll(this.app, this.settings.worldFolders).length;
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
    this.questions.forget();
    for (const leaf of this.app.workspace.getLeavesOfType(EXPLORE_VIEW_TYPE)) if (leaf.view instanceof ExploreView) leaf.view.forget();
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
    const run = () => {
      // A rebuild under way finishes first: starting it over for every note Obsidian indexes, it would never end.
      if (this.store.isPreparing()) {
        window.setTimeout(run, 250);
        return;
      }
      this.refreshQueued = false;
      this.dropCaches();
      this.refreshViews();
    };
    window.setTimeout(run, Math.max(250, 3 * this.store.lastBuildMs));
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

  async openMapView(name: string): Promise<void> {
    const view = await this.activateView();
    view?.openSavedView(name);
  }

  /** What each of the five views is for. */
  openGuide(): void {
    new GuideModal(this.app, this.store.snapshot().pins.length, {
      onAddPlace: () => void this.addPlace(),
      onSearch: () => void this.openExplore(),
      onMap: () => void this.openMap(),
      onRelations: () => void this.activateRelationsView(),
      onConnections: () => void this.connections.activateConnections(),
      onAnalytics: () => void this.activateAnalyticsView(),
    }).open();
  }

  /** The question box, in its own tab; the one already open, if there is one. */
  async openExplore(question?: string): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(EXPLORE_VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getLeaf("tab");
      await leaf.setViewState({ type: EXPLORE_VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
    await leaf.loadIfDeferred();
    if (!(leaf.view instanceof ExploreView)) return;
    if (question !== undefined) leaf.view.ask(question);
    leaf.view.focusBox();
  }

  private async openMap(): Promise<void> {
    const view = await this.activateView();
    view?.showMap();
  }

  // ── The search box ───────────────────────────────────────────────────────

  private static readonly RECENT_KEY = "brewin-atlas-recent-finds";

  /** Everything the search box looks through. Built when it opens and let go when it closes: it holds every name. */
  findItems(): FindItem[] {
    const s = this.settings;
    const out: FindItem[] = [];
    const seen = new Set<string>();
    for (const pin of this.store.snapshot().pins) {
      seen.add(pin.path);
      const where = pin.fields.get("Country")?.[0]?.label;
      const label = categoryLabel(pin.category, s.categories);
      out.push({ kind: "place", path: pin.path, title: pin.title, detail: where ? `${label} · ${where}` : label });
    }
    const add = (file: TFile, kind: FindKind) => {
      if (seen.has(file.path)) return;
      seen.add(file.path);
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
      const aliases = [fm?.aliases].flat().filter((a): a is string => typeof a === "string");
      const item: FindItem = { kind, path: file.path, title: file.basename, detail: file.parent?.name ?? "" };
      if (aliases.length > 0) item.aliases = aliases;
      if (kind === "article") {
        if (typeof fm?.title === "string" && fm.title.trim()) item.title = fm.title;
        item.detail = isoDate(fm?.published ?? fm?.retrieved) ?? item.detail;
      }
      out.push(item);
    };
    for (const file of notesInAll(this.app, [s.feedFolder])) add(file, "article");
    const companies = [...s.entityFolders, ...s.entitySources.filter((e) => e.kind === "organisation").map((e) => e.folder)];
    for (const file of notesInAll(this.app, companies)) add(file, "company");
    for (const file of notesInAll(this.app, s.worldFolders)) add(file, "topic");
    return out;
  }

  openSearch(): void {
    const { pins } = this.store.snapshot();
    const items = this.findItems();
    const byPath = new Map<string, FindItem>();
    const recent = this.recentFinds();
    for (const i of items) if (recent.includes(i.path)) byPath.set(i.path, i);
    const note = (item: FindItem, act: () => void) => {
      this.app.saveLocalStorage(BrewinAtlasPlugin.RECENT_KEY, remember(this.recentFinds(), item.path));
      act();
    };
    // Counted once, the first time a company is found.
    let naming: Map<string, number> | null = null;
    new SearchModal(this.app, new FindIndex(items), recent.map((p) => byPath.get(p)).filter((i): i is FindItem => !!i), {
      onChoose: (item) => note(item, () => {
        if (item.kind === "place") void this.revealPlace(item.path);
        else if (item.kind === "article") this.openPath(item.path);
        else void this.showRelationsFor(item.path);
      }),
      onOpen: (item) => note(item, () => this.openPath(item.path)),
      onShowAll: (query, paths) => {
        const wanted = new Set(paths);
        void this.showOnlyOnMap(query, pins.filter((p) => wanted.has(p.path)));
      },
      placesOf: (item) => {
        naming ??= countLinks(pins);
        return naming.get(item.path) ?? 0;
      },
      onShowPlacesOf: (item) => note(item, () => void this.showOnlyOnMap(item.title, pinsLinking(pins, item.path))),
    }).open();
  }

  private recentFinds(): string[] {
    const saved: unknown = this.app.loadLocalStorage(BrewinAtlasPlugin.RECENT_KEY);
    return Array.isArray(saved) ? saved.filter((p): p is string => typeof p === "string") : [];
  }

  private openPath(path: string): void {
    void this.openOrMake(path, false);
  }

  /** Open a note; for a pin kept as data, make its note first. */
  async openOrMake(path: string, newLeaf: boolean): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path) ?? (this.data.has(path) ? await this.makeNote(path) : null);
    if (!(file instanceof TFile)) {
      new Notice(`Brewin Atlas: ${path} is no longer in the vault`);
      return;
    }
    await this.app.workspace.getLeaf(newLeaf ? "tab" : false).openFile(file);
  }

  /**
   * Write a data pin's note back, exactly as it was. The note then wins over the data record, so the pin is the same
   * pin, now with a note you can edit and link to. The record stays in the data file: deleting the note brings it back.
   */
  async makeNote(path: string): Promise<TFile | null> {
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) return existing;
    // Layers kept as index rows only (airports, ports) have no stored note text: the note is made from the record's fields.
    const text = (await this.data.noteText(path)) ?? this.noteFromRecord(path);
    if (text === null) return null;
    const folder = path.slice(0, path.lastIndexOf("/"));
    if (folder && !this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder).catch(() => undefined);
    return this.app.vault.create(path, text);
  }

  private noteFromRecord(path: string): string | null {
    const entry = this.data.get(path);
    return entry ? `---\n${stringifyYaml(entry.record.fm)}---\n` : null;
  }

  private async fillFromData(file: TFile): Promise<void> {
    if ((await this.app.vault.read(file)).trim() !== "") return;
    const text = await this.data.noteText(file.path);
    if (text !== null) await this.app.vault.modify(file, text);
  }

  /** A data pin's card details: its note, rendered, without making one. */
  showDataDetails(pin: Pin): void {
    new DataDetailsModal(this.app, pin.title, pin.path, () => this.data.noteText(pin.path), () => void this.openOrMake(pin.path, false)).open();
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

  // ── "What if…" ───────────────────────────────────────────────────────────

  /** Folders of the organisation notes, read once the schema note is, so a note's menu can tell a company. */
  private companyPaths = new Set<string>();

  private async primeCompanies(): Promise<void> {
    this.companyPaths = new Set((await this.scenarios.organisations()).map((o) => o.path));
  }

  private named(path: string): Target {
    const file = this.app.vault.getAbstractFileByPath(path);
    const label = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");
    return { link: file instanceof TFile ? path.replace(/\.md$/, "") : path.replace(/\.md$/, ""), label };
  }

  /** Work a scenario out and show it. */
  async whatIf(spec: ScenarioSpec): Promise<void> {
    new Notice("Working it out…");
    const got = await this.scenarios.run(spec);
    if (typeof got === "string") {
      new Notice(got);
      return;
    }
    new ScenarioModal(this.app, this, got, spec).open();
  }

  /** "What if…" on a place's card or note: what follows if it is lost, or its output stops. */
  whatIfPlace(path: string, e?: MouseEvent): void {
    const subject = this.named(path);
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("What if it closes or is lost").setIcon("circle-slash").onClick(() => void this.whatIf({ type: "closure", subject })));
    menu.addItem((i) => i.setTitle("What if its output stops").setIcon("zap-off").onClick(() => void this.whatIf({ type: "supply", subject })));
    if (e) menu.showAtMouseEvent(e);
    else menu.showAtPosition({ x: window.innerWidth / 2, y: window.innerHeight / 3 });
  }

  /** Choose a company, then run `then` with it. */
  private async pickCompany(placeholder: string, then: (n: Target) => void, not?: string): Promise<void> {
    const orgs = (await this.scenarios.organisations()).filter((o) => o.path !== not);
    if (!orgs.length) {
      new Notice("No company notes were found. The schema note names where they are.");
      return;
    }
    new PickModal(this.app, placeholder, orgs.map((o) => ({ label: o.name, hint: o.aliases.slice(0, 2).join(", "), value: o })), (o) => then({ link: o.path.replace(/\.md$/, ""), label: o.name })).open();
  }

  /** "What if…" on a company's note: it buys another, or is bought. */
  whatIfCompany(file: TFile, e?: MouseEvent): void {
    const me: Target = { link: file.path.replace(/\.md$/, ""), label: file.basename };
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("What if it buys another company…").setIcon("arrow-right-left").onClick(() => void this.pickCompany("Buys which company?", (target) => void this.whatIf({ type: "acquisition", acquirer: me, target }), file.path)));
    menu.addItem((i) => i.setTitle("What if another company buys it…").setIcon("arrow-left-right").onClick(() => void this.pickCompany("Bought by which company?", (acquirer) => void this.whatIf({ type: "acquisition", acquirer, target: me }), file.path)));
    if (e) menu.showAtMouseEvent(e);
    else menu.showAtPosition({ x: window.innerWidth / 2, y: window.innerHeight / 3 });
  }

  /** The command: choose the kind of question, then what it is about. */
  askWhatIf(): void {
    const kinds = [
      { label: "A company buys another", hint: "Holdings, overlaps, and what usually follows", value: "acquisition" },
      { label: "A place closes or is lost", hint: "What depends on it, and the longer way round", value: "closure" },
      { label: "A place's output stops", hint: "Its share of supply, and what could replace it", value: "supply" },
    ];
    new PickModal(this.app, "What if…", kinds, (kind) => {
      if (kind === "acquisition") {
        void this.pickCompany("Which company buys?", (acquirer) => void this.pickCompany("It buys which company?", (target) => void this.whatIf({ type: "acquisition", acquirer, target }), acquirer.link + ".md"));
        return;
      }
      void this.store.prepare().then(() => {
        const places = this.store.snapshot().pins.filter((p) => !p.data || kind === "supply");
        const choices = places.slice(0, 20000).map((p) => ({ label: p.title, hint: p.path.split("/").slice(-2, -1)[0], value: p.path }));
        new PickModal(this.app, kind === "closure" ? "Which place closes?" : "Whose output stops?", choices, (path) => void this.whatIf({ type: kind as "closure" | "supply", subject: this.named(path) })).open();
      });
    }).open();
  }

  /** A path from a scenario's line: its note if it has one, otherwise the place on the map. */
  async openOrShow(path: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) await this.app.workspace.getLeaf(false).openFile(file);
    else await this.showPaths(path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, ""), [path]);
  }

  /** Light what a scenario touches, and draw the longer ways round. */
  async showScenarioOnMap(s: Scenario): Promise<void> {
    await this.store.prepare();
    const wanted = new Set(s.show);
    const pins = this.store.snapshot().pins.filter((p) => wanted.has(p.path));
    const view = await this.activateView();
    if (pins.length) view?.showOnly(s.title, pins);
    view?.showDetours(s.detours);
    if (!pins.length && !s.detours.some((d) => d.parts.length)) new Notice("Nothing in this answer is a place on the map.");
  }

  /** Write a scenario into the scenarios folder, with its block, and open it. */
  async saveScenario(spec: ScenarioSpec, s: Scenario): Promise<boolean> {
    const root = normalizePath(this.settings.scenariosFolder.trim());
    if (!this.settings.scenariosFolder.trim()) {
      new Notice("Set a scenarios folder in the Brewin Atlas settings to save answers.");
      return false;
    }
    if (!this.app.vault.getAbstractFileByPath(root)) await this.app.vault.createFolder(root);
    const name = noteName(s);
    let path = `${root}/${name}.md`;
    for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++) path = `${root}/${name} ${i}.md`;
    const today = isoDate(new Date()) ?? "1970-01-01";
    const file = await this.app.vault.create(path, noteText(spec, s, today, (p) => `[[${p.replace(/\.md$/, "")}]]`));
    await this.app.workspace.getLeaf(false).openFile(file);
    return true;
  }

  // ── The map's light or dark look, per device ─────────────────────────────

  private static readonly MAP_THEME_KEY = "brewin-atlas-map-theme";

  mapTheme(): MapTheme {
    try {
      return parseMapTheme(this.app.loadLocalStorage(BrewinAtlasPlugin.MAP_THEME_KEY));
    } catch {
      return "follow";
    }
  }

  /** Every open map takes the new look. */
  setMapTheme(theme: MapTheme): void {
    try {
      this.app.saveLocalStorage(BrewinAtlasPlugin.MAP_THEME_KEY, theme);
    } catch {
      /* private storage unavailable: the map follows Obsidian next time */
    }
    for (const leaf of this.app.workspace.getLeavesOfType(ATLAS_VIEW_TYPE)) {
      if (leaf.view instanceof AtlasMapView) leaf.view.applyMapTheme();
    }
  }

  // ── Areas saved on this device ───────────────────────────────────────────

  private static readonly AREAS_KEY = "brewin-atlas-areas";

  savedAreas(): SavedArea[] {
    const v: unknown = this.app.loadLocalStorage(BrewinAtlasPlugin.AREAS_KEY);
    return Array.isArray(v) ? (v as SavedArea[]).filter((a) => a && typeof a.name === "string" && typeof a.server === "string" && a.area) : [];
  }

  setSavedAreas(areas: SavedArea[]): void {
    this.app.saveLocalStorage(BrewinAtlasPlugin.AREAS_KEY, areas);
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

  /** The Countries screen, with a country added to what is compared. */
  async openCountries(code?: string, year?: number): Promise<void> {
    this.settings.analytics.lastTab = "countries";
    await this.saveSettings();
    await this.activateAnalyticsView();
    const leaf = this.app.workspace.getLeavesOfType(ANALYTICS_VIEW_TYPE)[0];
    await leaf?.loadIfDeferred();
    if (leaf?.view instanceof AnalyticsView) leaf.view.showCountries(code, year);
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

  // ── The weekly digest ────────────────────────────────────────────────────

  /** A week of the feed: its articles by topic, and the places on the map they mention. */
  digest(start: string): Digest {
    const { articles, entities } = this.feedStore.snapshot();
    const { pins } = this.store.snapshot();
    if (this.placeNames?.pins !== pins) this.placeNames = { pins, names: new PlaceNames(pins) };
    const kinds = new Map(entities.map((e) => [e.path, e.kind]));
    return buildDigest(start, { articles, pins, names: this.placeNames.names, kindOf: (p) => (p ? kinds.get(p) ?? null : null) });
  }

  digestPath(start: string): string {
    const folder = this.settings.digestFolder.trim() || `${this.settings.feedFolder}/Digests`;
    return normalizePath(`${folder}/${digestName(start)}.md`);
  }

  /** Write a week's digest as a note, or return the one already there. Never rewrites: it may have been added to. */
  async writeDigest(start: string): Promise<{ file: TFile; made: boolean } | null> {
    const path = this.digestPath(start);
    const there = this.app.vault.getAbstractFileByPath(path);
    if (there instanceof TFile) return { file: there, made: false };
    const digest = this.digest(start);
    if (digest.total === 0) return null;
    const folder = path.slice(0, path.lastIndexOf("/"));
    if (folder && !this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
    return { file: await this.app.vault.create(path, digestNote(digest)), made: true };
  }

  async openDigest(start: string): Promise<void> {
    try {
      const got = await this.writeDigest(start);
      if (!got) new Notice("No articles in the feed that week.");
      else await this.app.workspace.getLeaf(false).openFile(got.file);
    } catch (err) {
      new Notice(`Brewin Atlas: could not write the digest — ${String(err)}`);
    }
  }

  /** Last week's digest, written on its own once the vault has been read. Says so, with nothing to dismiss. */
  private async autoDigest(): Promise<void> {
    if (!this.settings.digestAuto) return;
    const lastWeek = addDays(weekStart(isoDate(new Date()) ?? "1970-01-01"), -7);
    try {
      const got = await this.writeDigest(lastWeek);
      if (got?.made) new Notice(`Last week's feed digest is in ${got.file.path}`);
    } catch {
      /* tried again next time Obsidian opens */
    }
  }

  async showOnlyOnMap(label: string, pins: Pin[]): Promise<void> {
    const view = await this.activateView();
    view?.showOnly(label, pins);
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
      await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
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

/** What to run on unload to stop a timeout that has not fired. */
function clearing(timer: number): () => void {
  return () => window.clearTimeout(timer);
}

/** Obsidian's plugin manager, which is not in the public API but has been stable for years. */
interface LegacyPluginManager {
  enabledPlugins?: Set<string>;
  disablePluginAndSave(id: string): Promise<void>;
}
