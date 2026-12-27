// Reads the data pins (see dataPins.ts) from `<atlas>/_data/`. The index files are read once, in the background,
// the first time anything needs the pins; a note's full text only when a card asks for it or a note is made.

import { App, TFile, TFolder, Vault, normalizePath } from "obsidian";

import { DATA_DIR, DataRecord, isIndexFile, notesFileOf, parseDataIndex, parseNotesFile } from "./dataPins";

export interface DataEntry {
  /** The path the pin's note had, and has again if one is made from it. */
  path: string;
  /** Its vault folder. */
  folder: string;
  record: DataRecord;
  /** The index file it came from. */
  file: string;
  /** When that file last changed, for anything that asks a data pin's age. */
  mtime: number;
}

export class DataPinSource {
  private entries: Map<string, DataEntry> | null = null;
  private loading: Promise<void> | null = null;
  /** Bumped by every markDirty, so a load that started before a change does not install stale data. */
  private generation = 0;

  constructor(
    private app: App,
    private atlasFolder: () => string,
    /** Called when a load finishes, so whatever drew without the data pins can draw again with them. */
    private onLoaded: () => void
  ) {}

  root(): string {
    return normalizePath(`${this.atlasFolder().replace(/\/+$/, "")}/${DATA_DIR}`);
  }

  isLoaded(): boolean {
    return this.entries !== null;
  }

  /** Every data pin, once loaded; none before. */
  all(): Iterable<DataEntry> {
    return this.entries?.values() ?? [];
  }

  get(path: string): DataEntry | undefined {
    return this.entries?.get(path);
  }

  has(path: string): boolean {
    return this.entries?.has(path) ?? false;
  }

  count(): number {
    return this.entries?.size ?? 0;
  }

  markDirty(): void {
    this.generation++;
    this.entries = null;
    this.loading = null;
  }

  /** Whether a vault path is one of the data files, so an edit to it means reading them again. */
  isDataFile(path: string): boolean {
    return path.startsWith(this.root() + "/") && path.endsWith(".json");
  }

  load(): Promise<void> {
    if (this.entries) return Promise.resolve();
    this.loading ??= this.read();
    return this.loading;
  }

  private async read(): Promise<void> {
    const generation = this.generation;
    const root = this.app.vault.getAbstractFileByPath(this.root());
    const files: TFile[] = [];
    if (root instanceof TFolder) {
      Vault.recurseChildren(root, (f) => {
        if (f instanceof TFile && isIndexFile(f.path, this.root())) files.push(f);
      });
    }
    const entries = new Map<string, DataEntry>();
    // A few at a time, handing the app a turn between files: the biggest is ten megabytes.
    for (let i = 0; i < files.length; i += 4) {
      const batch = files.slice(i, i + 4);
      const texts = await Promise.all(batch.map((f) => this.app.vault.cachedRead(f).catch(() => "")));
      batch.forEach((file, j) => {
        const index = parseDataIndex(texts[j]);
        if (!index) return;
        for (const record of index.pins) {
          const path = `${index.folder}/${record.name}.md`;
          entries.set(path, { path, folder: index.folder, record, file: file.path, mtime: file.stat.mtime });
        }
      });
      await new Promise((r) => window.setTimeout(r, 0));
      if (generation !== this.generation) return;
    }
    if (generation !== this.generation) return;
    this.entries = entries;
    this.loading = null;
    this.onLoaded();
  }

  /** The whole note a data pin came from, byte for byte, or null. */
  async noteText(path: string): Promise<string | null> {
    await this.load();
    const entry = this.get(path);
    if (!entry) return null;
    const file = this.app.vault.getAbstractFileByPath(notesFileOf(entry.file));
    if (!(file instanceof TFile)) return null;
    // The notes files are large and read rarely; the last one is kept, parsed, for the next card from the same folder.
    if (this.notesCache?.path !== file.path) this.notesCache = { path: file.path, notes: parseNotesFile(await this.app.vault.cachedRead(file)) };
    const text = this.notesCache.notes[entry.record.name];
    return typeof text === "string" ? text : null;
  }

  private notesCache: { path: string; notes: Record<string, unknown> } | null = null;
}
