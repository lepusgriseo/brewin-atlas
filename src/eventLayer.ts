// The year's events on the map: one marker per place or country, with a count. A square, so that it is never taken
// for a pin, a hub or a cluster.

import { getIcon } from "obsidian";
import * as L from "leaflet";

import { EventSpot, KIND_GROUPS } from "./timelineEvents";

const PANE = "brewin-atlas-events";

export class EventLayer {
  private group: L.LayerGroup;

  constructor(
    map: L.Map,
    private onSelect: (spot: EventSpot) => void,
    private phone: boolean
  ) {
    if (!map.getPane(PANE)) map.createPane(PANE).addClass("brewin-atlas-event-pane");
    this.group = L.layerGroup().addTo(map);
  }

  render(spots: EventSpot[]): void {
    this.group.clearLayers();
    // A finger needs the whole 44 px; the square drawn inside it stays small.
    const size = this.phone ? 44 : 28;
    for (const s of spots) {
      const kind = KIND_GROUPS[s.group];
      const where = s.spot.how === "country" ? `${s.spot.label}, placed at the country` : s.spot.label;
      const label = `${where}: ${s.events.length} ${s.events.length === 1 ? "event" : "events"} (${kind.label.toLowerCase()})`;
      const html = `<span class="brewin-atlas-event-shape">${getIcon(kind.icon)?.outerHTML ?? ""}${s.events.length > 1 ? `<b>${s.events.length}</b>` : ""}</span>`;
      const marker = L.marker([s.spot.lat, s.spot.lon], {
        pane: PANE,
        // Up and to the right of the point, so a pin standing there is still seen.
        icon: L.divIcon({ className: `brewin-atlas-event is-${s.group} is-${s.spot.how}`, html, iconSize: [size, size], iconAnchor: [0, size] }),
        keyboard: true,
        alt: label,
      });
      marker.bindTooltip(() => createDiv({ text: label }), { direction: "top", className: "brewin-atlas-tooltip" });
      marker.on("click", () => this.onSelect(s));
      marker.addTo(this.group);
    }
  }

  clear(): void {
    this.group.clearLayers();
  }
}
