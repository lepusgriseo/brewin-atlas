// The data-problems report. It never writes on its own: it names the note, says what the value
// probably should have been where it can tell, and offers to place it on the map — where the
// user sees the spot and saves it themselves.

import { App, Modal, Notice, TFile } from "obsidian";

import { formatCoord } from "./coords";
import { ISSUE_HEADINGS, Issue, IssueKind, isBlocking } from "./health";

export interface HealthActions {
  copy: (text: string) => void;
  /** Open the map to put this note in place; a suggested fix is where the marker starts. */
  place: (issue: Issue) => void;
}

export class HealthModal extends Modal {
  constructor(
    app: App,
    private issues: Issue[],
    private actions: HealthActions
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("brewin-atlas-health");
    contentEl.createEl("h3", { text: "Atlas health" });

    if (this.issues.length === 0) {
      contentEl.createDiv({
        cls: "brewin-atlas-health-clean",
        text: "Nothing to report — every note has a usable location, a category, and links it to something.",
      });
      return;
    }

    const blocking = this.issues.filter((i) => isBlocking(i.kind)).length;
    contentEl.createDiv({
      cls: "brewin-atlas-health-summary",
      text:
        `${this.issues.length} ${this.issues.length === 1 ? "issue" : "issues"}` +
        (blocking > 0 ? ` · ${blocking} keeping a note off the map` : ""),
    });

    // Grouped by kind, in the order `findIssues` already sorted them into.
    let current: IssueKind | null = null;
    let list: HTMLElement | null = null;
    for (const issue of this.issues) {
      if (issue.kind !== current) {
        current = issue.kind;
        contentEl.createDiv({ cls: "brewin-atlas-health-heading", text: ISSUE_HEADINGS[issue.kind] });
        list = contentEl.createDiv({ cls: "brewin-atlas-health-list" });
      }
      this.renderIssue(list ?? contentEl, issue);
    }

    const actions = contentEl.createDiv({ cls: "brewin-atlas-health-actions" });
    const copy = actions.createEl("button", { text: "Copy as a list" });
    copy.addEventListener("click", () => {
      this.actions.copy(
        this.issues.map((i) => `- [[${i.title}]] — ${i.detail.replace(/`/g, "")}`).join("\n")
      );
      new Notice("Atlas health report copied");
    });
  }

  private renderIssue(parent: HTMLElement, issue: Issue): void {
    const row = parent.createDiv({ cls: "brewin-atlas-health-row" });

    const link = row.createEl("a", { cls: "brewin-atlas-health-link", text: issue.title });
    link.addEventListener("click", (e) => {
      e.preventDefault();
      const file = this.app.vault.getAbstractFileByPath(issue.path);
      if (file instanceof TFile) {
        this.close();
        void this.app.workspace.getLeaf(e.ctrlKey || e.metaKey ? "tab" : false).openFile(file);
      }
    });

    row.createSpan({ cls: "brewin-atlas-health-detail", text: issue.detail.replace(/`/g, "") });

    if (issue.suggestion) {
      // Never written straight back. The sign of Prudhoe Bay's longitude was lost along with its
      // decimal point, so a confident automatic fix would put an Alaskan oil field in Siberia —
      // which is why "Check on map" shows the spot before anything is saved.
      const fix = row.createDiv({ cls: "brewin-atlas-health-fix" });
      const value = formatCoord(issue.suggestion);
      fix.createSpan({ text: "probably " });
      const code = fix.createEl("code", { text: value });
      code.addEventListener("click", () => {
        this.actions.copy(value);
        new Notice(`Copied ${value}`);
      });
      code.setAttr("aria-label", "Copy this coordinate");
    }

    if (isBlocking(issue.kind)) {
      const place = row.createEl("button", {
        cls: "brewin-atlas-health-place",
        text: issue.suggestion ? "Check on map" : "Place on map",
      });
      place.addEventListener("click", () => {
        this.close();
        this.actions.place(issue);
      });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
