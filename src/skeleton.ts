// The offline world.
//
// Sits underneath the tiles rather than instead of them, which means there is no mode to switch:
// when tiles load they cover it, and when the network is gone they simply do not arrive and the
// skeleton shows through. Coastlines and borders are enough to place a port in Angola, which is
// what 150 of the pins in this vault actually need.
//
// Data is Natural Earth 1:50m by way of `world-atlas`, bundled into main.js at build time.

import * as L from "leaflet";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import worldTopology from "world-atlas/countries-50m.json";

import { unwrap } from "./equalEarth";

/** The shapes with no streak across the map where Russia, Fiji and Antarctica cross the date line. */
function seamless(shapes: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
  const fix = (g: GeoJSON.Geometry): GeoJSON.Geometry => {
    if (g.type !== "Polygon" && g.type !== "MultiPolygon") return g;
    const polygons = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    return {
      type: "MultiPolygon",
      coordinates: polygons.flatMap(([outer, ...holes]) => unwrap(outer).map((ring, i) => (i === 0 ? [ring, ...holes] : [ring]))),
    };
  };
  return { ...shapes, features: shapes.features.map((f) => ({ ...f, geometry: f.geometry ? fix(f.geometry) : f.geometry })) };
}

/** Resolve a theme variable to the literal colour a canvas needs. */
function themeColour(from: Element, name: string, fallback: string): string {
  const value = getComputedStyle(from).getPropertyValue(name).trim();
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
  /** Where the colours are read: the map's own element, which may fix its own light or dark look. */
  private from: Element = activeDocument.body;

  /** Attach the world. Async so callers can await it as before; the data is already in the bundle. */
  async addTo(map: L.Map): Promise<void> {
    this.from = map.getContainer();
    const topology = worldTopology as Topology<{ land: GeometryCollection; countries: GeometryCollection }>;

    if (!map.getPane(SKELETON_PANE)) {
      const pane = map.createPane(SKELETON_PANE);
      pane.style.zIndex = String(SKELETON_Z);
      // The land fill is opaque, so anything drawn on it would be lost anyway; making the pane
      // click-through as well keeps it from swallowing map clicks meant for the tiles or a pin.
      pane.addClass("brewin-atlas-passthrough");
    }
    this.renderer = L.canvas({ padding: 0.5, pane: SKELETON_PANE });

    // The renderer travels in the per-feature style rather than the layer options: Leaflet
    // accepts it either way, but only `PathOptions` declares it, and the typed route is the one
    // that keeps compiling. The *pane* has to be set on the layer as well as the renderer.
    this.land = L.geoJSON(seamless(feature(topology, topology.objects.land)), {
      interactive: false,
      pane: SKELETON_PANE,
      style: () => this.landStyle(),
    }).addTo(map);

    this.borders = L.geoJSON(
      seamless(feature(topology, topology.objects.countries)),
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
      fillColor: themeColour(this.from, "--background-modifier-border", "#4a4a4a"),
      fillOpacity: 1,
      color: themeColour(this.from, "--background-modifier-border-hover", "#5a5a5a"),
      weight: 0.5,
    };
  }

  private borderStyle(): L.PathOptions {
    return {
      renderer: this.renderer ?? undefined,
      fill: false,
      color: themeColour(this.from, "--background-modifier-border-hover", "#5a5a5a"),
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
