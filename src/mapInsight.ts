// What the part of the map on screen holds, kept up as it moves; and what to put on the map while it is empty.

import { setIcon } from "obsidian";
import { bars, familyClass, stack } from "./charts";
import { CategoryRule, categoryLabel } from "./categories";
import { FAMILIES, familyIndex } from "./dashboard";
import { LAYER_FAMILIES } from "./layers";
import { plain } from "./question";
import { Pin } from "./types";

const n = (x: number): string => x.toLocaleString("en-GB");

export class MapInsight {
  open = true;

  constructor(private el: HTMLElement, private categories: () => CategoryRule[]) {}

  /** `inside` says whether a pin is on screen. */
  render(pins: Pin[], inside: (p: Pin) => boolean, onToggle: () => void): void {
    this.el.empty();
    const kinds = new Map<string, number>(), countries = new Map<string, number>(), by = FAMILIES.map(() => 0);
    let total = 0;
    for (const p of pins) {
      if (!inside(p)) continue;
      total++;
      kinds.set(p.category, (kinds.get(p.category) ?? 0) + 1);
      by[familyIndex(p.category)]++;
      const c = p.fields.get("Country")?.[0]?.label;
      if (c) countries.set(c, (countries.get(c) ?? 0) + 1);
    }
    this.el.toggleClass("is-hidden", pins.length === 0);
    if (pins.length === 0) return;
    const head = this.el.createEl("button", { cls: "brewin-atlas-insight-head", attr: { "aria-expanded": String(this.open) } });
    head.createSpan({ cls: "brewin-atlas-insight-count", text: n(total) });
    head.createSpan({ text: total === 1 ? "place in view" : "places in view" });
    setIcon(head.createSpan({ cls: "brewin-atlas-insight-fold" }), this.open ? "chevron-down" : "chevron-up");
    head.addEventListener("click", onToggle);
    if (total === 0 || !this.open) return;
    stack(this.el, by.map((value, family) => ({ name: LAYER_FAMILIES[family].label, value, family })));
    const top = <K>(m: Map<K, number>, k: number): [K, number][] => [...m].sort((a, b) => b[1] - a[1]).slice(0, k);
    bars(this.el, top(kinds, 5).map(([k, value]) => ({ label: categoryLabel(k, this.categories()), family: familyIndex(k), segments: [{ name: "", value, family: familyIndex(k) }] })));
    if (countries.size > 1) {
      this.el.createDiv({ cls: "brewin-atlas-insight-label", text: `Across ${n(countries.size)} countries` });
      bars(this.el, top(countries, 4).map(([c, value]) => ({ label: plain(c), segments: [{ name: "", value }] })));
    }
  }
}

/** The empty map's invitation: six families, each a tap from being drawn. */
export function renderStarter(el: HTMLElement, onFamily: (kinds: string[]) => void, onAll: () => void): void {
  el.empty();
  el.createDiv({ cls: "brewin-atlas-starter-title", text: "What shall we put on the map?" });
  const row = el.createDiv({ cls: "brewin-atlas-starter-row" });
  LAYER_FAMILIES.forEach((f, i) => {
    const b = row.createEl("button", { cls: `brewin-atlas-family${familyClass(i)}` });
    setIcon(b.createSpan({ cls: "brewin-atlas-family-icon" }), f.icon);
    b.createSpan({ cls: "brewin-atlas-family-name", text: f.label });
    b.addEventListener("click", () => onFamily(f.kinds));
  });
  const all = el.createEl("button", { cls: "brewin-atlas-starter-all", text: "Everything at once" });
  all.addEventListener("click", onAll);
}
