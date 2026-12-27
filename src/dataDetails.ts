// A data pin's details: the note it was made from, rendered read-only, with a way to make it a note again.

import { App, Component, MarkdownRenderer, Modal } from "obsidian";

import { bodyOf } from "./dataPins";

export class DataDetailsModal extends Modal {
  private component = new Component();

  constructor(
    app: App,
    private title: string,
    private path: string,
    private text: () => Promise<string | null>,
    private makeNote: () => void
  ) {
    super(app);
  }

  onOpen(): void {
    this.component.load();
    this.modalEl.addClass("brewin-atlas-details-modal");
    this.setTitle(this.title);
    const { contentEl } = this;
    contentEl.createDiv({
      cls: "brewin-atlas-details-note",
      text: "Kept in the atlas's data files, not as a note. Make a note to add your own text or link to it.",
    });
    const body = contentEl.createDiv({ cls: "brewin-atlas-details-body markdown-rendered" });
    body.setText("Reading…");
    const actions = contentEl.createDiv({ cls: "brewin-atlas-details-actions" });
    const make = actions.createEl("button", { cls: "mod-cta", text: "Make a note" });
    make.addEventListener("click", () => {
      this.close();
      this.makeNote();
    });
    void this.text().then((text) => {
      body.empty();
      if (text === null) {
        body.setText("The details for this place could not be read from the data files.");
        return;
      }
      void MarkdownRenderer.render(this.app, bodyOf(text), body, this.path, this.component);
    });
  }

  onClose(): void {
    this.component.unload();
    this.contentEl.empty();
  }
}
