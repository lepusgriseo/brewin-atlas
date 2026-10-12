// The home screen, and the one way into Atlas: search first, then the four views, then the
// numbers. Rendering only — every figure comes from homeStats.ts or the caller, and every click
// asks the map view (or the plugin) to act; it holds no state of its own.

import { setIcon } from "obsidian";
import { CATEGORY_FIELD } from "./facets";
import { CategoryStat, FieldGroupStat, HomeStats } from "./homeStats";

export interface HomeViewEvents {
  /** Select one facet value and switch to the map — a category card or a top-value row. */
  onSelectAndView: (field: string, key: string) => void;
  /** "Map" with no filter applied. */
  onViewMap: () => void;
  /** The missing-coordinates notice — opens the same health report the status bar links to. */
  onViewHealth: () => void;
  onSearch: () => void;
  onOpenRelations: () => void;
  onOpenAnalytics: () => void;
  onOpenConnections: () => void;
}

/** Figures the tiles show that are not about pins. */
export interface HomeExtras {
  /** Notes in the world graph. */
  notes: number;
  /** The note in front, which Connections is about. */
  activeNote: string | null;
}

export class HomeView {
  constructor(
    private el: HTMLElement,
    private events: HomeViewEvents
  ) {}

  render(stats: HomeStats, rejectedCount: number, extras: HomeExtras): void {
    this.el.empty();

    const hero = this.el.createDiv({ cls: "brewin-atlas-home-hero" });
    hero.createDiv({ cls: "brewin-atlas-home-kicker", text: "BREWIN ATLAS" });
    hero.createEl("h1", {
      cls: "brewin-atlas-home-total",
      text: `${stats.total.toLocaleString()} ${stats.total === 1 ? "place" : "places"}`,
    });
    hero.createDiv({
      cls: "brewin-atlas-home-sub",
      text: `and ${extras.notes.toLocaleString()} notes they relate to — mapped from the vault's own frontmatter.`,
    });

    // Search and the four views share the cards' gutters, so the page lines up down its edges.
    const launch = this.el.createDiv({ cls: "brewin-atlas-home-launch" });
    const search = launch.createEl("button", { cls: "brewin-atlas-search-box brewin-atlas-home-search" });
    setIcon(search.createSpan({ cls: "brewin-atlas-search-box-icon" }), "search");
    search.createSpan({ cls: "brewin-atlas-search-box-text", text: "Find a place or topic…" });
    search.addEventListener("click", () => this.events.onSearch());

    const tiles = launch.createDiv({ cls: "brewin-atlas-home-tiles" });
    this.tile(tiles, "map", "Map", `${stats.total.toLocaleString()} places`, () => this.events.onViewMap(), true);
    this.tile(tiles, "git-fork", "Relations", "What connects to what", () => this.events.onOpenRelations());
    this.tile(tiles, "bar-chart-2", "Analytics", "Structure, gaps, links, news", () => this.events.onOpenAnalytics());
    this.tile(
      tiles,
      "network",
      "Connections",
      extras.activeNote ? `For ${extras.activeNote}` : "For the note in front",
      () => this.events.onOpenConnections()
    );

    if (rejectedCount > 0) {
      // In the launcher's column, one sentence with its link inline.
      const notice = launch.createDiv({ cls: "brewin-atlas-home-notice" });
      setIcon(notice.createSpan({ cls: "brewin-atlas-home-notice-icon" }), "alert-triangle");
      const text = notice.createSpan({
        text: `${rejectedCount} ${rejectedCount === 1 ? "place" : "places"} missing coordinates — `,
      });
      const link = text.createEl("a", { text: "place them" });
      link.addEventListener("click", (e) => {
        e.preventDefault();
        this.events.onViewHealth();
      });
    }

    const grid = this.el.createDiv({ cls: "brewin-atlas-home-grid" });
    this.renderCompositionCard(grid, stats.categories);
    this.renderGroupCard(grid, "Reach", "globe", stats.countries, "countries", "Country");
    this.renderGroupCard(grid, "Tracked", "scale", stats.commodities, "commodities", "Products");
  }

  private tile(parent: HTMLElement, icon: string, title: string, detail: string, onClick: () => void, primary = false): void {
    const tile = parent.createEl("button", { cls: "brewin-atlas-home-tile" + (primary ? " is-primary" : "") });
    setIcon(tile.createSpan({ cls: "brewin-atlas-home-tile-icon" }), icon);
    const text = tile.createDiv({ cls: "brewin-atlas-home-tile-text" });
    text.createDiv({ cls: "brewin-atlas-home-tile-title", text: title });
    text.createDiv({ cls: "brewin-atlas-home-tile-detail", text: detail });
    tile.addEventListener("click", onClick);
  }

  private renderCompositionCard(parent: HTMLElement, categories: CategoryStat[]): void {
    const card = parent.createDiv({ cls: "brewin-atlas-home-card" });
    const head = card.createDiv({ cls: "brewin-atlas-home-card-head" });
    setIcon(head.createSpan({ cls: "brewin-atlas-home-card-icon" }), "layers");
    head.createSpan({ cls: "brewin-atlas-home-card-title", text: "Composition" });

    const list = card.createDiv({ cls: "brewin-atlas-home-bars" });
    const max = Math.max(1, ...categories.map((c) => c.count));
    for (const cat of categories.slice(0, 8)) {
      const row = list.createDiv({ cls: "brewin-atlas-home-bar-row" });
      row.addEventListener("click", () => this.events.onSelectAndView(CATEGORY_FIELD, cat.id));

      const label = row.createDiv({ cls: "brewin-atlas-home-bar-label" });
      label.createSpan({ cls: "brewin-atlas-home-bar-dot" }).style.setProperty("--dot-colour", `var(${cat.colour})`);
      label.createSpan({ text: cat.label });

      const track = row.createDiv({ cls: "brewin-atlas-home-bar-track" });
      const fill = track.createDiv({ cls: "brewin-atlas-home-bar-fill" });
      fill.style.width = `${Math.max(6, (cat.count / max) * 100)}%`;
      fill.style.setProperty("--dot-colour", `var(${cat.colour})`);

      row.createDiv({ cls: "brewin-atlas-home-bar-count", text: String(cat.count) });
    }
  }

  private renderGroupCard(
    parent: HTMLElement,
    title: string,
    icon: string,
    group: FieldGroupStat,
    noun: string,
    field: string
  ): void {
    const card = parent.createDiv({ cls: "brewin-atlas-home-card" });
    const head = card.createDiv({ cls: "brewin-atlas-home-card-head" });
    setIcon(head.createSpan({ cls: "brewin-atlas-home-card-icon" }), icon);
    head.createSpan({ cls: "brewin-atlas-home-card-title", text: title });

    card.createDiv({
      cls: "brewin-atlas-home-card-figure",
      text: `${group.total.toLocaleString()} ${noun}`,
    });

    if (group.top.length === 0) {
      card.createDiv({ cls: "brewin-atlas-home-card-empty", text: "Nothing tagged yet." });
      return;
    }

    const list = card.createDiv({ cls: "brewin-atlas-home-toplist" });
    for (const value of group.top) {
      const row = list.createDiv({ cls: "brewin-atlas-home-top-row" });
      row.addEventListener("click", () => this.events.onSelectAndView(field, value.key));
      row.createSpan({ cls: "brewin-atlas-home-top-label", text: value.label });
      row.createSpan({ cls: "brewin-atlas-home-top-count", text: String(value.count) });
    }
  }
}
