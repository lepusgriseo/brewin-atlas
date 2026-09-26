import { App, FuzzySuggestModal, TFile } from "obsidian";
import { inExcludedFolder } from "./graph";
import { ConnectionsSettings } from "./settings";

/** Pick one note. Only offers notes that are actually in the graph, so a pick can't dead-end. */
export class NotePickerModal extends FuzzySuggestModal<TFile> {
  constructor(
    app: App,
    private readonly settings: ConnectionsSettings,
    private readonly onPick: (file: TFile) => void,
    placeholder = "Search notes…"
  ) {
    super(app);
    this.setPlaceholder(placeholder);
  }

  getItems(): TFile[] {
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => !inExcludedFolder(f.path, this.settings.excludedFolders));
  }

  getItemText(file: TFile): string {
    return file.basename;
  }

  renderSuggestion(match: { item: TFile }, el: HTMLElement): void {
    super.renderSuggestion(match as never, el);
    const folder = match.item.parent?.path;
    if (folder && folder !== "/") el.createDiv({ cls: "brewin-links-suggest-path", text: folder });
  }

  onChooseItem(file: TFile): void {
    this.onPick(file);
  }
}
