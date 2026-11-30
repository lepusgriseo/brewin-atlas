// The left rail. Rendering only — every decision it presents is made by the pure modules.

import { setIcon } from "obsidian";

import { categoryColour, categoryIcon } from "./categories";
import { CATEGORY_FIELD, describeSelection } from "./facets";
import { BrewinAtlasSettings } from "./settings";
import { Facet, FilterState } from "./types";

export interface FilterPanelEvents {
  onToggle: (field: string, key: string) => void;
  onClear: () => void;
  onFocusChange: (path: string | null) => void;
  onHopsChange: (hops: number) => void;
  onFollowActiveChange: (follow: boolean) => void;
  onPickFocus: () => void;
  /** The kinds of route this map has, for a switch each: only kinds whose route file gave routes. */
  routeLayers: () => { id: string; label: string; on: boolean }[];
  onRouteToggle: (id: string, on: boolean) => void;
  /** "Show all pins" / "Hide all" while the map starts empty. */
  onShowAll: (on: boolean) => void;
}

/** How many values a section shows before it needs asking. */
const VISIBLE_ROWS = 8;

export class FilterPanel {
  private collapsed = new Set<string>();
  private expanded = new Set<string>();
  private search = "";
  private facets: Facet[] = [];
  private state: FilterState | null = null;
  private focusTitle: string | null = null;

  constructor(
    private el: HTMLElement,
    private settings: BrewinAtlasSettings,
    private events: FilterPanelEvents
  ) {}

  render(facets: Facet[], state: FilterState, focusTitle: string | null, shown: number): void {
    this.facets = facets;
    this.state = state;
    this.focusTitle = focusTitle;

    // Rebuilt wholesale rather than diffed: a few hundred rows is nothing, and a panel that
    // rebuilds cannot drift out of step with the filter it is supposed to be describing.
    this.el.empty();

    this.renderHeader(state, shown);
    this.renderFocus(state);
    this.renderLayers();
    this.renderSearch();
    for (const facet of facets) this.renderFacet(facet, state);
  }

  private renderHeader(state: FilterState, shown: number): void {
    const head = this.el.createDiv({ cls: "brewin-atlas-panel-head" });
    head.createDiv({ cls: "brewin-atlas-panel-title", text: "Filters" });

    const active = state.selections.size > 0 || state.focusPath !== null;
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
      text: `${shown} shown`,
    });

    if (state.selections.size > 0) {
      this.el.createDiv({
        cls: "brewin-atlas-panel-summary",
        text: describeSelection(state.selections, this.facets),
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
    if (this.state) this.render(this.facets, this.state, this.focusTitle, this.lastShown);
  }

  /** Map layers that are not pins: the routes drawn under them. */
  private renderLayers(): void {
    const layer = (id: string, text: string, on: boolean, change: (on: boolean) => void) => {
      const box = this.el.createDiv({ cls: "brewin-atlas-follow brewin-atlas-layers" });
      const check = box.createEl("input", { type: "checkbox" });
      check.checked = on;
      check.id = id;
      const label = box.createEl("label", { text });
      label.htmlFor = check.id;
      check.addEventListener("change", () => change(check.checked));
    };
    for (const l of this.events.routeLayers()) layer(`brewin-atlas-route-${l.id}`, l.label, l.on, (on) => this.events.onRouteToggle(l.id, on));
  }

  private renderSearch(): void {
    const wrap = this.el.createDiv({ cls: "brewin-atlas-search" });
    const input = wrap.createEl("input", { type: "search", placeholder: "Filter values…" });
    input.value = this.search;
    input.addEventListener("input", () => {
      this.search = input.value;
      // Only the value lists depend on this, but re-rendering the panel keeps one code path.
      if (this.state) this.render(this.facets, this.state, this.focusTitle, this.lastShown);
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
      if (this.state) this.render(this.facets, this.state, this.focusTitle, this.lastShown);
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
        if (this.state) this.render(this.facets, this.state, this.focusTitle, this.lastShown);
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
