// The map itself — an ItemView in the main workspace, because the map is the point of the
// plugin rather than a companion to the note you happen to have open.

import { Debouncer, ItemView, Menu, Notice, Platform, setIcon, TFile, WorkspaceLeaf, debounce } from "obsidian";
import * as L from "leaflet";

import { FALLBACK_CATEGORY, categoryLabel } from "./categories";
import { formatCoord } from "./coords";
import { FacetCache, emptyFilterState, toggleSelection } from "./facets";
import { applyFilters, isFiltering } from "./filter";
import { focusCandidates } from "./graph";
import { FilterPanel } from "./filterPanel";
import { HomeView } from "./homeView";
import { cleanHomeStats, computeHomeStats } from "./homeStats";
import { HubLayer } from "./hubLayer";
import { Hub, buildHubs, connectionsToDraw, hubsOfPin, spokeCount } from "./hubs";
import { chooseKinds, routeShown, switchKinds } from "./layers";
import { ROUTE_KINDS, RouteKind, RouteLayer, routeSwatch } from "./routeLayer";
import { ROUTE_FIELDS, Route, routesNamedBy } from "./routes";
import { ROUTE_LAYERS } from "./settings";
import type BrewinAtlasPlugin from "./main";
import { whenShown } from "./visibility";
import { MapNow, SavedMapView, captureView, isShowing, moveView, putView, renameView, stateOf } from "./mapViews";
import { NotePickerModal } from "./notePickerModal";
import { SaveViewModal } from "./relationsModals";
import { PinLayer } from "./pinLayer";
import { SkeletonLayer } from "./skeleton";
import { OfflineModal } from "./areaSaver";
import { AtlasTileLayer } from "./tileLayer";
import { TimeBar } from "./timeBar";
import { TimeFilter, TimeIndex, buildTimeIndex } from "./timeline";
import { Coord, FilterState, LinkGraph, Pin } from "./types";

type ViewMode = "home" | "map";

/** One kind of route drawn on the map, and what it takes to keep it current. */
interface RouteSet {
  id: string;
  label: string;
  layer: RouteLayer;
  enabled: () => boolean;
  path: () => string;
  routes: Route[];
  /** The plugin's `routeVersion` the drawn routes came from; a mismatch means read them again. */
  drawn: number;
}

export const ATLAS_VIEW_TYPE = "brewin-atlas-map";

const WORLD_CENTRE: L.LatLngExpression = [25, 10];
const WORLD_ZOOM = 2;
/** A filtered map with more places than this is still a map of everything, and draws no connections of its own accord. */
const NARROWED = 2000;
/** Stands in for the relations graph when no filter on screen reads it. */
const NO_GRAPH: LinkGraph = { nodes: new Map(), adjacency: new Map(), degree: new Map() };
/** Close enough to read a city's pins apart, when search lands on one. */
const REVEAL_ZOOM = 12;

/** Putting a note somewhere: tap the map to move the marker, then save. */
export interface Placing {
  /** What is being placed, as a sentence would say it: "LA PLATA", "the new place". */
  title: string;
  /** Where the marker starts — a suggested fix to confirm — or null for the middle of the screen. */
  start: Coord | null;
  onSave: (coord: Coord) => void;
}

const PLACING_PIN = `<svg viewBox="0 0 24 34" width="26" height="36" aria-hidden="true">
<path d="M12 0C5.7 0 .6 5.1.6 11.4.6 20 12 34 12 34s11.4-14 11.4-22.6C23.4 5.1 18.3 0 12 0z"
      fill="var(--interactive-accent)" stroke="var(--background-primary)" stroke-width="1.5"/>
<circle cx="12" cy="11.2" r="4" fill="var(--background-primary)"/>
</svg>`;

export class AtlasMapView extends ItemView {
  private map: L.Map | null = null;
  private tiles: AtlasTileLayer | null = null;
  private skeleton: SkeletonLayer | null = null;
  private pinLayer: PinLayer | null = null;
  private hubLayer: HubLayer | null = null;
  /** The routes drawn under the pins — cables and gas pipelines — one layer each. */
  private routeSets: RouteSet[] = [];
  /** A route whose card is open: it stays lit, and so do the places on it. */
  private selectedRoute: { set: RouteSet; route: Route } | null = null;
  private panel: FilterPanel | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private statusEl: HTMLElement | null = null;
  private state: FilterState;
  /** The last facet counts, and what they were counted from. */
  private facets = new FacetCache((id) => categoryLabel(id, this.plugin.settings.categories));
  private hubCache: { pins: Pin[]; key: string; hubs: Hub[] } | null = null;
  private hubSpokes = 0;
  /** Pins the filters currently let through, and the hop filter's own highlight. */
  private visible: Pin[] = [];
  private filterHighlight: Set<string> | null = null;
  /** The pin whose card is open. Its connections are the ones drawn on a clean map. */
  private selected: string | null = null;
  /** Set by the plugin when a refresh arrived while this view was out of sight. */
  stale = false;

  // ── Filter drawer (narrow screens) ──────────────────────────────────────────
  //
  // The panel is a normal in-flow sidebar above a breakpoint (atlas.css) and an overlay drawer
  // below it. An overlay rather than a "push" layout on purpose: Leaflet sizes its canvas from
  // the map container's box once and has to be told explicitly whenever that box changes, and an
  // overlay never changes it, so opening or closing the drawer needs no invalidateSize() call.
  private panelEl: HTMLElement | null = null;
  private backdropEl: HTMLElement | null = null;
  private panelToggleBtn: HTMLElement | null = null;
  private panelOpen = false;
  /** A drag fires `moveend` continuously; without this every frame would hit storage. */
  private persistViewport: Debouncer<[], void>;

  // ── Placing a note ─────────────────────────────────────────────────────────
  private placing: Placing | null = null;
  private placingMarker: L.Marker | null = null;
  private placingEl: HTMLElement | null = null;

  /** The saved views' chips, over the top of the map. */
  private viewsEl: HTMLElement | null = null;

  // ── The time slider ────────────────────────────────────────────────────────
  private timeBar: TimeBar | null = null;
  /** The pins' dates, and the pins and property names they were read from. */
  private timeIndex: { index: TimeIndex; fields: string } | null = null;
  private timeFrame: number | null = null;

  // ── Home ───────────────────────────────────────────────────────────────────
  private mode: ViewMode;
  private home: HomeView | null = null;
  private homeEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private homeBtn: HTMLElement | null = null;
  /** The header's search, hidden on the home screen, which has its own; the spacer takes its room. */
  private headerSearch: HTMLElement | null = null;
  private headerSpacer: HTMLElement | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: BrewinAtlasPlugin
  ) {
    super(leaf);
    this.state = emptyFilterState(plugin.settings.defaultHops);
    this.persistViewport = debounce(() => this.saveViewport(), 800, false);
    this.mode = plugin.settings.showHomeOnOpen ? "home" : "map";
  }

  getViewType(): string {
    return ATLAS_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Atlas";
  }

  getIcon(): string {
    return "map";
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("brewin-atlas");

    this.renderHeader(root);

    this.homeEl = root.createDiv({ cls: "brewin-atlas-home" });
    this.home = new HomeView(this.homeEl, {
      onSelectAndView: (field, key) => {
        this.state = { ...this.state, selections: toggleSelection(this.state.selections, field, key) };
        this.setMode("map");
        this.refresh();
      },
      onViewMap: () => this.setMode("map"),
      onViewHealth: () => this.plugin.showHealthReport(),
      onSearch: () => this.plugin.openSearch(),
      onOpenRelations: () => void this.plugin.activateRelationsView(),
      onOpenAnalytics: () => void this.plugin.activateAnalyticsView(),
      onOpenConnections: () => void this.plugin.connections.activateConnections(),
      onOpenMapView: (name) => this.openSavedView(name),
      onAddPlace: () => void this.plugin.addPlace(),
      onGuideDone: () => {
        this.plugin.settings.guideSeen = true;
        void this.plugin.saveSettings();
        this.refresh();
      },
      onGuide: () => this.plugin.openGuide(),
    });

    const body = root.createDiv({ cls: "brewin-atlas-body" });
    this.bodyEl = body;
    // Backdrop before the panel so the panel's own shadow falls over it, not the other way round.
    this.backdropEl = body.createDiv({ cls: "brewin-atlas-panel-backdrop" });
    this.backdropEl.addEventListener("click", () => this.togglePanel(false));
    const panelEl = body.createDiv({ cls: "brewin-atlas-panel" });
    this.panelEl = panelEl;
    // The map and what floats over it share a positioned box, so the placing banner covers the
    // map and never the filter sidebar beside it.
    const wrap = body.createDiv({ cls: "brewin-atlas-map-wrap" });
    const mapEl = wrap.createDiv({ cls: "brewin-atlas-map" });
    this.viewsEl = wrap.createDiv({ cls: "brewin-atlas-views" });
    this.timeBar = new TimeBar(wrap.createDiv({ cls: "brewin-atlas-time" }), {
      onChange: (time, settled) => this.setTime(time, settled),
      onClose: () => this.setTime(undefined, true),
    });
    this.placingEl = wrap.createDiv({ cls: "brewin-atlas-placing is-hidden" });
    this.statusEl = root.createDiv({ cls: "brewin-atlas-status" });

    this.panel = new FilterPanel(panelEl, this.plugin.settings, {
      onToggle: (field, key) => {
        this.state = { ...this.state, selections: toggleSelection(this.state.selections, field, key) };
        this.refresh();
      },
      onClear: () => {
        // The time slider has its own close button, so clearing the filters leaves the year alone.
        this.state = { ...emptyFilterState(this.plugin.settings.defaultHops), time: this.state.time };
        this.refresh();
      },
      onFocusChange: (path) => {
        this.state = { ...this.state, focusPath: path };
        this.refresh();
      },
      onHopsChange: (hops) => {
        this.state = { ...this.state, hops };
        this.refresh();
      },
      onFollowActiveChange: (follow) => {
        this.state = { ...this.state, followActive: follow };
        this.refresh();
      },
      onPickFocus: () => this.pickFocus(),
      routeLayers: () =>
        this.routeSets
          .filter((set) => set.routes.length > 0)
          .map((set) => ({ id: set.id, label: set.label, on: set.enabled(), count: set.routes.length, swatch: routeSwatch(ROUTE_KINDS[set.id], set.routes) })),
      onKinds: (kinds, on) => {
        this.state = switchKinds(this.state, this.allKinds(), kinds, on, this.plugin.settings.startEmpty);
        this.refresh();
      },
      onOnlyKinds: (kinds) => {
        const all = this.allKinds();
        this.state = chooseKinds(this.state, all, new Set(kinds ?? all));
        this.refresh();
      },
      onShowAll: (on) => {
        this.state = { ...this.state, showAll: on };
        this.refresh();
      },
      onRouteToggle: (id, on) => {
        const own = this.plugin.settings.routeLayers[id];
        if (!own) return;
        own.enabled = on;
        void this.plugin.saveSettings();
        void this.syncRoutes();
        this.panel?.refreshLayers();
      },
    });

    const s = this.plugin.settings;
    const start = this.plugin.viewport();
    this.map = L.map(mapEl, {
      center: start ? [start.centre.lat, start.centre.lon] : WORLD_CENTRE,
      zoom: start?.zoom ?? WORLD_ZOOM,
      worldCopyJump: true,
      zoomControl: true,
      attributionControl: true,
      // Leaflet's default is a bouncy 'wheel zooms a whole level'; this feels closer to every
      // other map the user touches.
      wheelPxPerZoomLevel: 120,
      // Leaflet turns a long press into a right-click only for mobile Safari, which it recognises
      // by the user agent. Obsidian's iPhone app is a web view whose agent lacks that token, so
      // without this a long press on the map or on a pin did nothing at all. Android's web view
      // fires the event itself, and simulating it there too would open every menu twice.
      tapHold: Platform.isIosApp,
    });

    // Order matters: the skeleton is the bottom layer, tiles cover it when they arrive, pins
    // sit on top of whichever of the two the user ends up looking at.
    if (s.skeletonEnabled) {
      this.skeleton = new SkeletonLayer();
      void this.skeleton.addTo(this.map);
    }
    if (s.tilesEnabled) this.addTiles();

    // Routes sit in their own panes under the spokes and the pins (see routeLayer.ts).
    const routeSet = (kind: RouteKind, label: string): RouteSet => {
      const own = () => this.plugin.settings.routeLayers[kind.id];
      const set: RouteSet = {
        id: kind.id,
        label,
        enabled: () => (own()?.enabled ?? false) && routeShown(kind.id, this.plugin.settings.layerFamilies),
        path: () => own()?.path ?? "",
        routes: [],
        drawn: -1,
        layer: new RouteLayer(this.map!, this.app, kind, {
          onOpen: (p, newLeaf) => void this.openNote(p, newLeaf),
          onRelations: (p) => void this.plugin.showRelationsFor(p),
          onSelect: (route) => {
            this.selectedRoute = route ? { set, route } : null;
            // Closing a route's card hands the pins' highlighting back to the connections and filters.
            if (!route) this.drawConnections();
            this.lightRoutes();
          },
          passThrough: (latlng) => {
            if (!this.placing) return false;
            this.movePlacingMarker(latlng);
            return true;
          },
        }),
      };
      return set;
    };
    // Drawing order is ROUTE_LAYERS' order: sea lanes lowest, submarine cables on top.
    this.routeSets = ROUTE_LAYERS.filter((l) => ROUTE_KINDS[l.id]).map((l) => routeSet(ROUTE_KINDS[l.id], l.label));

    // Hubs before pins, so a spoke never draws over the pin it points at.
    this.hubLayer = new HubLayer(this.map, {
      onSelect: (field, key) => {
        this.state = { ...this.state, selections: toggleSelection(this.state.selections, field, key) };
        this.refresh();
      },
    });

    this.pinLayer = new PinLayer(this.map, s, {
      onOpen: (path, newLeaf) => void this.openNote(path, newLeaf),
      onContext: (pin, event) => this.showPinMenu(pin, event),
      onSelect: (path) => this.select(path),
      onDeselect: (path) => {
        if (this.selected === path) this.select(null);
      },
      onRelations: (path) => void this.plugin.showRelationsFor(path),
    });

    this.map.on("moveend zoomend", () => this.persistViewport());
    // Clustering depends on zoom, so the pins are redrawn whenever it changes — but only the pins:
    // filters, the panel's facet counts and the connections are the same at every zoom, and
    // recomputing them over 59,000 pins on each scroll of the wheel was most of a zoom's cost.
    this.map.on("zoomend", () => this.pinLayer?.render(this.visible, this.selected));
    // Only the pins near the view are drawn; a pan far enough draws the ones it brings in.
    this.map.on("moveend", () => this.pinLayer?.followView());
    this.map.on("moveend", () => this.lightViewChips());
    this.map.on("contextmenu", (e: L.LeafletMouseEvent) => this.showMapMenu(e));
    // While placing, a tap on the map moves the marker. (Otherwise a tap on empty map closes the
    // open card, and closing the card is what lets go of the selected pin.)
    this.map.on("click", (e: L.LeafletMouseEvent) => {
      if (this.placing) this.movePlacingMarker(e.latlng);
    });

    // The skeleton is drawn to a canvas, which keeps pixels rather than CSS variables — a theme
    // switch would otherwise leave a light-coloured world under a dark UI.
    this.registerEvent(
      this.app.workspace.on("css-change", () => {
        this.skeleton?.refreshTheme();
        // Some kinds of route take a different colour on the dark map.
        for (const set of this.routeSets) set.layer.retheme();
      })
    );

    // Only when the user has asked the map to follow along; otherwise every click on a note
    // would redraw a map they were reading.
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        if (this.state.followActive) this.refresh();
      })
    );

    // An Obsidian leaf can be laid out at zero size — a background tab, or a pane the user has
    // not revealed yet. Leaflet measures its container once at construction, so without this it
    // would render a 0×0 map that never recovers.
    this.resizeObserver = new ResizeObserver(() => this.map?.invalidateSize());
    this.resizeObserver.observe(mapEl);
    const shown = whenShown(this.containerEl, () => this.onResize());
    this.register(() => shown.disconnect());

    this.applyMode();
    this.refresh();
  }

  async onClose(): Promise<void> {
    this.persistViewport.cancel();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.skeleton?.remove();
    this.skeleton = null;
    this.map?.remove();
    this.map = null;
    this.tiles = null;
    this.pinLayer = null;
    this.hubLayer = null;
    this.routeSets = [];
    this.selectedRoute = null;
    this.panel = null;
    this.panelEl = null;
    this.backdropEl = null;
    this.panelToggleBtn = null;
    this.placing = null;
    this.placingMarker = null;
    this.placingEl = null;
    this.viewsEl = null;
    this.timeBar?.destroy();
    this.timeBar = null;
    if (this.timeFrame !== null) window.cancelAnimationFrame(this.timeFrame);
    this.home = null;
    this.homeEl = null;
    this.bodyEl = null;
    this.homeBtn = null;
    this.headerSearch = null;
    this.headerSpacer = null;
  }

  /** Drawn late: a refresh that arrived while this tab was hidden. */
  onResize(): void {
    if (!this.stale) return;
    this.stale = false;
    this.refresh();
  }

  /** What the plugin calls after a vault change. */
  redraw(): void {
    this.refresh();
  }

  // ── Home / map switching ────────────────────────────────────────────────

  private renderHeader(root: HTMLElement): void {
    const header = root.createDiv({ cls: "brewin-atlas-header brewin-atlas-map-header" });
    const brand = header.createDiv({ cls: "brewin-atlas-header-brand" });
    setIcon(brand.createSpan({ cls: "brewin-atlas-header-icon" }), "map");
    brand.createSpan({ cls: "brewin-atlas-header-title", text: "Atlas" });

    // Shaped like a search box, because that is what it is: one search over every place and
    // every topic, the same one the home screen and the command palette open.
    const search = header.createEl("button", { cls: "brewin-atlas-search-box" });
    setIcon(search.createSpan({ cls: "brewin-atlas-search-box-icon" }), "search");
    search.createSpan({ cls: "brewin-atlas-search-box-text", text: "Search places, companies, articles…" });
    search.setAttr("aria-label", "Search places, companies, articles and topics");
    search.addEventListener("click", () => this.plugin.openSearch());
    this.headerSearch = search;
    this.headerSpacer = header.createDiv({ cls: "brewin-atlas-header-spacer" });

    const add = header.createEl("button", { cls: "brewin-atlas-header-btn" });
    setIcon(add, "plus");
    add.createSpan({ text: "Add place" });
    add.setAttr("aria-label", "Add a place — put the marker where it goes, then name it");
    add.addEventListener("click", () => void this.plugin.addPlace());

    // Only meaningful below the drawer breakpoint (atlas.css hides it entirely above that width,
    // where the panel is a normal, always-visible sidebar) and only in map mode, where the panel
    // exists at all.
    this.panelToggleBtn = header.createEl("button", { cls: "brewin-atlas-header-btn brewin-atlas-panel-toggle" });
    setIcon(this.panelToggleBtn, "layers");
    this.panelToggleBtn.setAttr("aria-label", "Layers and filters");
    this.panelToggleBtn.addEventListener("click", () => this.togglePanel());

    this.homeBtn = header.createEl("button", { cls: "brewin-atlas-header-btn" });
    this.homeBtn.addEventListener("click", () => this.setMode(this.mode === "home" ? "map" : "home"));
  }

  private togglePanel(open = !this.panelOpen): void {
    this.panelOpen = open;
    this.panelEl?.toggleClass("is-open", open);
    this.backdropEl?.toggleClass("is-open", open);
  }

  /** The launcher — what the ribbon icon opens. */
  showHome(): void {
    this.cancelPlacing();
    this.setMode("home");
  }

  showMap(): void {
    this.setMode("map");
  }

  private setMode(mode: ViewMode): void {
    this.mode = mode;
    this.applyMode();
    if (mode === "home") this.renderHome();
    // Leaving `display:none` changes the map container's size; Leaflet needs telling explicitly
    // rather than waiting on the resize observer, so the tiles are correct on the very first frame.
    if (mode === "map") {
      if (this.mapStale) {
        this.map?.invalidateSize({ animate: false });
        this.refresh();
      }
      window.requestAnimationFrame(() => this.map?.invalidateSize());
    }
  }

  private applyMode(): void {
    this.homeEl?.toggleClass("is-hidden", this.mode !== "home");
    this.bodyEl?.toggleClass("is-hidden", this.mode !== "map");
    this.statusEl?.toggleClass("is-hidden", this.mode !== "map");
    this.panelToggleBtn?.toggleClass("is-hidden", this.mode !== "map");
    this.headerSearch?.toggleClass("is-hidden", this.mode === "home");
    this.headerSpacer?.toggleClass("is-hidden", this.mode !== "home");
    // Leaving map mode with the drawer open would otherwise leave it open (and its backdrop
    // blocking taps) when the user comes back — home mode has nothing for it to filter anyway.
    if (this.mode !== "map") this.togglePanel(false);
    if (this.homeBtn) {
      this.homeBtn.empty();
      setIcon(this.homeBtn, this.mode === "home" ? "map" : "home");
      this.homeBtn.setAttr("aria-label", this.mode === "home" ? "View map" : "View home");
      this.homeBtn.createSpan({ text: this.mode === "home" ? "Map" : "Home" });
    }
  }

  private static readonly HOME_KEY = "brewin-atlas-home";

  /** Recompute and redraw the homepage from the current snapshot; until there is one, with last time's figures. */
  private renderHome(): void {
    if (!this.home) return;
    const s = this.plugin.settings;
    const extras = {
      activeNote: this.app.workspace.getActiveFile()?.basename ?? null,
      mapViews: s.mapViews.map((v) => v.name),
      guide: !s.guideSeen,
    };
    if (!this.plugin.store.isReady()) {
      const saved = this.app.loadLocalStorage(AtlasMapView.HOME_KEY) as { stats?: unknown; notes?: unknown } | null;
      this.home.render(cleanHomeStats(saved?.stats), 0, { ...extras, notes: Number(saved?.notes) || 0 });
      this.waitForPlaces();
      return;
    }
    const snapshot = this.plugin.store.snapshot();
    const stats = computeHomeStats(snapshot.pins, s.categories);
    // A file count, not the relations graph's node count: building that graph to print one number
    // on the home screen made opening the Atlas wait for it.
    const notes = this.plugin.worldNoteCount();
    this.app.saveLocalStorage(AtlasMapView.HOME_KEY, { stats, notes });
    this.home.render(stats, snapshot.rejected.length, { ...extras, notes });
  }

  /** The places are read in the background, and the view drawn when they have been. */
  private waiting = false;

  private waitForPlaces(): void {
    if (this.waiting) return;
    this.waiting = true;
    if (this.visible.length === 0 && this.statusEl) this.statusEl.setText("Reading your places…");
    void this.plugin.store.prepare().then(() => {
      this.waiting = false;
      if (this.map) this.refresh();
    });
  }

  private addTiles(): void {
    if (!this.map) return;
    const s = this.plugin.settings;
    this.tiles = new AtlasTileLayer(s.tileUrl, {
      userAgent: s.tileUserAgent,
      store: s.tileCache ? this.plugin.tiles : null,
      attribution: s.tileAttribution,
      maxZoom: 19,
      // Leaflet keeps a lower-zoom tile visible under a loading one; keeping that on means a
      // failed fetch offline leaves the previous view rather than a checkerboard of gaps.
      keepBuffer: 2,
    });
    this.tiles.addTo(this.map);
  }

  /** The map has changed while the home screen was in front of it. */
  private mapStale = true;

  /** Rebuild everything from the store. Cheap enough to call on any vault change. */
  refresh(): void {
    if (!this.pinLayer) return;
    // Nothing is drawn on a map nobody can see; it is drawn when it is shown.
    if (this.mode === "home") {
      this.mapStale = true;
      this.renderHome();
      return;
    }
    if (!this.plugin.store.isReady()) {
      this.waitForPlaces();
      return;
    }
    this.mapStale = false;
    const s = this.plugin.settings;
    const snapshot = this.plugin.store.snapshot();
    // The relations graph spans every note in the world folders — about 62,000 — and only the
    // "connected to" focus and "follow the open note" filters read it. Building it for a plain map
    // cost more than drawing the map, so it is built when one of those asks.
    const needsGraph = this.state.focusPath !== null || this.state.followActive;
    const graph = needsGraph ? this.plugin.graph() : NO_GRAPH;

    const { visible, highlighted } = applyFilters({
      pins: snapshot.pins,
      graph,
      state: this.state,
      activePath: this.app.workspace.getActiveFile()?.path ?? null,
      hubCutoff: s.hubCutoff,
      requireChoice: s.startEmpty,
      timeIndex: this.state.time ? this.dates(snapshot.pins) : undefined,
    });
    this.visible = visible;
    this.filterHighlight = highlighted;
    // A pin the filters now hide is no longer selected.
    if (this.selected && !visible.some((p) => p.path === this.selected)) this.selected = null;

    this.pinLayer.render(visible, this.selected);
    this.drawConnections();
    void this.syncRoutes();
    this.lightRoutes();

    this.facets.set(snapshot.pins, this.state.selections);
    this.panel?.setShown(visible.length);
    this.panel?.render(this.facets, this.state, this.focusTitle(), visible.length);

    this.setStatus(visible.length, snapshot.pins.length, snapshot.rejected.length);
    this.renderViewChips();
    this.timeBar?.set(this.state.time ? this.dates(snapshot.pins) : null, this.state.time);
    this.timeBar?.setCount(visible.length);
  }

  /** Every kind a pin can have, including pins with none. */
  private allKinds(): string[] {
    return [...this.plugin.settings.categories.map((c) => c.id), FALLBACK_CATEGORY];
  }

  // ── The time slider ────────────────────────────────────────────────────

  /** The pins' dates, read again only when the pins or the date properties have changed. */
  private dates(pins: Pin[]): TimeIndex {
    const fields = this.plugin.settings.timeFields;
    const key = JSON.stringify(fields);
    if (this.timeIndex?.index.pins !== pins || this.timeIndex.fields !== key) {
      this.timeIndex = { index: buildTimeIndex(pins, fields, new Date().getFullYear()), fields: key };
    }
    return this.timeIndex.index;
  }

  private toggleTime(): void {
    if (this.state.time) {
      this.setTime(undefined, true);
      return;
    }
    if (this.dates(this.plugin.store.snapshot().pins).dated === 0) {
      const { start } = this.plugin.settings.timeFields;
      new Notice(`No place has a date yet. Give one a property such as ${start.slice(0, 2).join(" or ")}, with a year.`);
      return;
    }
    this.setTime({ year: new Date().getFullYear(), mode: "standing", undated: false }, true);
  }

  /**
   * Set the map's year, or take the slider away. While it is moving only the pins are redrawn, once a frame: the
   * panel, the connections and the routes catch up when it stops.
   */
  private setTime(time: TimeFilter | undefined, settled: boolean): void {
    this.state = { ...this.state, time };
    if (this.timeFrame !== null) window.cancelAnimationFrame(this.timeFrame);
    this.timeFrame = null;
    if (settled || !time) {
      this.refresh();
      return;
    }
    const pins = this.plugin.store.snapshot().pins;
    const index = this.dates(pins);
    this.timeBar?.set(index, time);
    this.timeFrame = window.requestAnimationFrame(() => {
      this.timeFrame = null;
      const needsGraph = this.state.focusPath !== null;
      const { visible } = applyFilters({
        pins,
        graph: needsGraph ? this.plugin.graph() : NO_GRAPH,
        state: { ...this.state, followActive: false },
        activePath: null,
        hubCutoff: this.plugin.settings.hubCutoff,
        requireChoice: this.plugin.settings.startEmpty,
        timeIndex: index,
      });
      this.visible = visible;
      this.pinLayer?.render(visible, this.selected);
      this.timeBar?.setCount(visible.length);
    });
  }

  // ── Saved views ────────────────────────────────────────────────────────

  private mapNow(): MapNow | null {
    if (!this.map) return null;
    const c = this.map.getCenter();
    const b = this.map.getBounds();
    return {
      state: this.state,
      centre: { lat: c.lat, lon: c.lng },
      area: { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() },
      routes: this.routeSets.filter((set) => set.enabled()).map((set) => set.id),
    };
  }

  /** The ground the map covers, or null on the home screen. */
  onScreen(): { area: MapNow["area"]; zoom: number } | null {
    const now = this.mapNow();
    return now && this.map && this.mode === "map" ? { area: now.area, zoom: this.map.getZoom() } : null;
  }

  private setViews(views: SavedMapView[]): void {
    this.plugin.settings.mapViews = views;
    void this.plugin.saveSettings();
    this.renderViewChips();
    if (this.mode === "home") this.renderHome();
  }

  /** Put a saved view back: its pins, its routes, and the ground it covers. */
  openSavedView(name: string): void {
    const view = this.plugin.settings.mapViews.find((v) => v.name === name);
    if (!view || !this.map) return;
    this.plugin.store.snapshot();
    this.cancelPlacing();
    this.setMode("map");
    // A map that was hidden behind the home screen has no size until it is measured again, and a map with no size
    // cannot say what zoom fits an area.
    this.map.invalidateSize({ animate: false });
    this.togglePanel(false);
    this.state = stateOf(view, this.state.followActive);
    this.selected = null;
    let routesChanged = false;
    for (const set of this.routeSets) {
      const own = this.plugin.settings.routeLayers[set.id];
      const on = view.routes.includes(set.id);
      if (own && own.enabled !== on) {
        own.enabled = on;
        routesChanged = true;
      }
    }
    if (routesChanged) void this.plugin.saveSettings();
    const a = view.area;
    const zoom = this.map.getBoundsZoom([[a.south, a.west], [a.north, a.east]]);
    this.map.setView([view.centre.lat, view.centre.lon], zoom, { animate: false });
    this.refresh();
  }

  /** Name what the map shows now and keep it. */
  saveCurrentView(): void {
    const now = this.mapNow();
    if (!now || this.mode !== "map") {
      new Notice("Open the map first: a saved view is what the map is showing.");
      return;
    }
    new SaveViewModal(
      this.app,
      (name) => {
        const replaced = this.plugin.settings.mapViews.some((v) => v.name.toLowerCase() === name.toLowerCase());
        this.setViews(putView(this.plugin.settings.mapViews, captureView(name, now)));
        new Notice(replaced ? `“${name}” now opens what the map is showing` : `Saved “${name}”`);
      },
      { title: "Save this map", placeholder: "North Sea wind", hint: "Keeps the pins and routes you have chosen, and the area on screen." }
    ).open();
  }

  private renderViewChips(): void {
    const el = this.viewsEl;
    if (!el) return;
    el.empty();
    const s = this.plugin.settings;
    if (s.mapViewChips) {
      const row = el.createDiv({ cls: "brewin-atlas-view-chips" });
      for (const view of s.mapViews) {
        const chip = row.createEl("button", { cls: "brewin-atlas-view-chip", text: view.name });
        chip.dataset.view = view.name;
        chip.setAttr("aria-label", `Show ${view.name}. Right-click or hold for more.`);
        chip.addEventListener("click", () => this.openSavedView(view.name));
        chip.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          this.showViewMenu(view, e);
        });
      }
    }
    if (s.timeSlider) {
      const time = el.createEl("button", { cls: "brewin-atlas-view-save" + (this.state.time ? " is-on" : "") });
      setIcon(time, "history");
      time.setAttr("aria-label", "Time slider: the map in another year");
      time.setAttr("aria-pressed", String(!!this.state.time));
      time.addEventListener("click", () => this.toggleTime());
    }
    const save = el.createEl("button", { cls: "brewin-atlas-view-save" });
    setIcon(save, "bookmark-plus");
    save.setAttr("aria-label", "Saved views");
    save.addEventListener("click", (e) => this.showViewsMenu(e));
    this.lightViewChips();
  }

  /** Mark the chip of the view the map is showing, if it is showing one. */
  private lightViewChips(): void {
    const now = this.mapNow();
    if (!this.viewsEl || !now) return;
    for (const chip of Array.from(this.viewsEl.querySelectorAll<HTMLElement>(".brewin-atlas-view-chip"))) {
      const view = this.plugin.settings.mapViews.find((v) => v.name === chip.dataset.view);
      const on = !!view && isShowing(view, now);
      chip.toggleClass("is-on", on);
      chip.setAttr("aria-pressed", String(on));
    }
  }

  /** The bookmark button: save what is here, or go to or change a view already saved. */
  private showViewsMenu(e: MouseEvent): void {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("Save this map…").setIcon("bookmark-plus").onClick(() => this.saveCurrentView()));
    menu.addItem((i) =>
      i
        .setTitle("The map offline…")
        .setIcon("download")
        .onClick(() => new OfflineModal(this.app, this.plugin, this.onScreen()).open())
    );
    const views = this.plugin.settings.mapViews;
    if (views.length > 0) menu.addSeparator();
    for (const view of views) {
      menu.addItem((i) => i.setTitle(view.name).setIcon("map").setSection("views").onClick(() => this.openSavedView(view.name)));
    }
    menu.showAtMouseEvent(e);
  }

  private showViewMenu(view: SavedMapView, e: MouseEvent): void {
    const views = () => this.plugin.settings.mapViews;
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("Show").setIcon("map").onClick(() => this.openSavedView(view.name)));
    menu.addItem((i) =>
      i
        .setTitle("Change to what the map shows now")
        .setIcon("refresh-cw")
        .onClick(() => {
          const now = this.mapNow();
          if (now) this.setViews(putView(views(), captureView(view.name, now)));
        })
    );
    menu.addItem((i) =>
      i
        .setTitle("Rename…")
        .setIcon("pencil")
        .onClick(() =>
          new SaveViewModal(
            this.app,
            (name) => {
              const next = renameView(views(), view.name, name);
              if (next) this.setViews(next);
              else new Notice(`There is already a view called “${name}”`);
            },
            { title: "Rename this view", value: view.name }
          ).open()
        )
    );
    const at = views().findIndex((v) => v.name === view.name);
    if (at > 0) menu.addItem((i) => i.setTitle("Move left").setIcon("arrow-left").onClick(() => this.setViews(moveView(views(), view.name, -1))));
    if (at < views().length - 1) menu.addItem((i) => i.setTitle("Move right").setIcon("arrow-right").onClick(() => this.setViews(moveView(views(), view.name, 1))));
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle("Delete")
        .setIcon("trash-2")
        .onClick(() => {
          const before = views();
          this.setViews(before.filter((v) => v.name !== view.name));
          const body = createFragment();
          const box = body.createDiv({ cls: "brewin-atlas-notice" });
          box.createDiv({ text: `Deleted “${view.name}”` });
          const undo = box.createDiv({ cls: "brewin-atlas-notice-actions" }).createEl("button", { text: "Undo" });
          const notice = new Notice(body, 8000);
          undo.addEventListener("click", () => {
            this.setViews(before);
            notice.hide();
          });
        })
    );
    menu.showAtMouseEvent(e);
  }

  /** A pin's card opened (`path`) or closed (`null`). Only the connections change, not the pins. */
  private select(path: string | null): void {
    if (this.selected === path) return;
    this.selected = path;
    this.drawConnections();
    this.lightRoutes();
  }

  /** Read each route file again if it changed since it was drawn, and show or hide each layer. */
  private async syncRoutes(): Promise<void> {
    const version = this.plugin.routeVersion;
    let read = false;
    await Promise.all(
      this.routeSets.map(async (set) => {
        set.layer.setVisible(set.enabled());
        // A family that is off isn't read at all.
        if (!routeShown(set.id, this.plugin.settings.layerFamilies)) {
          set.routes = [];
          set.drawn = -1;
          return;
        }
        if (set.drawn === version) return;
        set.drawn = version;
        const routes = await this.plugin.routes(set.path());
        // Another refresh may have started a newer read while this one waited, or the view closed.
        if (version !== this.plugin.routeVersion || !this.routeSets.includes(set)) return;
        set.routes = routes;
        set.layer.setRoutes(routes);
        read = true;
      })
    );
    // A kind's switch appears once its file has given routes.
    if (read) this.panel?.refreshLayers();
    this.lightRoutes();
  }

  /**
   * A tapped route lights itself and the places on it; a tapped place — a cable landing, a pipeline's end or
   * landfall, an LNG terminal — lights the routes its note names. With neither, every route is drawn alike.
   */
  private lightRoutes(): void {
    const chosen = this.selectedRoute;
    if (chosen) {
      for (const set of this.routeSets) set.layer.setLit(set === chosen.set ? new Set([chosen.route.id]) : null);
      const note = chosen.route.note;
      const places = note
        ? new Set(this.visible.filter((p) => ROUTE_FIELDS.some((f) => p.fields.get(f)?.some((v) => v.path === note))).map((p) => p.path))
        : null;
      this.pinLayer?.setHighlight(places && places.size > 0 ? places : null);
      return;
    }
    const pin = this.selected ? this.visible.find((p) => p.path === this.selected) : undefined;
    for (const set of this.routeSets) set.layer.setLit(routesNamedBy(pin, set.routes));
  }

  /**
   * Hubs are built from the visible pins, so narrowing the map narrows the connections shown
   * rather than leaving a fixed web that ignores the question being asked. On an unfiltered map
   * only the tapped pin's own are drawn, unless "all connections" is on.
   */
  private drawConnections(): void {
    const s = this.plugin.settings;
    const opts = { fields: s.edgeFields, maxGroup: s.edgeMaxGroup };
    // A map narrowed to a question shows the connections within the answer; one with a layer or two off is still the
    // whole map, and all of its connections would be a cobweb.
    const filtered = isFiltering(this.state) && this.visible.length <= NARROWED;
    let hubs: Hub[];
    if (s.edgesEnabled || filtered) {
      const key = `${opts.maxGroup} ${opts.fields.join(" ")}`;
      if (this.hubCache?.pins !== this.visible || this.hubCache.key !== key) this.hubCache = { pins: this.visible, key, hubs: buildHubs(this.visible, opts) };
      hubs = this.hubCache.hubs;
    } else {
      const pin = this.selected ? this.visible.find((p) => p.path === this.selected) : undefined;
      hubs = pin ? hubsOfPin(this.visible, pin, opts) : [];
    }
    const drawn = connectionsToDraw(hubs, { showAll: s.edgesEnabled, filtered, selected: this.selected });
    this.hubLayer?.render(drawn.hubs, drawn.selected);
    this.hubSpokes = spokeCount(drawn.hubs);
    // The tapped pin's company stays bright and the rest recedes; with nothing tapped, the hop
    // filter's own highlight applies.
    this.pinLayer?.setHighlight(drawn.lit ?? this.filterHighlight);
  }

  private focusTitle(): string | null {
    if (!this.state.focusPath) return null;
    return this.plugin.graph().nodes.get(this.state.focusPath)?.title ?? this.state.focusPath;
  }

  private pickFocus(): void {
    const candidates = focusCandidates(this.plugin.graph(), {
      hubCutoff: this.plugin.settings.hubCutoff,
    });
    new NotePickerModal(this.app, candidates, (choice) => {
      this.state = { ...this.state, focusPath: choice.id };
      this.refresh();
    }).open();
  }

  private setStatus(shown: number, total: number, rejected: number): void {
    if (!this.statusEl) return;
    this.statusEl.empty();
    const waiting = this.plugin.settings.startEmpty && shown === 0 && !this.state.showAll && !isFiltering(this.state);
    const text = waiting
      ? `${total.toLocaleString("en-GB")} places — choose what to show in Layers`
      : shown === total
        ? `${shown} ${shown === 1 ? "place" : "places"}`
        : `${shown} of ${total} places`;
    this.statusEl.createSpan({ text });

    const s = this.plugin.settings;
    const toggle = this.statusEl.createEl("a", {
      cls: "brewin-atlas-status-toggle" + (s.edgesEnabled ? " is-on" : ""),
      text: s.edgesEnabled ? `all connections: ${this.hubSpokes}` : "all connections",
    });
    toggle.setAttr(
      "aria-label",
      s.edgesEnabled
        ? "Showing every connection on the map. Tap to show only a tapped pin's."
        : "Tap a pin to see its connections, or tap here to show them all."
    );
    toggle.addEventListener("click", (e) => {
      e.preventDefault();
      s.edgesEnabled = !s.edgesEnabled;
      void this.plugin.saveSettings();
      this.refresh();
    });
    if (rejected > 0) {
      const link = this.statusEl.createEl("a", {
        cls: "brewin-atlas-status-warn",
        text: `${rejected} without coordinates`,
      });
      link.addEventListener("click", (e) => {
        e.preventDefault();
        this.plugin.showHealthReport();
      });
    }
    if (this.tiles?.isOffline()) {
      const retry = this.statusEl.createEl("a", {
        cls: "brewin-atlas-status-warn",
        text: "offline — retry",
      });
      retry.setAttr("aria-label", "The tile server isn't answering, so the map shows what this device has kept. Tap to try again.");
      retry.addEventListener("click", (e) => {
        e.preventDefault();
        this.tiles?.retry();
        this.refresh();
      });
    }
  }

  /**
   * Fly to a place and open its card — what search and "Show on map" land on. Filters that would
   * hide it are cleared, rather than leaving the search pointing at an empty spot.
   */
  revealPin(path: string): void {
    this.cancelPlacing();
    this.plugin.store.snapshot();
    this.setMode("map");
    const pin = this.plugin.store.snapshot().pins.find((p) => p.path === path);
    if (!pin || !this.map) {
      const off = this.app.metadataCache.getCache(path)?.frontmatter?.[this.plugin.settings.locationField] != null;
      new Notice(off ? "That place's layers are off in Brewin Atlas's settings." : "That note has no coordinates yet — the health report can place it.");
      return;
    }
    if (!this.visible.some((p) => p.path === path)) {
      this.state = emptyFilterState(this.plugin.settings.defaultHops);
      new Notice("Filters cleared to show it");
    }
    this.selected = path;
    this.map.setView([pin.coord.lat, pin.coord.lon], Math.max(this.map.getZoom(), REVEAL_ZOOM), { animate: false });
    this.refresh();
    this.pinLayer?.openCard(pin);
  }

  /** Show just these places, zoomed to fit them: what the news mentions, or what a search found. */
  showOnly(label: string, pins: Pin[]): void {
    this.cancelPlacing();
    this.setMode("map");
    if (!this.map || pins.length === 0) return;
    this.map.invalidateSize({ animate: false });
    this.state = { ...emptyFilterState(this.plugin.settings.defaultHops), only: { label, paths: new Set(pins.map((p) => p.path)) } };
    this.selected = null;
    const bounds = L.latLngBounds(pins.map((p) => [p.coord.lat, p.coord.lon]));
    this.map.fitBounds(bounds, { padding: [48, 48], maxZoom: 9, animate: false });
    this.refresh();
    if (pins.length === 1) this.pinLayer?.openCard(pins[0]);
  }

  /**
   * Set the "connected to" hop filter directly, rather than just panning to one pin — what the
   * relations view's "Show on map" reaches for: the whole neighbourhood it was just looking at,
   * not one place from it.
   */
  setFocusFilter(path: string, hops: number): void {
    this.state = { ...this.state, focusPath: path, hops };
    this.setMode("map");
    this.refresh();
  }

  // ── Placing a note ─────────────────────────────────────────────────────

  /**
   * Put a note on the map. Nothing is written until Save: a tap on a phone is too easy to get
   * wrong, and one of the health report's suggested fixes — Prudhoe Bay's — lost its minus sign
   * along with its decimal point and would land in Siberia.
   */
  startPlacing(placing: Placing): void {
    this.cancelPlacing();
    this.setMode("map");
    const map = this.map;
    if (!map) return;
    this.placing = placing;
    if (placing.start) map.setView([placing.start.lat, placing.start.lon], Math.max(map.getZoom(), 6), { animate: false });
    const at = placing.start ?? { lat: map.getCenter().lat, lon: map.getCenter().lng };
    this.placingMarker = L.marker([at.lat, at.lon], {
      icon: L.divIcon({ className: "brewin-atlas-placing-marker", html: PLACING_PIN, iconSize: [26, 36], iconAnchor: [13, 36] }),
      // Dragging the candidate is safe everywhere: nothing is written until Save.
      draggable: true,
      keyboard: false,
      zIndexOffset: 1000,
    }).addTo(map);
    this.placingMarker.on("dragend", () => this.renderPlacingBar());
    this.renderPlacingBar();
  }

  private movePlacingMarker(latlng: L.LatLng): void {
    this.placingMarker?.setLatLng(latlng);
    this.renderPlacingBar();
  }

  private renderPlacingBar(): void {
    const el = this.placingEl;
    const placing = this.placing;
    const marker = this.placingMarker;
    if (!el || !placing || !marker) return;
    el.empty();
    el.removeClass("is-hidden");
    const at = marker.getLatLng();
    el.createDiv({
      cls: "brewin-atlas-placing-title",
      text: placing.start ? `Is this where ${placing.title} is?` : `Where is ${placing.title}?`,
    });
    el.createDiv({
      cls: "brewin-atlas-placing-hint",
      text: `${placing.start ? "If not, tap" : "Tap"} the map to move the marker, then save. ${formatCoord({ lat: at.lat, lon: at.lng })}`,
    });
    const row = el.createDiv({ cls: "brewin-atlas-placing-actions" });
    const save = row.createEl("button", { cls: "mod-cta", text: "Save here" });
    save.addEventListener("click", () => {
      const done = this.placing;
      const where = this.placingMarker?.getLatLng();
      this.cancelPlacing();
      if (done && where) done.onSave({ lat: where.lat, lon: where.lng });
    });
    row.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.cancelPlacing());
  }

  private cancelPlacing(): void {
    this.placing = null;
    this.placingMarker?.remove();
    this.placingMarker = null;
    this.placingEl?.empty();
    this.placingEl?.addClass("is-hidden");
  }

  private async openNote(path: string, newLeaf: boolean): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(`Brewin Atlas: ${path} is no longer in the vault`);
      return;
    }
    await this.app.workspace.getLeaf(newLeaf ? "tab" : false).openFile(file);
  }

  private showPinMenu(pin: Pin, event: MouseEvent): void {
    const menu = new Menu();
    menu.addItem((i) =>
      i.setTitle("Open note").setIcon("file-text").onClick(() => void this.openNote(pin.path, false))
    );
    menu.addItem((i) =>
      i
        .setTitle("Open in new tab")
        .setIcon("file-plus")
        .onClick(() => void this.openNote(pin.path, true))
    );
    menu.addItem((i) =>
      i.setTitle("Relations").setIcon("git-fork").onClick(() => void this.plugin.showRelationsFor(pin.path))
    );
    menu.addItem((i) =>
      i
        .setTitle("Copy coordinates")
        .setIcon("copy")
        .onClick(() => {
          void navigator.clipboard.writeText(formatCoord(pin.coord));
          new Notice("Coordinates copied");
        })
    );
    // The only way to move a pin: pins can't be dragged, and placing writes nothing until Save.
    menu.addItem((i) =>
      i
        .setTitle("Move pin…")
        .setIcon("move")
        .onClick(() => void this.plugin.placeOnMap(pin.path, pin.title, pin.coord))
    );
    menu.addSeparator();
    PinLayer.fileMenu(this.app, menu, pin.path);
    menu.showAtMouseEvent(event);
  }

  private showMapMenu(e: L.LeafletMouseEvent): void {
    const menu = new Menu();
    menu.addItem((i) =>
      i
        .setTitle("New place here")
        .setIcon("map-pin")
        .onClick(() => void this.plugin.createPlaceAt(e.latlng.lat, e.latlng.lng))
    );
    menu.addItem((i) =>
      i
        .setTitle("Copy coordinates")
        .setIcon("copy")
        .onClick(() => {
          void navigator.clipboard.writeText(formatCoord({ lat: e.latlng.lat, lon: e.latlng.lng }));
          new Notice("Coordinates copied");
        })
    );
    menu.showAtMouseEvent(e.originalEvent);
  }

  /** Per device: a phone and a desktop each open where they were last left. */
  private saveViewport(): void {
    if (!this.map) return;
    const c = this.map.getCenter();
    this.plugin.saveViewport({ lat: c.lat, lon: c.lng }, this.map.getZoom());
  }
}
