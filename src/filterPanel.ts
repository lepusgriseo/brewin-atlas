// The left rail. Rendering only — every decision it presents is made by the pure modules.

import { setIcon } from "obsidian";

import { categoryColour, categoryIcon } from "./categories";
import { groupLayers, kindsOn } from "./layers";
import { glyphFor, pinSvg } from "./pinLayer";
import { CATEGORY_FIELD, TAG_FIELD, describeSelection } from "./facets";
import { isFiltering } from "./filter";
import { BrewinAtlasSettings } from "./settings";
import { Facet, FilterState } from "./types";

/** Where the counts come from: every pin, or the map cache's totals. */
export interface Facets {
  get(field: string): Facet;
}

export interface FilterPanelEvents {
  /** The Filters tab was opened; its values need every pin read. */
  onFiltersTab: () => void;
  onToggle: (field: string, key: string) => void;
  onClear: () => void;
  onFocusChange: (path: string | null) => void;
  onHopsChange: (hops: number) => void;
  onFollowActiveChange: (follow: boolean) => void;
  onPickFocus: () => void;
  /** The kinds of route this map has, for a switch each: only kinds whose route file gave routes. */
  routeLayers: () => RouteLayerRow[];
  onRouteToggle: (id: string, on: boolean) => void;
  /** "Show all pins" / "Hide all" while the map starts empty. */
  onShowAll: (on: boolean) => void;
  /** Switch kinds of pin on or off. */
  onKinds: (kinds: string[], on: boolean) => void;
  /** Draw only these kinds of pin, or every kind (null). */
  onOnlyKinds: (kinds: string[] | null) => void;
}

export interface RouteLayerRow {
  id: string;
  label: string;
  on: boolean;
  count: number;
  /** Its line or lines, as drawn on the map. */
  swatch: { colour: string; weight: number }[];
}

/** How many values a section shows before it needs asking. */
const VISIBLE_ROWS = 8;

export class FilterPanel {
  private collapsed = new Set<string>();
  private expanded = new Set<string>();
  private search = "";
  private facets: Facets | null = null;
  private state: FilterState | null = null;
  private focusTitle: string | null = null;

  constructor(
    private el: HTMLElement,
    private settings: BrewinAtlasSettings,
    private events: FilterPanelEvents
  ) {}

  render(facets: Facets, state: FilterState, focusTitle: string | null, shown: number): void {
    this.facets = facets;
    this.state = state;
    this.focusTitle = focusTitle;

    // Rebuilt wholesale rather than diffed: a few hundred rows is nothing, and a panel that
    // rebuilds cannot drift out of step with the filter it is supposed to be describing.
    // Where the panel had scrolled to: switching a layer half-way down must not throw it back to the top.
    const scroll = this.el.scrollTop;
    this.el.empty();

    this.renderHeader(facets, state, shown);
    this.renderTabs(state);
    if (this.tab === "layers") {
      this.renderLayers(facets, state);
      this.renderLegend();
    } else {
      this.renderFocus(state);
      this.renderSearch();
      // Kinds are the Layers tab's business.
      for (const field of [TAG_FIELD, ...this.settings.facetFields]) {
        const facet = facets.get(field);
        if (facet.values.length > 0) this.renderFacet(facet, state);
      }
    }
    this.el.scrollTop = scroll;
  }

  private tab: "layers" | "filters" = "layers";
  private legendOpen = false;

  private again(): void {
    if (this.state && this.facets) this.render(this.facets, this.state, this.focusTitle, this.lastShown);
  }

  /** Layers: what is drawn. Filters: which of it. */
  private renderTabs(state: FilterState): void {
    const row = this.el.createDiv({ cls: "brewin-atlas-panel-tabs" });
    row.setAttr("role", "tablist");
    const narrowed = [...state.selections.keys()].filter((f) => f !== CATEGORY_FIELD).length + (state.focusPath ? 1 : 0);
    for (const [id, text] of [["layers", "Layers"], ["filters", narrowed > 0 ? `Filters (${narrowed})` : "Filters"]] as const) {
      const b = row.createEl("button", { cls: "brewin-atlas-panel-tab" + (this.tab === id ? " is-on" : ""), text });
      b.setAttr("role", "tab");
      b.setAttr("aria-selected", String(this.tab === id));
      b.addEventListener("click", () => {
        this.tab = id;
        this.el.scrollTop = 0;
        if (id === "filters") this.events.onFiltersTab();
        this.again();
      });
    }
  }

  private renderHeader(facets: Facets, state: FilterState, shown: number): void {
    const head = this.el.createDiv({ cls: "brewin-atlas-panel-head" });
    head.createDiv({ cls: "brewin-atlas-panel-title", text: "Map" });

    const active = isFiltering(state);
    if (active) {
      const clear = head.createEl("button", { cls: "brewin-atlas-clear", text: "Clear" });
      clear.addEventListener("click", () => this.events.onClear());
    } else if (this.settings.startEmpty) {
      // An empty map is the setting working, not a fault: say what draws pins, and offer everything.
      const all = head.createEl("button", { cls: "brewin-atlas-clear", text: state.showAll ? "Hide all" : "Show all pins" });
      all.addEventListener("click", () => this.events.onShowAll(!state.showAll));
      if (!state.showAll) {
        this.el.createDiv({ cls: "brewin-atlas-panel-summary", text: "The map starts empty: choose a kind, a country or a focus below to draw its pins." });
      }
    }

    this.el.createDiv({
      cls: "brewin-atlas-panel-count",
      text: `${shown.toLocaleString("en-GB")} shown`,
    });

    if (state.only) this.el.createDiv({ cls: "brewin-atlas-panel-summary", text: `Only: ${state.only.label}` });

    // The kinds are the switches below; spelling thirty of them out here said nothing.
    const chosen = new Map([...state.selections].filter(([field]) => field !== CATEGORY_FIELD));
    if (chosen.size > 0) {
      this.el.createDiv({
        cls: "brewin-atlas-panel-summary",
        text: describeSelection(chosen, [...chosen.keys()].map((f) => facets.get(f))),
      });
    }
  }

  private renderFocus(state: FilterState): void {
    const box = this.el.createDiv({ cls: "brewin-atlas-focus" });

    const row = box.createDiv({ cls: "brewin-atlas-focus-row" });
    row.createSpan({ cls: "brewin-atlas-focus-label", text: "Connected to" });

    const pick = row.createEl("button", {
      cls: "brewin-atlas-focus-pick",
      text: this.focusTitle ?? "Choose a note…",
    });
    pick.addEventListener("click", () => this.events.onPickFocus());

    if (state.focusPath) {
      const clear = row.createEl("button", { cls: "brewin-atlas-inline-btn" });
      setIcon(clear, "x");
      clear.setAttr("aria-label", "Stop filtering by connection");
      clear.addEventListener("click", () => this.events.onFocusChange(null));
    }

    const hops = box.createDiv({ cls: "brewin-atlas-hops" });
    hops.createSpan({ cls: "brewin-atlas-focus-label", text: "within" });
    const slider = hops.createEl("input", { type: "range" });
    slider.min = "1";
    slider.max = "4";
    slider.step = "1";
    slider.value = String(state.hops);
    const readout = hops.createSpan({
      cls: "brewin-atlas-hops-value",
      text: `${state.hops} hop${state.hops === 1 ? "" : "s"}`,
    });
    slider.addEventListener("input", () => {
      readout.setText(`${slider.value} hop${slider.value === "1" ? "" : "s"}`);
    });
    slider.addEventListener("change", () => this.events.onHopsChange(Number(slider.value)));

    // Two hops is the useful floor, and the reason is not obvious from the control, so it says
    // so rather than leaving the user to discover that one hop finds nothing.
    if (state.hops < 2) {
      box.createDiv({
        cls: "brewin-atlas-hint",
        text: "Places connect through a shared operator or country, which is two hops.",
      });
    }

    const follow = box.createDiv({ cls: "brewin-atlas-follow" });
    const check = follow.createEl("input", { type: "checkbox" });
    check.checked = state.followActive;
    check.id = "brewin-atlas-follow-active";
    const label = follow.createEl("label", { text: "Follow the open note" });
    label.htmlFor = check.id;
    check.addEventListener("change", () => this.events.onFollowActiveChange(check.checked));
  }

  /** Draw the route switches again, once the route files have been read. */
  refreshLayers(): void {
    if (this.state && this.facets) this.render(this.facets, this.state, this.focusTitle, this.lastShown);
  }

  /** Every kind of pin and route, by family: a switch, the mark it has on the map, and how many there are. */
  private renderLayers(facets: Facets, state: FilterState): void {
    const values = facets.get(CATEGORY_FIELD).values;
    const kinds = values.map((v) => ({ id: v.key, label: v.label, count: v.count }));
    const on = kindsOn(state, kinds.map((k) => k.id), this.settings.startEmpty);
    const routes = this.events.routeLayers();

    const bar = this.el.createDiv({ cls: "brewin-atlas-layer-bar" });
    bar.createEl("button", { cls: "brewin-atlas-clear", text: "All on" }).addEventListener("click", () => this.events.onOnlyKinds(null));
    bar.createEl("button", { cls: "brewin-atlas-clear", text: "All off" }).addEventListener("click", () => this.events.onOnlyKinds([]));

    for (const group of groupLayers(kinds, routes)) {
      const ids = group.kinds.map((k) => k.id);
      const section = this.el.createDiv({ cls: "brewin-atlas-section" });
      const key = `family:${group.family.id}`;
      const closed = this.collapsed.has(key);

      const head = section.createDiv({ cls: "brewin-atlas-layer-head" });
      if (ids.length > 0) {
        const lit = ids.filter((k) => on.has(k)).length;
        const box = head.createEl("input", { type: "checkbox" });
        box.checked = lit === ids.length;
        box.indeterminate = lit > 0 && lit < ids.length;
        box.setAttr("aria-label", `${group.family.label}: every kind of place`);
        box.addEventListener("change", () => this.events.onKinds(ids, box.checked));
      }
      const name = head.createEl("button", { cls: "brewin-atlas-layer-name" });
      setIcon(name.createSpan({ cls: "brewin-atlas-layer-icon" }), group.family.icon);
      name.createSpan({ cls: "brewin-atlas-layer-title", text: group.family.label });
      if (group.count > 0) name.createSpan({ cls: "brewin-atlas-row-count", text: group.count.toLocaleString("en-GB") });
      setIcon(name.createSpan({ cls: "brewin-atlas-chevron" }), closed ? "chevron-right" : "chevron-down");
      name.setAttr("aria-expanded", String(!closed));
      name.addEventListener("click", () => {
        if (closed) this.collapsed.delete(key);
        else this.collapsed.add(key);
        this.again();
      });
      if (closed) continue;

      const body = section.createDiv({ cls: "brewin-atlas-section-body" });
      for (const kind of group.kinds) {
        const row = this.layerRow(body, kind.label, kind.count, on.has(kind.id), (v) => this.events.onKinds([kind.id], v), (mark) => {
          mark.addClass("brewin-atlas-row-swatch");
          mark.style.setProperty("--brewin-atlas-swatch", `var(${categoryColour(kind.id, this.settings.categories)})`);
          setIcon(mark, categoryIcon(kind.id, this.settings.categories));
        });
        const only = row.createEl("button", { cls: "brewin-atlas-layer-only", text: "only" });
        only.setAttr("aria-label", `Show only ${kind.label}`);
        only.addEventListener("click", (e) => {
          e.preventDefault();
          this.events.onOnlyKinds([kind.id]);
        });
      }
      for (const route of group.routes) {
        this.layerRow(body, route.label, route.count, route.on, (v) => this.events.onRouteToggle(route.id, v), (mark) => {
          mark.addClass("brewin-atlas-layer-line");
          for (const s of route.swatch) {
            const line = mark.createSpan({ cls: "brewin-atlas-layer-stroke" });
            line.style.setProperty("--brewin-atlas-swatch", s.colour);
            line.style.setProperty("--brewin-atlas-stroke", `${Math.max(2, Math.round(s.weight))}px`);
          }
        });
      }
    }
  }

  /** One layer. The whole row is its switch's label, so all of it can be tapped. */
  private layerRow(parent: HTMLElement, text: string, count: number, on: boolean, change: (on: boolean) => void, mark: (el: HTMLElement) => void): HTMLElement {
    const row = parent.createEl("label", { cls: "brewin-atlas-row brewin-atlas-layer" + (on ? "" : " is-off") });
    const box = row.createEl("input", { type: "checkbox" });
    box.checked = on;
    box.addEventListener("change", () => change(box.checked));
    mark(row.createSpan());
    row.createSpan({ cls: "brewin-atlas-row-label", text });
    row.createSpan({ cls: "brewin-atlas-row-count", text: count ? count.toLocaleString("en-GB") : "" });
    return row;
  }

  /** What the marks on the map mean, drawn with the map's own pins and lines. */
  private renderLegend(): void {
    const section = this.el.createDiv({ cls: "brewin-atlas-section" });
    const head = section.createDiv({ cls: "brewin-atlas-layer-head" });
    const name = head.createEl("button", { cls: "brewin-atlas-layer-name" });
    setIcon(name.createSpan({ cls: "brewin-atlas-layer-icon" }), "info");
    name.createSpan({ cls: "brewin-atlas-layer-title", text: "What the marks mean" });
    setIcon(name.createSpan({ cls: "brewin-atlas-chevron" }), this.legendOpen ? "chevron-down" : "chevron-right");
    name.setAttr("aria-expanded", String(this.legendOpen));
    name.addEventListener("click", () => {
      this.legendOpen = !this.legendOpen;
      this.again();
    });
    if (!this.legendOpen) return;

    const body = section.createDiv({ cls: "brewin-atlas-section-body" });
    const item = (text: string, draw: (mark: HTMLElement) => void) => {
      const row = body.createDiv({ cls: "brewin-atlas-legend-row" });
      draw(row.createSpan({ cls: "brewin-atlas-legend-mark" }));
      row.createSpan({ text });
    };
    const sample = this.settings.categories[0]?.id ?? "";
    const pin = (cls: string) => (mark: HTMLElement) => {
      const p = mark.createSpan({ cls: `brewin-atlas-pin brewin-atlas-legend-pin ${cls}` });
      p.style.setProperty("color", `var(${categoryColour(sample, this.settings.categories)})`);
      p.appendChild(svgElement(pinSvg(glyphFor(categoryIcon(sample, this.settings.categories)))));
    };
    item("Built and working", pin(""));
    item("Planned, or being built", pin("is-planned"));
    item("Closed, refused or cancelled", pin("is-gone"));
    item("Several places: tap to zoom in", (mark) => mark.createSpan({ cls: "brewin-atlas-cluster brewin-atlas-legend-cluster" }).createSpan({ text: "12" }));
    item("What a group of places shares", (mark) => mark.createSpan({ cls: "brewin-atlas-legend-hub" }));
    item("A route in use", (mark) => mark.createSpan({ cls: "brewin-atlas-legend-line" }));
    item("A route planned, or out of use", (mark) => mark.createSpan({ cls: "brewin-atlas-legend-line is-dashed" }));
  }

  private renderSearch(): void {
    const wrap = this.el.createDiv({ cls: "brewin-atlas-search" });
    const input = wrap.createEl("input", { type: "search", placeholder: "Filter values…" });
    input.value = this.search;
    input.addEventListener("input", () => {
      this.search = input.value;
      // Only the value lists depend on this, but re-rendering the panel keeps one code path.
      if (this.state && this.facets) this.render(this.facets, this.state, this.focusTitle, this.lastShown);
      // Rebuilding the panel destroyed the input, so focus has to be put back deliberately.
      const fresh = this.el.querySelector<HTMLInputElement>(".brewin-atlas-search input");
      fresh?.focus();
      fresh?.setSelectionRange(fresh.value.length, fresh.value.length);
    });
  }

  private lastShown = 0;

  private renderFacet(facet: Facet, state: FilterState): void {
    const needle = this.search.trim().toLowerCase();
    const selected = state.selections.get(facet.field) ?? new Set<string>();

    let values = facet.values;
    if (needle) values = values.filter((v) => v.label.toLowerCase().includes(needle));
    // A selected value always stays visible, even when the search text excludes it — otherwise
    // a filter is silently in force with no way to see or undo it.
    values = [...values, ...facet.values.filter((v) => selected.has(v.key) && !values.includes(v))];
    if (values.length === 0) return;

    const section = this.el.createDiv({ cls: "brewin-atlas-section" });
    const header = section.createDiv({ cls: "brewin-atlas-section-header" });
    const chevron = header.createSpan({ cls: "brewin-atlas-chevron" });
    const isCollapsed = this.collapsed.has(facet.field);
    setIcon(chevron, isCollapsed ? "chevron-right" : "chevron-down");
    header.createSpan({ text: facet.label });
    if (selected.size > 0) {
      header.createSpan({ cls: "brewin-atlas-section-active", text: String(selected.size) });
    }
    header.addEventListener("click", () => {
      if (isCollapsed) this.collapsed.delete(facet.field);
      else this.collapsed.add(facet.field);
      if (this.state && this.facets) this.render(this.facets, this.state, this.focusTitle, this.lastShown);
    });
    if (isCollapsed) return;

    const body = section.createDiv({ cls: "brewin-atlas-section-body" });
    const showAll = this.expanded.has(facet.field) || needle.length > 0;
    const visible = showAll ? values : values.slice(0, VISIBLE_ROWS);

    for (const value of visible) {
      const row = body.createDiv({ cls: "brewin-atlas-row" });
      const check = row.createEl("input", { type: "checkbox" });
      check.checked = selected.has(value.key);
      check.addEventListener("change", () => this.events.onToggle(facet.field, value.key));

      // The Kind rows are the map's legend as well as its filter, so each one wears the colour and
      // icon its pins wear. Every other facet is a plain value list and stays one.
      const label =
        facet.field === CATEGORY_FIELD
          ? this.categoryLabel(row, value.key, value.label)
          : row.createSpan({ cls: "brewin-atlas-row-label", text: value.label });
      label.addEventListener("click", () => this.events.onToggle(facet.field, value.key));

      row.createSpan({ cls: "brewin-atlas-row-count", text: String(value.count) });
    }

    if (!showAll && values.length > VISIBLE_ROWS) {
      const more = body.createEl("button", {
        cls: "brewin-atlas-more",
        text: `Show ${values.length - VISIBLE_ROWS} more`,
      });
      more.addEventListener("click", () => {
        this.expanded.add(facet.field);
        if (this.state && this.facets) this.render(this.facets, this.state, this.focusTitle, this.lastShown);
      });
    }
  }

  /** A category row: its pin colour as a filled chip, the category's icon on it, then the label. */
  private categoryLabel(row: HTMLElement, id: string, text: string): HTMLElement {
    const wrap = row.createDiv({ cls: "brewin-atlas-row-label brewin-atlas-row-kind" });
    const swatch = wrap.createSpan({ cls: "brewin-atlas-row-swatch" });
    swatch.style.setProperty("--brewin-atlas-swatch", `var(${categoryColour(id, this.settings.categories)})`);
    setIcon(swatch, categoryIcon(id, this.settings.categories));
    wrap.createSpan({ cls: "brewin-atlas-row-kind-text", text });
    return wrap;
  }

  setShown(n: number): void {
    this.lastShown = n;
  }
}

/** The pin's own markup as an element. */
function svgElement(markup: string): Node {
  const doc = new DOMParser().parseFromString(markup.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" '), "image/svg+xml");
  return activeDocument.importNode(doc.documentElement, true);
}
