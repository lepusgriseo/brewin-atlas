// Choosing the note the hop filter radiates from.
//
// The list deliberately includes targets that are *not* notes. In this folder the interesting
// hubs — `[[ExxonMobil]]`, `[[Chevron Corporation]]`, `[[Argentina]]` — are cited by dozens of
// places and exist as files almost nowhere; only `Australia.md` of the 149 country links has a
// note behind it. A picker restricted to real notes would leave the best focus unreachable.

import { App, FuzzySuggestModal, FuzzyMatch } from "obsidian";

export interface FocusChoice {
  /** A vault path, or a `?dangling` virtual node id. */
  id: string;
  title: string;
  /** How many atlas notes cite this. Shown so the user can tell a hub from a one-off. */
  cited: number;
  real: boolean;
}

export class NotePickerModal extends FuzzySuggestModal<FocusChoice> {
  constructor(
    app: App,
    private choices: FocusChoice[],
    private onChoose: (choice: FocusChoice) => void
  ) {
    super(app);
    this.setPlaceholder("Show places connected to…");
  }

  getItems(): FocusChoice[] {
    // Most-cited first, so the hubs worth focusing on are the ones you see before typing.
    return [...this.choices].sort((a, b) => b.cited - a.cited || a.title.localeCompare(b.title));
  }

  getItemText(item: FocusChoice): string {
    return item.title;
  }

  renderSuggestion(match: FuzzyMatch<FocusChoice>, el: HTMLElement): void {
    const item = match.item;
    el.addClass("brewin-atlas-suggestion");
    el.createDiv({ cls: "brewin-atlas-suggestion-title", text: item.title });

    const meta = el.createDiv({ cls: "brewin-atlas-suggestion-meta" });
    meta.createSpan({ text: `${item.cited} ${item.cited === 1 ? "place" : "places"}` });
    if (!item.real) {
      // Saying so matters: focusing on a target with no note behind it still works, and a user
      // who did not know that would assume the empty-looking result was a bug.
      meta.createSpan({ cls: "brewin-atlas-suggestion-virtual", text: "no note" });
    }
  }

  onChooseItem(item: FocusChoice): void {
    this.onChoose(item);
  }
}
