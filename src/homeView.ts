// The homepage. Rendering only — every number it shows comes from homeStats.ts, and every
// click just asks the map view to select a facet and switch modes; it holds no state of its own.

import { setIcon } from "obsidian";
import { CATEGORY_FIELD } from "./facets";
import { CategoryStat, FieldGroupStat, HomeStats } from "./homeStats";

export interface HomeViewEvents {
  /** Select one facet value and switch to the map — a category card or a top-value row. */
  onSelectAndView: (field: string, key: string) => void;
  /** "View map" with no filter applied. */
  onViewMap: () => void;
  /** The missing-coordinates notice — opens the same health report the status bar links to. */
  onViewHealth: () => void;
}

export class HomeView {
  constructor(
    private el: HTMLElement,
    private events: HomeViewEvents
  ) {}

  render(stats: HomeStats, rejectedCount: number): void {
    this.el.empty();

    const hero = this.el.createDiv({ cls: "brewin-atlas-home-hero" });
    hero.createDiv({ cls: "brewin-atlas-home-kicker", text: "BREWIN ATLAS" });
    hero.createEl("h1", {
      cls: "brewin-atlas-home-total",
      text: `${stats.total.toLocaleString()} ${stats.total === 1 ? "place" : "places"}`,
    });
    hero.createDiv({
      cls: "brewin-atlas-home-sub",
      text: "mapped from the vault's own frontmatter — nothing here is maintained by hand.",
    });

    const grid = this.el.createDiv({ cls: "brewin-atlas-home-grid" });
    this.renderCompositionCard(grid, stats.categories);
    this.renderGroupCard(grid, "Reach", "globe", stats.countries, "countries", "Country");
    this.renderGroupCard(grid, "Tracked", "scale", stats.commodities, "commodities", "Products");

    if (rejectedCount > 0) {
      const notice = this.el.createDiv({ cls: "brewin-atlas-home-notice" });
      setIcon(notice.createSpan({ cls: "brewin-atlas-home-notice-icon" }), "alert-triangle");
      notice.createSpan({
        text: `${rejectedCount} ${rejectedCount === 1 ? "place" : "places"} missing coordinates — `,
      });
      const link = notice.createEl("a", { text: "view health report" });
      link.addEventListener("click", (e) => {
        e.preventDefault();
        this.events.onViewHealth();
      });
    }

    const cta = this.el.createDiv({ cls: "brewin-atlas-home-cta" });
    const btn = cta.createEl("button", { cls: "brewin-atlas-home-view-map mod-cta", text: "View map" });
    setIcon(btn.createSpan({ cls: "brewin-atlas-home-cta-icon" }), "arrow-right");
    btn.addEventListener("click", () => this.events.onViewMap());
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
