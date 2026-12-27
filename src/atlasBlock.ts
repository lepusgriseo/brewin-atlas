// Renders the `brewin-atlas` code block (see atlasQuery.ts) once the pins have been read.

import { MarkdownRenderChild, Platform, setIcon } from "obsidian";

import { hasPredicates } from "./atlasPredicates";
import { categoryLabel } from "./categories";
import { fieldValues, groupPins, parseQuery, selectPins, sortPins } from "./atlasQuery";
import type BrewinAtlasPlugin from "./main";
import { Pin } from "./types";
import { niceDate } from "./sources";
import { describe, shortTrust, stateOf, summarise, trustOf } from "./trust";
import { isoDate } from "./dates";
import { renderScenario } from "./scenarioModal";
import { isScenarioSource, parseSpec } from "./scenarioSpec";

export class AtlasBlock extends MarkdownRenderChild {
  constructor(
    el: HTMLElement,
    private plugin: BrewinAtlasPlugin,
    private source: string,
    private here: string
  ) {
    super(el);
  }

  onload(): void {
    this.containerEl.addClass("brewin-atlas-block");
    // A scenario reads the atlas itself, and only when asked on a phone: a note should open at once.
    if (isScenarioSource(this.source)) {
      void this.renderScenario();
      return;
    }
    this.containerEl.setText("Reading the atlas…");
    void this.plugin.store.prepare().then(() => this.render());
  }

  /** A `scenario:` block: the answer, worked out from today's notes. */
  private async renderScenario(): Promise<void> {
    const el = this.containerEl;
    const spec = parseSpec(this.source);
    if (typeof spec === "string") {
      el.createDiv({ cls: "brewin-atlas-block-error", text: `brewin-atlas: ${spec}` });
      return;
    }
    const work = async (): Promise<void> => {
      el.empty();
      el.setText("Working it out…");
      const got = await this.plugin.scenarios.run(spec);
      el.empty();
      if (typeof got === "string") el.createDiv({ cls: "brewin-atlas-block-error", text: `brewin-atlas: ${got}` });
      else renderScenario(el, got, this.plugin, undefined, undefined, false);
    };
    if (Platform.isMobile) {
      const go = el.createEl("button", { cls: "brewin-atlas-scenario-btn", text: "Work it out again" });
      el.createDiv({ cls: "brewin-atlas-scenario-note", text: "The answer as it stood is saved below this block." });
      go.addEventListener("click", () => void work());
      return;
    }
    await work();
  }

  private async render(): Promise<void> {
    const el = this.containerEl;
    el.empty();
    const { query: q, errors } = parseQuery(this.source);
    if (errors.length) {
      el.createDiv({ cls: "brewin-atlas-block-error", text: `brewin-atlas: ${errors.join("; ")}` });
      return;
    }
    const s = this.plugin.settings;
    const atlas = s.atlasFolder.replace(/\/+$/, "") + "/";
    const folderOf = (p: Pin) => (p.path.startsWith(atlas) ? p.path.slice(atlas.length, p.path.lastIndexOf("/")) : "");
    const all = this.plugin.store.snapshot().pins;
    let pins = selectPins(all, q, this.here, folderOf);
    let km = new Map<string, number>();
    let undated = 0;
    if (hasPredicates(q)) {
      el.setText("Working it out…");
      const got = await this.plugin.answer(pins, all, q, this.here);
      el.empty();
      if (got.errors.length) {
        el.createDiv({ cls: "brewin-atlas-block-error", text: `brewin-atlas: ${got.errors.join("; ")}` });
        return;
      }
      ({ pins, km, undated } = got);
    }

    const head = el.createDiv({ cls: "brewin-atlas-block-head" });
    const doubtful = pins.filter((p) => stateOf(p.frontmatter) === "unverified").length;
    head.createSpan({
      text:
        `${pins.length.toLocaleString()} ${pins.length === 1 ? "site" : "sites"} on the map` +
        (doubtful ? `, ${doubtful.toLocaleString()} unverified` : "") +
        (undated ? `; ${undated.toLocaleString()} left out for having no date` : ""),
    });
    if (pins.length) {
      const show = head.createEl("a", { cls: "brewin-atlas-block-show", text: "Show on map" });
      show.addEventListener("click", (e) => {
        e.preventDefault();
        void this.plugin.showOnlyOnMap(this.title(), pins);
      });
    }
    if (!pins.length) return;

    const table = el.createEl("table", { cls: "brewin-atlas-block-table" });
    const header = table.createEl("thead").createEl("tr");
    const body = table.createEl("tbody");

    if (q.group) {
      const byKind = q.group.toLowerCase() === "kind";
      header.createEl("th", { text: byKind ? "Kind" : q.group });
      header.createEl("th", { text: "Sites" });
      if (q.sum) header.createEl("th", { text: q.sum });
      header.createEl("th", { text: "Trust" });
      const rows = groupPins(pins, q);
      for (const row of rows.slice(0, q.limit)) {
        const tr = body.createEl("tr");
        const cell = tr.createEl("td");
        if (row.kind) {
          const rule = s.categories.find((c) => c.id === row.kind);
          if (rule) setIcon(cell.createSpan({ cls: "brewin-atlas-block-icon" }), rule.icon);
        }
        const a = cell.createEl("a", { text: row.kind ? categoryLabel(row.kind, s.categories) : row.label });
        a.addEventListener("click", (e) => {
          e.preventDefault();
          void this.plugin.showOnlyOnMap(`${this.title()}: ${a.getText()}`, row.pins);
        });
        tr.createEl("td", { cls: "brewin-atlas-block-num", text: row.count.toLocaleString() });
        const states = row.pins.map((p) => stateOf(p.frontmatter));
        const mixed = states.includes("unverified");
        // A total made partly from unverified figures carries a mark, and the Trust column says how many.
        if (q.sum) tr.createEl("td", { cls: "brewin-atlas-block-num", text: Math.round(row.sum).toLocaleString() + (mixed ? " *" : "") });
        tr.createEl("td", { cls: mixed ? "brewin-atlas-trust is-unverified" : "brewin-atlas-trust", text: summarise(states) });
      }
      if (rows.length > q.limit) el.createDiv({ cls: "brewin-atlas-block-more", text: `and ${(rows.length - q.limit).toLocaleString()} more` });
      return;
    }

    header.createEl("th", { text: "Site" });
    for (const c of q.columns) header.createEl("th", { text: c });
    if (km.size) header.createEl("th", { text: "km" });
    header.createEl("th", { text: "Trust" });
    header.createEl("th", { text: "As of" });
    const today = isoDate(new Date()) ?? "1970-01-01";
    // By distance when the question was about distance and no order was asked for.
    const sorted = km.size && !q.sortGiven ? [...pins].sort((a, b) => (km.get(a.path) ?? 0) - (km.get(b.path) ?? 0)) : sortPins(pins, q);
    for (const pin of sorted.slice(0, q.limit)) {
      const tr = body.createEl("tr");
      const cell = tr.createEl("td");
      const rule = s.categories.find((c) => c.id === pin.category);
      if (rule) setIcon(cell.createSpan({ cls: "brewin-atlas-block-icon", attr: { "aria-label": rule.label } }), rule.icon);
      const a = cell.createEl("a", { text: pin.title });
      a.addEventListener("click", (e) => {
        e.preventDefault();
        void this.plugin.revealPlace(pin.path);
      });
      for (const c of q.columns) {
        const td = tr.createEl("td");
        const links = pin.fields.get(c);
        if (links?.length) {
          links.forEach((v, i) => {
            if (i > 0) td.appendText(", ");
            if (v.path) {
              const l = td.createEl("a", { cls: "internal-link", text: v.label, attr: { "data-href": v.path, href: v.path } });
              l.addEventListener("click", (e) => {
                e.preventDefault();
                void this.plugin.openOrMake(v.path!, e.ctrlKey || e.metaKey);
              });
            } else td.appendText(v.label);
          });
        } else td.setText(fieldValues(pin, c).map((v) => (/^-?\d+(\.\d+)?$/.test(v) ? Number(v).toLocaleString() : v)).join(", "));
      }
      if (km.size) tr.createEl("td", { cls: "brewin-atlas-block-num", text: (km.get(pin.path) ?? 0).toFixed(1) });
      const trust = trustOf(pin.frontmatter, this.plugin.trustRules, today, this.plugin.sources);
      tr.createEl("td", { cls: `brewin-atlas-trust is-${trust.state}`, text: shortTrust(trust) });
      tr.createEl("td", { cls: "brewin-atlas-asof", text: trust.asOf ? niceDate(trust.asOf) : "undated", attr: { title: describe(trust) } });
    }
    if (sorted.length > q.limit) el.createDiv({ cls: "brewin-atlas-block-more", text: `and ${(sorted.length - q.limit).toLocaleString()} more — Show on map for all` });
  }

  private title(): string {
    return this.here.split("/").pop()!.replace(/\.md$/, "");
  }
}
