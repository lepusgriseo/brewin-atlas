// What each of the five views is for, in a sentence, with a way into it: on the home screen until it is dismissed,
// and as a window from the command palette after that.

import { App, Modal, setIcon } from "obsidian";

export interface GuideActions {
  onAddPlace: () => void;
  onSearch: () => void;
  onMap: () => void;
  onRelations: () => void;
  onConnections: () => void;
  onAnalytics: () => void;
}

interface GuideStep {
  icon: string;
  name: string;
  /** The question it answers. */
  asks: string;
  text: string;
  go: string;
  act: (a: GuideActions) => void;
}

const STEPS: GuideStep[] = [
  { icon: "home", name: "Home", asks: "Where do I start?", text: "Ask what you would like to know, and see every note, company, place and event close to it. Or go to a map you saved.", go: "Search", act: (a) => a.onSearch() },
  { icon: "map", name: "Map", asks: "Where is it?", text: "Your notes with coordinates, as pins. Layers picks what is drawn; Filters narrows it by country, owner and so on.", go: "Open the map", act: (a) => a.onMap() },
  { icon: "git-fork", name: "Relations", asks: "What is it tied to?", text: "One note in the middle and everything linked to it around it, grouped by how. Tap a note to move there.", go: "Open relations", act: (a) => a.onRelations() },
  { icon: "network", name: "Connections", asks: "How do these two meet?", text: "A side pane about the note in front: what is close to it, the route from it to another, and links worth adding.", go: "Open connections", act: (a) => a.onConnections() },
  { icon: "bar-chart-2", name: "Analytics", asks: "What am I missing?", text: "The whole collection: which notes hold it together, which are thin, and the week's news by topic.", go: "Open analytics", act: (a) => a.onAnalytics() },
];

/** The guide's rows. With no places yet, adding one comes first: none of the views has anything to show without. */
export function renderGuide(parent: HTMLElement, places: number, actions: GuideActions, before: () => void = () => {}): void {
  if (places === 0) {
    const first = parent.createDiv({ cls: "brewin-atlas-guide-first" });
    first.createDiv({ cls: "brewin-atlas-guide-text", text: "Any note with a location in its properties (location: 51.5, -0.12) becomes a pin. Start by putting one on the map." });
    const b = first.createEl("button", { cls: "mod-cta", text: "Add your first place" });
    b.addEventListener("click", () => {
      before();
      actions.onAddPlace();
    });
  }
  const list = parent.createDiv({ cls: "brewin-atlas-guide-list" });
  for (const step of STEPS) {
    const row = list.createDiv({ cls: "brewin-atlas-guide-row" });
    setIcon(row.createSpan({ cls: "brewin-atlas-guide-icon" }), step.icon);
    const text = row.createDiv({ cls: "brewin-atlas-guide-body" });
    const head = text.createDiv({ cls: "brewin-atlas-guide-head" });
    head.createSpan({ cls: "brewin-atlas-guide-name", text: step.name });
    head.createSpan({ cls: "brewin-atlas-guide-asks", text: step.asks });
    text.createDiv({ cls: "brewin-atlas-guide-text", text: step.text });
    const go = row.createEl("button", { cls: "brewin-atlas-guide-go" });
    setIcon(go, "arrow-right");
    go.setAttr("aria-label", step.go);
    go.addEventListener("click", () => {
      before();
      step.act(actions);
    });
  }
}

export class GuideModal extends Modal {
  constructor(
    app: App,
    private places: number,
    private actions: GuideActions
  ) {
    super(app);
  }

  onOpen(): void {
    this.setTitle("The five views");
    this.contentEl.addClass("brewin-atlas-guide");
    renderGuide(this.contentEl, this.places, this.actions, () => this.close());
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
