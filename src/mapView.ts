// The map itself — an ItemView in the main workspace, because the map is the point of the
// plugin rather than a companion to the note you happen to have open.

import { Debouncer, ItemView, Menu, Notice, setIcon, TFile, WorkspaceLeaf, debounce } from "obsidian";
import * as L from "leaflet";

import { categoryLabel } from "./categories";
import { buildFacetsFor, emptyFilterState, toggleSelection } from "./facets";
import { applyFilters } from "./filter";
import { focusCandidates } from "./graph";
import { FilterPanel } from "./filterPanel";
import { HomeView } from "./homeView";
import { computeHomeStats } from "./homeStats";
import { HubLayer } from "./hubLayer";
import { buildHubs, spokeCount } from "./hubs";
import type BrewinAtlasPlugin from "./main";
import { NotePickerModal } from "./notePickerModal";
import { PinLayer } from "./pinLayer";
import { SkeletonLayer } from "./skeleton";
import { AtlasTileLayer } from "./tileLayer";
import { FilterState, Pin } from "./types";

type ViewMode = "home" | "map";

export const ATLAS_VIEW_TYPE = "brewin-atlas-map";

const WORLD_CENTRE: L.LatLngExpression = [25, 10];
const WORLD_ZOOM = 2;

export class AtlasMapView extends ItemView {
  private map: L.Map | null = null;
  private tiles: AtlasTileLayer | null = null;
  private skeleton: SkeletonLayer | null = null;
  private pinLayer: PinLayer | null = null;
  private hubLayer: HubLayer | null = null;
  private panel: FilterPanel | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private statusEl: HTMLElement | null = null;
  private state: FilterState;
  private hubSpokes = 0;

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
  /** A drag fires `moveend` continuously; without this every frame would hit disk. */
  private persistViewport: Debouncer<[], void>;

  // ── Home ───────────────────────────────────────────────────────────────────
  private mode: ViewMode;
  private home: HomeView | null = null;
  private homeEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private homeBtn: HTMLElement | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: BrewinAtlasPlugin
  ) {
    super(leaf);
    this.state = emptyFilterState(plugin.settings.defaultHops);
    this.persistViewport = debounce(() => void this.saveViewport(), 800, false);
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
    });

    const body = root.createDiv({ cls: "brewin-atlas-body" });
    this.bodyEl = body;
    // Backdrop before the panel so the panel's own shadow falls over it, not the other way round.
    this.backdropEl = body.createDiv({ cls: "brewin-atlas-panel-backdrop" });
    this.backdropEl.addEventListener("click", () => this.togglePanel(false));
    const panelEl = body.createDiv({ cls: "brewin-atlas-panel" });
    this.panelEl = panelEl;
    const mapEl = body.createDiv({ cls: "brewin-atlas-map" });
    this.statusEl = root.createDiv({ cls: "brewin-atlas-status" });

    this.panel = new FilterPanel(panelEl, this.plugin.settings, {
      onToggle: (field, key) => {
        this.state = { ...this.state, selections: toggleSelection(this.state.selections, field, key) };
        this.refresh();
      },
      onClear: () => {
        this.state = emptyFilterState(this.plugin.settings.defaultHops);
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
    });

    const s = this.plugin.settings;
    this.map = L.map(mapEl, {
      center: s.lastCentre ? [s.lastCentre.lat, s.lastCentre.lon] : WORLD_CENTRE,
      zoom: s.lastZoom ?? WORLD_ZOOM,
      worldCopyJump: true,
      zoomControl: true,
      attributionControl: true,
      // Leaflet's default is a bouncy 'wheel zooms a whole level'; this feels closer to every
      // other map the user touches.
      wheelPxPerZoomLevel: 120,
    });

    // Order matters: the skeleton is the bottom layer, tiles cover it when they arrive, pins
    // sit on top of whichever of the two the user ends up looking at.
    if (s.skeletonEnabled) {
      this.skeleton = new SkeletonLayer(this.app, this.plugin.manifest.dir ?? "");
      void this.skeleton.addTo(this.map);
    }
    if (s.tilesEnabled) this.addTiles();

    // Hubs before pins, so a spoke never draws over the pin it points at.
    this.hubLayer = new HubLayer(this.map, {
      onSelect: (field, key) => {
        this.state = { ...this.state, selections: toggleSelection(this.state.selections, field, key) };
        this.refresh();
      },
    });

    this.pinLayer = new PinLayer(this.app, this.map, s, {
      onOpen: (path, newLeaf) => void this.openNote(path, newLeaf),
      onMoved: (path, lat, lon) => void this.plugin.writeCoord(path, lat, lon),
      onContext: (pin, event) => this.showPinMenu(pin, event),
    });

    this.map.on("moveend zoomend", () => this.persistViewport());
    // Clustering depends on zoom, so the pins have to be rebuilt whenever it changes.
    this.map.on("zoomend", () => this.refresh());
    this.map.on("contextmenu", (e: L.LeafletMouseEvent) => this.showMapMenu(e));

    // The skeleton is drawn to a canvas, which keeps pixels rather than CSS variables — a theme
    // switch would otherwise leave a light-coloured world under a dark UI.
    this.registerEvent(this.app.workspace.on("css-change", () => this.skeleton?.refreshTheme()));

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

    this.applyMode();
    this.refresh();
  }

  async onClose(): Promise<void> {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.skeleton?.remove();
    this.skeleton = null;
    this.map?.remove();
    this.map = null;
    this.tiles = null;
    this.pinLayer = null;
    this.hubLayer = null;
    this.panel = null;
    this.panelEl = null;
    this.backdropEl = null;
    this.panelToggleBtn = null;
    this.home = null;
    this.homeEl = null;
    this.bodyEl = null;
    this.homeBtn = null;
  }

  // ── Home / map switching ────────────────────────────────────────────────

  private renderHeader(root: HTMLElement): void {
    const header = root.createDiv({ cls: "brewin-atlas-header" });
    const brand = header.createDiv({ cls: "brewin-atlas-header-brand" });
    setIcon(brand.createSpan({ cls: "brewin-atlas-header-icon" }), "map");
    brand.createSpan({ cls: "brewin-atlas-header-title", text: "Atlas" });

    header.createDiv({ cls: "brewin-atlas-header-spacer" });

    // Only meaningful below the drawer breakpoint (atlas.css hides it entirely above that width,
    // where the panel is a normal, always-visible sidebar) and only in map mode, where the panel
    // exists at all.
    this.panelToggleBtn = header.createEl("button", { cls: "brewin-atlas-header-btn brewin-atlas-panel-toggle" });
    setIcon(this.panelToggleBtn, "sliders-horizontal");
    this.panelToggleBtn.setAttr("aria-label", "Filters");
    this.panelToggleBtn.addEventListener("click", () => this.togglePanel());

    this.homeBtn = header.createEl("button", { cls: "brewin-atlas-header-btn" });
    this.homeBtn.addEventListener("click", () => this.setMode(this.mode === "home" ? "map" : "home"));
  }

  private togglePanel(open = !this.panelOpen): void {
    this.panelOpen = open;
    this.panelEl?.toggleClass("is-open", open);
    this.backdropEl?.toggleClass("is-open", open);
  }

  private setMode(mode: ViewMode): void {
    this.mode = mode;
    this.applyMode();
    if (mode === "home") this.renderHome();
    // Leaving `display:none` changes the map container's size; Leaflet needs telling explicitly
    // rather than waiting on the resize observer, so the tiles are correct on the very first frame.
    if (mode === "map") requestAnimationFrame(() => this.map?.invalidateSize());
  }

  private applyMode(): void {
    this.homeEl?.toggleClass("is-hidden", this.mode !== "home");
    this.bodyEl?.toggleClass("is-hidden", this.mode !== "map");
    this.statusEl?.toggleClass("is-hidden", this.mode !== "map");
    this.panelToggleBtn?.toggleClass("is-hidden", this.mode !== "map");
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

  /** Recompute and redraw the homepage from the current snapshot. Cheap — same data the map uses. */
  private renderHome(): void {
    if (!this.home) return;
    const s = this.plugin.settings;
    const snapshot = this.plugin.store.snapshot();
    const stats = computeHomeStats(snapshot.pins, s.categories);
    this.home.render(stats, snapshot.rejected.length);
  }

  private addTiles(): void {
    if (!this.map) return;
    const s = this.plugin.settings;
    this.tiles = new AtlasTileLayer(s.tileUrl, {
      userAgent: s.tileUserAgent,
      attribution: s.tileAttribution,
      maxZoom: 19,
      // Leaflet keeps a lower-zoom tile visible under a loading one; keeping that on means a
      // failed fetch offline leaves the previous view rather than a checkerboard of gaps.
      keepBuffer: 2,
    });
    this.tiles.addTo(this.map);
  }

  /** Rebuild everything from the store. Cheap enough to call on any vault change. */
  refresh(): void {
    if (this.mode === "home") this.renderHome();
    if (!this.pinLayer) return;
    const s = this.plugin.settings;
    const snapshot = this.plugin.store.snapshot();
    const graph = this.plugin.graph();

    const { visible, highlighted } = applyFilters({
      pins: snapshot.pins,
      graph,
      state: this.state,
      activePath: this.app.workspace.getActiveFile()?.path ?? null,
      hubCutoff: s.hubCutoff,
    });

    this.pinLayer.render(visible);
    this.pinLayer.setHighlight(highlighted);

    // Hubs are built from the visible pins, so narrowing the map narrows the connections shown
    // rather than leaving a fixed web that ignores the question being asked.
    const hubs = s.edgesEnabled
      ? buildHubs(visible, { fields: s.edgeFields, maxGroup: s.edgeMaxGroup })
      : [];
    this.hubLayer?.render(hubs);
    this.hubSpokes = spokeCount(hubs);

    const facets = buildFacetsFor(
      snapshot.pins,
      s.facetFields,
      (id) => categoryLabel(id, s.categories),
      this.state.selections
    );
    this.panel?.setShown(visible.length);
    this.panel?.render(facets, this.state, this.focusTitle(), visible.length);

    this.setStatus(visible.length, snapshot.pins.length, snapshot.rejected.length);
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
    const text =
      shown === total
        ? `${shown} ${shown === 1 ? "place" : "places"}`
        : `${shown} of ${total} places`;
    this.statusEl.createSpan({ text });

    const s = this.plugin.settings;
    const toggle = this.statusEl.createEl("a", {
      cls: "brewin-atlas-status-toggle" + (s.edgesEnabled ? " is-on" : ""),
      text: s.edgesEnabled ? `connections: ${this.hubSpokes}` : "connections",
    });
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
        text: "no tiles — retry",
      });
      retry.setAttr("aria-label", "Tile requests are failing. The console has the reason.");
      retry.addEventListener("click", (e) => {
        e.preventDefault();
        this.tiles?.retry();
        this.refresh();
      });
    }
  }

  focusNote(path: string): void {
    this.pinLayer?.panTo(path);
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
      i
        .setTitle("Copy coordinates")
        .setIcon("copy")
        .onClick(() => {
          void navigator.clipboard.writeText(`${pin.coord.lat},${pin.coord.lon}`);
          new Notice("Coordinates copied");
        })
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
          void navigator.clipboard.writeText(`${e.latlng.lat},${e.latlng.lng}`);
          new Notice("Coordinates copied");
        })
    );
    menu.showAtMouseEvent(e.originalEvent);
  }

  private async saveViewport(): Promise<void> {
    if (!this.map) return;
    const c = this.map.getCenter();
    this.plugin.settings.lastCentre = { lat: c.lat, lon: c.lng };
    this.plugin.settings.lastZoom = this.map.getZoom();
    await this.plugin.saveSettings();
  }
}
