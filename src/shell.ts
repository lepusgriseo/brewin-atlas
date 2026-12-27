// The bar along the top of every Atlas view: where you are and where else you can go, so that five tabs feel like one
// app. Each destination keeps its own colour wherever it is named.

import { setIcon } from "obsidian";
import type BrewinAtlasPlugin from "./main";

export type Place = "home" | "explore" | "map" | "relations" | "analytics";

const PLACES: { id: Place; label: string; icon: string; asks: string }[] = [
  { id: "home", label: "Home", icon: "layout-dashboard", asks: "The whole atlas at a glance" },
  { id: "explore", label: "Explore", icon: "compass", asks: "Ask a question" },
  { id: "map", label: "Map", icon: "map", asks: "See where things are" },
  { id: "relations", label: "Relations", icon: "git-fork", asks: "See what connects to what" },
  { id: "analytics", label: "Analytics", icon: "bar-chart-2", asks: "Find gaps, weak points and news" },
];

export interface Nav {
  el: HTMLElement;
  /** Room at the far end for the view's own buttons. */
  tools: HTMLElement;
  show(at: Place): void;
}

export function renderNav(root: HTMLElement, at: Place, plugin: BrewinAtlasPlugin): Nav {
  root.addClass("brewin-atlas-vivid");
  const el = root.createDiv({ cls: "brewin-atlas-nav" });
  const list = el.createDiv({ cls: "brewin-atlas-nav-list", attr: { role: "navigation", "aria-label": "Atlas views" } });
  const buttons = new Map<Place, HTMLElement>();
  for (const p of PLACES) {
    const b = list.createEl("button", { cls: `brewin-atlas-nav-item is-${p.id}`, attr: { "aria-label": `${p.label}: ${p.asks}` } });
    setIcon(b.createSpan({ cls: "brewin-atlas-nav-icon" }), p.icon);
    b.createSpan({ cls: "brewin-atlas-nav-label", text: p.label });
    b.addEventListener("click", () => void plugin.goTo(p.id));
    buttons.set(p.id, b);
  }
  const show = (now: Place): void => {
    for (const [id, b] of buttons) {
      b.toggleClass("is-here", id === now);
      if (id === now) b.setAttr("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
  };
  show(at);
  return { el, tools: el.createDiv({ cls: "brewin-atlas-nav-tools" }), show };
}
