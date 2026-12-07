// The two small dialogs "saved views" needs: naming one, and picking one back up (or deleting
// it). Kept together because neither is more than a handful of lines on its own.

import { App, Modal, Setting } from "obsidian";

import { SavedRelationsView } from "./settings";

/** Prompts for a name and hands back whatever the current view state was — the view itself
 *  decides what "current" means, this modal only owns the naming. */
export class SaveViewModal extends Modal {
  private name = "";

  constructor(
    app: App,
    private onSubmit: (name: string) => void,
    private opts: { title?: string; placeholder?: string; value?: string; hint?: string } = {}
  ) {
    super(app);
    this.name = opts.value ?? "";
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: this.opts.title ?? "Save this view" });
    if (this.opts.hint) contentEl.createDiv({ cls: "brewin-atlas-modal-empty", text: this.opts.hint });

    new Setting(contentEl).setName("Name").addText((text) => {
      text.setPlaceholder(this.opts.placeholder ?? "Chevron's fields").setValue(this.name).onChange((v) => (this.name = v));
      window.setTimeout(() => text.inputEl.focus(), 0);
      text.inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") this.submit();
      });
    });

    new Setting(contentEl).addButton((btn) =>
      btn.setButtonText("Save").setCta().onClick(() => this.submit())
    );
  }

  private submit(): void {
    const name = this.name.trim();
    if (!name) return;
    this.close();
    this.onSubmit(name);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Load or delete a saved view. A plain `Modal` rather than a `SuggestModal`, because delete
 *  needs its own click target on each row — a fuzzy-search list can't offer that. */
export class SavedViewsModal extends Modal {
  constructor(
    app: App,
    private views: SavedRelationsView[],
    private events: {
      onLoad: (view: SavedRelationsView) => void;
      onDelete: (view: SavedRelationsView) => void;
    }
  ) {
    super(app);
  }

  onOpen(): void {
    this.render();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "Saved views" });

    if (this.views.length === 0) {
      contentEl.createDiv({
        cls: "brewin-atlas-modal-empty",
        text: "Nothing saved yet — \"Save this view\" bookmarks the focus, hop count, spacing and hidden fields you have right now.",
      });
      return;
    }

    for (const view of this.views) {
      new Setting(contentEl)
        .setName(view.name)
        .setDesc(`${view.hops} hop${view.hops === 1 ? "" : "s"} · spacing ${view.ringSpacing}`)
        .addButton((btn) =>
          btn
            .setButtonText("Load")
            .setCta()
            .onClick(() => {
              this.close();
              this.events.onLoad(view);
            })
        )
        .addExtraButton((btn) =>
          btn
            .setIcon("trash-2")
            .setTooltip("Delete")
            .onClick(() => {
              this.events.onDelete(view);
              this.views = this.views.filter((v) => v !== view);
              this.render();
            })
        );
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
