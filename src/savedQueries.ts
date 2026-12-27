// Picking a saved query to draw on the map.

import { App, FuzzySuggestModal, TFile } from "obsidian";

export class SavedQueryModal extends FuzzySuggestModal<TFile> {
  constructor(
    app: App,
    private files: TFile[],
    private pick: (file: TFile) => void
  ) {
    super(app);
    this.setPlaceholder("Show a saved query on the map…");
  }

  getItems(): TFile[] {
    return this.files;
  }

  getItemText(file: TFile): string {
    return file.basename;
  }

  onChooseItem(file: TFile): void {
    this.pick(file);
  }
}
