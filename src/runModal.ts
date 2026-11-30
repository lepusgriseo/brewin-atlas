// The dialog behind the Fetch articles button.
//
// It shows the script's output as it runs rather than blocking on a spinner: a digest
// takes a minute or two, and "Discovered 152 candidate article(s)" is exactly the sort
// of thing that tells you it is working.

import { App, Modal, Notice, Setting } from "obsidian";

import { isoDate } from "./dates";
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
      text: `Runs article_digest.py over public RSS feeds and writes notes into ${this.settings.feedFolder}. Summaries come from the feed unless the script is configured with an AI provider.`,
    });

    new Setting(contentEl).setName("From").addText((t) =>
      t.setValue(this.start).onChange((v) => (this.start = v.trim()))
    );
    new Setting(contentEl).setName("To").addText((t) =>
      t.setValue(this.end).onChange((v) => (this.end = v.trim()))
    );

    new Setting(contentEl)
      .setName("Topics")
      .setDesc(
        this.suggestedTopics.length
          ? "One per line. Prefilled from your quiet watches."
          : "One per line. Leave blank to use the topics in the script's config.yaml."
      )
      .addTextArea((t) => {
        t.inputEl.rows = 5;
        t.inputEl.addClass("brewin-atlas-full-width");
        t.setValue(this.topics).onChange((v) => (this.topics = v));
      });

    const actions = contentEl.createDiv({ cls: "brewin-atlas-intel-run-actions" });
    this.runButton = actions.createEl("button", { cls: "mod-cta", text: "Run" });
    this.runButton.addEventListener("click", () => this.toggle());
    this.statusEl = actions.createSpan({ cls: "brewin-atlas-intel-run-status" });

    this.logEl = contentEl.createEl("pre", { cls: "brewin-atlas-intel-log" });
    this.append("Ready.", "meta");
  }

  private topicList(): string[] {
    return this.topics
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  }

  private validDate(value: string): boolean {
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && isoDate(value) === value;
  }

  private toggle(): void {
    if (this.running) {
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
    this.running = runDigest(
      check,
      {
        start: this.start,
        end: this.end,
        topics: this.topicList(),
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
