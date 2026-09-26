// The offline world.
//
// Sits underneath the tiles rather than instead of them, which means there is no mode to switch:
// when tiles load they cover it, and when the network is gone they simply do not arrive and the
// skeleton shows through. Coastlines and borders are enough to place a port in Angola, which is
// what 150 of the pins in this vault actually need.
//
// Data is Natural Earth 1:50m by way of `world-atlas`, copied into assets/ at build time.

import { App, Notice, normalizePath } from "obsidian";
import * as L from "leaflet";
import { feature } from "topojson-client";

const ASSET = "assets/countries-50m.json";

/** Resolve a theme variable to the literal colour a canvas needs. */
function themeColour(name: string, fallback: string): string {
  const value = getComputedStyle(document.body).getPropertyValue(name).trim();
  return value || fallback;
}

/**
 * A pane of our own, below the tiles.
 *
 * Leaflet's stacking is by pane, not by layer order: tiles live in `tilePane` at z-index 200 and
 * canvas overlays in `overlayPane` at 400. `bringToBack()` only reorders layers *within* a pane,
 * so it can never move an overlay beneath the tiles — it silently does nothing useful here. The
 * skeleton needs a pane that genuinely sits underneath, and 150 is underneath.
 */
const SKELETON_PANE = "brewin-atlas-skeleton";
const SKELETON_Z = 150;

export class SkeletonLayer {
  private land: L.GeoJSON | null = null;
  private borders: L.GeoJSON | null = null;
  // One shared canvas: 241 country outlines as individual SVG paths would be 241 DOM nodes
  // repositioned on every pan. Created in addTo, once the pane it belongs to exists.
  private renderer: L.Canvas | null = null;

  constructor(
    private app: App,
    private manifestDir: string
  ) {}

  /**
   * Read and attach the world. Never rejects — a missing asset degrades the map to "tiles only",
   * which is still usable, and must not take the pins down with it.
   */
  async addTo(map: L.Map): Promise<void> {
    let topology: any;
    try {
      const path = normalizePath(`${this.manifestDir}/${ASSET}`);
      topology = JSON.parse(await this.app.vault.adapter.read(path));
    } catch (err) {
      new Notice(`Brewin Atlas: offline world map missing (${ASSET}) — run npm run build`);
      console.error("brewin-atlas: could not read", ASSET, err);
      return;
    }

    if (!map.getPane(SKELETON_PANE)) {
      const pane = map.createPane(SKELETON_PANE);
      pane.style.zIndex = String(SKELETON_Z);
      // The land fill is opaque, so anything drawn on it would be lost anyway; making the pane
      // click-through as well keeps it from swallowing map clicks meant for the tiles or a pin.
      pane.style.pointerEvents = "none";
    }
    this.renderer = L.canvas({ padding: 0.5, pane: SKELETON_PANE });

    // The renderer travels in the per-feature style rather than the layer options: Leaflet
    // accepts it either way, but only `PathOptions` declares it, and the typed route is the one
    // that keeps compiling. The *pane* has to be set on the layer as well as the renderer.
    this.land = L.geoJSON(feature(topology, topology.objects.land) as GeoJSON.GeoJsonObject, {
      interactive: false,
      pane: SKELETON_PANE,
      style: () => this.landStyle(),
    }).addTo(map);

    this.borders = L.geoJSON(
      feature(topology, topology.objects.countries) as GeoJSON.GeoJsonObject,
      {
        interactive: false,
        pane: SKELETON_PANE,
        style: () => this.borderStyle(),
      }
    ).addTo(map);
  }

  private landStyle(): L.PathOptions {
    return {
      renderer: this.renderer ?? undefined,
      fillColor: themeColour("--background-modifier-border", "#4a4a4a"),
      fillOpacity: 1,
      color: themeColour("--background-modifier-border-hover", "#5a5a5a"),
      weight: 0.5,
    };
  }

  private borderStyle(): L.PathOptions {
    return {
      renderer: this.renderer ?? undefined,
      fill: false,
      color: themeColour("--background-modifier-border-hover", "#5a5a5a"),
      weight: 0.5,
      opacity: 0.9,
    };
  }

  /**
   * Re-resolve colours after a theme change.
   *
   * A canvas keeps pixels, not variables, so a layer drawn under the light theme stays light
   * when the user switches to dark. Only a restyle repaints it.
   */
  refreshTheme(): void {
    this.land?.setStyle(this.landStyle());
    this.borders?.setStyle(this.borderStyle());
  }

  remove(): void {
    this.land?.remove();
    this.borders?.remove();
    this.land = null;
    this.borders = null;
    this.renderer = null;
  }
}
