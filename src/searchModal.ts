// The one search box, from the home screen, the map header or the command palette. A place flies the map to it, an
// article opens, and a company or any other note opens in Relations.

import { App, FuzzySuggestModal, Keymap, Platform, SuggestModal, setIcon } from "obsidian";

import { FIND_KINDS, FindIndex, FindItem, FindKind } from "./search";

/** A row: something found, or an offer to put every place found on the map. */
type Row = { item: FindItem } | { all: number };

export interface SearchEvents {
  onChoose: (item: FindItem) => void;
  /** Open the note itself, rather than show it. */
  onOpen: (item: FindItem) => void;
  /** Every place matching what was typed. */
  onShowAll: (query: string, paths: string[]) => void;
  /** How many places name this company. */
  placesOf: (item: FindItem) => number;
  onShowPlacesOf: (item: FindItem) => void;
}

export class SearchModal extends SuggestModal<Row> {
  /** The kind being kept to, or null for all of them. */
  private only: FindKind | null = null;
  private chips: HTMLElement;

  constructor(
    app: App,
    private index: FindIndex,
    private recent: FindItem[],
    private events: SearchEvents
  ) {
    super(app);
    this.setPlaceholder("Search places, companies, articles…");
    this.limit = 60;
    this.modalEl.addClass("brewin-atlas-find");
    // Between the box and its results: which kind to keep to, with how many of each there are.
    this.chips = createDiv({ cls: "brewin-atlas-find-scopes" });
    this.resultContainerEl.before(this.chips);
    this.setInstructions([
      { command: "↵", purpose: "show it" },
      { command: Platform.isMacOS ? "⌘ ↵" : "ctrl ↵", purpose: "open its note" },
      { command: "tab", purpose: "next kind" },
      { command: "esc", purpose: "close" },
    ]);
    this.inputEl.addEventListener("keydown", (e) => {
      if (e.key !== "Tab" || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      const order: (FindKind | null)[] = [null, ...FIND_KINDS.map((k) => k.id)];
      this.keepTo(order[(order.indexOf(this.only) + (e.shiftKey ? order.length - 1 : 1)) % order.length]);
    });
    // The list's own Enter only answers a bare press.
    this.scope.register(["Mod"], "Enter", (e) => {
      this.selectActiveSuggestion(e);
      return false;
    });
  }

  private keepTo(kind: FindKind | null): void {
    this.only = kind;
    this.inputEl.dispatchEvent(new Event("input"));
    this.inputEl.focus();
  }

  getSuggestions(query: string): Row[] {
    const typed = query.trim() !== "";
    const { items, counts } = this.index.search(query, this.only);
    this.drawChips(typed ? counts : null);
    if (!typed) {
      this.emptyStateText = "Every place, company, article and topic in your atlas.";
      return this.recent.filter((i) => !this.only || i.kind === this.only).map((item) => ({ item }));
    }
    const elsewhere = Object.values(counts).some((n) => n > 0);
    this.emptyStateText = elsewhere ? "None of this kind: try All." : "Nothing by that name.";
    const rows: Row[] = items.map((item) => ({ item }));
    // After the places it is about, where the eye has just been.
    if (counts.place > 1 && (!this.only || this.only === "place")) {
      const at = items.map((i) => i.kind).lastIndexOf("place");
      rows.splice(at + 1, 0, { all: counts.place });
    }
    return rows;
  }

  private drawChips(counts: Record<FindKind, number> | null): void {
    this.chips.empty();
    const chip = (text: string, kind: FindKind | null, count: number | null) => {
      const b = this.chips.createEl("button", { cls: "brewin-atlas-find-scope" + (this.only === kind ? " is-on" : "") });
      b.createSpan({ text });
      if (count !== null) b.createSpan({ cls: "brewin-atlas-find-count", text: count.toLocaleString("en-GB") });
      b.setAttr("aria-pressed", String(this.only === kind));
      // Keeps the keyboard up on a phone: the box never loses focus.
      b.addEventListener("pointerdown", (e) => e.preventDefault());
      b.addEventListener("click", () => this.keepTo(kind));
    };
    chip("All", null, null);
    for (const k of FIND_KINDS) chip(k.label, k.id, counts ? counts[k.id] : null);
  }

  renderSuggestion(row: Row, el: HTMLElement): void {
    el.addClass("brewin-atlas-suggestion", "brewin-atlas-search-item");
    if ("all" in row) {
      setIcon(el.createSpan({ cls: "brewin-atlas-search-icon" }), "map");
      el.createDiv({ cls: "brewin-atlas-search-text brewin-atlas-find-all", text: `Show all ${row.all.toLocaleString("en-GB")} places on the map` });
      return;
    }
    const { item } = row;
    const kind = FIND_KINDS.find((k) => k.id === item.kind);
    setIcon(el.createSpan({ cls: "brewin-atlas-search-icon" }), kind?.icon ?? "file");
    const text = el.createDiv({ cls: "brewin-atlas-search-text" });
    text.createDiv({ cls: "brewin-atlas-suggestion-title", text: item.title });
    if (item.detail) text.createDiv({ cls: "brewin-atlas-suggestion-meta", text: item.detail });
    const places = item.kind === "company" ? this.events.placesOf(item) : 0;
    if (places > 0) {
      const b = el.createEl("button", { cls: "brewin-atlas-find-places" });
      setIcon(b.createSpan(), "map-pin");
      b.createSpan({ text: places.toLocaleString("en-GB") });
      b.setAttr("aria-label", `Show the ${places === 1 ? "place" : `${places} places`} naming ${item.title} on the map`);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        this.close();
        this.events.onShowPlacesOf(item);
      });
    }
  }

  onChooseSuggestion(row: Row, evt: MouseEvent | KeyboardEvent): void {
    if ("all" in row) {
      const q = this.inputEl.value;
      this.events.onShowAll(q.trim(), this.index.places(q));
    } else if (Keymap.isModEvent(evt)) this.events.onOpen(row.item);
    else this.events.onChoose(row.item);
  }
}

/** "Open a saved map view": pick one by name. */
export class MapViewModal extends FuzzySuggestModal<string> {
  constructor(
    app: App,
    private names: string[],
    private onChoose: (name: string) => void
  ) {
    super(app);
    this.setPlaceholder("Open a saved map view…");
  }

  getItems(): string[] {
    return this.names;
  }

  getItemText(name: string): string {
    return name;
  }

  onChooseItem(name: string): void {
    this.onChoose(name);
  }
}
