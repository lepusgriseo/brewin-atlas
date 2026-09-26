import { App, Modal, Notice, Setting } from "obsidian";
import { disambiguateTitles, reasonText } from "./format";
import type { ConnectionsController } from "./controller";
import { Suggestion } from "./types";

/** The full ranked list, with multi-select insert. */
export class SuggestionModal extends Modal {
  private readonly chosen = new Set<string>();

  constructor(
    app: App,
    private readonly plugin: ConnectionsController,
    private readonly sourcePath: string,
    private readonly suggestions: Suggestion[],
    private readonly onDone: () => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText("Suggested links");
    const { contentEl } = this;
    contentEl.addClass("brewin-links");

    if (this.suggestions.length === 0) {
      contentEl.createDiv({
        cls: "brewin-links-empty",
        text: "Nothing worth suggesting — this note is already well connected.",
      });
      return;
    }

    contentEl.createDiv({
      cls: "brewin-links-caption",
      text: `Notes related to this one that it doesn't link yet. Inserted under "## ${this.plugin.settings.insertHeading}".`,
    });

    const labels = disambiguateTitles(this.suggestions);
    for (const s of this.suggestions) {
      const row = contentEl.createDiv({ cls: "brewin-links-suggestion" });
      const box = row.createEl("input", { type: "checkbox" });
      box.addEventListener("change", () => {
        if (box.checked) this.chosen.add(s.path);
        else this.chosen.delete(s.path);
        this.updateButton();
      });
      const text = row.createDiv({ cls: "brewin-links-suggestion-text" });
      text.createDiv({ cls: "brewin-links-suggestion-title", text: labels.get(s.path) ?? s.title });
      text.createDiv({ cls: "brewin-links-caption", text: reasonText(s.reasons) });
    }

    new Setting(contentEl).addButton((btn) => {
      this.button = btn.setCta().onClick(() => void this.insertChosen());
      this.updateButton();
    });
  }

  private button: { setButtonText: (t: string) => unknown; setDisabled: (d: boolean) => unknown } | null = null;

  private updateButton(): void {
    this.button?.setButtonText(this.chosen.size ? `Insert selected (${this.chosen.size})` : "Insert selected");
    this.button?.setDisabled(this.chosen.size === 0);
  }

  private async insertChosen(): Promise<void> {
    let written = 0;
    let skipped = 0;
    for (const path of this.chosen) {
      const result = await this.plugin.linkWriter.insert(this.sourcePath, path);
      if (result === "written") written++;
      else skipped++;
    }
    this.close();
    new Notice(
      skipped > 0
        ? `Inserted ${written} link${written === 1 ? "" : "s"}; ${skipped} already there.`
        : `Inserted ${written} link${written === 1 ? "" : "s"}.`
    );
    this.onDone();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
