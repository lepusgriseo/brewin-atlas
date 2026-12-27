// How a "What if…" answer is shown: four parts, one under another, the same in a window and in a note's block.

import { App, FuzzySuggestModal, Modal, setIcon } from "obsidian";

import type BrewinAtlasPlugin from "./main";
import type { Line, Scenario } from "./scenario";
import { ScenarioSpec } from "./scenarioSpec";

const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");

/** The answer, drawn into `el`. Buttons: show on the map, and (when a spec is given) save as a note. */
export function renderScenario(el: HTMLElement, s: Scenario, plugin: BrewinAtlasPlugin, spec?: ScenarioSpec, onSaved?: () => void, title = true): void {
  const root = el.createDiv({ cls: "brewin-atlas-scenario" });
  if (title) root.createDiv({ cls: "brewin-atlas-scenario-title", text: s.title });
  root.createDiv({ cls: "brewin-atlas-scenario-note", text: "Worked out from what the vault records. It is modelled, not verified, and not a forecast." });

  if (s.ageLine) root.createDiv({ cls: "brewin-atlas-scenario-agebox", text: s.ageLine });
  if (s.ageSources) root.createDiv({ cls: "brewin-atlas-scenario-agebox", text: s.ageSources });

  const lines = (name: string, items: Line[], empty: string): void => {
    root.createEl("h4", { cls: "brewin-atlas-scenario-head", text: name });
    if (!items.length) {
      root.createDiv({ cls: "brewin-atlas-scenario-empty", text: empty });
      return;
    }
    const ul = root.createEl("ul", { cls: "brewin-atlas-scenario-list" });
    for (const l of items) {
      const li = ul.createEl("li");
      li.createSpan({ text: l.text });
      if (l.age) li.createSpan({ cls: "brewin-atlas-scenario-age", text: ` ${l.age}` });
      if (l.trust) li.createSpan({ cls: `brewin-atlas-scenario-chip is-${l.trust}`, text: l.trust });
      if (l.refs.length) {
        const refs = li.createDiv({ cls: "brewin-atlas-scenario-refs" });
        for (const path of l.refs.slice(0, 3)) {
          const a = refs.createEl("a", { text: baseName(path), attr: { role: "button", tabindex: "0" } });
          const go = (): void => void plugin.openOrShow(path);
          a.addEventListener("click", go);
          a.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go()));
        }
        if (l.refs.length > 3) refs.createSpan({ cls: "brewin-atlas-scenario-more", text: `+${l.refs.length - 3}` });
      }
    }
  };

  lines("Facts", s.facts, "Nothing recorded.");
  lines("Consequences", s.consequences, "Nothing follows from what the vault records.");

  root.createEl("h4", { cls: "brewin-atlas-scenario-head", text: "Expectations" });
  if (!s.expectations.length) root.createDiv({ cls: "brewin-atlas-scenario-empty", text: "No playbook covers this." });
  for (const e of s.expectations) {
    const card = root.createDiv({ cls: `brewin-atlas-scenario-play${e.fires === false ? " is-off" : ""}` });
    const head = card.createDiv({ cls: "brewin-atlas-scenario-play-head" });
    head.createSpan({ cls: "brewin-atlas-scenario-play-name", text: e.playbook });
    head.createSpan({
      cls: `brewin-atlas-scenario-chip is-${e.fires === true ? "applies" : e.fires === null ? "unsure" : "off"}`,
      text: e.fires === true ? "applies" : e.fires === null ? "can't be judged" : "does not apply",
    });
    if (e.fires === false) continue;
    for (const o of e.outcomes) {
      const row = card.createDiv({ cls: "brewin-atlas-scenario-outcome" });
      row.createSpan({ cls: "brewin-atlas-scenario-outcome-name", text: o.outcome.replace(/-/g, " ") });
      row.createDiv({ text: `In your events: ${o.vault}` });
      if (o.ownDeals) row.createDiv({ text: `This buyer's own deals: ${o.ownDeals}` });
      if (o.track) row.createDiv({ text: `Your own calls on this: ${o.track}` });
      for (const r of o.research) row.createDiv({ cls: "brewin-atlas-scenario-research", text: r.replace(/^from research/, "From research") });
    }
  }

  if (s.news?.length) {
    root.createEl("h4", { cls: "brewin-atlas-scenario-head", text: "Recent news" });
    const list = root.createEl("ul");
    for (const n of s.news) list.createEl("li", { text: n });
  }
  root.createEl("h4", { cls: "brewin-atlas-scenario-head", text: "Unknowns" });
  if (!s.unknowns.length) root.createDiv({ cls: "brewin-atlas-scenario-empty", text: "Nothing flagged." });
  else {
    const ul = root.createEl("ul", { cls: "brewin-atlas-scenario-list" });
    for (const u of s.unknowns) ul.createEl("li", { text: u });
  }

  const bar = root.createDiv({ cls: "brewin-atlas-scenario-actions" });
  const show = bar.createEl("button", { cls: "mod-cta brewin-atlas-scenario-btn", text: "Show on map" });
  setIcon(show.createSpan({ cls: "brewin-atlas-scenario-btn-icon" }), "map");
  show.addEventListener("click", () => void plugin.showScenarioOnMap(s));
  if (spec) {
    const save = bar.createEl("button", { cls: "brewin-atlas-scenario-btn", text: "Save as note" });
    save.addEventListener("click", () => void plugin.saveScenario(spec, s).then((ok) => ok && onSaved?.()));
  }
}

export class ScenarioModal extends Modal {
  constructor(app: App, private plugin: BrewinAtlasPlugin, private scenario: Scenario, private spec: ScenarioSpec) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("brewin-atlas-scenario-modal");
    renderScenario(this.contentEl, this.scenario, this.plugin, this.spec, () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Choose one of a list by typing part of its name. */
export class PickModal<T> extends FuzzySuggestModal<{ label: string; hint?: string; value: T }> {
  constructor(app: App, placeholder: string, private choices: { label: string; hint?: string; value: T }[], private onPick: (value: T) => void) {
    super(app);
    this.setPlaceholder(placeholder);
  }

  getItems(): { label: string; hint?: string; value: T }[] {
    return this.choices;
  }

  getItemText(item: { label: string }): string {
    return item.label;
  }

  renderSuggestion(match: { item: { label: string; hint?: string } }, el: HTMLElement): void {
    el.createDiv({ text: match.item.label });
    if (match.item.hint) el.createDiv({ cls: "brewin-atlas-suggestion-meta", text: match.item.hint });
  }

  onChooseItem(item: { value: T }): void {
    this.onPick(item.value);
  }
}
