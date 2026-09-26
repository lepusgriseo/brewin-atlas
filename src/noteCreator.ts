// Making a new place from a right-click on the map.
//
// The category is asked for rather than guessed, because it decides two things the user cannot
// easily undo later: which folder the note lands in, and which of the vault's templates it is
// built from. Only `Port` has a template today; everything else gets a stub shaped like the
// notes already in its folder.

import { App, Modal, Notice, Setting, TFile, TFolder, normalizePath } from "obsidian";

import { CategoryRule } from "./categories";
import { formatCoord } from "./coords";
import { buildBody, sanitiseName } from "./noteTemplate";
import { BrewinAtlasSettings } from "./settings";
import { Coord } from "./types";

export interface NewPlace {
  name: string;
  categoryId: string;
  coord: Coord;
}

export class NewPlaceModal extends Modal {
  private name = "";
  private categoryId: string;

  constructor(
    app: App,
    private categories: CategoryRule[],
    private coord: Coord,
    private onSubmit: (place: NewPlace) => void
  ) {
    super(app);
    this.categoryId = categories[0]?.id ?? "other";
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: "New place" });
    contentEl.createDiv({
      cls: "brewin-atlas-modal-coord",
      text: formatCoord(this.coord),
    });

    new Setting(contentEl).setName("Name").addText((text) => {
      text.setPlaceholder("Port of Rotterdam").onChange((v) => (this.name = v));
      // The name is the only thing that must be typed, so the caret starts there.
      window.setTimeout(() => text.inputEl.focus(), 0);
      text.inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") this.submit();
      });
    });

    new Setting(contentEl).setName("Kind").addDropdown((drop) => {
      for (const c of this.categories) drop.addOption(c.id, c.label);
      drop.setValue(this.categoryId).onChange((v) => (this.categoryId = v));
    });

    new Setting(contentEl).addButton((btn) =>
      btn.setButtonText("Create").setCta().onClick(() => this.submit())
    );
  }

  private submit(): void {
    const name = sanitiseName(this.name);
    if (!name) {
      new Notice("Brewin Atlas: the place needs a name");
      return;
    }
    this.close();
    this.onSubmit({ name, categoryId: this.categoryId, coord: this.coord });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

async function ensureFolder(app: App, path: string): Promise<void> {
  if (path === "") return;
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFolder) return;
  await app.vault.createFolder(path);
}

/**
 * Read the vault's template for this kind of place, if there is one.
 *
 * Only `_Template/Port Template.md` matches today. A missing template is the normal case and
 * must not be an error.
 */
async function readTemplate(
  app: App,
  templateFolder: string,
  label: string
): Promise<string | null> {
  const path = normalizePath(`${templateFolder}/${label} Template.md`);
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) return null;
  return app.vault.read(file);
}

/** Create the note and return it, or null if the name was already taken. */
export async function createPlace(
  app: App,
  settings: BrewinAtlasSettings,
  templateFolder: string,
  place: NewPlace
): Promise<TFile | null> {
  const rule = settings.categories.find((c) => c.id === place.categoryId);
  const sub = rule?.folders[0] ?? "";
  const folder = normalizePath(sub ? `${settings.atlasFolder}/${sub}` : settings.atlasFolder);
  const path = normalizePath(`${folder}/${place.name}.md`);

  if (app.vault.getAbstractFileByPath(path)) {
    new Notice(`Brewin Atlas: "${place.name}" already exists in ${folder}`);
    return null;
  }

  try {
    await ensureFolder(app, folder);
    const template = rule ? await readTemplate(app, templateFolder, rule.label) : null;
    return await app.vault.create(path, buildBody(template, rule, settings.locationField, place.coord));
  } catch (err) {
    new Notice(`Brewin Atlas: could not create "${place.name}" — ${String(err)}`);
    return null;
  }
}
