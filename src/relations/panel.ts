// Typed relations as a list: on a map card, and in a dialog that walks from record to record.

import { App, Modal, TFile } from "obsidian";

import { heldIn } from "../timeline";
import { stateOf } from "../trust";
import { EdgeMeta, isNameOnly, keyOf, titleOf } from "./extract";
import { Entry, Group } from "./relationIndex";
import { Loaded, RelationService } from "./service";

const CARD_GROUPS = 6;
const CARD_NAMES = 3;
const STEP = 50;

const label = (loaded: Loaded, g: Group): string => (g.dir ? loaded.inverses[g.type] : loaded.types[g.type]).replace(/-/g, " ");

function note(meta: EdgeMeta | undefined): string {
  if (!meta) return "";
  const out: string[] = [];
  if (meta.from && meta.to) out.push(`${meta.from} to ${meta.to}`);
  else if (meta.from) out.push(`from ${meta.from}`);
  else if (meta.to) out.push(`until ${meta.to}`);
  if (meta.stake !== undefined) out.push(`${Math.round(meta.stake * 100)}%`);
  if (meta.confidence) out.push(meta.confidence);
  if (stateOf({ ...meta }) === "unverified") out.push("unverified");
  return out.join(", ");
}

function link(el: HTMLElement, e: Entry, onPick: (id: string) => void): void {
  const a = el.createEl("a", { cls: isNameOnly(e.other) ? "brewin-atlas-rel-name" : "", text: titleOf(e.other) });
  a.addEventListener("click", (event) => {
    event.preventDefault();
    onPick(e.other);
  });
  const extra = note(e.meta);
  if (extra) el.createSpan({ cls: "brewin-atlas-rel-meta", text: ` (${extra})` });
}

/** A few lines for a pin's card. Draws nothing when there is no index or nothing to say. */
export async function cardRelations(
  el: HTMLElement,
  service: RelationService,
  path: string,
  onPick: (id: string) => void,
  /** The time slider's year: dated relations that did not hold then are left out. */
  year?: number
): Promise<void> {
  const loaded = await service.open();
  if (!loaded) return;
  const groups = await service.groups(path, CARD_NAMES);
  if (!groups.length) return;
  el.addClass("brewin-atlas-rel-card");
  for (const g of groups.slice(0, CARD_GROUPS)) {
    const row = el.createDiv({ cls: "brewin-atlas-popup-row" });
    row.createSpan({ cls: "brewin-atlas-popup-key", text: label(loaded, g) });
    const values = row.createSpan({ cls: "brewin-atlas-popup-values" });
    g.items.filter((e) => year === undefined || heldIn(e.meta, year)).forEach((e, i) => {
      if (i) values.createSpan({ text: ", " });
      link(values, e, onPick);
    });
    if (g.total > g.items.length) values.createSpan({ cls: "brewin-atlas-popup-dangling", text: ` +${(g.total - g.items.length).toLocaleString()}` });
  }
  const all = el.createEl("a", { cls: "brewin-atlas-rel-all", text: "All relations" });
  all.addEventListener("click", (event) => {
    event.preventDefault();
    onPick(path);
  });
}

export interface RelationsActions {
  openNote(path: string): void;
  showOnMap(path: string): void;
  /** Where the record is on the map, so the button is only offered for a place. */
  isPlace(path: string): boolean;
}

export class RelationsListModal extends Modal {
  private history: string[] = [];
  private limits = new Map<string, number>();
  /** Guards against a slow read drawing over a newer one. */
  private turn = 0;

  constructor(
    app: App,
    private service: RelationService,
    private id: string,
    private actions: RelationsActions
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass("brewin-atlas-rel-modal");
    void this.draw();
  }

  onClose(): void {
    this.turn++;
    this.contentEl.empty();
  }

  private go(id: string): void {
    this.history.push(this.id);
    this.id = id;
    this.limits.clear();
    void this.draw();
  }

  private async draw(): Promise<void> {
    const turn = ++this.turn;
    const id = keyOf(this.id);
    const loaded = await this.service.open();
    const limit = Math.max(STEP, ...this.limits.values());
    const groups = loaded ? await this.service.groups(id, limit) : [];
    if (turn !== this.turn) return;

    this.titleEl.setText(titleOf(this.id));
    const el = this.contentEl;
    el.empty();
    const actions = el.createDiv({ cls: "brewin-atlas-rel-actions" });
    if (this.history.length) {
      actions.createEl("button", { text: "Back" }).addEventListener("click", () => {
        this.id = this.history.pop()!;
        this.limits.clear();
        void this.draw();
      });
    }
    if (this.app.vault.getAbstractFileByPath(id) instanceof TFile) {
      actions.createEl("button", { text: "Open note" }).addEventListener("click", () => {
        this.close();
        this.actions.openNote(id);
      });
    }
    if (this.actions.isPlace(id)) {
      actions.createEl("button", { text: "Show on map" }).addEventListener("click", () => {
        this.close();
        this.actions.showOnMap(id);
      });
    }

    if (!loaded) {
      el.createDiv({ text: "No relation index yet. On a computer, run “Brewin Atlas: Rebuild the relation index”." });
      return;
    }
    if (!groups.length) el.createDiv({ text: "No typed relations." });
    for (const g of groups) {
      const key = `${g.type}:${g.dir}`;
      const shown = Math.min(this.limits.get(key) ?? STEP, g.items.length);
      el.createDiv({ cls: "brewin-atlas-rel-heading", text: `${label(loaded, g)} (${g.total.toLocaleString()})` });
      const list = el.createDiv({ cls: "brewin-atlas-rel-list" });
      for (const e of g.items.slice(0, shown)) link(list.createDiv({ cls: "brewin-atlas-rel-item" }), e, (to) => this.go(to));
      if (g.total > shown) {
        el.createEl("button", { text: "Show more" }).addEventListener("click", () => {
          this.limits.set(key, shown + STEP);
          void this.draw();
        });
      }
    }
  }
}
