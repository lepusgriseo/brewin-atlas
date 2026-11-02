// Drawing submarine cable routes, and the card a cable opens.
//
// 713 lines and ~14,000 points: drawn on their own canvas, in a pane under the pins and the
// connection spokes, so they read as the sea floor's wiring rather than something to tap first.

import { App, Platform, TFile } from "obsidian";
import * as L from "leaflet";

import { CableRoute, isPlannedCable } from "./cables";

/** Above the tiles (200) and the offline world map (150), under the spokes (400) and the pins (600). */
const CABLE_PANE = "brewin-atlas-cables";
const CABLE_Z = 390;

export interface CableLayerEvents {
  onOpen: (path: string, newLeaf: boolean) => void;
  onRelations: (path: string) => void;
  /** A cable's card opened or closed: the map lights that cable and its landings, then lets go. */
  onSelect: (route: CableRoute | null) => void;
  /** True while the map is waiting for a tap of its own (placing a pin): the tap goes to it instead. */
  passThrough: (latlng: L.LatLng) => boolean;
}

interface Drawn {
  route: CableRoute;
  line: L.Polyline;
}

export class CableLayer {
  private group: L.LayerGroup;
  private renderer: L.Canvas;
  private drawn: Drawn[] = [];
  /** Cables to draw bold, with the rest faded; null leaves every cable as it is. */
  private lit: Set<string> | null = null;
  private hovered: string | null = null;
  private visible = false;

  constructor(
    private map: L.Map,
    private app: App,
    private events: CableLayerEvents
  ) {
    if (!map.getPane(CABLE_PANE)) map.createPane(CABLE_PANE).style.zIndex = String(CABLE_Z);
    // A line 1.6 px wide is all but impossible to tap without some slack around it; a finger needs more.
    this.renderer = L.canvas({ pane: CABLE_PANE, padding: 0.3, tolerance: Platform.isMobile ? 10 : 5 });
    this.group = L.layerGroup();
  }

  setRoutes(routes: CableRoute[]): void {
    this.group.clearLayers();
    this.drawn = routes.map((route) => {
      const line = L.polyline(
        route.parts.map((part) => part.map((c) => [c.lat, c.lon] as L.LatLngTuple)),
        { renderer: this.renderer, bubblingMouseEvents: false, ...this.style(route) }
      );
      line.bindTooltip(route.name, { sticky: true, direction: "top", className: "brewin-atlas-tooltip" });
      line.on("mouseover", () => this.hover(route.id));
      line.on("mouseout", () => this.hover(null));
      line.on("click", (e: L.LeafletMouseEvent) => {
        if (this.events.passThrough(e.latlng)) return;
        this.openCard(route, e.latlng);
      });
      line.addTo(this.group);
      return { route, line };
    });
  }

  setVisible(on: boolean): void {
    if (on === this.visible) return;
    this.visible = on;
    if (on) this.group.addTo(this.map);
    else this.group.remove();
  }

  /** Draw these cables bold and fade the rest; null puts every cable back as it was. */
  setLit(ids: Set<string> | null): void {
    this.lit = ids && ids.size > 0 ? ids : null;
    this.restyle();
  }

  private hover(id: string | null): void {
    this.hovered = id;
    this.restyle();
  }

  private restyle(): void {
    for (const { route, line } of this.drawn) {
      line.setStyle(this.style(route));
      if (route.id === this.hovered || this.lit?.has(route.id)) line.bringToFront();
    }
  }

  private style(route: CableRoute): L.PathOptions {
    const strong = route.id === this.hovered || (this.lit?.has(route.id) ?? false);
    const faded = this.lit !== null && !strong;
    return {
      color: route.colour,
      weight: strong ? 3.5 : 1.6,
      // Faint by default: 700 lines at full strength would be the loudest thing on the map.
      opacity: strong ? 1 : faded ? 0.12 : 0.6,
      dashArray: isPlannedCable(route) ? "5 5" : undefined,
      lineCap: "round",
    };
  }

  private openCard(route: CableRoute, at: L.LatLng): void {
    const popup = L.popup({ className: "brewin-atlas-popup", minWidth: 220 })
      .setLatLng(at)
      .setContent(() => this.card(route))
      .openOn(this.map);
    this.events.onSelect(route);
    popup.on("remove", () => this.events.onSelect(null));
  }

  /** Built like a pin's card, from the cable's own note: status, year, length and owners. */
  private card(route: CableRoute): HTMLElement {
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
    el.createDiv({ cls: "brewin-atlas-popup-category", text: isPlannedCable(route) ? "Submarine cable — planned" : "Submarine cable" });

    const rows = el.createDiv({ cls: "brewin-atlas-popup-fields" });
    const row = (key: string, value: string | HTMLElement) => {
      const r = rows.createDiv({ cls: "brewin-atlas-popup-row" });
      r.createSpan({ cls: "brewin-atlas-popup-key", text: key });
      const v = r.createSpan({ cls: "brewin-atlas-popup-values" });
      if (typeof value === "string") v.setText(value);
      else v.appendChild(value);
    };
    const cache = note ? this.app.metadataCache.getFileCache(note) : null;
    const fm = cache?.frontmatter ?? {};
    if (fm.Status) row("Status", String(fm.Status));
    if (fm.RFS || fm.Year) row("In service", String(fm.RFS ?? fm.Year));
    if (typeof fm.Length === "number") row("Length", `${fm.Length.toLocaleString("en-GB")} km`);
    const owners = (cache?.frontmatterLinks ?? []).filter((l) => l.key.replace(/\.\d+$/, "") === "Owners");
    if (owners.length && note) {
      const span = createSpan();
      owners.forEach((l, i) => {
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
      row("Owners", span);
    }
    const landings = (cache?.frontmatterLinks ?? []).filter((l) => l.key.replace(/\.\d+$/, "") === "Landings").length;
    if (landings) row("Lands at", `${landings} ${landings === 1 ? "place" : "places"} — lit on the map`);

    el.createDiv({ cls: "brewin-atlas-popup-coord", text: "Route as drawn by TeleGeography — approximate, not the surveyed path." });

    const actions = el.createDiv({ cls: "brewin-atlas-popup-actions" });
    if (note) {
      const open = actions.createEl("button", { cls: "mod-cta", text: "Open note" });
      open.addEventListener("click", (e) => this.events.onOpen(note.path, e.ctrlKey || e.metaKey));
      const rel = actions.createEl("button", { text: "Relations" });
      rel.addEventListener("click", () => this.events.onRelations(note.path));
    } else {
      const ext = actions.createEl("a", {
        text: "On TeleGeography's map",
        href: `https://www.submarinecablemap.com/submarine-cable/${encodeURIComponent(route.id)}`,
      });
      ext.setAttr("target", "_blank");
      el.createDiv({ cls: "brewin-atlas-popup-coord", text: "No note in the vault yet." });
    }
    return el;
  }
}
