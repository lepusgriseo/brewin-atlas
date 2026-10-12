// Drawing pins and their popups.
//
// 183 of the 205 notes have no body at all — they are pure frontmatter — so a popup that showed
// an excerpt would be blank almost every time. The popup is built from the fields instead, which
// is where all the information in this folder actually lives.

import { App, Menu, Platform, TFile } from "obsidian";
import * as L from "leaflet";

import { categoryColour, categoryLabel } from "./categories";
import { clusterBy } from "./cluster";
import { BrewinAtlasSettings } from "./settings";
import { Coord, Pin } from "./types";

const PIN_SVG = `<svg viewBox="0 0 24 34" width="20" height="28" aria-hidden="true">
<path d="M12 0C5.7 0 .6 5.1.6 11.4.6 20 12 34 12 34s11.4-14 11.4-22.6C23.4 5.1 18.3 0 12 0z"
      fill="currentColor" stroke="var(--background-primary)" stroke-width="1.5"/>
<circle cx="12" cy="11.2" r="4" fill="var(--background-primary)"/>
</svg>`;

export interface PinLayerEvents {
  onOpen: (path: string, newLeaf: boolean) => void;
  onMoved: (path: string, lat: number, lon: number) => void;
  onContext: (pin: Pin, event: MouseEvent) => void;
  /** A pin's card opened — tapped, or reached from search. */
  onSelect: (path: string) => void;
  /** The card of `path` closed by the user. Ignored if another pin has been selected since. */
  onDeselect: (path: string) => void;
  /** "Relations" on a pin's card. */
  onRelations: (path: string) => void;
}

export class PinLayer {
  private group: L.LayerGroup;
  private markers = new Map<string, L.Marker>();
  private highlighted = new Set<string>();
  /** True while markers are being rebuilt, when a popup closing is not the user closing it. */
  private rendering = false;
  /** A card opened for a pin hidden inside a cluster, which has no marker to hang it on. */
  private looseCard: L.Popup | null = null;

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
      className: "brewin-atlas-pin" + (dimmed ? " is-dimmed" : ""),
      html: `<span style="color: var(${colour})">${PIN_SVG}</span>`,
      iconSize: [20, 28],
      iconAnchor: [10, 28],
      popupAnchor: [0, -26],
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

    // Clustering is zoom-dependent, so this runs again on every zoom change. Rebuilding 194
    // markers costs well under a frame; caching them would only buy complexity.
    const zoom = this.map.getZoom();
    const clusters = this.settings.clusterEnabled
      ? clusterBy(pins, (p) => p.coord, zoom, this.settings.clusterRadius)
      : pins.map((p) => ({ coord: p.coord, members: [p] }));

    for (const cluster of clusters) {
      if (cluster.members.length > 1) {
        this.addCluster(cluster.coord, cluster.members);
        continue;
      }
      const pin = cluster.members[0];
      const marker = L.marker([pin.coord.lat, pin.coord.lon], {
        icon: this.icon(pin, false),
        // Desktop only. On a phone, a pan that happens to start on a pin would move the place
        // and rewrite its note.
        draggable: this.settings.dragToMove && !Platform.isMobile,
        // The kind goes in the hover tooltip as well as the alt text: a pin is a coloured dot, and
        // eleven colours cannot be told apart reliably, so hovering has to be able to answer
        // "which kind is this?" without a click.
        title: `${pin.title} — ${categoryLabel(pin.category, this.settings.categories)}`,
        keyboard: true,
        alt: `${pin.title} — ${categoryLabel(pin.category, this.settings.categories)}`,
      });

      marker.bindPopup(() => this.popup(pin), { className: "brewin-atlas-popup", minWidth: 200 });
      marker.on("popupopen", () => {
        if (!this.rendering) this.events.onSelect(pin.path);
      });
      marker.on("popupclose", () => {
        if (!this.rendering) this.events.onDeselect(pin.path);
      });

      if (this.settings.dragToMove && !Platform.isMobile) {
        marker.on("dragend", () => {
          const p = marker.getLatLng();
          this.events.onMoved(pin.path, p.lat, p.lng);
        });
      }

      marker.on("contextmenu", (e: L.LeafletMouseEvent) => {
        this.events.onContext(pin, e.originalEvent);
      });

      marker.addTo(this.group);
      this.markers.set(pin.path, marker);
    }

    this.applyHighlight();
    const keep = selected ? this.markers.get(selected) : null;
    if (keep) this.openQuietly(keep);
    this.rendering = false;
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
    this.looseCard = L.popup({ className: "brewin-atlas-popup", minWidth: 200 })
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
  private addCluster(coord: Coord, members: Pin[]): void {
    // Coloured by the category most of the members share, so a cluster of ports still reads as
    // ports; mixed clusters fall back to a neutral colour rather than picking a winner at random.
    const counts = new Map<string, number>();
    for (const m of members) counts.set(m.category, (counts.get(m.category) ?? 0) + 1);
    const [topCategory, topCount] = [...counts].sort((a, b) => b[1] - a[1])[0];
    const mixed = topCount < members.length * 0.6;
    const colour = mixed ? "--text-muted" : categoryColour(topCategory, this.settings.categories);

    const size = members.length > 99 ? 38 : members.length > 9 ? 32 : 26;
    const icon = L.divIcon({
      className: "brewin-atlas-cluster",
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

    marker.bindTooltip(
      members
        .slice(0, 8)
        .map((m) => m.title)
        .join("<br>") + (members.length > 8 ? `<br>… and ${members.length - 8} more` : ""),
      { direction: "top", className: "brewin-atlas-tooltip" }
    );

    marker.addTo(this.group);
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
      this.events.onOpen(pin.path, e.ctrlKey || e.metaKey);
    });

    el.createDiv({
      cls: "brewin-atlas-popup-category",
      text: categoryLabel(pin.category, this.settings.categories),
    });

    // Only the configured facet fields, in configured order — a note may carry a dozen keys and
    // a popup listing all of them stops being readable.
    const rows = el.createDiv({ cls: "brewin-atlas-popup-fields" });
    for (const field of this.settings.facetFields) {
      const values = pin.fields.get(field);
      if (!values?.length) continue;
      const row = rows.createDiv({ cls: "brewin-atlas-popup-row" });
      row.createSpan({ cls: "brewin-atlas-popup-key", text: field });
      const vals = row.createSpan({ cls: "brewin-atlas-popup-values" });
      values.forEach((v, i) => {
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
    }

    if (pin.tags.length) {
      el.createDiv({ cls: "brewin-atlas-popup-tags", text: pin.tags.map((t) => "#" + t).join(" ") });
    }

    el.createDiv({
      cls: "brewin-atlas-popup-coord",
      text: `${pin.coord.lat.toFixed(5)}, ${pin.coord.lon.toFixed(5)}`,
    });

    // The two things worth doing next, as buttons rather than a long-press nobody discovers.
    const actions = el.createDiv({ cls: "brewin-atlas-popup-actions" });
    const open = actions.createEl("button", { cls: "mod-cta", text: "Open note" });
    open.addEventListener("click", (e) => this.events.onOpen(pin.path, e.ctrlKey || e.metaKey));
    const rel = actions.createEl("button", { text: "Relations" });
    rel.addEventListener("click", () => this.events.onRelations(pin.path));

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
