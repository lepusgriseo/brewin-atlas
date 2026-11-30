import { App, Modal, Setting, TFile } from "obsidian";
import { NotePickerModal } from "./notePickerModal";
import type { ConnectionsController } from "./controller";

/** Choose two notes and ask how they connect. "From" defaults to whatever is open. */
export class PathModal extends Modal {
  private from: TFile | null = null;
  private to: TFile | null = null;

  constructor(
    app: App,
    private readonly plugin: ConnectionsController,
    fromPath?: string
  ) {
    super(app);
    const file = fromPath ? this.app.vault.getAbstractFileByPath(fromPath) : null;
    if (file instanceof TFile) this.from = file;
  }

  onOpen(): void {
    this.titleEl.setText("Find a path between two notes");
    this.render();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();

    this.endpointRow(contentEl, "From", this.from, (f) => {
      this.from = f;
      this.render();
    });
    this.endpointRow(contentEl, "To", this.to, (f) => {
      this.to = f;
      this.render();
    });

    new Setting(contentEl).addButton((btn) => {
      btn
        .setButtonText("Find paths")
        .setCta()
        .setDisabled(!this.from || !this.to)
        .onClick(() => {
          if (!this.from || !this.to) return;
          this.close();
          void this.plugin.findPaths(this.from.path, this.to.path);
        });
    });
  }

  private endpointRow(parent: HTMLElement, label: string, current: TFile | null, onPick: (f: TFile) => void): void {
    new Setting(parent)
      .setName(label)
      .setDesc(current ? current.path : "Not chosen yet")
      .addButton((btn) =>
        btn.setButtonText(current ? "Change" : "Choose").onClick(() => {
          new NotePickerModal(this.app, this.plugin.settings, onPick, `${label}…`).open();
        })
      );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
