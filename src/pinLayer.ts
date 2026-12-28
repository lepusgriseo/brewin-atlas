// Drawing pins and their popups.
//
// 183 of the 205 notes have no body at all — they are pure frontmatter — so a popup that showed
// an excerpt would be blank almost every time. The popup is built from the fields instead, which
// is where all the information in this folder actually lives.

import { App, getIcon, Menu, TFile } from "obsidian";
import * as L from "leaflet";

import { categoryColour, categoryIcon, categoryLabel } from "./categories";
import { clusterBy, coversView, inView, padView, View } from "./cluster";
import { cardDetails } from "./pinState";
import { ROUTE_FIELDS } from "./routes";
import { BrewinAtlasSettings } from "./settings";
import { SourceRegister } from "./sources";
import { describe, stateOf, trustOf, TrustRules } from "./trust";
import { SummaryCluster } from "./mapCache";
import { isoDate } from "./dates";
import { Coord, Pin } from "./types";

/**
 * A teardrop with the kind's icon on a disc in its head. Twenty-five kinds is more than colour can
 * separate, so the icon is what says "hydro" rather than "battery"; it is the same Lucide icon the
 * filter panel shows beside the kind. 24×34 rather than the old 20×28, or the icon is a smudge.
 */
export function pinSvg(glyph: string): string {
  return `<svg viewBox="0 0 24 34" width="24" height="34" aria-hidden="true">
<path class="brewin-atlas-pin-body" d="M12 0C5.7 0 .6 5.1.6 11.4.6 20 12 34 12 34s11.4-14 11.4-22.6C23.4 5.1 18.3 0 12 0z"
      fill="currentColor" stroke="var(--background-primary)" stroke-width="1.5"/>
<circle class="brewin-atlas-pin-head" cx="12" cy="11.4" r="8"/>
${glyph}
</svg>`;
}

/** Link fields naming the routes a pin belongs to, listed on its card whether or not they are facets. */
const ROUTE_ROWS_MAX = 6;

/** A card opens clear of the buttons along the top of the map. */
const CARD_ROOM = { autoPanPaddingTopLeft: [8, 64] as [number, number], autoPanPaddingBottomRight: [8, 12] as [number, number] };

/** A fingertip. */
const PHONE_CLUSTER_RADIUS = 52;

/** Icon markup per Lucide name, built once: a map of 50,000 pins asks for the same twenty-odd. */
const glyphs = new Map<string, string>();

export function glyphFor(name: string): string {
  let g = glyphs.get(name);
  if (g === undefined) {
    // Only the icon's shapes are kept; the wrapper is ours, so the stroke can be thickened — at
    // 11px Lucide's 2-unit stroke is under a pixel wide.
    const inner = getIcon(name)?.innerHTML ?? "";
    g = inner
      ? `<svg class="brewin-atlas-pin-glyph" x="6.5" y="5.9" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`
      : "";
    glyphs.set(name, g);
  }
  return g;
}

export interface PinLayerEvents {
  onOpen: (path: string, newLeaf: boolean) => void;
  onContext: (pin: Pin, event: MouseEvent) => void;
  /** A pin's card opened — tapped, or reached from search. */
  onSelect: (path: string) => void;
  /** The card of `path` closed by the user. Ignored if another pin has been selected since. */
  onDeselect: (path: string) => void;
  /** "Relations" on a pin's card. */
  onRelations: (path: string) => void;
  /** "What if…" on a card: the answer to what follows if this place were lost or stopped. */
  onWhatIf: (path: string, e: MouseEvent) => void;
  /** "Details" on the card of a pin kept as data. */
  onDetails: (pin: Pin) => void;
  /** Fill in a card's typed relations, once the saved index has been read. */
  onTypedRelations: (path: string, el: HTMLElement) => void;
  /** About when the place's named period began, when the vault says. */
  periodLine: (pin: Pin) => string | null;
  /** A country's population and GDP, in the year on show. */
  onFigures: (pin: Pin, el: HTMLElement) => void;
  trustRules: () => TrustRules;
  /** "Mark as checked" on a card. */
  onCheck: (path: string, title: string) => void;
  sources: () => SourceRegister;
}

export class PinLayer {
  private group: L.LayerGroup;
  private markers = new Map<string, L.Marker>();
  /** Everything drawn, pin or cluster, by what it is. */
  private drawnKeys = new Map<string, L.Marker>();
  private highlighted = new Set<string>();
  /** True while markers are being rebuilt, when a popup closing is not the user closing it. */
  private rendering = false;
  /** A card opened for a pin hidden inside a cluster, which has no marker to hang it on. */
  private looseCard: L.Popup | null = null;
  /** What the last render drew, so a pan can redraw the same pins around the new view. */
  private last: { pins: Pin[]; selected: string | null } = { pins: [], selected: null };
  /** The area the last render drew markers for: the view, and half again on every side. */
  private drawn: View | null = null;

  constructor(
    private map: L.Map,
    private settings: BrewinAtlasSettings,
    private events: PinLayerEvents
  ) {
    this.group = L.layerGroup().addTo(map);
  }

  private icon(pin: Pin, dimmed: boolean): L.DivIcon {
    // Colour comes from an Obsidian theme variable rather than a literal, so pins keep working
    // when the vault's theme changes underneath them.
    const colour = categoryColour(pin.category, this.settings.categories);
    return L.divIcon({
      // A planned pin is drawn hollow and a refused or closed one faded, so a map of planning
      // records never reads as a map of things that exist.
      // Anything not to be relied on is drawn dashed, whatever else it is; checked things get a green edge.
      className: "brewin-atlas-pin" + (stateOf(pin.frontmatter) === "sourced" ? "" : ` is-${stateOf(pin.frontmatter)}`) + (dimmed ? " is-dimmed" : "") + (pin.state && pin.state !== "built" ? ` is-${pin.state}` : "") + (pin.knownBy ? " is-known-by" : ""),
      html: `<span style="color: var(${colour})">${pinSvg(glyphFor(categoryIcon(pin.category, this.settings.categories)))}</span>`,
      iconSize: [24, 34],
      iconAnchor: [12, 34],
      popupAnchor: [0, -32],
    });
  }

  /**
   * Draw `pins`. A selected pin keeps its card open across the rebuild — every zoom rebuilds the
   * markers for clustering, and a card that closed whenever you pinched was a card you could not
   * read while looking around.
   */
  render(pins: Pin[], selected: string | null = null): void {
    this.rendering = true;
    this.group.clearLayers();
    this.markers.clear();
    this.drawnKeys.clear();
    this.last = { pins, selected };
    this.draw();
    this.applyHighlight();
    const keep = selected ? this.markers.get(selected) : null;
    if (keep) this.openQuietly(keep);
    this.rendering = false;
  }

  /**
   * Clustering is zoom-dependent, so this runs again on every zoom change. Clusters don't change as you pan; only
   * those near the view are drawn, since a marker per pin zoomed in on one coast was thousands of elements the
   * screen never showed. Those already drawn are left alone, so a pan pays only for what it brings in.
   */
  private draw(): void {
    const { pins, selected } = this.last;
    const phone = activeDocument.body.classList.contains("is-phone");
    const zoom = this.map.getZoom();
    const b = this.map.getBounds();
    // A phone's screen is small and its pans short, so it draws a smaller margin, and its clusters are a fingertip wide.
    this.drawn = padView({ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }, phone ? 0.25 : 0.5);
    const radius = !this.settings.clusterEnabled ? 0 : phone ? Math.max(this.settings.clusterRadius, PHONE_CLUSTER_RADIUS) : this.settings.clusterRadius;
    // The selected pin is always drawn, so its open card survives a pan away from it.
    const keep = selected ? pins.find((p) => p.path === selected)?.coord : null;

    const wanted = new Set<string>();
    for (const cluster of clusterBy(pins, (p) => p.coord, zoom, radius, this.drawn, keep)) {
      if (!inView(cluster.coord, this.drawn) && !(selected && cluster.members.some((p) => p.path === selected))) continue;
      const id = cluster.members.length > 1 ? `#${cluster.key}` : cluster.members[0].path;
      wanted.add(id);
      if (this.drawnKeys.has(id)) continue;
      this.drawnKeys.set(id, cluster.members.length > 1 ? this.addCluster(cluster.coord, cluster.members) : this.addPin(cluster.members[0]));
    }
    for (const [id, marker] of this.drawnKeys) {
      if (wanted.has(id)) continue;
      this.group.removeLayer(marker);
      this.drawnKeys.delete(id);
      this.markers.delete(id);
    }
  }

  private addPin(pin: Pin): L.Marker {
    // The kind goes in the hover tooltip as well as the alt text: the icon in the head is small, and twenty-five
    // colours cannot be told apart, so hovering has to be able to answer "which kind is this?" without a click.
    const name = `${pin.title} — ${categoryLabel(pin.category, this.settings.categories)}`;
    // Never draggable: a drag that started on a pin rewrote the note's coordinates the moment it ended, and a pan
    // that clipped a pin sent Dawn to Karachi. "Move pin…" on the right-click menu does it deliberately — nothing is
    // written until Save.
    const marker = L.marker([pin.coord.lat, pin.coord.lon], { icon: this.icon(pin, false), title: name, keyboard: true, alt: name });

    marker.bindPopup(() => this.popup(pin), { className: "brewin-atlas-popup", minWidth: 200, ...CARD_ROOM });
    marker.on("popupopen", () => {
      if (!this.rendering) this.events.onSelect(pin.path);
    });
    marker.on("popupclose", () => {
      if (!this.rendering) this.events.onDeselect(pin.path);
    });
    marker.on("contextmenu", (e: L.LeafletMouseEvent) => {
      this.events.onContext(pin, e.originalEvent);
    });

    marker.addTo(this.group);
    this.markers.set(pin.path, marker);
    return marker;
  }

  /** Counts from the map cache, where there are too many pins to draw one by one. A tap zooms in. */
  renderSummary(clusters: SummaryCluster[]): void {
    this.rendering = true;
    this.group.clearLayers();
    this.markers.clear();
    this.drawnKeys.clear();
    this.last = { pins: [], selected: null };
    this.drawn = null;
    for (const c of clusters) {
      const colour = c.mixed ? "--text-muted" : categoryColour(c.kind, this.settings.categories);
      const size = c.count > 99 ? 38 : c.count > 9 ? 32 : 26;
      const icon = L.divIcon({
        className: "brewin-atlas-cluster" + (c.unverified ? " has-unverified" : ""),
        html: `<span style="background: var(${colour})">${c.count}</span>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      const marker = L.marker([c.coord.lat, c.coord.lon], { icon, keyboard: true, alt: `${c.count} places` });
      marker.on("click", () => this.map.setView([c.coord.lat, c.coord.lon], this.map.getZoom() + 2));
      marker.addTo(this.group);
    }
    this.rendering = false;
  }

  /** After a pan: redraw only once the view has left the area last drawn. */
  followView(): void {
    if (!this.drawn) return;
    const b = this.map.getBounds();
    const view = { south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() };
    if (coversView(this.drawn, view)) return;
    // Keep whichever card is open now, not the one open at the last render.
    const open = [...this.markers].find(([, m]) => m.isPopupOpen())?.[0] ?? this.last.selected;
    this.last = { ...this.last, selected: open };
    this.rendering = true;
    this.draw();
    this.rendering = false;
    this.applyHighlight();
  }

  /** Reopen a card without panning to it: the user zoomed somewhere and should stay there. */
  private openQuietly(marker: L.Marker): void {
    const popup = marker.getPopup();
    if (!popup) return;
    const autoPan = popup.options.autoPan;
    popup.options.autoPan = false;
    marker.openPopup();
    popup.options.autoPan = autoPan;
  }

  /**
   * Open a pin's card from outside — search, or the relations view. A pin inside a cluster has no
   * marker of its own at this zoom, so its card opens at its coordinates instead.
   */
  openCard(pin: Pin): void {
    const marker = this.markers.get(pin.path);
    if (marker) {
      marker.openPopup();
      return;
    }
    this.looseCard?.remove();
    this.looseCard = L.popup({ className: "brewin-atlas-popup", minWidth: 200, ...CARD_ROOM })
      .setLatLng([pin.coord.lat, pin.coord.lon])
      .setContent(() => this.popup(pin))
      .openOn(this.map);
    this.events.onSelect(pin.path);
    this.looseCard.on("remove", () => {
      if (!this.rendering) this.events.onDeselect(pin.path);
    });
  }

  /** Whether a pin has a marker of its own at this zoom, rather than sitting inside a cluster. */
  hasMarker(path: string): boolean {
    return this.markers.has(path);
  }

  /**
   * A badge standing in for several pins.
   *
   * Clicking zooms to the members' extent rather than opening anything — a cluster is a question
   * ("what is in here?"), and the answer is the pins underneath it.
   */
  private addCluster(coord: Coord, members: Pin[]): L.Marker {
    // Coloured by the category most of the members share, so a cluster of ports still reads as
    // ports; mixed clusters fall back to a neutral colour rather than picking a winner at random.
    const counts = new Map<string, number>();
    for (const m of members) counts.set(m.category, (counts.get(m.category) ?? 0) + 1);
    const [topCategory, topCount] = [...counts].sort((a, b) => b[1] - a[1])[0];
    const mixed = topCount < members.length * 0.6;
    const colour = mixed ? "--text-muted" : categoryColour(topCategory, this.settings.categories);

    const size = members.length > 99 ? 38 : members.length > 9 ? 32 : 26;
    const icon = L.divIcon({
      // A count that includes something unverified is not shown as solid.
      className: "brewin-atlas-cluster" + (members.some((m) => stateOf(m.frontmatter) === "unverified") ? " has-unverified" : ""),
      html: `<span style="background: var(${colour})">${members.length}</span>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
    });

    const marker = L.marker([coord.lat, coord.lon], {
      icon,
      keyboard: true,
      alt: `${members.length} places: ${members.slice(0, 5).map((m) => m.title).join(", ")}`,
    });

    marker.on("click", () => {
      const bounds = L.latLngBounds(members.map((m) => [m.coord.lat, m.coord.lon]));
      // Members at identical coordinates give a zero-area bounds that `fitBounds` cannot use.
      if (bounds.getNorthEast().equals(bounds.getSouthWest())) {
        this.map.setView(bounds.getCenter(), Math.min(this.map.getZoom() + 4, 18));
      } else {
        this.map.fitBounds(bounds, { padding: [48, 48] });
      }
    });

    // Built when it is hovered, and as elements: a title is a note's name, not markup.
    marker.bindTooltip(() => {
      const el = createDiv();
      for (const m of members.slice(0, 8)) el.createDiv({ text: m.title });
      if (members.length > 8) el.createDiv({ text: `… and ${members.length - 8} more` });
      return el;
    }, { direction: "top", className: "brewin-atlas-tooltip" });

    marker.addTo(this.group);
    return marker;
  }

  /**
   * Grey everything that is not in `paths`, rather than removing it.
   *
   * Dimming rather than hiding is deliberate: the point of the hop filter is to show *where* the
   * matches sit, and that reads far better against the rest of the map than against nothing.
   */
  setHighlight(paths: Set<string> | null): void {
    this.highlighted = paths ?? new Set();
    this.applyHighlight();
  }

  private applyHighlight(): void {
    const active = this.highlighted.size > 0;
    for (const [path, marker] of this.markers) {
      const el = marker.getElement();
      if (!el) continue;
      el.classList.toggle("is-dimmed", active && !this.highlighted.has(path));
      el.classList.toggle("is-focused", active && this.highlighted.has(path));
    }
  }

  private popup(pin: Pin): HTMLElement {
    const el = createDiv({ cls: "brewin-atlas-popup-body" });

    const title = el.createEl("a", { cls: "brewin-atlas-popup-title", text: pin.title });
    title.addEventListener("click", (e) => {
      e.preventDefault();
      // A data pin's title shows its details: tapping a name should not quietly make a note.
      if (pin.data) this.events.onDetails(pin);
      else this.events.onOpen(pin.path, e.ctrlKey || e.metaKey);
    });

    el.createDiv({
      cls: "brewin-atlas-popup-category",
      text: categoryLabel(pin.category, this.settings.categories),
    });

    const trust = trustOf(pin.frontmatter, this.events.trustRules(), isoDate(new Date()) ?? "1970-01-01", this.events.sources());
    el.createDiv({
      cls: `brewin-atlas-popup-trust is-${trust.state}${trust.stale.length ? " is-stale" : ""}`,
      text: describe(trust),
      attr: { title: trust.source },
    });

    if (pin.category === "country") this.events.onFigures(pin, el.createDiv());

    // Only the configured facet fields, in configured order — a note may carry a dozen keys and
    // a popup listing all of them stops being readable.
    const rows = el.createDiv({ cls: "brewin-atlas-popup-fields" });
    // Plain facts first (status, capacity…): a link field cannot carry a number or a stage.
    for (const [key, value] of pin.details ?? cardDetails(pin.frontmatter)) {
      const row = rows.createDiv({ cls: "brewin-atlas-popup-row" });
      row.createSpan({ cls: "brewin-atlas-popup-key", text: key });
      row.createSpan({ cls: "brewin-atlas-popup-values", text: value });
    }
    // The routes a place belongs to — a landing's cables, a pipeline point's or terminal's pipelines — are not
    // facets, but they are what the place is for.
    for (const field of [...this.settings.facetFields, ...ROUTE_FIELDS.filter((f) => !this.settings.facetFields.includes(f))]) {
      const values = pin.fields.get(field);
      if (!values?.length) continue;
      const row = rows.createDiv({ cls: "brewin-atlas-popup-row" });
      row.createSpan({ cls: "brewin-atlas-popup-key", text: field });
      const vals = row.createSpan({ cls: "brewin-atlas-popup-values" });
      // A hub can carry dozens of pipelines or cables; the map lights every one, so the card names a few.
      const shown = ROUTE_FIELDS.includes(field) && values.length > ROUTE_ROWS_MAX ? values.slice(0, ROUTE_ROWS_MAX - 1) : values;
      shown.forEach((v, i) => {
        if (i > 0) vals.createSpan({ text: ", " });
        // Most of these targets do not exist — 148 of the 149 Country links dangle — so an
        // unresolved value is shown as plain text rather than a link that would go nowhere.
        if (v.path) {
          const a = vals.createEl("a", { text: v.label });
          a.addEventListener("click", (e) => {
            e.preventDefault();
            this.events.onOpen(v.path as string, e.ctrlKey || e.metaKey);
          });
        } else {
          vals.createSpan({ cls: "brewin-atlas-popup-dangling", text: v.label });
        }
      });
      if (shown.length < values.length) {
        vals.createSpan({ cls: "brewin-atlas-popup-dangling", text: ` +${values.length - shown.length} more, lit on the map` });
      }
    }

    const period = this.events.periodLine(pin);
    if (period) el.createDiv({ cls: "brewin-atlas-popup-row", text: period });

    this.events.onTypedRelations(pin.path, el.createDiv());

    if (pin.tags.length) {
      el.createDiv({ cls: "brewin-atlas-popup-tags", text: pin.tags.map((t) => "#" + t).join(" ") });
    }

    el.createDiv({
      cls: "brewin-atlas-popup-coord",
      text: `${pin.coord.lat.toFixed(5)}, ${pin.coord.lon.toFixed(5)}`,
    });

    // The two things worth doing next, as buttons rather than a long-press nobody discovers.
    const actions = el.createDiv({ cls: "brewin-atlas-popup-actions" });
    if (pin.data) {
      // No note yet, so no relations: the details, and the way to make the note.
      const details = actions.createEl("button", { cls: "mod-cta", text: "Details" });
      details.addEventListener("click", () => this.events.onDetails(pin));
      const make = actions.createEl("button", { text: "Make a note" });
      make.addEventListener("click", (e) => this.events.onOpen(pin.path, e.ctrlKey || e.metaKey));
      const what = actions.createEl("button", { text: "What if…" });
      what.addEventListener("click", (e) => this.events.onWhatIf(pin.path, e));
      const check = actions.createEl("button", { text: "Mark as checked" });
      check.addEventListener("click", () => this.events.onCheck(pin.path, pin.title));
      return el;
    }
    const open = actions.createEl("button", { cls: "mod-cta", text: "Open note" });
    open.addEventListener("click", (e) => this.events.onOpen(pin.path, e.ctrlKey || e.metaKey));
    const rel = actions.createEl("button", { text: "Relations" });
    rel.addEventListener("click", () => this.events.onRelations(pin.path));
    const what = actions.createEl("button", { text: "What if…" });
    what.addEventListener("click", (e) => this.events.onWhatIf(pin.path, e));
    const check = actions.createEl("button", { text: "Mark as checked" });
    check.addEventListener("click", () => this.events.onCheck(pin.path, pin.title));

    return el;
  }

  /** Context menu shared by the pin and the map background. */
  static fileMenu(app: App, menu: Menu, path: string): void {
    const file = app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      app.workspace.trigger("file-menu", menu, file, "brewin-atlas");
    }
  }
}
