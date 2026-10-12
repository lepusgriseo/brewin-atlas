// "Find a place or topic" — one search over everything Atlas knows, from the home screen, the map
// header or the command palette. A place flies the map to it; any other note opens in Relations.

import { App, FuzzyMatch, FuzzySuggestModal, setIcon } from "obsidian";

import { SearchItem } from "./search";

export class SearchModal extends FuzzySuggestModal<SearchItem> {
  constructor(
    app: App,
    private items: SearchItem[],
    private onChoose: (item: SearchItem) => void,
    placeholder = "Find a place or topic…"
  ) {
    super(app);
    this.setPlaceholder(placeholder);
    this.limit = 50;
    this.setInstructions([
      { command: "↵", purpose: "a place opens on the map, a topic in Relations" },
      { command: "esc", purpose: "close" },
    ]);
  }

  getItems(): SearchItem[] {
    return this.items;
  }

  // The kind and country are searchable too, so "port netherlands" finds Rotterdam.
  getItemText(item: SearchItem): string {
    return item.detail ? `${item.title} ${item.detail}` : item.title;
  }

  renderSuggestion(match: FuzzyMatch<SearchItem>, el: HTMLElement): void {
    const item = match.item;
    el.addClass("brewin-atlas-suggestion", "brewin-atlas-search-item");
    setIcon(el.createSpan({ cls: "brewin-atlas-search-icon" }), item.kind === "place" ? "map-pin" : "git-fork");
    const text = el.createDiv({ cls: "brewin-atlas-search-text" });
    text.createDiv({ cls: "brewin-atlas-suggestion-title", text: item.title });
    if (item.detail) text.createDiv({ cls: "brewin-atlas-suggestion-meta", text: item.detail });
  }

  onChooseItem(item: SearchItem): void {
    this.onChoose(item);
  }
}
