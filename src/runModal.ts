// The dialog behind the Fetch articles button.
//
// It shows the script's output as it runs rather than blocking on a spinner: a digest
// takes a minute or two, and "Discovered 152 candidate article(s)" is exactly the sort
// of thing that tells you it is working.

import { App, Modal, Notice, Setting } from "obsidian";

import { isoDate } from "./dates";
import { notesIn } from "./notesIn";
import { Preset, chosen, fromDate, parsePreset } from "./presets";
import { BrewinAtlasSettings } from "./settings";
import {
  LogLevel,
  PreflightResult,
  RunHandle,
  preflight,
  runDigest,
  unavailableReason,
  vaultPath,
  desktopNode,
} from "./runner";

export interface RunModalCallbacks {
  /** Called after a run finishes so the dashboard can pick up the new notes. */
  onFinished: (exitCode: number | null) => void;
  save: () => Promise<void>;
}

function daysAgo(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const moment = new Date(Date.UTC(y, m - 1, d - days));
  return isoDate(moment) ?? iso;
}

export class RunDigestModal extends Modal {
  private start: string;
  private end: string;
  private topics: string;
  private terms = "";
  private within = "";
  private pick: { topic: Preset | null; country: Preset | null } = { topic: null, country: null };
  private formEl: HTMLElement | null = null;
  private cancelled = false;
  private running: RunHandle | null = null;
  private logEl: HTMLElement | null = null;
  private runButton: HTMLButtonElement | null = null;
  private statusEl: HTMLElement | null = null;

  constructor(
    app: App,
    private settings: BrewinAtlasSettings,
    private suggestedTopics: string[],
    private callbacks: RunModalCallbacks
  ) {
    super(app);
    this.end = isoDate(new Date()) ?? "1970-01-01";
    this.start = daysAgo(this.end, settings.script.defaultDays);
    // Prefilled from whatever the dashboard says has gone quiet, because that is the
    // question the button exists to answer.
    this.topics = suggestedTopics.join("\n");
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("brewin-atlas-intel-run");
    contentEl.createEl("h3", { text: "Fetch articles" });

    const blocked = unavailableReason();
    if (blocked) {
      contentEl.createDiv({ cls: "brewin-atlas-intel-empty", text: blocked });
      return;
    }

    contentEl.createDiv({
      cls: "brewin-atlas-intel-modal-hint",
      text: `Runs article_digest.py over public feeds, GDELT and Wikipedia as it is configured, and writes notes into ${this.settings.feedFolder}. Summaries come from the feed unless the script is configured with an AI provider.`,
    });

    this.renderPresets(contentEl);
    this.formEl = contentEl.createDiv();
    this.renderForm();

    const actions = contentEl.createDiv({ cls: "brewin-atlas-intel-run-actions" });
    this.runButton = actions.createEl("button", { cls: "mod-cta", text: "Run" });
    this.runButton.addEventListener("click", () => this.toggle());
    this.statusEl = actions.createSpan({ cls: "brewin-atlas-intel-run-status" });

    this.logEl = contentEl.createEl("pre", { cls: "brewin-atlas-intel-log" });
    this.append("Ready.", "meta");
  }

  /** A row of topics and a row of countries; one of each can be on. */
  private renderPresets(root: HTMLElement): void {
    const all: Preset[] = [];
    const problems: string[] = [];
    for (const file of notesIn(this.app, this.settings.presetsFolder)) {
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
      if (!fm) continue;
      const read = parsePreset(file.basename, fm);
      if (typeof read === "string") problems.push(`${file.basename}: ${read}`);
      else all.push(read);
    }
    all.sort((a, b) => a.title.localeCompare(b.title));
    for (const [kind, label] of [["topic", "Topic"], ["country", "Country"]] as const) {
      const presets = all.filter((p) => p.kind === kind);
      if (!presets.length) continue;
      const row = root.createDiv({ cls: "brewin-atlas-intel-presets" });
      row.createSpan({ cls: "brewin-atlas-intel-presets-label", text: label });
      const buttons = presets.map((preset) => {
        const b = row.createEl("button", { text: preset.title, attr: { type: "button", "aria-pressed": "false" } });
        b.addEventListener("click", () => {
          if (this.running) return;
          this.pick[kind] = this.pick[kind] === preset ? null : preset;
          buttons.forEach((other, i) => other.setAttr("aria-pressed", String(this.pick[kind] === presets[i])));
          this.fill();
        });
        return b;
      });
    }
    for (const problem of problems) root.createDiv({ cls: "brewin-atlas-intel-modal-hint", text: problem });
  }

  /** Put the choice into the boxes, or what they opened with when nothing is chosen. */
  private fill(): void {
    const preset = chosen(this.pick.topic, this.pick.country);
    this.topics = (preset ? preset.queries : this.suggestedTopics).join("\n");
    this.terms = preset?.terms.join("\n") ?? "";
    this.within = preset?.within.join("\n") ?? "";
    this.start = preset
      ? fromDate(this.settings.presetRuns[preset.title], this.end)
      : daysAgo(this.end, this.settings.script.defaultDays);
    this.renderForm();
  }

  private renderForm(): void {
    const root = this.formEl;
    if (!root) return;
    root.empty();
    const preset = chosen(this.pick.topic, this.pick.country);

    new Setting(root).setName("From").addText((t) => t.setValue(this.start).onChange((v) => (this.start = v.trim())));
    new Setting(root).setName("To").addText((t) => t.setValue(this.end).onChange((v) => (this.end = v.trim())));

    const box = (name: string, desc: string, value: string, rows: number, set: (v: string) => void) =>
      new Setting(root)
        .setName(name)
        .setDesc(desc)
        .setClass("brewin-atlas-intel-run-box")
        .addTextArea((t) => {
          t.inputEl.rows = rows;
          t.inputEl.addClass("brewin-atlas-full-width");
          t.setValue(value).onChange(set);
        });
    box(
      "Topics",
      preset
        ? "One search per line, matched against headlines. A phrase goes in quotes."
        : this.suggestedTopics.length
          ? "One per line. Prefilled from your quiet watches."
          : "One per line. Leave blank to use the topics in the script's config.yaml.",
      this.topics,
      5,
      (v) => (this.topics = v)
    );
    if (!preset) return;
    box("Words", "A feed item must have one of these.", this.terms, 3, (v) => (this.terms = v));
    if (preset.within.length) {
      box("Also", "Everything found must have one of these too.", this.within, 2, (v) => (this.within = v));
    }
    root.createDiv({
      cls: "brewin-atlas-intel-modal-hint",
      text: preset.feeds.length ? `Feeds: ${preset.feeds.map((f) => f.name).join(", ")}.` : "No fixed feeds.",
    });
  }

  private lines(text: string): string[] {
    return text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  }

  private validDate(value: string): boolean {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && isoDate(value) === value;
  }

  private toggle(): void {
    if (this.running) {
      this.cancelled = true;
      this.running.cancel();
      return;
    }

    if (!this.validDate(this.start) || !this.validDate(this.end)) {
      new Notice("Brewin Atlas: dates must be YYYY-MM-DD");
      return;
    }
    if (this.start > this.end) {
      new Notice("Brewin Atlas: the start date is after the end date");
      return;
    }

    const check: PreflightResult = preflight(
      this.app.vault,
      this.settings.script.folder,
      this.settings.script.entry,
      this.settings.script.python
    );
    if (!check.ok) {
      this.append(check.problem ?? "The script could not be found.", "err");
      return;
    }

    // Derived from the vault root rather than by trimming the script path, which
    // would break the moment the folder setting had a trailing slash.
    const base = vaultPath(this.app.vault);
    if (!base) {
      this.append("This vault is not stored on a normal filesystem.", "err");
      return;
    }
    const node = desktopNode();
    if (!node) {
      this.append("Running a script needs the desktop app.", "err");
      return;
    }
    const outputDir = node.path.join(base, this.settings.feedFolder);

    this.setRunning(true);
    this.cancelled = false;
    const preset = chosen(this.pick.topic, this.pick.country);
    const end = this.end;
    this.running = runDigest(
      check,
      {
        start: this.start,
        end: this.end,
        topics: this.lines(this.topics),
        preset: preset?.title ?? "",
        feeds: preset?.feeds ?? [],
        terms: preset ? this.lines(this.terms) : [],
        within: preset ? this.lines(this.within) : [],
        maxArticles: this.settings.script.maxArticles,
        outputDir,
        extraArgs: this.settings.script.extraArgs,
      },
      {
        onLine: (line, level) => this.append(line, level),
        onExit: (code) => {
          this.setRunning(false);
          this.running = null;
          if (code === 0) {
            this.append("Finished.", "meta");
            new Notice("Brewin Atlas: digest finished");
            const last = preset ? (this.settings.presetRuns[preset.title] ?? "") : "";
            if (preset && !this.cancelled && end > last) {
              this.settings.presetRuns[preset.title] = end;
              void this.callbacks.save();
            }
          } else if (code === null) {
            this.append("The script did not start.", "err");
          } else {
            this.append(`Exited with code ${code}.`, "err");
          }
          // Refresh regardless of the code: a partial run still wrote notes.
          this.callbacks.onFinished(code);
        },
      }
    );
  }

  private setRunning(active: boolean): void {
    if (this.runButton) {
      this.runButton.setText(active ? "Stop" : "Run");
      this.runButton.toggleClass("mod-warning", active);
      this.runButton.toggleClass("mod-cta", !active);
    }
    if (this.statusEl) {
      this.statusEl.setText(active ? "running" : "");
    }
  }

  private append(line: string, level: LogLevel): void {
    if (!this.logEl) return;
    const row = this.logEl.createDiv({ cls: `brewin-atlas-intel-log-line is-${level}` });
    row.setText(line);
    // Follow the tail, which is where anything interesting is.
    this.logEl.scrollTop = this.logEl.scrollHeight;
  }

  onClose(): void {
    // A process outliving its window would keep writing with nothing watching it.
    this.running?.cancel();
    this.running = null;
    this.contentEl.empty();
  }
}
