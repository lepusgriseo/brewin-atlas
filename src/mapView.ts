// The map itself — an ItemView in the main workspace, because the map is the point of the
// plugin rather than a companion to the note you happen to have open.

import { Debouncer, ItemView, Menu, Notice, Platform, setIcon, WorkspaceLeaf, debounce } from "obsidian";
import * as L from "leaflet";

import { FALLBACK_CATEGORY, categoryLabel } from "./categories";
import { formatCoord } from "./coords";
import { CATEGORY_FIELD, FacetCache, emptyFilterState, toggleSelection } from "./facets";
import { applyFilters, isFiltering } from "./filter";
import { focusCandidates } from "./graph";
import { FilterPanel } from "./filterPanel";
import { HomeView } from "./homeView";
import { MapInsight, renderStarter } from "./mapInsight";
import { Nav, renderNav } from "./shell";
import { cleanDashboard } from "./dashboard";
import { HubLayer } from "./hubLayer";
import { Hub, buildHubs, connectionsToDraw, hubsOfPin, spokeCount } from "./hubs";
import { chooseKinds, kindsOn, routeShown, switchKinds } from "./layers";
import type { Detour } from "./scenario";
import { isDarkMap, mapThemeIcon, mapThemeLabel, nextMapTheme, themeClass } from "./mapTheme";
import { ROUTE_KINDS, RouteKind, RouteLayer, routeSwatch } from "./routeLayer";
import { COUNTRY_FIELD, countryKeys, CountryLookup, pinCountries, routesInCountries } from "./routeCountries";
import { ROUTE_FIELDS, Route, routesEndingAt, routesNamedBy } from "./routes";
import { ROUTE_LAYERS } from "./settings";
import type BrewinAtlasPlugin from "./main";
import { whenShown } from "./visibility";
import { MapNow, SavedMapView, captureView, isShowing, moveView, putView, renameView, stateOf } from "./mapViews";
import { NotePickerModal } from "./notePickerModal";
import { SaveViewModal } from "./relationsModals";
import { PinLayer } from "./pinLayer";
import { inView, padView } from "./cluster";
import { areasIn, OVERVIEW_MAX_ZOOM, pinOf, summaryIn } from "./mapCache";
import { SkeletonLayer } from "./skeleton";
import { OfflineModal } from "./areaSaver";
import { AtlasTileLayer } from "./tileLayer";
import { drawCountryCard } from "./countryCard";
import { TimeBar } from "./timeBar";
import { EventLayer } from "./eventLayer";
import { EventList } from "./eventList";
import { eventsIn, Spot, spotsOf, TimedEvent } from "./timelineEvents";
import { TimelineHost } from "./timelineHost";
import { periodLine, periodOf, Periods, PERIODS_NOTE, readPeriods } from "./periods";
import { TimeFilter, TimeIndex, buildTimeIndex, coverageOf, periodLabel, routesAt, spanStart } from "./timeline";
import { Coord, FilterState, LinkGraph, Pin } from "./types";

/** Above this many lines, a kind of route is redrawn only when the time slider stops. */
const ROUTES_WHILE_MOVING = 5000;

type ViewMode = "home" | "map";

/** One kind of route drawn on the map, and what it takes to keep it current. */
interface RouteSet {
  id: string;
  label: string;
  layer: RouteLayer;
  enabled: () => boolean;
  path: () => string;
  routes: Route[];
  /** Those in the countries the filters choose: every one, when none is chosen. */
  chosen: Route[];
  /** Those handed to the layer: the chosen ones, in the slider's year. */
  shown: Route[];
  /** The pins the chosen routes' countries were looked up in. */
  lookedIn: Pin[] | null;
  /** An unread file exists, so the layer can be offered. */
  available?: boolean;
  /** The countries, year and options the drawn lines are for, or null to draw afresh. */
  shownFor: string | null;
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
  private detourLayer: L.LayerGroup | null = null;
  private panelToggleBtn: HTMLElement | null = null;
  private themeBtn: HTMLElement | null = null;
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
  /** The events on the slider: the vault's notes, their markers and the list of the year's. */
  private timeline = new TimelineHost(this.app, () => this.plugin.settings);
  private eventLayer: EventLayer | null = null;
  private eventList: EventList | null = null;
  private eventRead: { pins: Pin[]; events: TimedEvent[] } | null = null;
  /** The dates of the pins with the events' years among the slider's stops. */
  private joined: { pins: TimeIndex; events: TimedEvent[]; index: TimeIndex } | null = null;

  // ── Home ───────────────────────────────────────────────────────────────────
  private mode: ViewMode;
  private home: HomeView | null = null;
  private homeEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private nav: Nav | null = null;
  /** The header's search, hidden on the home screen, which has its own. */
  private headerSearch: HTMLElement | null = null;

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
        // One thing was clicked, so one thing is shown: what was chosen on an earlier visit is let go.
        this.state = { ...emptyFilterState(this.plugin.settings.defaultHops), selections: toggleSelection(new Map(), field, key) };
        this.setMode("map");
        this.refresh();
      },
      onViewMap: () => this.setMode("map"),
      onKindsAndView: (kinds) => this.showKinds(kinds),
      onGoTo: (at) => this.goTo(at),
      onAsk: (question) => void this.plugin.openExplore(question),
      onViewHealth: () => this.plugin.showHealthReport(),
      onSearch: () => void this.plugin.openExplore(),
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
      onResize: () => this.fitEventList(),
      onList: () => {
        if (this.eventList?.open) this.eventList.hide();
        else this.eventList?.show();
      },
    });
    this.eventList = new EventList(wrap.createDiv({ cls: "brewin-atlas-events" }), {
      onOpen: (path, newTab) => void this.app.workspace.openLinkText(path, "", newTab),
      onFly: (spot) => this.flyToEvent(spot),
      onClose: () => this.eventList?.hide(),
    });
    this.insight = new MapInsight(wrap.createDiv({ cls: "brewin-atlas-insight is-hidden" }), () => this.plugin.settings.categories);
    this.insight.open = !Platform.isPhone;
    this.starterEl = wrap.createDiv({ cls: "brewin-atlas-starter is-hidden" });
    renderStarter(
      this.starterEl,
      (kinds) => this.showKinds(kinds),
      () => {
        this.state = { ...this.state, showAll: true };
        this.refresh();
      }
    );
    this.placingEl = wrap.createDiv({ cls: "brewin-atlas-placing is-hidden" });
    this.statusEl = root.createDiv({ cls: "brewin-atlas-status" });

    this.panel = new FilterPanel(panelEl, this.plugin.settings, {
      onFiltersTab: () => {
        if (!this.plugin.store.isReady()) this.waitForPlaces();
      },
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
          .filter((set) => set.routes.length > 0 || set.available)
          .map((set) => ({ id: set.id, label: set.label, on: set.enabled(), count: set.chosen.length, swatch: routeSwatch(ROUTE_KINDS[set.id], set.routes, this.contentEl) })),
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
        chosen: [],
        shown: [],
        lookedIn: null,
        drawn: -1,
        shownFor: null,
        layer: new RouteLayer(this.map!, this.app, kind, {
          onOpen: (p, newLeaf) => void this.openNote(p, newLeaf),
          onRelations: (p) => void this.plugin.showRelationsFor(p),
          onWhatIf: (p, e) => this.plugin.whatIfPlace(p, e),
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
      onWhatIf: (path, e) => this.plugin.whatIfPlace(path, e),
      onDetails: (pin) => this.plugin.showDataDetails(pin),
      periodLine: (pin) => {
        const p = periodOf(pin.frontmatter, this.periods());
        return p ? periodLine(p) : null;
      },
      onTypedRelations: (path, el) => void this.plugin.cardRelations(path, el, this.state.time?.year),
      onFigures: (pin, el) => drawCountryCard(el, this.plugin, pin.title, this.state.time?.year),
      trustRules: () => this.plugin.trustRules,
      onCheck: (path, title) => this.plugin.checkRecord(path, title),
      sources: () => this.plugin.sources,
    });

    this.map.on("moveend zoomend", () => this.persistViewport());
    // Clustering depends on zoom, so the pins are redrawn whenever it changes — but only the pins:
    // filters, the panel's facet counts and the connections are the same at every zoom, and
    // recomputing them over 59,000 pins on each scroll of the wheel was most of a zoom's cost.
    this.map.on("zoomend", () => {
      if (!this.light) this.pinLayer?.render(this.visible, this.selected);
    });
    // Only the pins near the view are drawn; a pan far enough draws the ones it brings in. From the cache, a move
    // of either sort reads what the new view needs.
    this.map.on("moveend", () => {
      if (this.light) void this.drawLight();
      else this.pinLayer?.followView();
    });
    this.map.on("moveend", () => this.lightViewChips());
    const look = debounce(() => this.renderInsight(), 150, true);
    this.map.on("moveend", look);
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
        this.applyMapTheme();
      })
    );
    this.applyMapTheme();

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
    this.clearDetours();
    this.panelToggleBtn = null;
    this.themeBtn = null;
    this.placing = null;
    this.placingMarker = null;
    this.placingEl = null;
    this.viewsEl = null;
    this.timeBar?.destroy();
    this.timeBar = null;
    this.eventLayer = null;
    this.eventList = null;
    if (this.timeFrame !== null) window.cancelAnimationFrame(this.timeFrame);
    this.home?.destroy();
    this.home = null;
    this.insight = null;
    this.starterEl = null;
    this.homeEl = null;
    this.bodyEl = null;
    this.nav = null;
    this.headerSearch = null;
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
    this.nav = renderNav(root, this.mode, this.plugin);
    const header = this.nav.tools;

    // Shaped like a search box, because that is what it is: one search over every place and every topic.
    const search = header.createEl("button", { cls: "brewin-atlas-search-box" });
    setIcon(search.createSpan({ cls: "brewin-atlas-search-box-icon" }), "search");
    search.createSpan({ cls: "brewin-atlas-search-box-text", text: "Find a place or company…" });
    search.setAttr("aria-label", "Search places, companies, articles and topics");
    search.addEventListener("click", () => this.plugin.openSearch());
    this.headerSearch = search;

    const add = header.createEl("button", { cls: "brewin-atlas-header-btn" });
    setIcon(add, "plus");
    add.createSpan({ text: "Add place" });
    add.setAttr("aria-label", "Add a place — put the marker where it goes, then name it");
    add.addEventListener("click", () => void this.plugin.addPlace());

    this.themeBtn = header.createEl("button", { cls: "brewin-atlas-header-btn brewin-atlas-theme-btn" });
    this.themeBtn.addEventListener("click", () => this.plugin.setMapTheme(nextMapTheme(this.plugin.mapTheme())));

    // Only meaningful below the drawer breakpoint (atlas.css hides it entirely above that width,
    // where the panel is a normal, always-visible sidebar) and only in map mode, where the panel
    // exists at all.
    this.panelToggleBtn = header.createEl("button", { cls: "brewin-atlas-header-btn brewin-atlas-panel-toggle" });
    setIcon(this.panelToggleBtn, "layers");
    this.panelToggleBtn.setAttr("aria-label", "Layers and filters");
    this.panelToggleBtn.addEventListener("click", () => this.togglePanel());
  }

  /**
   * The map's own light or dark look. Fixed by putting Obsidian's theme class on the view, so every variable under it
   * (colours, cards, pins) changes together; "follow" adds nothing. A canvas keeps pixels rather than variables, so
   * the world and the routes are drawn again.
   */
  applyMapTheme(): void {
    const theme = this.plugin.mapTheme();
    const fixed = themeClass(theme);
    this.contentEl.toggleClass("theme-dark", fixed === "theme-dark");
    this.contentEl.toggleClass("theme-light", fixed === "theme-light");
    const dark = isDarkMap(theme, activeDocument.body.classList.contains("theme-dark"));
    this.contentEl.toggleClass("brewin-atlas-dark-tiles", dark && this.plugin.settings.darkenTiles);
    this.skeleton?.refreshTheme();
    this.home?.retheme();
    // Some kinds of route take a different colour on the dark map.
    for (const set of this.routeSets) set.layer.retheme();
    this.drawConnections();
    this.panel?.refreshLayers();
    if (this.themeBtn) {
      this.themeBtn.empty();
      setIcon(this.themeBtn, mapThemeIcon(theme));
      const label = `Map colours: ${mapThemeLabel(theme).toLowerCase()}. Tap for ${mapThemeLabel(nextMapTheme(theme)).toLowerCase()}`;
      this.themeBtn.setAttr("aria-label", label);
      this.themeBtn.setAttr("title", label);
    }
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
    this.nav?.show(this.mode);
    this.nav?.el.toggleClass("is-home", this.mode === "home");
    // Leaving map mode with the drawer open would otherwise leave it open (and its backdrop
    // blocking taps) when the user comes back — home mode has nothing for it to filter anyway.
    if (this.mode !== "map") this.togglePanel(false);
  }

  private static readonly HOME_KEY = "brewin-atlas-dashboard";

  /** Redraw the dashboard from the current pins; until they are counted, with last time's figures. */
  private renderHome(): void {
    if (!this.home) return;
    const s = this.plugin.settings;
    const extras = {
      activeNote: this.app.workspace.getActiveFile()?.basename ?? null,
      mapViews: s.mapViews.map((v) => v.name),
      guide: !s.guideSeen,
    };
    const now = this.plugin.dashboardNow();
    if (!now) {
      const saved = this.app.loadLocalStorage(AtlasMapView.HOME_KEY) as { dashboard?: unknown; notes?: unknown } | null;
      const last = cleanDashboard(saved?.dashboard);
      this.home.render(last, 0, { ...extras, notes: Number(saved?.notes) || 0, counting: true });
      if (this.plugin.store.isReady()) {
        void this.plugin.dashboard().then(() => this.mode === "home" && this.renderHome());
        return;
      }
      // A phone with a map cache does not read every pin just to show the home screen.
      void this.plugin.mapCache.open().then((meta) => {
        if (!Platform.isMobile || !meta) return this.waitForPlaces();
        if (!last && meta.home && this.mode === "home") this.home?.render(cleanDashboard(meta.home), 0, { ...extras, notes: 0, counting: false });
      });
      return;
    }
    // A file count, not the relations graph's node count: building that graph to print one number
    // on the home screen made opening the Atlas wait for it.
    const notes = this.plugin.worldNoteCount();
    this.app.saveLocalStorage(AtlasMapView.HOME_KEY, { dashboard: now, notes });
    this.home.render(now, this.plugin.store.snapshot().rejected.length, { ...extras, notes, counting: false });
  }

  // ── What is in view ─────────────────────────────────────────────────────

  private insight: MapInsight | null = null;
  private starterEl: HTMLElement | null = null;

  private renderInsight(): void {
    if (!this.map || !this.insight) return;
    const b = this.map.getBounds();
    // The map wraps, so a view past the date line is brought back to where the pins are.
    const west = b.getWest(), width = Math.min(360, b.getEast() - west);
    const inside = (p: Pin): boolean => p.coord.lat >= b.getSouth() && p.coord.lat <= b.getNorth() && (((p.coord.lon - west) % 360) + 360) % 360 <= width;
    this.insight.render(this.light ? [] : this.visible, inside, () => {
      this.insight!.open = !this.insight!.open;
      this.renderInsight();
    });
  }

  private renderStarter(shown: number): void {
    const empty = shown === 0 && !this.placing && kindsOn(this.state, this.allKinds(), this.plugin.settings.startEmpty).size === 0;
    // With events on the map it is not empty, and the card would sit on top of them.
    const events = !!this.state.time && this.state.time.events !== false && !!this.eventRead?.events.length;
    this.starterEl?.toggleClass("is-hidden", !empty || events);
  }

  /** The map with only these kinds drawn. */
  showKinds(kinds: string[]): void {
    this.state = chooseKinds(this.state, this.allKinds(), new Set(kinds));
    this.setMode("map");
    this.refresh();
  }

  goTo(at: Coord): void {
    this.setMode("map");
    this.map?.setView([at.lat, at.lon], 5, { animate: false });
  }

  /** The places are read in the background, and the view drawn when they have been. */
  private waiting = false;

  private waitForPlaces(): void {
    if (this.waiting) return;
    this.waiting = true;
    if (!this.light && this.visible.length === 0 && this.statusEl) this.statusEl.setText("Reading your places…");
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
      void this.refreshLight();
      return;
    }
    this.light = false;
    this.mapStale = false;
    const s = this.plugin.settings;
    const snapshot = this.plugin.store.snapshot();
    this.eventRead = null;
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
    if (this.state.time) {
      // What is chosen whatever the year: the same filters with the slider left out.
      const chosen = applyFilters({
        pins: snapshot.pins,
        graph,
        state: { ...this.state, time: undefined },
        activePath: this.app.workspace.getActiveFile()?.path ?? null,
        hubCutoff: s.hubCutoff,
        requireChoice: s.startEmpty,
      }).visible;
      this.timeBar?.setCoverage(coverageOf(this.dates(snapshot.pins), chosen), (kind) => s.categories.find((c) => c.id === kind)?.label ?? kind);
    }
    this.drawEvents(true);
    this.renderInsight();
    this.renderStarter(visible.length);
  }

  // ── Drawing from the map cache ─────────────────────────────────────────

  /** True while the map is drawn from the cache, with the pins not all read. */
  private light = false;
  private lightTurn = 0;

  /** Only the layer switches can be answered without every pin. */
  private cacheCanAnswer(): boolean {
    const s = this.state;
    return !s.focusPath && !s.followActive && !s.only && !s.time && [...s.selections.keys()].every((f) => f === CATEGORY_FIELD);
  }

  private async refreshLight(): Promise<void> {
    const meta = await this.plugin.mapCache.open();
    if (this.plugin.store.isReady()) return this.refresh();
    if (!meta || !this.cacheCanAnswer()) {
      this.light = false;
      this.waitForPlaces();
      return;
    }
    this.light = true;
    this.mapStale = false;
    this.hubLayer?.render([]);
    void this.syncRoutes();
    await this.drawLight();
    this.plugin.timing("map drawn from the cache");
    // A computer goes on to read everything, so filters and search are ready; a phone waits to be asked.
    if (!Platform.isMobile) this.waitForPlaces();
  }

  private async drawLight(): Promise<void> {
    const meta = this.plugin.mapCache.peek();
    if (!meta || !this.map || !this.pinLayer) return;
    const turn = ++this.lightTurn;
    const all = this.allKinds();
    const on = kindsOn(this.state, all, this.plugin.settings.startEmpty);
    const b = this.map.getBounds();
    const view = padView({ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }, 0.25);
    const zoom = Math.round(this.map.getZoom());
    let shown: number;
    if (zoom <= OVERVIEW_MAX_ZOOM) {
      const clusters = on.size ? summaryIn(await this.plugin.mapCache.overview(zoom), meta, on, view) : [];
      if (turn !== this.lightTurn || !this.light) return;
      this.pinLayer.renderSummary(clusters);
      shown = meta.kinds.reduce((n, k, i) => n + (on.has(k) ? meta.counts[i] : 0), 0);
    } else {
      const lists = on.size ? await Promise.all(areasIn(meta.areas, view).map((k) => this.plugin.mapCache.area(k))) : [];
      if (turn !== this.lightTurn || !this.light) return;
      const resolve = (link: string, from: string) => this.app.metadataCache.getFirstLinkpathDest(link, from)?.path ?? null;
      const pins: Pin[] = [];
      for (const list of lists) {
        for (const a of list) {
          if (on.has(meta.kinds[a[2]]) && inView({ lat: a[3], lon: a[4] }, view)) pins.push(pinOf(a, meta, resolve));
        }
      }
      this.visible = pins;
      this.pinLayer.render(pins, this.selected);
      shown = pins.length;
    }
    const facets = {
      get: (field: string) => ({
        field,
        label: field === CATEGORY_FIELD ? "Kind" : field,
        values:
          field === CATEGORY_FIELD
            ? meta.kinds
                .map((k, i) => ({ key: k, label: categoryLabel(k, this.plugin.settings.categories), count: meta.counts[i] }))
                .sort((x, y) => y.count - x.count)
            : [],
      }),
    };
    this.panel?.setShown(shown);
    this.panel?.render(facets, this.state, null, shown);
    this.statusEl?.setText(`${shown.toLocaleString("en-GB")} of ${meta.total.toLocaleString("en-GB")} places, from the map cache`);
    this.renderViewChips();
    this.renderInsight();
    this.renderStarter(shown);
  }

  /** Every kind a pin can have, including pins with none. */
  private allKinds(): string[] {
    return [...this.plugin.settings.categories.map((c) => c.id), FALLBACK_CATEGORY];
  }

  // ── The time slider ────────────────────────────────────────────────────

  /** The register of when named periods began; empty when the vault has none. */
  private periods(): Periods {
    const file = this.app.vault.getFileByPath(PERIODS_NOTE);
    return readPeriods(file ? this.app.metadataCache.getFileCache(file)?.frontmatter : undefined);
  }

  /** The pins' dates, read again only when the pins or the date properties have changed. */
  private dates(pins: Pin[]): TimeIndex {
    const fields = this.plugin.settings.timeFields;
    const periods = this.periods();
    const key = JSON.stringify([fields, [...periods]]);
    if (this.timeIndex?.index.pins !== pins || this.timeIndex.fields !== key) {
      this.timeIndex = { index: buildTimeIndex(pins, fields, new Date().getFullYear(), (fm) => periodOf(fm, periods)?.start ?? null), fields: key };
    }
    const dated = this.timeIndex.index;
    const events = this.eventsOf(pins);
    if (this.joined?.pins !== dated || this.joined.events !== events) {
      const stops = [...new Set([...dated.stops, ...events.map((e) => e.year)])].sort((a, b) => a - b);
      this.joined = { pins: dated, events, index: { ...dated, stops, eventYears: events.map((e) => e.year) } };
    }
    return this.joined.index;
  }

  /** The events as last read; a refresh reads them again, a drag of the slider does not. */
  private eventsOf(pins: Pin[]): TimedEvent[] {
    if (this.eventRead?.pins !== pins) this.eventRead = { pins, events: this.timeline.events(pins) };
    return this.eventRead.events;
  }

  /** The year's events on the map and in the list. While the slider moves, the list waits. */
  private drawEvents(settled: boolean): void {
    const time = this.state.time;
    if (!time || time.events === false || !this.map) {
      this.eventLayer?.clear();
      this.eventList?.hide();
      this.timeBar?.setEvents(null);
      return;
    }
    const all = this.eventsOf(this.plugin.store.snapshot().pins);
    const year = eventsIn(all, time.year, spanStart(time));
    this.eventLayer ??= new EventLayer(
      this.map,
      (spot) => this.eventList?.show(spot.key),
      Platform.isPhone
    );
    this.eventLayer.render(spotsOf(year));
    this.timeBar?.setEvents(all.length ? year.length : null);
    if (settled) {
      // The list stops above the bar, whose height depends on the screen and on its chips.
      this.fitEventList();
      this.eventList?.set(year, periodLabel(time));
    }
  }

  /** The list stops above the bar, whose height depends on the screen and on what it shows. */
  private fitEventList(): void {
    const bar = this.timeBar?.height();
    if (bar) this.contentEl.setCssProps({ "--brewin-atlas-time-height": `${bar}px` });
  }

  private flyToEvent(spot: Spot): void {
    if (!this.map) return;
    // On a phone the list covers the lower half, where the spot would land.
    if (Platform.isPhone) this.eventList?.hide();
    this.map.flyTo([spot.lat, spot.lon], Math.max(this.map.getZoom(), spot.how === "place" ? 8 : 4));
  }

  private toggleTime(): void {
    if (this.state.time) {
      this.setTime(undefined, true);
      return;
    }
    if (!this.plugin.store.isReady()) {
      new Notice("Reading every place first…");
      void this.plugin.store.prepare().then(() => this.map && this.toggleTime());
      return;
    }
    this.eventRead = null;
    const index = this.dates(this.plugin.store.snapshot().pins);
    if (index.dated === 0 && !this.eventsOf(index.pins).length) {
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
      this.drawRoutesInTime(false);
      this.lightRoutes();
      this.timeBar?.setCount(visible.length);
      this.drawEvents(false);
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
    menu.addItem((i) => i.setTitle("Saved queries…").setIcon("search").onClick(() => this.plugin.pickSavedQuery()));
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
          set.chosen = [];
          set.shown = [];
          set.drawn = -1;
          set.shownFor = null;
          return;
        }
        // Tens of thousands of routes are not read until somebody wants them; its switch needs only the file.
        if (ROUTE_KINDS[set.id].onlyChosen) {
          set.layer.setShowAll(this.plugin.settings.allAirRoutes);
          if (!set.enabled()) {
            set.available = await this.app.vault.adapter.exists(set.path());
            return;
          }
        }
        if (set.drawn === version) return;
        set.drawn = version;
        const routes = await this.plugin.routes(set.path());
        // Another refresh may have started a newer read while this one waited, or the view closed.
        if (version !== this.plugin.routeVersion || !this.routeSets.includes(set)) return;
        set.routes = routes;
        set.shownFor = null;
        read = true;
      })
    );
    const recounted = this.drawRoutesInTime(true);
    // A kind's switch appears once its file has given routes, or for an unread one once it is found.
    if (read || recounted || this.routeSets.some((s) => s.available && !s.routes.length)) this.panel?.refreshLayers();
    this.lightRoutes();
  }

  /**
   * Hand each kind its routes in the chosen countries and the slider's year, or all of them without either. While the
   * slider is moving, a kind with very many lines waits until it stops. True if a kind's count changed.
   */
  private drawRoutesInTime(settled: boolean): boolean {
    const time = this.state.time;
    const countries = this.state.selections.get(COUNTRY_FIELD);
    const want = `${time ? `${time.year}:${time.mode}:${time.undated}` : "all"}|${[...(countries ?? [])].sort().join("|")}`;
    // An airline route's countries are its airports', so they are looked up again when the pins change.
    const pins = countries?.size && this.plugin.store.isReady() ? this.plugin.store.snapshot().pins : null;
    let recounted = false;
    const fields = this.plugin.settings.timeFields;
    const noteOf = (path: string) => this.app.metadataCache.getCache(path)?.frontmatter;
    for (const set of this.routeSets) {
      if ((set.shownFor === want && set.lookedIn === pins) || (!settled && set.routes.length > ROUTES_WHILE_MOVING)) continue;
      const afresh = set.shownFor !== want;
      set.shownFor = want;
      set.lookedIn = pins;
      const before = set.chosen;
      set.chosen = routesInCountries(set.routes, countries, this.countryLookup(pins));
      if (before.length !== set.chosen.length) recounted = true;
      // The pins change with every note edited; tens of thousands of lines are drawn again only if they differ.
      if (!afresh && before.length === set.chosen.length && before.every((r, i) => r === set.chosen[i])) continue;
      set.shown = time ? routesAt(set.chosen, time, fields, noteOf) : set.chosen;
      set.layer.setRoutes(set.shown);
    }
    // A route the filters now hide is no longer selected.
    const open = this.selectedRoute;
    if (open && !open.set.shown.some((r) => r.id === open.route.id)) this.map?.closePopup();
    return recounted;
  }

  private countries: { pins: Pin[] | null; look: CountryLookup } | null = null;

  /** Where routes' countries are read from; the indexes over the pins are kept until the pins change. */
  private countryLookup(pins: Pin[] | null): CountryLookup {
    if (this.countries?.pins !== pins || !this.countries) {
      this.countries = {
        pins,
        look: { ofNote: (path) => countryKeys(this.app.metadataCache.getCache(path)?.frontmatter?.[COUNTRY_FIELD]), ...pinCountries(pins ?? []) },
      };
    }
    return this.countries.look;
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
      const ends = chosen.route.ends;
      const places = ends
        ? new Set(ends)
        : note
        ? new Set(this.visible.filter((p) => ROUTE_FIELDS.some((f) => p.fields.get(f)?.some((v) => v.path === note))).map((p) => p.path))
        : null;
      this.pinLayer?.setHighlight(places && places.size > 0 ? places : null);
      return;
    }
    const pin = this.selected ? this.visible.find((p) => p.path === this.selected) : undefined;
    for (const set of this.routeSets) {
      set.layer.setLit(ROUTE_KINDS[set.id].onlyChosen ? routesEndingAt(this.selected, set.shown) : routesNamedBy(pin, set.shown));
    }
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

  /** The longer ways round a closed place, dashed over the map until something else is shown. */
  showDetours(detours: Detour[]): void {
    this.clearDetours();
    const lines = detours.filter((d) => d.parts.length);
    if (!this.map || !lines.length) return;
    this.setMode("map");
    const colour = getComputedStyle(this.contentEl).getPropertyValue("--text-accent").trim() || "#e2561f";
    const group = L.layerGroup();
    const all: L.LatLngExpression[] = [];
    for (const d of lines) {
      for (const part of d.parts) {
        const latlngs = part.map(([lon, lat]) => [lat, lon] as L.LatLngTuple);
        all.push(...latlngs);
        L.polyline(latlngs, { color: colour, weight: 3, opacity: 0.9, dashArray: "8 8", interactive: false }).addTo(group);
      }
    }
    group.addTo(this.map);
    this.detourLayer = group;
    this.map.fitBounds(L.latLngBounds(all), { padding: [48, 48], animate: false });
  }

  clearDetours(): void {
    this.detourLayer?.remove();
    this.detourLayer = null;
  }

  /** Show just these places, zoomed to fit them: what the news mentions, or what a search found. */
  showOnly(label: string, pins: Pin[]): void {
    this.clearDetours();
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
    await this.plugin.openOrMake(path, newLeaf);
  }

  private showPinMenu(pin: Pin, event: MouseEvent): void {
    const menu = new Menu();
    // A pin kept as data has no note yet: its details, or making the note, instead of the note's own actions.
    if (pin.data) {
      menu.addItem((i) => i.setTitle("Details").setIcon("info").onClick(() => this.plugin.showDataDetails(pin)));
      menu.addItem((i) => i.setTitle("Make a note").setIcon("file-plus").onClick(() => void this.openNote(pin.path, false)));
      menu.addItem((i) =>
        i
          .setTitle("Copy coordinates")
          .setIcon("copy")
          .onClick(() => {
            void navigator.clipboard.writeText(formatCoord(pin.coord));
            new Notice("Coordinates copied");
          })
      );
      menu.showAtMouseEvent(event);
      return;
    }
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
