// The window for "Ask Atlas": a question, then the answer with what was flagged and the evidence it was given.

import { App, Modal, Notice, setIcon } from "obsidian";

import { ageLine, sourcesLine } from "./evidenceAge";
import { drawAnswer } from "./answerCard";
import type { Answer } from "./askRunner";
import type BrewinAtlasPlugin from "./main";
import type { Direct } from "./questionRunner";

const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");

export class AskModal extends Modal {
  private shown = false;

  constructor(app: App, private plugin: BrewinAtlasPlugin, private initial = "") {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("brewin-atlas-scenario-modal");
    this.contentEl.createDiv({ cls: "brewin-atlas-scenario-title", text: "Ask Atlas" });
    this.contentEl.createDiv({
      cls: "brewin-atlas-scenario-note",
      text: `Counts, owners and what is near are answered straight from the vault. Anything else is answered by ${this.plugin.settings.ollamaModel || "a local model"} on this computer, from what the vault records about the names in your question, and is unverified.`,
    });
    const box = this.contentEl.createEl("textarea", { cls: "brewin-atlas-ask-input", attr: { rows: "3", placeholder: "What happens to … if …?", "aria-label": "Your question" } });
    box.value = this.initial;
    const actions = this.contentEl.createDiv({ cls: "brewin-atlas-scenario-actions" });
    const go = actions.createEl("button", { cls: "mod-cta brewin-atlas-scenario-btn", text: "Ask" });
    const out = this.contentEl.createDiv({ cls: "brewin-atlas-ask-out" });
    const run = (): void => void this.ask(box.value, go, out);
    go.addEventListener("click", run);
    box.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) run();
    });
    window.setTimeout(() => box.focus(), 0);
  }

  private async ask(question: string, go: HTMLButtonElement, out: HTMLElement, model = false): Promise<void> {
    if (!question.trim() || this.shown && go.disabled) return;
    go.disabled = true;
    out.empty();
    const wait = out.createDiv({ cls: "brewin-atlas-scenario-note", text: "Reading the vault…" });
    try {
      // Let the words be seen before the work begins.
      await new Promise((r) => window.setTimeout(r, 20));
      const direct = model ? null : await this.plugin.questions.answer(question);
      if (direct) {
        out.empty();
        this.showDirect(question, direct, go, out);
        return;
      }
      wait.setText("Gathering the evidence and asking. A small model can take a minute…");
      const got = await this.plugin.asker.ask(question);
      out.empty();
      if (typeof got === "string") out.createDiv({ cls: "brewin-atlas-scenario-empty", text: got });
      else this.show(got, out);
    } finally {
      go.disabled = false;
      this.shown = true;
    }
  }

  private showDirect(question: string, d: Direct, go: HTMLButtonElement, out: HTMLElement): void {
    const explore = (q: string): void => {
      this.close();
      void this.plugin.openExplore(q);
    };
    drawAnswer(out, d, (o) => explore(o.title));
    const actions = out.createDiv({ cls: "brewin-atlas-scenario-actions" });
    const see = actions.createEl("button", { cls: "brewin-atlas-scenario-btn", text: d.answer.places.length ? "See the places" : "Open in Explore" });
    see.addEventListener("click", () => explore(question));
    const ask = actions.createEl("button", { cls: "brewin-atlas-scenario-btn", text: "Ask the model instead" });
    ask.addEventListener("click", () => void this.ask(question, go, out, true));
  }

  private show(a: Answer, out: HTMLElement): void {
    out.createEl("h4", { cls: "brewin-atlas-scenario-head", text: "Answer" });
    for (const para of a.answer.split(/\n{2,}/)) out.createEl("p", { cls: "brewin-atlas-ask-answer", text: para.trim() });
    out.createDiv({ cls: "brewin-atlas-scenario-note", text: `${a.model}${a.ms ? `, ${(a.ms / 1000).toFixed(0)} s` : ""}. Unverified: check it against the evidence.` });

    if (a.evidence) {
      out.createDiv({ cls: "brewin-atlas-scenario-agebox", text: ageLine(a.evidence) });
      const sources = sourcesLine(a.evidence);
      if (sources) out.createDiv({ cls: "brewin-atlas-scenario-agebox", text: sources });
    }

    out.createEl("h4", { cls: "brewin-atlas-scenario-head", text: "Checks" });
    if (!a.checks.length) out.createDiv({ cls: "brewin-atlas-scenario-empty", text: "Nothing was flagged. That is not a guarantee: the checks only catch a citation, a figure or a name the evidence lacks." });
    else {
      const ul = out.createEl("ul", { cls: "brewin-atlas-scenario-list" });
      for (const c of a.checks) ul.createEl("li", { text: c.text });
    }

    out.createEl("h4", { cls: "brewin-atlas-scenario-head", text: "Evidence" });
    if (!a.pack.length) out.createDiv({ cls: "brewin-atlas-scenario-empty", text: "Nothing in the vault matched the names in your question, so the model had no evidence." });
    else {
      const ul = out.createEl("ul", { cls: "brewin-atlas-scenario-list" });
      for (const e of a.pack) {
        const li = ul.createEl("li");
        li.createSpan({ text: `${e.id}: ${e.text} ` });
        if (e.path) {
          const link = li.createEl("a", { text: baseName(e.path), attr: { role: "button", tabindex: "0", "aria-label": `Open ${baseName(e.path)}` } });
          const open = (): void => void this.plugin.openOrShow(e.path!);
          link.addEventListener("click", open);
          link.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              open();
            }
          });
        }
      }
    }

    const actions = out.createDiv({ cls: "brewin-atlas-scenario-actions" });
    const save = actions.createEl("button", { cls: "brewin-atlas-scenario-btn", text: "Save as note" });
    setIcon(save.createSpan({ cls: "brewin-atlas-scenario-btn-icon" }), "file-plus");
    save.addEventListener("click", () => {
      void this.plugin.asker.save(a).then((path) => {
        if (path) this.close();
        else new Notice("Set a questions folder in the Brewin Atlas settings to save answers.");
      });
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
