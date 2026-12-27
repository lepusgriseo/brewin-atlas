// The two windows for checking by hand: "Mark as checked" for one record, and a spot check of ten from one source.
// Both only write when the button is pressed, and a spot check never marks the records it looked at.

import { App, Modal, Notice } from "obsidian";
import { sourceOf } from "./trust";

import { Verdict } from "./checking";
import type BrewinAtlasPlugin from "./main";
import { SourceEntry } from "./sources";
import { TrustRecord } from "./trustReport";

const HIDDEN = new Set(["source", "verified", "reviewed", "trust", "tags", "up", "modified", "checked-against"]);

function shown(value: unknown): string {
  let text = "";
  if (Array.isArray(value)) text = value.map((v) => shown(v)).join(", ");
  else if (typeof value === "object" && value !== null) text = JSON.stringify(value);
  else if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") text = String(value);
  return text.length > 140 ? `${text.slice(0, 140)}…` : text;
}

/** One record's facts as plain rows, so it can be set beside its source. */
function factRows(parent: HTMLElement, fm: Record<string, unknown>): void {
  const box = parent.createDiv({ cls: "brewin-atlas-check-facts" });
  let n = 0;
  for (const [k, v] of Object.entries(fm)) {
    if (HIDDEN.has(k) || v === null || v === undefined || v === "") continue;
    if (++n > 14) break;
    const row = box.createDiv({ cls: "brewin-atlas-check-fact" });
    row.createSpan({ cls: "brewin-atlas-check-key", text: k });
    row.createSpan({ text: shown(v) });
  }
}

export class CheckModal extends Modal {
  constructor(app: App, private plugin: BrewinAtlasPlugin, private path: string, private title: string, private onDone: () => void) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("brewin-atlas-scenario-modal");
    const fm = this.plugin.frontmatterAt(this.path);
    const trust = this.plugin.api.trustOf(fm);
    const hasNote = this.app.vault.getAbstractFileByPath(this.path) !== null;
    const source = sourceOf(fm);
    this.contentEl.createDiv({ cls: "brewin-atlas-scenario-title", text: `Mark as checked: ${this.title}` });
    this.contentEl.createDiv({
      cls: "brewin-atlas-scenario-note",
      text: "Only do this after comparing it with its source. It writes today's date and verified into the note, and nothing else changes.",
    });
    this.contentEl.createDiv({ cls: "brewin-atlas-check-line", text: trust.line });
    if (source) this.contentEl.createDiv({ cls: "brewin-atlas-check-line", text: `Source: ${source}` });
    factRows(this.contentEl, fm);
    if (!hasNote) this.contentEl.createDiv({ cls: "brewin-atlas-scenario-note", text: "This place has no note yet: marking it checked makes one, exactly as it was, then marks that." });

    const label = source ? "Checked against (optional: a page or document)" : "Checked against (needed: it has no source)";
    this.contentEl.createDiv({ cls: "brewin-atlas-check-label", text: label });
    const input = this.contentEl.createEl("input", { cls: "brewin-atlas-check-input", attr: { type: "text", placeholder: "https://…", "aria-label": label } });
    const actions = this.contentEl.createDiv({ cls: "brewin-atlas-scenario-actions" });
    const go = actions.createEl("button", { cls: "mod-cta brewin-atlas-scenario-btn", text: "Mark as checked today" });
    const cancel = actions.createEl("button", { cls: "brewin-atlas-scenario-btn", text: "Cancel" });
    cancel.addEventListener("click", () => this.close());
    go.addEventListener("click", () => {
      go.disabled = true;
      void this.plugin.markChecked(this.path, input.value).then((problem) => {
        if (problem) {
          new Notice(`Brewin Atlas: ${problem}`);
          go.disabled = false;
          return;
        }
        new Notice(`Brewin Atlas: ${this.title} marked as checked`);
        this.close();
        this.onDone();
      });
    });
    window.setTimeout(() => input.focus(), 0);
  }
}

export class SpotCheckModal extends Modal {
  private verdicts: (Verdict | null)[];
  private at = 0;

  constructor(app: App, private plugin: BrewinAtlasPlugin, private entry: SourceEntry, private sample: TrustRecord[], private onDone: () => void) {
    super(app);
    this.verdicts = sample.map(() => null);
  }

  onOpen(): void {
    this.modalEl.addClass("brewin-atlas-scenario-modal");
    this.render();
  }

  private render(): void {
    const el = this.contentEl;
    el.empty();
    el.createDiv({ cls: "brewin-atlas-scenario-title", text: `Spot check: ${this.entry.name}` });
    if (!this.sample.length) {
      el.createDiv({ cls: "brewin-atlas-scenario-note", text: "No records rest on this source." });
      return;
    }
    const done = this.verdicts.filter((v) => v !== null).length;
    el.createDiv({
      cls: "brewin-atlas-scenario-note",
      text: `Compare each record with ${this.entry.publisher || "its source"}. This is a sample of ${this.sample.length} chosen at random; it does not mark them checked. ${done} of ${this.sample.length} answered.`,
    });
    if (this.entry.refresh) el.createDiv({ cls: "brewin-atlas-check-line", text: `How it is refreshed: ${this.entry.refresh}` });

    const rec = this.sample[this.at];
    el.createDiv({ cls: "brewin-atlas-check-which", text: `${this.at + 1} of ${this.sample.length}: ${rec.title}` });
    const trust = this.plugin.api.trustOf(rec.fm);
    el.createDiv({ cls: "brewin-atlas-check-line", text: trust.line });
    const source = sourceOf(rec.fm);
    if (source) el.createDiv({ cls: "brewin-atlas-check-line", text: `Source: ${source}` });
    factRows(el, rec.fm);

    const pick = el.createDiv({ cls: "brewin-atlas-scenario-actions" });
    const mark = (label: string, v: Verdict, cta = false): void => {
      const b = pick.createEl("button", { cls: `brewin-atlas-scenario-btn${cta ? " mod-cta" : ""}${this.verdicts[this.at] === v ? " is-chosen" : ""}`, text: label });
      b.addEventListener("click", () => {
        this.verdicts[this.at] = v;
        if (this.at < this.sample.length - 1) this.at++;
        this.render();
      });
    };
    mark("Matches the source", "match", true);
    mark("Does not match", "differs");
    mark("Can't tell", "unsure");

    const nav = el.createDiv({ cls: "brewin-atlas-scenario-actions" });
    const back = nav.createEl("button", { cls: "brewin-atlas-scenario-btn", text: "Back" });
    back.disabled = this.at === 0;
    back.addEventListener("click", () => {
      this.at--;
      this.render();
    });
    const next = nav.createEl("button", { cls: "brewin-atlas-scenario-btn", text: "Skip" });
    next.disabled = this.at >= this.sample.length - 1;
    next.addEventListener("click", () => {
      this.at++;
      this.render();
    });
    const finish = nav.createEl("button", { cls: "brewin-atlas-scenario-btn mod-cta", text: "Record the result" });
    finish.disabled = done === 0;
    finish.addEventListener("click", () => {
      finish.disabled = true;
      const answered = this.sample.flatMap((r, i) => (this.verdicts[i] ? [{ r, v: this.verdicts[i] }] : []));
      void this.plugin
        .recordSpotCheck(this.entry, answered.map((a) => a.v), answered.filter((a) => a.v === "differs").map((a) => a.r.title))
        .then((problem) => {
          if (problem) {
            new Notice(`Brewin Atlas: ${problem}`);
            finish.disabled = false;
            return;
          }
          this.close();
          this.onDone();
        });
    });
  }
}
