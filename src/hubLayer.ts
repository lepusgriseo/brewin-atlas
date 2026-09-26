// Drawing hubs and their spokes.

import * as L from "leaflet";

import { Hub } from "./hubs";

export interface HubLayerEvents {
  /** Clicking a hub turns it into a facet filter — the obvious next question. */
  onSelect: (field: string, key: string) => void;
}

export class HubLayer {
  private group: L.LayerGroup;
  // Spokes go on a canvas: a fully drawn atlas is several hundred lines, and that many SVG
  // paths repositioned on every pan is the difference between smooth and not.
  private renderer = L.canvas({ padding: 0.3 });

  constructor(
    private map: L.Map,
    private events: HubLayerEvents
  ) {
    this.group = L.layerGroup().addTo(map);
  }

  render(hubs: Hub[]): void {
    this.group.clearLayers();
    if (hubs.length === 0) return;

    const colour = getComputedStyle(document.body).getPropertyValue("--text-accent").trim() || "#7c8cf8";

    for (const hub of hubs) {
      for (const member of hub.members) {
        L.polyline(
          [
            [hub.coord.lat, hub.coord.lon],
            [member.coord.lat, member.coord.lon],
          ],
          {
            renderer: this.renderer,
            color: colour,
            weight: 1,
            // Faint on purpose. These are context for the pins, and a spoke that competes with
            // a pin for attention has the priority backwards.
            opacity: 0.35,
            interactive: false,
          }
        ).addTo(this.group);
      }

      const marker = L.marker([hub.coord.lat, hub.coord.lon], {
        icon: L.divIcon({
          className: "brewin-atlas-hub",
          // The outer span is rotated into a diamond; the inner one is rotated back so the
          // count stays upright.
          html: `<span class="brewin-atlas-hub-shape"><i>${hub.members.length}</i></span>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
        keyboard: true,
        alt: `${hub.label} — ${hub.members.length} places`,
      });

      marker.bindTooltip(`<b>${hub.label}</b><br>${hub.field} · ${hub.members.length} places`, {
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
