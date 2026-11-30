// Paste a link, get a stub article note with its entities already linked.
//
// The only place this plugin touches the network, and deliberately the smallest useful version:
// it reads what the page says about itself and matches names against the vault. Reading the
// article is Claude's job, and doing it badly here would be worse than not doing it.

import { App, Modal, Notice, Setting, TFile, TFolder, normalizePath, requestUrl } from "obsidian";

import { isoDate } from "./dates";
import { EntityIndex } from "./entityIndex";
import { articleFilename, parsePageMeta, publisherFromUrl } from "./pageMeta";
import { BrewinAtlasSettings } from "./settings";

export class CaptureUrlModal extends Modal {
  private url = "";

  constructor(
    app: App,
    private onSubmit: (url: string) => void
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.createEl("h3", { text: "Add article from URL" });
    contentEl.createDiv({
      cls: "brewin-atlas-intel-modal-hint",
      text: "Creates a stub from the page's own metadata and links any entities it names. Ask Claude to read and summarise it afterwards.",
    });

    new Setting(contentEl).setName("URL").addText((t) => {
      t.setPlaceholder("https://").onChange((v) => (this.url = v));
      window.setTimeout(() => t.inputEl.focus(), 0);
      t.inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") this.submit();
      });
    });

    new Setting(contentEl).addButton((b) =>
      b.setButtonText("Fetch").setCta().onClick(() => this.submit())
    );
  }

  private submit(): void {
    const url = this.url.trim();
    if (!/^https?:\/\//i.test(url)) {
      new Notice("Brewin Atlas: that does not look like a URL");
      return;
    }
    this.close();
    this.onSubmit(url);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

async function ensureFolder(app: App, path: string): Promise<void> {
  if (path === "") return;
  if (app.vault.getAbstractFileByPath(path) instanceof TFolder) return;
  await app.vault.createFolder(path);
}

/** Fetch, stub, and return the new note. Null when anything went wrong; the user is told why. */
export async function captureUrl(
  app: App,
  settings: BrewinAtlasSettings,
  index: EntityIndex,
  url: string,
  today: string
): Promise<TFile | null> {
  let html: string;
  try {
    const res = await requestUrl({
      url,
      method: "GET",
      // Named, for the same reason the Atlas names itself to OpenStreetMap: a request that will
      // not say what it is has no business complaining when it is blocked.
      headers: { "User-Agent": "BrewinAtlas (Obsidian plugin; +https://github.com/lepusgriseo/brewin-atlas)" },
      throw: false,
    });
    if (res.status !== 200) {
      new Notice(`Brewin Atlas: ${url} returned HTTP ${res.status}`);
      return null;
    }
    html = res.text;
  } catch (err) {
    new Notice(`Brewin Atlas: could not fetch that page - ${String(err)}`);
    return null;
  }

  const meta = parsePageMeta(html);
  const title = meta.title ?? url;
  const publisher = meta.siteName ?? publisherFromUrl(url);

  // Only what the page states about itself is searched for entity names. Running the matcher
  // over raw HTML would hit scripts, nav menus and cookie banners, and produce links to
  // whatever those happened to mention.
  const searchable = [title, meta.description ?? ""].join("\n");
  const hits = index.find(searchable);

  const folder = normalizePath(settings.feedFolder);
  const name = articleFilename(title, today);
  let path = normalizePath(`${folder}/${name}.md`);
  // A second capture of the same story should not silently overwrite the first.
  if (app.vault.getAbstractFileByPath(path)) {
    path = normalizePath(`${folder}/${name} (${Date.now().toString().slice(-4)}).md`);
  }

  const lines = [
    "---",
    `up: "[[${settings.feedFolder}]]"`,
    "tags:",
    "  - Article",
  ];
  if (publisher) lines.push(`  - ${settings.sourceTagPrefix}/${publisher.replace(/\s+/g, "")}`);
  lines.push(`title: ${JSON.stringify(title)}`);
  lines.push(`url: ${url}`);
  lines.push(`published: ${isoDate(meta.published) ?? ""}`);
  lines.push(`retrieved: ${today}`);
  lines.push(`${settings.entityField}:`);
  for (const hit of hits) lines.push(`  - "[[${hit.title}]]"`);
  lines.push("source: captured-from-url");
  lines.push("---", "");
  lines.push("## Summary", "");
  if (meta.description) lines.push(meta.description, "");
  else lines.push("*Stub. Ask Claude to read and summarise this.*", "");
  lines.push("## Why it matters", "", "## Key points", "");

  try {
    await ensureFolder(app, folder);
    const file = await app.vault.create(path, lines.join("\n"));
    const found = hits.length === 1 ? "1 entity" : `${hits.length} entities`;
    new Notice(`Brewin Atlas: captured with ${found} linked`);
    return file;
  } catch (err) {
    new Notice(`Brewin Atlas: could not write the note - ${String(err)}`);
    return null;
  }
}
