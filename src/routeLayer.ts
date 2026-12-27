// Drawing routes — sea lanes, resource railways, power cables, oil and gas pipelines, submarine cables — and the
// card a route opens.
//
// Every kind of route draws on one shared canvas, in a pane under the pins and the connection spokes, so they read
// as the map's wiring rather than something to tap first. One canvas, not one per kind: a canvas takes every
// pointer event over its whole area, even where it drew nothing, so a second canvas on top would leave the
// routes under it untappable. One canvas hit-tests all of them. What differs between kinds — colours, what the
// card says — comes from a RouteKind.

import { App, CachedMetadata, Platform, TFile } from "obsidian";
import * as L from "leaflet";

import { DEFAULT_ROUTE_COLOUR, Route, isGoneRoute, isPlannedRoute, railMinZoom } from "./routes";

export type Emphasis = "normal" | "strong" | "faded";

export interface RouteKind {
  /** The id its settings are kept under (settings.ts ROUTE_LAYERS). */
  id: string;
  /** "Submarine cable", "Gas pipeline" — the card's second line. */
  label: string;
  /**
   * Style for one part of a route: an offshore stretch can differ from an onshore one. `dark` is the theme, for
   * kinds whose colour would vanish on one of the two maps.
   */
  style(route: Route, offshore: boolean, emphasis: Emphasis, dark: boolean): L.PathOptions;
  /** False for background lines with no note to open (sea lanes): drawn, but never hovered or tapped. */
  interactive?: boolean;
  /**
   * The lowest zoom at which a route is drawn, if not every zoom: a continent's tram lines and old trackbeds are
   * hundreds of thousands of points, and drawing them while the whole of Europe is in view only slows the map down.
   */
  minZoom?(route: Route): number;
  /**
   * Too many to draw at once (airline routes): only the lit ones are drawn, those of the tapped place, unless the
   * reader asks for all of them. Such a file is also read only when the layer is on.
   */
  onlyChosen?: boolean;
  /** The card's fact rows, from the route's note. */
  rows(route: Route, fm: Record<string, unknown>, cache: CachedMetadata | null, add: (key: string, value: string | HTMLElement) => void, link: (field: string) => HTMLElement | null): void;
  /** Small print under the facts: how far to trust the line. */
  footnote: string;
  /** Where to send a reader when the vault has no note for the route. */
  external?(route: Route): { text: string; href: string } | null;
}

export interface RouteLayerEvents {
  onOpen: (path: string, newLeaf: boolean) => void;
  onRelations: (path: string) => void;
  /** "What if…" on a route's card. */
  onWhatIf: (path: string, e: MouseEvent) => void;
  /** A route's card opened or closed: the map lights that route and the places on it, then lets go. */
  onSelect: (route: Route | null) => void;
  /** True while the map is waiting for a tap of its own (placing a pin): the tap goes to it instead. */
  passThrough: (latlng: L.LatLng) => boolean;
}

interface Drawn {
  route: Route;
  lines: { line: L.Polyline; offshore: boolean }[];
  /** How it is drawn now, so a restyle touches only the routes whose look changes. */
  emphasis: Emphasis;
}

/** Dark where `from` is: the nearest element that fixes a light or dark look decides, and Obsidian's own does by default. */
const isDark = (from: Element = activeDocument.body) => (from.closest(".theme-dark, .theme-light") ?? activeDocument.body).classList.contains("theme-dark");

/** Above the tiles (200), under the spokes (400) and the pins (600). */
const ROUTE_PANE = "brewin-atlas-routes";
const RENDERERS = new WeakMap<L.Map, L.Canvas>();

/** The one canvas every route on this map draws on. */
function routeRenderer(map: L.Map): L.Canvas {
  let r = RENDERERS.get(map);
  if (!r) {
    if (!map.getPane(ROUTE_PANE)) map.createPane(ROUTE_PANE).addClass("brewin-atlas-route-pane");
    // A line two pixels wide is all but impossible to tap without some slack around it; a finger needs more.
    r = L.canvas({ pane: ROUTE_PANE, padding: 0.3, tolerance: Platform.isMobile ? 10 : 5 });
    RENDERERS.set(map, r);
  }
  return r;
}

export class RouteLayer {
  private group: L.LayerGroup;
  private renderer: L.Canvas;
  private drawn: Drawn[] = [];
  /** Lines currently in the group, so a zoom adds and removes only what changed. */
  private shown = new Set<Drawn>();
  /** Routes to draw bold, with the rest faded; null leaves every route as it is. */
  private lit: Set<string> | null = null;
  private hovered: string | null = null;
  private visible = false;
  private from: Element;

  constructor(
    private map: L.Map,
    private app: App,
    private kind: RouteKind,
    private events: RouteLayerEvents
  ) {
    this.renderer = routeRenderer(map);
    this.from = map.getContainer();
    this.group = L.layerGroup();
    if (kind.minZoom) map.on("zoomend", () => this.applyZoom());
  }

  /** Show the routes the current zoom allows and hide the rest (only kinds with a minimum zoom). */
  private applyZoom(): void {
    if (!this.kind.minZoom) return;
    const z = this.map.getZoom();
    for (const d of this.drawn) {
      const want = z >= this.kind.minZoom(d.route);
      const has = this.shown.has(d);
      if (want && !has) {
        for (const { line } of d.lines) line.addTo(this.group);
        this.shown.add(d);
      } else if (!want && has) {
        for (const { line } of d.lines) this.group.removeLayer(line);
        this.shown.delete(d);
      }
    }
  }

  /** Every route handed over, for a kind that draws only some of them. */
  private all: Route[] = [];
  private showAll = false;

  setRoutes(routes: Route[]): void {
    this.all = routes;
    this.draw();
  }

  /** For a kind that draws only the lit routes: draw every one of them instead. */
  setShowAll(on: boolean): void {
    if (on === this.showAll) return;
    this.showAll = on;
    if (this.kind.onlyChosen) this.draw();
  }

  private draw(): void {
    const routes = this.kind.onlyChosen && !this.showAll ? this.all.filter((r) => this.lit?.has(r.id)) : this.all;
    this.group.clearLayers();
    const dark = isDark(this.from);
    const interactive = this.kind.interactive !== false;
    this.drawn = routes.map((route): Drawn => {
      // One polyline per kind of stretch, so an offshore stretch can be drawn differently from the rest.
      const lines: Drawn["lines"] = [];
      for (const offshore of [false, true]) {
        const parts = route.parts.filter((_, i) => (route.offshore[i] ?? false) === offshore);
        if (parts.length === 0) continue;
        const line = L.polyline(
          parts.map((part) => part.map((c) => [c.lat, c.lon] as L.LatLngTuple)),
          { renderer: this.renderer, bubblingMouseEvents: false, interactive, ...this.kind.style(route, offshore, "normal", dark) }
        );
        if (interactive) {
          line.bindTooltip(route.name, { sticky: true, direction: "top", className: "brewin-atlas-tooltip" });
          line.on("mouseover", () => this.hover(route.id));
          line.on("mouseout", () => this.hover(null));
          line.on("click", (e: L.LeafletMouseEvent) => {
            if (this.events.passThrough(e.latlng)) return;
            this.openCard(route, e.latlng);
          });
        }
        if (!this.kind.minZoom) line.addTo(this.group);
        lines.push({ line, offshore });
      }
      return { route, lines, emphasis: "normal" };
    });
    this.shown = new Set(this.kind.minZoom ? [] : this.drawn);
    this.applyZoom();
    if (this.lit) this.restyle();
  }

  setVisible(on: boolean): void {
    if (on === this.visible) return;
    this.visible = on;
    if (on) this.group.addTo(this.map);
    else this.group.remove();
  }

  /** Draw these routes bold and fade the rest; null puts every route back as it was. */
  setLit(ids: Set<string> | null): void {
    const next = ids && ids.size > 0 ? ids : null;
    const same = next?.size === this.lit?.size && [...(next ?? [])].every((id) => this.lit?.has(id));
    this.lit = next;
    if (this.kind.onlyChosen && !this.showAll && !same) this.draw();
    else this.restyle();
  }

  private hover(id: string | null): void {
    this.hovered = id;
    this.restyle();
  }

  private emphasis(route: Route): Emphasis {
    if (route.id === this.hovered || this.lit?.has(route.id)) return "strong";
    return this.lit !== null ? "faded" : "normal";
  }

  /** The theme changed: every line takes its colour for the new one. */
  retheme(): void {
    this.restyle(true);
  }

  private restyle(all = false): void {
    const dark = isDark(this.from);
    for (const d of this.drawn) {
      const e = this.emphasis(d.route);
      // Restyling a line redraws the canvas under it; hovering one route must not redraw all 4,000.
      if (e === d.emphasis && !all) continue;
      d.emphasis = e;
      const { route, lines } = d;
      for (const { line, offshore } of lines) {
        line.setStyle(this.kind.style(route, offshore, e, dark));
        if (e === "strong") line.bringToFront();
      }
    }
  }

  private openCard(route: Route, at: L.LatLng): void {
    const popup = L.popup({ className: "brewin-atlas-popup", minWidth: 220 })
      .setLatLng(at)
      .setContent(() => this.card(route))
      .openOn(this.map);
    this.events.onSelect(route);
    popup.on("remove", () => this.events.onSelect(null));
  }

  /** Built like a pin's card, from the route's own note. */
  private card(route: Route): HTMLElement {
    const el = createDiv({ cls: "brewin-atlas-popup-body" });
    const file = route.note ? this.app.vault.getAbstractFileByPath(route.note) : null;
    const note = file instanceof TFile ? file : null;

    if (note) {
      const title = el.createEl("a", { cls: "brewin-atlas-popup-title", text: route.name });
      title.addEventListener("click", (e) => {
        e.preventDefault();
        this.events.onOpen(note.path, e.ctrlKey || e.metaKey);
      });
    } else {
      el.createSpan({ cls: "brewin-atlas-popup-title", text: route.name });
    }
    const state = isGoneRoute(route) ? ` — ${(route.status ?? "").toLowerCase()}` : isPlannedRoute(route) ? ` — ${(route.status ?? "planned").toLowerCase()}` : "";
    el.createDiv({ cls: "brewin-atlas-popup-category", text: this.kind.label + state });

    const rows = el.createDiv({ cls: "brewin-atlas-popup-fields" });
    const add = (key: string, value: string | HTMLElement) => {
      const r = rows.createDiv({ cls: "brewin-atlas-popup-row" });
      r.createSpan({ cls: "brewin-atlas-popup-key", text: key });
      const v = r.createSpan({ cls: "brewin-atlas-popup-values" });
      if (typeof value === "string") v.setText(value);
      else v.appendChild(value);
    };
    const cache = note ? this.app.metadataCache.getFileCache(note) : null;
    // The companies a link field names, each opening its note.
    const link = (field: string): HTMLElement | null => {
      const ls = (cache?.frontmatterLinks ?? []).filter((l) => l.key.replace(/\.\d+$/, "") === field);
      if (!ls.length || !note) return null;
      const span = createSpan();
      ls.forEach((l, i) => {
        if (i > 0) span.createSpan({ text: ", " });
        const dest = this.app.metadataCache.getFirstLinkpathDest(l.link, note.path);
        const label = l.displayText || l.link;
        if (dest) {
          const a = span.createEl("a", { text: label });
          a.addEventListener("click", (e) => {
            e.preventDefault();
            this.events.onOpen(dest.path, e.ctrlKey || e.metaKey);
          });
        } else span.createSpan({ text: label });
      });
      return span;
    };
    this.kind.rows(route, cache?.frontmatter ?? {}, cache, add, link);
    // A route with no note brings its own facts.
    if (!note) for (const [k, v] of route.facts ?? []) add(k, v);

    el.createDiv({ cls: "brewin-atlas-popup-coord", text: this.kind.footnote });

    const actions = el.createDiv({ cls: "brewin-atlas-popup-actions" });
    if (note) {
      const open = actions.createEl("button", { cls: "mod-cta", text: "Open note" });
      open.addEventListener("click", (e) => this.events.onOpen(note.path, e.ctrlKey || e.metaKey));
      const rel = actions.createEl("button", { text: "Relations" });
      rel.addEventListener("click", () => this.events.onRelations(note.path));
      const what = actions.createEl("button", { text: "What if…" });
      what.addEventListener("click", (e) => this.events.onWhatIf(note.path, e));
    } else {
      const ext = this.kind.external?.(route);
      if (ext) actions.createEl("a", { text: ext.text, href: ext.href }).setAttr("target", "_blank");
      el.createDiv({ cls: "brewin-atlas-popup-coord", text: "No note in the vault yet." });
    }
    return el;
  }
}

// ── The kinds ──────────────────────────────────────────────────────────────────────────────────────

const plural = (n: number, w: string) => `${n} ${n === 1 ? w : w + "s"}`;
const num = (v: unknown) => (typeof v === "number" ? v.toLocaleString("en-GB") : null);
/** Strong when lit or hovered, faint when something else is lit, and faint too when the route carries nothing. */
const opacityOf = (route: Route, e: Emphasis, normal: number) =>
  e === "strong" ? 1 : e === "faded" ? 0.1 : isGoneRoute(route) ? Math.min(normal, 0.25) : normal;
const dashOf = (route: Route, dash = "6 5") => (isPlannedRoute(route) || isGoneRoute(route) ? dash : undefined);
/** A segment named after its pipeline ("Langeled — Northern leg") shows its own part and status. */
function segmentRow(route: Route, add: (key: string, value: string) => void): void {
  const seg = route.name.includes(" — ") ? route.name.split(" — ").slice(1).join(" — ") : "";
  if (seg) add("Segment", `${seg}${route.status ? ` (${route.status.toLowerCase()})` : ""}`);
}

/** Submarine cables: TeleGeography's colour each, faint, planned ones dashed. */
export const CABLE_KIND: RouteKind = {
  id: "cables",
  label: "Submarine cable",
  style: (route, _offshore, e) => ({
    color: route.colour,
    weight: e === "strong" ? 3.5 : 1.6,
    // Faint by default: 700 lines at full strength would be the loudest thing on the map.
    opacity: e === "strong" ? 1 : e === "faded" ? 0.12 : 0.6,
    dashArray: isPlannedRoute(route) ? "5 5" : undefined,
    lineCap: "round",
  }),
  rows: (_route, fm, cache, add, link) => {
    if (fm.Status) add("Status", String(fm.Status));
    if (fm.RFS || fm.Year) add("In service", String(fm.RFS ?? fm.Year));
    if (num(fm.Length)) add("Length", `${num(fm.Length)} km`);
    const owners = link("Owners");
    if (owners) add("Owners", owners);
    const landings = (cache?.frontmatterLinks ?? []).filter((l) => l.key.replace(/\.\d+$/, "") === "Landings").length;
    if (landings) add("Lands at", `${plural(landings, "place")} — lit on the map`);
  },
  footnote: "Route as drawn by TeleGeography — approximate, not the surveyed path.",
  external: (route) => ({ text: "On TeleGeography's map", href: `https://www.submarinecablemap.com/submarine-cable/${encodeURIComponent(route.id)}` }),
};

/** The facts a pipeline card shows, gas or oil: only the capacity's unit differs. */
function pipelineRows(capacity: (fm: Record<string, unknown>) => string | null): RouteKind["rows"] {
  return (route, fm, _cache, add, link) => {
    segmentRow(route, add);
    if (fm.Status) add("Status", String(fm.Status));
    if (fm.Carries) add("Carries", String(fm.Carries));
    if (num(fm.Length)) add("Length", `${num(fm.Length)} km`);
    if (num(fm.Offshore)) add("Under the sea", `about ${num(fm.Offshore)} km`);
    const cap = capacity(fm);
    if (cap) add("Capacity", cap);
    if (fm.Year) add("Since", String(fm.Year));
    const ops = link("Operators");
    if (ops) add("Operator", ops);
    const owners = link("Owner");
    if (owners) add("Owners", owners);
  };
}

/**
 * Gas pipelines: one colour on land, another under the sea, so the offshore stretches stand out; unbuilt segments
 * dashed, cancelled or idle ones faded. Theme-independent colours, readable on both the light and dark maps.
 */
export const GAS_KIND: RouteKind = {
  id: "gas",
  label: "Gas pipeline",
  style: (route, offshore, e) => ({
    color: offshore ? "#1683c4" : "#d9601a",
    weight: e === "strong" ? 4 : offshore ? 2.4 : 1.8,
    opacity: opacityOf(route, e, 0.7),
    dashArray: dashOf(route),
    lineCap: "round",
  }),
  rows: pipelineRows((fm) => (num(fm.Capacity) ? `${num(fm.Capacity)} bcm a year` : null)),
  footnote: "Route as traced by Global Energy Monitor; blue where it runs under the sea. Accuracy varies — see the note.",
};

/** Oil pipelines: green on land, teal under the sea — told from gas by hue, not just by name. */
export const OIL_KIND: RouteKind = {
  id: "oil",
  label: "Oil pipeline",
  style: (route, offshore, e, dark) => ({
    color: offshore ? (dark ? "#2bb5a5" : "#00897b") : dark ? "#6cc06c" : "#2e7d32",
    weight: e === "strong" ? 4 : offshore ? 2.4 : 1.8,
    opacity: opacityOf(route, e, 0.7),
    dashArray: dashOf(route),
    lineCap: "round",
  }),
  rows: pipelineRows((fm) => (num(fm.Capacity) ? `${num(fm.Capacity)} barrels a day` : null)),
  footnote: "Route as traced by Global Energy Monitor; teal where it runs under the sea. Accuracy varies — see the note.",
};

/** Subsea power cables: magenta, heavier for HVDC links, the land sections thinner than the sea crossing. */
export const POWER_KIND: RouteKind = {
  id: "power",
  label: "Power cable",
  style: (route, offshore, e, dark) => ({
    color: dark ? "#e36fd9" : "#a3189b",
    weight: e === "strong" ? 4 : (route.type === "HVDC" ? 2.6 : 2) * (offshore ? 1 : 0.7),
    opacity: opacityOf(route, e, 0.8),
    dashArray: dashOf(route, "4 4"),
    lineCap: "round",
  }),
  rows: (route, fm, _cache, add, link) => {
    if (fm.Status) add("Status", String(fm.Status));
    const kv = num(fm.kV);
    if (route.type || kv) add("Current", [route.type, kv ? `${kv} kV` : null].filter(Boolean).join(", "));
    if (num(fm.MW)) add("Capacity", `${num(fm.MW)} MW`);
    if (num(fm.Length)) add("Length", `${num(fm.Length)} km`);
    if (num(fm.Offshore)) add("Under the sea", `about ${num(fm.Offshore)} km`);
    if (fm.Year) add("Since", String(fm.Year));
    const ops = link("Operators");
    if (ops) add("Operator", ops);
    const farms = link("Wind farms");
    if (farms) add("Wind farms", farms);
  },
  footnote: "Route as mapped in OpenStreetMap; thicker where it runs under the sea.",
};

/** Resource railways: brown, the colour of the ore and coal they carry. */
export const RAIL_KIND: RouteKind = {
  id: "rail",
  label: "Resource railway",
  style: (route, _offshore, e, dark) => ({
    color: dark ? "#c8a27a" : "#6d4c2f",
    weight: e === "strong" ? 4 : 2.2,
    opacity: opacityOf(route, e, 0.8),
    dashArray: dashOf(route, "8 4"),
    lineCap: "round",
  }),
  rows: (_route, fm, _cache, add, link) => {
    if (fm.Status) add("Status", String(fm.Status));
    if (fm.Carries) add("Carries", [fm.Carries].flat().join(", "));
    if (num(fm.Length)) add("Length", `${num(fm.Length)} km`);
    if (fm.Opened) add("Opened", String(fm.Opened));
    const ops = link("Operators");
    if (ops) add("Operator", ops);
    const mines = link("Mines");
    if (mines) add("Mines", mines);
    const ports = link("Ports");
    if (ports) add("Ports", ports);
  },
  footnote: "Route as mapped in OpenStreetMap.",
};

/**
 * Railways (the network, not only the resource lines), in strong colours so they read over the map's roads: the
 * national network in signal red and a little heavier, metro lines in their own colours, light rail and trams in
 * sky blue, heritage lines lime, freight-only dark gold, disused track a muted blue, dismantled track faint grey and
 * dotted — kept clear of the pipelines' orange (gas) and greens (oil), which can be on at the same time.
 * Each light step is dark enough to show on the pale map tiles; each dark step light enough for the dark ones.
 */
export const RAILNET_KIND: RouteKind = {
  id: "railnet",
  label: "Railway",
  // Main lines from the continent down; the rest as you zoom in.
  minZoom: (route) => railMinZoom(route.type),
  style: (route, _offshore, e, dark) => {
    const t = route.type ?? "";
    const own = /^#[0-9a-f]{6}$/i.test(route.colour) && route.colour !== DEFAULT_ROUTE_COLOUR;
    const colour =
      t === "Metro" ? (own ? route.colour : dark ? "#8fa8ff" : "#1f3fbf")
      : t === "Light rail" || t === "Tram" || t === "Funicular" || t === "Monorail" ? (own ? route.colour : dark ? "#4fc3f7" : "#0277bd")
      : t === "Heritage" ? (dark ? "#b5e655" : "#5c8f00")
      : t === "Freight only" ? (dark ? "#f2c14e" : "#a87800")
      : t === "Disused" ? (dark ? "#9fb0d8" : "#6274a8")
      : t === "Dismantled" ? (dark ? "#9a9a9a" : "#7a7a7a")
      : dark ? "#ff5c5c" : "#d4202a";
    const weight = t === "National network" ? 3 : t === "Metro" ? 2.8 : t === "Freight only" || t === "Heritage" ? 2.4 : t === "Dismantled" ? 1.2 : 2;
    return {
      color: colour,
      weight: e === "strong" ? weight + 2 : weight,
      opacity: e === "strong" ? 1 : e === "faded" ? 0.08 : t === "Dismantled" ? 0.3 : t === "Disused" ? 0.6 : 0.9,
      dashArray: t === "Dismantled" ? "2 4" : t === "Disused" ? "4 4" : t === "Heritage" ? "7 3" : dashOf(route, "6 5"),
      lineCap: "round",
    };
  },
  rows: (route, fm, _cache, add, link) => {
    if (route.type) add("Kind", route.type);
    if (fm.Status && fm.Status !== "Open") add("Status", String(fm.Status));
    const maint = link("Maintainer");
    if (maint) add("Maintained by", maint);
    else if (typeof fm.Maintainer === "string") add("Maintained by", fm.Maintainer);
    const owner = link("Owner");
    if (owner) add("Owned by", owner);
    else if (typeof fm.Owner === "string") add("Owned by", fm.Owner);
    const ops = link("Operators");
    if (ops) add("Operators", ops);
    else if (Array.isArray(fm.Operators)) add("Operators", fm.Operators.map(String).join(", "));
    if (num(fm.Length)) add("Length", `${num(fm.Length)} km`);
    if (fm.Electrification) add("Electrified", String(fm.Electrification));
  },
  footnote: "Line as mapped in OpenStreetMap; operators are the passenger services mapped over it.",
};

/** Shipping lanes: the sea's background wiring — no notes, never tapped, heavier for the major lanes. */
export const SEA_LANE_KIND: RouteKind = {
  id: "sealanes",
  label: "Shipping lane",
  interactive: false,
  style: (route, _offshore, e, dark) => {
    const major = route.type === "Major", middle = route.type === "Middle";
    return {
      color: dark ? "#8fb3cf" : "#4a6f8a",
      weight: major ? 2.4 : middle ? 1.5 : 1,
      opacity: e === "faded" ? 0.08 : major ? 0.45 : middle ? 0.32 : 0.22,
      lineCap: "round",
    };
  },
  rows: () => {},
  footnote: "Shipping lanes after the CIA's Map of the World's Oceans, georeferenced by P. Benden (CC BY 4.0).",
};

/** Modelled trade corridors between major ports, coloured by cargo. */
export const SHIPPING_KIND: RouteKind = {
  id: "shipping",
  label: "Shipping route",
  style: (route, _offshore, e) => ({
    color: route.colour,
    weight: e === "strong" ? 4 : 2.2,
    opacity: e === "faded" ? 0.15 : e === "strong" ? 1 : 0.75,
    // Dashed: the line is modelled, not surveyed.
    dashArray: "8 5",
  }),
  rows: (_route, fm, _cache, add, link) => {
    if (typeof fm.cargo === "string") add("Cargo", fm.cargo);
    if (typeof fm["trade group"] === "string") add("Trade group", fm["trade group"]);
    const ports = link("Ports");
    if (ports) add("Calls at", ports);
    const chokepoints = link("Chokepoints");
    if (chokepoints) add("Passes", chokepoints);
    if (typeof fm["length km"] === "number") add("Length", `${fm["length km"].toLocaleString("en-GB")} km`);
  },
  footnote: "A modelled corridor: the path is the shortest along a sea-lane network, not where any ship sails.",
};

/** Airline routes between airports: great-circle arcs, cargo-only and old ones told apart. */
export const FLIGHT_KIND: RouteKind = {
  id: "flights",
  label: "Airline route",
  onlyChosen: true,
  style: (route, _offshore, e) => ({
    color: route.colour,
    weight: e === "strong" ? 2 : 1,
    opacity: e === "strong" ? 0.85 : e === "faded" ? 0.05 : 0.25,
    // Dashed: known only from the 2014 list.
    dashArray: route.type === "2014 snapshot" ? "4 4" : undefined,
  }),
  rows: (route, _fm, _cache, add) => {
    if (route.type) add("From", route.type);
  },
  footnote: "A great-circle arc between two airports, not the path flown.",
};

/** Every kind, by the id its settings use. */
export const ROUTE_KINDS: Record<string, RouteKind> = Object.fromEntries(
  [SEA_LANE_KIND, SHIPPING_KIND, RAILNET_KIND, RAIL_KIND, POWER_KIND, OIL_KIND, GAS_KIND, CABLE_KIND, FLIGHT_KIND].map((k) => [k.id, k])
);

/** A route's look for the layer panel: on land and under the sea where they differ, or a few of its routes' colours. */
export function routeSwatch(kind: RouteKind, routes: Route[], from?: Element): { colour: string; weight: number }[] {
  const dark = isDark(from);
  const blank: Route = { id: "", name: "", note: null, status: null, type: null, colour: "", parts: [], offshore: [] };
  const out: { colour: string; weight: number }[] = [];
  const add = (route: Route, offshore: boolean) => {
    const style = kind.style(route, offshore, "normal", dark);
    if (style.color && !out.some((o) => o.colour === style.color)) out.push({ colour: style.color, weight: style.weight ?? 2 });
  };
  // Kinds coloured by route (each cable its own) show the first few; the rest show land, then sea.
  const own = kind.style({ ...blank, colour: "#123456" }, false, "normal", dark).color === "#123456";
  if (own) {
    for (const r of routes.slice(0, 40)) {
      if (out.length < 3) add(r, false);
    }
  } else {
    for (const offshore of [false, true]) add(blank, offshore);
  }
  return out;
}
