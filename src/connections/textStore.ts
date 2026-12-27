import { App, TFile, getAllTags, parseFrontMatterAliases } from "obsidian";
import { inExcludedFolder } from "./graph";
import { bodyOf } from "../dataPins";
import { ConnectionsSettings } from "./settings";
import { TfIdfIndex } from "./tfidf";
import { MentionIndex, Mention } from "./titleMentions";
import { noteTerms } from "./tokenize";

/** Yield to the browser between slices; mobile Safari has no requestIdleCallback. */
function whenIdle(fn: () => void): void {
  const ric = (window as unknown as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback;
  if (ric) ric(fn);
  else window.setTimeout(fn, 0);
}

export interface IndexProgress {
  done: number;
  total: number;
  building: boolean;
  ready: boolean;
}

/**
 * The note-text side of the plugin: what words a note uses, and which other notes it names.
 *
 * Unlike the link graph — which is free, because Obsidian has already parsed it — this needs to
 * read every file, so it is built in idle slices after startup and never blocks. Path finding
 * and the neighbourhood panel work fully while this is still running.
 */
export class TextStore {
  private readonly index = new TfIdfIndex();
  private readonly mentions = new MentionIndex();
  private ready = false;
  private building = false;
  private done = 0;
  private total = 0;
  private readonly dirty = new Set<string>();
  private dirtyTimer: number | null = null;

  constructor(
    private readonly app: App,
    private settings: ConnectionsSettings,
    private readonly onProgress: () => void
  ) {}

  setSettings(settings: ConnectionsSettings): void {
    this.settings = settings;
  }

  get progress(): IndexProgress {
    return { done: this.done, total: this.total, building: this.building, ready: this.ready };
  }

  get tfidf(): TfIdfIndex {
    return this.index;
  }

  private inScope(file: TFile): boolean {
    return !inExcludedFolder(file.path, this.settings.excludedFolders);
  }

  /** Read a note and fold it into the index. */
  private async indexFile(file: TFile): Promise<void> {
    const cache = this.app.metadataCache.getFileCache(file);
    const body = await this.app.vault.cachedRead(file);
    // A dated event is all properties: its summary is its text.
    const summary: unknown = cache?.frontmatter?.summary;
    const terms = noteTerms(
      {
        title: file.basename,
        aliases: cache ? parseFrontMatterAliases(cache.frontmatter) ?? [] : [],
        headings: (cache?.headings ?? []).map((h) => h.heading),
        tags: cache ? (getAllTags(cache) ?? []).map((t) => t.replace(/^#/, "")) : [],
        body: typeof summary === "string" ? `${bodyOf(body)}\n${summary}` : body,
      },
      { minTokenLength: this.settings.minTokenLength }
    );
    this.index.setDoc(file.path, terms, this.settings.maxTermsPerNote);
  }

  private addMentionAnchors(file: TFile): void {
    const cache = this.app.metadataCache.getFileCache(file);
    this.mentions.add(
      file.path,
      file.basename,
      cache ? parseFrontMatterAliases(cache.frontmatter) ?? [] : [],
      (term) => this.index.documentFrequency(term),
      this.settings.minTokenLength
    );
  }

  /**
   * Build the whole index in idle slices.
   *
   * Anchors are computed in a second pass, after every document is in: the anchor for a title
   * is its rarest word, and "rarest" is not knowable until the corpus exists. Doing it inline
   * would anchor early notes on whatever happened to look rare at the time.
   */
  async build(): Promise<void> {
    if (this.building) return;
    this.building = true;
    this.ready = false;
    this.done = 0;

    const files = this.app.vault.getMarkdownFiles().filter((f) => this.inScope(f));
    this.total = files.length;
    this.onProgress();

    for (let i = 0; i < files.length; i += this.settings.indexChunkSize) {
      const slice = files.slice(i, i + this.settings.indexChunkSize);
      for (const file of slice) {
        try {
          await this.indexFile(file);
        } catch {
          // A file that can't be read shouldn't abandon the other 2,690.
        }
      }
      this.done = Math.min(i + slice.length, files.length);
      this.onProgress();
      await new Promise<void>((resolve) => whenIdle(resolve));
    }

    for (const file of files) this.addMentionAnchors(file);

    this.building = false;
    this.ready = true;
    this.onProgress();
  }

  /** Queue a note for reindexing. Debounced — a note being typed into fires constantly. */
  markDirty(path: string): void {
    if (!this.ready) return;
    this.dirty.add(path);
    if (this.dirtyTimer !== null) window.clearTimeout(this.dirtyTimer);
    this.dirtyTimer = window.setTimeout(() => void this.flushDirty(), 500);
  }

  private async flushDirty(): Promise<void> {
    this.dirtyTimer = null;
    const paths = [...this.dirty];
    this.dirty.clear();
    for (const path of paths) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile) || !this.inScope(file)) {
        this.forget(path);
        continue;
      }
      try {
        await this.indexFile(file);
        this.addMentionAnchors(file);
      } catch {
        /* leave the previous version indexed rather than dropping the note */
      }
    }
    this.onProgress();
  }

  forget(path: string): void {
    this.index.removeDoc(path);
    this.mentions.remove(path);
  }

  rename(from: string, to: string): void {
    this.index.renameDoc(from, to);
    const file = this.app.vault.getAbstractFileByPath(to);
    this.mentions.remove(from);
    if (file instanceof TFile && this.inScope(file)) this.addMentionAnchors(file);
  }

  /** Notes whose text is most like this one's. */
  similar(path: string, limit: number, exclude?: Set<string>) {
    return this.index.similar(path, limit, exclude);
  }

  /** Notes named in this note's prose but not linked from it. */
  async mentionsIn(file: TFile, exclude?: Set<string>): Promise<Mention[]> {
    if (!this.ready) return [];
    const body = await this.app.vault.cachedRead(file);
    return this.mentions.find(body, file.path, this.settings.minTokenLength, exclude);
  }

  /**
   * Notes that sit between two others by text alone — the fallback when the graph has no route.
   * Scoring on the *weaker* of the two similarities is what makes it find bridges rather than
   * notes that merely look a lot like one end.
   */
  bridges(a: string, b: string, limit: number): { path: string; score: number }[] {
    if (!this.ready) return [];
    const toB = new Map(this.index.similar(b, 200).map((s) => [s.path, s.score]));
    const out: { path: string; score: number }[] = [];
    for (const hit of this.index.similar(a, 200)) {
      const other = toB.get(hit.path);
      if (other === undefined) continue;
      out.push({ path: hit.path, score: Math.min(hit.score, other) });
    }
    return out.sort((x, y) => y.score - x.score || x.path.localeCompare(y.path)).slice(0, limit);
  }
}
