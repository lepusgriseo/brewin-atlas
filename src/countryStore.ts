// Reads the population and GDP files the first time something asks for them, so that starting Obsidian costs nothing more.

import { App, normalizePath, TAbstractFile, TFile } from "obsidian";

import { Figures, parse } from "./countryFigures";

const FILES = [{ name: "population.json" }, { name: "gdp.json" }, { name: "former.json", former: true }];

export class CountryStore {
  private held: Promise<Figures | null> | null = null;
  /** The figures once read, for what is drawn too often to wait. */
  ready: Figures | null = null;

  constructor(
    private app: App,
    private folder: () => string
  ) {}

  /** The figures, or null when the folder holds none. */
  get(): Promise<Figures | null> {
    this.held ??= this.load();
    return this.held;
  }

  private async load(): Promise<Figures | null> {
    try {
      return (this.ready = await this.read());
    } catch {
      // A failed read is not kept, or one bad moment would last until the app is restarted.
      this.held = null;
      return null;
    }
  }

  /** Read them again next time, when one of the files has changed. */
  changed(file: TAbstractFile): void {
    if (this.paths().some((p) => p.path === file.path)) this.drop();
  }

  drop(): void {
    this.held = null;
    this.ready = null;
  }

  private paths(): { path: string; former?: boolean }[] {
    const folder = this.folder().trim();
    return folder ? FILES.map((f) => ({ path: normalizePath(`${folder}/${f.name}`), former: f.former })) : [];
  }

  private async read(): Promise<Figures | null> {
    const found = this.paths().flatMap((p) => {
      const file = this.app.vault.getAbstractFileByPath(p.path);
      return file instanceof TFile ? [{ file, former: p.former }] : [];
    });
    if (!found.length) return null;
    return parse(await Promise.all(found.map(async (f) => ({ text: await this.app.vault.read(f.file), former: f.former }))));
  }
}
