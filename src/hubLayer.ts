// Drawing hubs and their spokes.

import * as L from "leaflet";

import { Hub } from "./hubs";

export interface HubLayerEvents {
  /** Clicking a hub turns it into a facet filter — the obvious next question. */
  onSelect: (field: string, key: string) => void;
}

/** Where the overlay pane sits. The spokes have it to themselves, click-through. */
const SPOKE_PANE = "brewin-atlas-spokes";
const SPOKE_Z = 400;

export class HubLayer {
  private group: L.LayerGroup;
  // Spokes go on a canvas: a fully drawn atlas is several hundred lines, and that many SVG
  // paths repositioned on every pan is the difference between smooth and not.
  private renderer: L.Canvas;
  private from: Element;

  constructor(
    map: L.Map,
    private events: HubLayerEvents
  ) {
    // A canvas covers the whole map and takes every pointer event that reaches it, whatever it has
    // drawn. The spokes are not interactive, so their pane lets events through — otherwise this
    // canvas would sit over the cable routes' and swallow every hover and tap meant for a cable.
    if (!map.getPane(SPOKE_PANE)) {
      const pane = map.createPane(SPOKE_PANE);
      pane.style.zIndex = String(SPOKE_Z);
      pane.addClass("brewin-atlas-passthrough");
    }
    this.from = map.getContainer();
    this.renderer = L.canvas({ padding: 0.3, pane: SPOKE_PANE });
    this.group = L.layerGroup().addTo(map);
  }

  /** Draw `hubs`; those in `emphasised` — a tapped pin's own — at full strength. */
  render(hubs: Hub[], emphasised: Hub[] = []): void {
    this.group.clearLayers();
    if (hubs.length === 0) return;

    const colour = getComputedStyle(this.from).getPropertyValue("--text-accent").trim() || "#7c8cf8";
    const strong = new Set(emphasised);

    for (const hub of hubs) {
      const bold = strong.has(hub);
      for (const member of hub.members) {
        L.polyline(
          [
            [hub.coord.lat, hub.coord.lon],
            [member.coord.lat, member.coord.lon],
          ],
          {
            renderer: this.renderer,
            color: colour,
            weight: bold ? 2 : 1,
            // Faint on purpose. These are context for the pins, and a spoke that competes with
            // a pin for attention has the priority backwards — unless it is the answer to a tap.
            opacity: bold ? 0.9 : 0.35,
            interactive: false,
          }
        ).addTo(this.group);
      }

      const marker = L.marker([hub.coord.lat, hub.coord.lon], {
        icon: L.divIcon({
          className: "brewin-atlas-hub" + (bold ? " is-emphasised" : ""),
          // The outer span is rotated into a diamond; the inner one is rotated back so the
          // count stays upright.
          html: `<span class="brewin-atlas-hub-shape"><i>${hub.members.length}</i></span>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
        keyboard: true,
        alt: `${hub.label} — ${hub.members.length} places`,
      });

      marker.bindTooltip(() => {
        const el = createDiv();
        el.createEl("b", { text: hub.label });
        el.createDiv({ text: `${hub.field} · ${hub.members.length} places` });
        return el;
      }, {
        direction: "top",
        className: "brewin-atlas-tooltip",
      });
      marker.on("click", () => this.events.onSelect(hub.field, hub.key));
      marker.addTo(this.group);
    }
  }

  clear(): void {
    this.group.clearLayers();
  }
}
