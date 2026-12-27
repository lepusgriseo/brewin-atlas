// The world drawn small, on one canvas: every place a dot in its family's colour. The home screen's centrepiece, and
// the little map beside an answer, where it closes in on the places it was given.

import { feature, mesh } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import worldTopology from "world-atlas/countries-50m.json";

import { cellCentre, FAMILIES } from "./dashboard";
import { ASPECT, fromUnit, toUnit, unwrap } from "./equalEarth";

export interface Dot {
  lat: number;
  lon: number;
  family: number;
  count: number;
}

/** The dashboard's cells as dots, one for each family in each cell. */
export function dotsOf(cells: number[]): Dot[] {
  const out: Dot[] = [];
  for (let i = 0; i < cells.length; i += 3) out.push({ ...cellCentre(cells[i]), family: cells[i + 1], count: cells[i + 2] });
  return out;
}

type Ring = { x: number; y: number }[];
let landRings: Ring[] | null = null;

/** The land's outlines in the projection's own units, worked out once. */
function land(): Ring[] {
  if (landRings) return landRings;
  const topology = worldTopology as Topology<{ land: GeometryCollection }>;
  const shape = feature(topology, topology.objects.land);
  landRings = [];
  for (const f of shape.features) {
    const g = f.geometry;
    const polygons = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    for (const rings of polygons) for (const ring of rings) {
      for (const path of unwrap(ring)) landRings.push(path.map(([lon, lat]) => toUnit(lat, lon)));
    }
  }
  return landRings;
}

let borderLines: Ring[] | null = null;

/** The lines between countries, for a map close enough to need them. */
function borders(): Ring[] {
  if (borderLines) return borderLines;
  const topology = worldTopology as Topology<{ countries: GeometryCollection }>;
  borderLines = mesh(topology, topology.objects.countries, (a, b) => a !== b).coordinates.map((line) => line.map(([lon, lat]) => toUnit(lat, lon)));
  return borderLines;
}

/** How much of the world's height is worth drawing: Antarctica holds next to nothing. */
const BOTTOM = 0.9;
const REVEAL_MS = 1100;

export interface WorldMapOptions {
  /** Close in on the dots rather than show the whole world. */
  fit?: boolean;
  onHover?: (text: string | null) => void;
  onPick?: (at: { lat: number; lon: number }) => void;
  /** Sweep the dots on, the first time. */
  reveal?: boolean;
}

export class WorldMap {
  readonly canvas: HTMLCanvasElement;
  private dots: (Dot & { x: number; y: number })[] = [];
  private view = { x: 0, y: 0, w: 1, h: BOTTOM };
  private size = { w: 0, h: 0 };
  private observer: ResizeObserver;
  private started = 0;
  private timer: number | null = null;

  constructor(private parent: HTMLElement, private opts: WorldMapOptions = {}) {
    this.canvas = parent.createEl("canvas", { cls: "brewin-atlas-world" });
    this.canvas.setAttr("role", "img");
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(parent);
    if (opts.onHover) {
      this.canvas.addEventListener("pointermove", (e) => opts.onHover!(this.say(e)));
      this.canvas.addEventListener("pointerleave", () => opts.onHover!(null));
    }
    if (opts.onPick) {
      this.canvas.addClass("is-live");
      this.canvas.addEventListener("click", (e) => {
        const at = this.at(e);
        if (at) opts.onPick!(at);
      });
    }
  }

  set(dots: Dot[], label: string): void {
    this.dots = dots.map((d) => ({ ...d, ...toUnit(d.lat, d.lon) })).sort((a, b) => a.count - b.count);
    this.canvas.setAttr("aria-label", label);
    if (this.opts.fit) this.view = this.closeIn();
    if (this.opts.reveal && !this.started && this.dots.length > 0 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.started = performance.now();
      this.tick();
      return;
    }
    this.draw(1);
  }

  destroy(): void {
    this.observer.disconnect();
    if (this.timer !== null) window.clearTimeout(this.timer);
  }

  retheme(): void {
    this.draw(1);
  }

  /** A timer, not animation frames: a window that is covered gets none, and would be left half drawn. */
  private tick(): void {
    const done = Math.min(1, (performance.now() - this.started) / REVEAL_MS);
    this.draw(done);
    this.timer = done < 1 && this.canvas.isConnected ? window.setTimeout(() => this.tick(), 33) : null;
  }

  /** The box round the dots, no tighter than a mid-sized country and never narrower than the frame. */
  private closeIn(): { x: number; y: number; w: number; h: number } {
    let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
    for (const d of this.dots) {
      x0 = Math.min(x0, d.x);
      x1 = Math.max(x1, d.x);
      y0 = Math.min(y0, d.y);
      y1 = Math.max(y1, d.y);
    }
    if (x0 > x1) return { x: 0, y: 0, w: 1, h: BOTTOM };
    const w = Math.min(1, Math.max(0.035, (x1 - x0) * 1.25)), h = Math.min(BOTTOM, Math.max(0.05, (y1 - y0) * 1.25));
    return { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h };
  }

  private resize(): void {
    const w = this.parent.clientWidth, h = this.parent.clientHeight;
    if (w === this.size.w && h === this.size.h) return;
    this.size = { w, h };
    if (this.timer === null) this.draw(1);
  }

  /** Pixels per unit across, and where the view's corner falls: the whole view fits and sits in the middle. */
  private frame(): { k: number; left: number; top: number } {
    const { w, h } = this.size;
    const k = Math.min(w / this.view.w, (h / this.view.h) * ASPECT);
    return { k, left: (w - this.view.w * k) / 2 - this.view.x * k, top: (h - (this.view.h * k) / ASPECT) / 2 - (this.view.y * k) / ASPECT };
  }

  private at(e: MouseEvent): { lat: number; lon: number } | null {
    const box = this.canvas.getBoundingClientRect();
    const { k, left, top } = this.frame();
    return fromUnit((e.clientX - box.left - left) / k, ((e.clientY - box.top - top) / k) * ASPECT);
  }

  /** What is under the pointer: the places within a couple of degrees, by family. */
  private say(e: MouseEvent): string | null {
    const box = this.canvas.getBoundingClientRect();
    const { k, left, top } = this.frame();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    const by = FAMILIES.map(() => 0);
    for (const d of this.dots) if (Math.abs(left + d.x * k - x) < 9 && Math.abs(top + (d.y * k) / ASPECT - y) < 9) by[d.family] += d.count;
    return by.some((v) => v > 0) ? JSON.stringify(by) : null;
  }

  private draw(done: number): void {
    if (this.size.w === 0) this.size = { w: this.parent.clientWidth, h: this.parent.clientHeight };
    const { w, h } = this.size;
    if (w === 0 || h === 0) return;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(w * ratio);
    this.canvas.height = Math.round(h * ratio);
    const c = this.canvas.getContext("2d");
    if (!c) return;
    const css = getComputedStyle(this.canvas);
    const colour = (name: string): string => css.getPropertyValue(name).trim() || "#888";
    const { k, left, top } = this.frame();
    c.scale(ratio, ratio);

    // Nothing is drawn below the view's foot, or beyond the edge of the world.
    c.save();
    if (!this.opts.fit) {
      c.beginPath();
      c.rect(0, 0, w, top + (BOTTOM * k) / ASPECT);
      c.clip();
    }
    c.beginPath();
    for (let i = 0; i <= 120; i++) {
      const p = toUnit(90 - i * 3 + (i > 60 ? (i - 60) * 6 : 0), i > 60 ? -180 : 180);
      c.lineTo(left + p.x * k, top + (p.y * k) / ASPECT);
    }
    c.clip();
    c.fillStyle = colour("--atlas-land");
    c.strokeStyle = colour("--atlas-coast");
    c.lineWidth = 0.6;
    c.beginPath();
    for (const ring of land()) {
      ring.forEach((p, i) => (i === 0 ? c.moveTo(left + p.x * k, top + (p.y * k) / ASPECT) : c.lineTo(left + p.x * k, top + (p.y * k) / ASPECT)));
      c.closePath();
    }
    c.fill("evenodd");
    c.stroke();
    if (this.opts.fit) {
      c.lineWidth = 1;
      c.beginPath();
      for (const line of borders()) line.forEach((p, i) => (i === 0 ? c.moveTo(left + p.x * k, top + (p.y * k) / ASPECT) : c.lineTo(left + p.x * k, top + (p.y * k) / ASPECT)));
      c.stroke();
    }
    c.restore();

    const palette = FAMILIES.map((_, i) => colour(`--atlas-f${i}`));
    // A dot covers its cell and a little over, so a crowded coast reads as one lit mass.
    const base = this.opts.fit ? Math.max(2, Math.min(4.5, 60 / Math.sqrt(this.dots.length + 1))) : Math.max(0.75, k / 720 / 1.9);
    // The halo first, under every dot: only where places are thick on the ground.
    for (const pass of this.opts.fit ? [1] : [0, 1]) {
      for (const d of this.dots) {
        if (d.x > done) continue;
        const heavy = Math.log2(d.count + 1);
        if (pass === 0 && heavy < 5) continue;
        c.globalAlpha = pass === 0 ? 0.13 : Math.min(1, 0.55 + heavy * 0.09);
        c.fillStyle = palette[d.family];
        c.beginPath();
        c.arc(left + d.x * k, top + (d.y * k) / ASPECT, pass === 0 ? base * heavy * 0.75 : base * (1 + heavy * 0.07), 0, Math.PI * 2);
        c.fill();
      }
    }
    c.globalAlpha = 1;
  }
}
