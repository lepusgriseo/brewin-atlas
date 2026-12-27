// The only relations file that touches the vault: gathers records, keeps the saved index up to date.
//
// Building and updating happen on a computer; a phone only reads the files the computer wrote.

import { App, Notice, Platform, TFile, TFolder, Vault, getLinkpath, normalizePath, parseYaml } from "obsidian";

import { DATA_DIR, isIndexFile, parseDataIndex } from "../dataPins";
import { notesInAll } from "../notesIn";
import { inScope, scopeFolders } from "../scope";
import { BrewinAtlasSettings } from "../settings";
import { Edge, edgesOf, organisationNames, Resolver } from "./extract";
import { folderFiles } from "./files";
import { Group, IndexFiles, IndexMeta, RelationIndex } from "./relationIndex";
import { parseVocabulary, Vocabulary, yamlBlocks } from "./vocabulary";

/** Changed records beyond this are quicker to rebuild than to patch. */
const REBUILD_PAST = 5000;

/** What the index was made from, so a later start can tell what has changed. Never read on a phone. */
interface Sources {
  notes: Record<string, number>;
  data: Record<string, { mtime: number; paths: string[] }>;
}

interface DataRead {
  path: string;
  fm: Record<string, unknown>;
}

export interface Loaded {
  meta: IndexMeta;
  /** Forward and inverse names, for labels. */
  types: string[];
  inverses: string[];
}

const breathe = (): Promise<void> => new Promise((r) => window.setTimeout(r, 0));

export class RelationService {
  private index: RelationIndex;
  private files: IndexFiles;
  private queued = new Set<string>();
  private timer: number | null = null;
  /** Builds and updates run one at a time. */
  private chain: Promise<void> = Promise.resolve();
  private sources: Sources | null = null;
  private lookup: { paths: Map<string, string>; names: Map<string, string>; organisations: Map<string, string> } | null = null;
  private building = false;

  constructor(
    private app: App,
    private settings: () => BrewinAtlasSettings,
    dir: string
  ) {
    this.files = folderFiles(app, dir);
    this.index = new RelationIndex(this.files, breathe);
  }

  /** The saved index, or null when none has been built here. */
  async open(): Promise<Loaded | null> {
    const meta = await this.index.meta();
    return meta ? { meta, types: meta.types, inverses: meta.inverses } : null;
  }

  groups(id: string, limit: number): Promise<Group[]> {
    return this.index.groups(id, limit);
  }

  /** Everything reachable from `starts` by the named relations, the starts included. Null without an index. */
  async reach(starts: string[], hops: { type: string; dir: 0 | 1 }[], depth: number): Promise<Set<string> | null> {
    const meta = await this.index.meta();
    if (!meta) return null;
    const follow = hops.map((h) => ({ type: meta.types.indexOf(h.type), dir: h.dir })).filter((h) => h.type >= 0);
    const seen = new Set(starts);
    let edge = starts;
    for (let step = 0; step < depth && edge.length; step++) {
      const next: string[] = [];
      let n = 0;
      for (const id of edge) {
        for (const h of follow) {
          for (const other of await this.index.neighbours(id, h.type, h.dir)) {
            if (seen.has(other)) continue;
            seen.add(other);
            next.push(other);
          }
        }
        if (++n % 500 === 0) await breathe();
      }
      edge = next;
    }
    return seen;
  }

  /** Relation counts per record, or null without an index. "Where it is" is the vocabulary's `located-in`. */
  async degrees(): Promise<Map<string, { relations: number; placeOnly: boolean }> | null> {
    const meta = await this.index.meta();
    return meta ? this.index.degrees(meta.types.indexOf("located-in")) : null;
  }

  private async vocabulary(): Promise<{ vocab: Vocabulary; rules: string } | null> {
    const file = this.app.metadataCache.getFirstLinkpathDest(this.settings().relationsNote, "");
    if (!file) return null;
    const blocks = yamlBlocks(await this.app.vault.cachedRead(file));
    const vocab = parseVocabulary(blocks.map((b) => parseYaml(b) as unknown));
    // The suffix marks how names are resolved: an index built before aliases counted is out of date.
    return vocab ? { vocab, rules: `${blocks.join("")}\naliases` } : null;
  }

  /** The organisation notes, as the schema note names their folders: title, aliases and the country they give. */
  async organisationNotes(): Promise<{ path: string; name: string; aliases: string[]; country?: string }[]> {
    const rules = await this.vocabulary();
    if (!rules) return [];
    return notesInAll(this.app, rules.vocab.plain.organisationFolders).map((file) => {
      const fm = this.frontmatter(file);
      const raw: unknown = fm.aliases;
      const aliases = (Array.isArray(raw) ? raw : [raw]).filter((a): a is string => typeof a === "string");
      const c = Object.entries(fm).find(([k]) => k.toLowerCase() === "country")?.[1];
      const first: unknown = Array.isArray(c) ? c[0] : c;
      return { path: file.path, name: file.basename, aliases, ...(typeof first === "string" ? { country: first.replace(/^\[\[|\]\]$/g, "").split("|").pop() } : {}) };
    });
  }

  private scope(): string[] {
    return scopeFolders(this.settings());
  }

  private dataFiles(): TFile[] {
    const root = normalizePath(`${this.settings().atlasFolder.replace(/\/+$/, "")}/${DATA_DIR}`);
    const folder = this.app.vault.getAbstractFileByPath(root);
    const out: TFile[] = [];
    if (folder instanceof TFolder) {
      Vault.recurseChildren(folder, (f) => {
        if (f instanceof TFile && isIndexFile(f.path, root)) out.push(f);
      });
    }
    return out;
  }

  private async readData(file: TFile): Promise<DataRead[]> {
    const parsed = parseDataIndex(await this.app.vault.cachedRead(file));
    if (!parsed) return [];
    return parsed.pins.map((p) => ({ path: `${parsed.folder}/${p.name}.md`, fm: p.fm }));
  }

  private isNote(path: string): boolean {
    return this.app.vault.getAbstractFileByPath(path) instanceof TFile;
  }

  /** How a link target or a plain name finds a data record, which Obsidian knows nothing about. */
  private makeLookup(vocab: Vocabulary, paths: Iterable<string>): void {
    const lookup = { paths: new Map<string, string>(), names: new Map<string, string>(), organisations: new Map<string, string>() };
    for (const path of paths) {
      const lower = path.toLowerCase();
      const name = lower.slice(lower.lastIndexOf("/") + 1, -3);
      lookup.paths.set(lower, path);
      if (!lookup.names.has(name)) lookup.names.set(name, path);
    }
    lookup.organisations = organisationNames(this.organisations(vocab, paths));
    this.lookup = lookup;
  }

  private organisations(vocab: Vocabulary, paths: Iterable<string>): { path: string; name: string; aliases: string[] }[] {
    const out: { path: string; name: string; aliases: string[] }[] = [];
    for (const path of paths) {
      if (!vocab.plain.organisationFolders.some((f) => path.startsWith(f + "/"))) continue;
      const file = this.app.vault.getAbstractFileByPath(path);
      const raw: unknown = file instanceof TFile ? this.frontmatter(file).aliases : undefined;
      const aliases = (Array.isArray(raw) ? raw : [raw]).filter((a): a is string => typeof a === "string");
      out.push({ path, name: path.slice(path.lastIndexOf("/") + 1, -3), aliases });
    }
    return out;
  }

  private allPaths(sources: Sources): string[] {
    return [...Object.keys(sources.notes), ...Object.values(sources.data).flatMap((d) => d.paths)];
  }

  private resolver(): Resolver {
    const lookup = this.lookup!;
    return {
      link: (target, sourcePath) => {
        const hit = this.app.metadataCache.getFirstLinkpathDest(getLinkpath(target), sourcePath);
        if (hit) return hit.path;
        const lower = `${target.toLowerCase()}.md`;
        return lookup.paths.get(lower) ?? lookup.names.get(lower.slice(lower.lastIndexOf("/") + 1, -3)) ?? null;
      },
      organisation: (name) => lookup.organisations.get(name.toLowerCase()) ?? null,
    };
  }

  private frontmatter(file: TFile): Record<string, unknown> {
    return (this.app.metadataCache.getFileCache(file)?.frontmatter ?? {});
  }

  private serial(job: () => Promise<void>): Promise<void> {
    this.chain = this.chain.then(job).catch((err) => {
      console.error("Brewin Atlas: relation index", err);
      new Notice(`Brewin Atlas: the relation index could not be written — ${String(err)}`);
    });
    return this.chain;
  }

  rebuild(): Promise<void> {
    if (this.building) return this.chain;
    this.building = true;
    return this.serial(() => this.build()).finally(() => (this.building = false));
  }

  private async build(): Promise<void> {
    const rules = await this.vocabulary();
    if (!rules) {
      new Notice(`Brewin Atlas: no relation types found in the note "${this.settings().relationsNote}".`);
      return;
    }
    const note = new Notice("Relation index: reading records…", 0);
    try {
      const sources: Sources = { notes: {}, data: {} };
      const notes = notesInAll(this.app, this.scope());
      for (const f of notes) sources.notes[f.path] = f.stat.mtime;
      const data: DataRead[] = [];
      for (const file of this.dataFiles()) {
        const records = await this.readData(file);
        sources.data[file.path] = { mtime: file.stat.mtime, paths: records.map((r) => r.path) };
        data.push(...records);
        await breathe();
      }
      this.makeLookup(rules.vocab, this.allPaths(sources));
      const resolve = this.resolver();

      const stated = new Map<string, Edge[]>();
      let warnings = 0;
      let done = 0;
      const take = async (path: string, fm: Record<string, unknown>): Promise<void> => {
        const got = edgesOf(path, fm, rules.vocab, resolve);
        warnings += got.warnings.length;
        if (got.edges.length) stated.set(path, got.edges);
        if (++done % 2000 === 0) {
          note.setMessage(`Relation index: ${done.toLocaleString()} records read…`);
          await breathe();
        }
      };
      for (const f of notes) await take(f.path, this.frontmatter(f));
      // A note at the same path wins over the data record.
      for (const r of data) if (!sources.notes[r.path] && !this.isNote(r.path)) await take(r.path, r.fm);

      note.setMessage("Relation index: saving…");
      const meta = await this.index.build(stated, {
        types: rules.vocab.types,
        inverses: rules.vocab.inverses,
        built: new Date().toISOString(),
        rules: rules.rules,
      });
      await this.saveSources(sources);
      new Notice(
        `Relation index built: ${meta.edges.toLocaleString()} relations from ${done.toLocaleString()} records` +
          (warnings ? `, ${warnings.toLocaleString()} entries not read.` : ".")
      );
    } finally {
      note.hide();
    }
  }

  private async saveSources(sources: Sources): Promise<void> {
    this.sources = sources;
    await this.files.write("sources.json", JSON.stringify(sources));
  }

  private async loadSources(): Promise<Sources | null> {
    if (this.sources) return this.sources;
    const text = await this.files.read("sources.json");
    this.sources = text ? (JSON.parse(text) as Sources) : null;
    return this.sources;
  }

  /** A note or data file was changed, added or removed: take it in shortly. */
  touch(path: string): void {
    if (!Platform.isDesktopApp) return;
    if (!inScope(path, this.scope()) || !(path.endsWith(".md") || path.endsWith(".json"))) return;
    this.queued.add(path);
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, 4000);
  }

  stop(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
  }

  private flush(): Promise<void> {
    return this.serial(async () => {
      const paths = [...this.queued];
      this.queued.clear();
      await this.apply(paths);
    });
  }

  /** After a start: take in whatever changed while the plugin was not running. */
  catchUp(): Promise<void> {
    if (!Platform.isDesktopApp) return Promise.resolve();
    return this.serial(async () => {
      if (!(await this.index.meta())) return;
      const sources = await this.loadSources();
      if (!sources) return;
      const changed: string[] = [];
      const notes = notesInAll(this.app, this.scope());
      const present = new Set(notes.map((f) => f.path));
      for (const f of notes) if (sources.notes[f.path] !== f.stat.mtime) changed.push(f.path);
      for (const path of Object.keys(sources.notes)) if (!present.has(path)) changed.push(path);
      const data = this.dataFiles();
      const files = new Set(data.map((f) => f.path));
      for (const f of data) if (sources.data[f.path]?.mtime !== f.stat.mtime) changed.push(f.path);
      for (const path of Object.keys(sources.data)) if (!files.has(path)) changed.push(path);
      await this.apply(changed);
    });
  }

  private async apply(paths: string[]): Promise<void> {
    const meta = await this.index.meta();
    const sources = meta && paths.length ? await this.loadSources() : null;
    if (!meta || !sources) return;
    const rules = await this.vocabulary();
    if (!rules || rules.rules !== meta.rules) {
      new Notice("Brewin Atlas: the relation rules changed. Run “Rebuild the relation index”.");
      return;
    }
    if (paths.length > REBUILD_PAST) return this.build();

    /** path → its frontmatter now, or null when it is gone. */
    const records = new Map<string, Record<string, unknown> | null>();
    const gone: string[] = [];
    for (const path of paths) {
      if (path.endsWith(".json")) {
        const file = this.app.vault.getAbstractFileByPath(path);
        const before = sources.data[path]?.paths ?? [];
        const now = file instanceof TFile && sources.data[path]?.mtime !== file.stat.mtime ? await this.readData(file) : null;
        if (file instanceof TFile && !now) continue;
        for (const r of now ?? []) if (!this.isNote(r.path)) records.set(r.path, r.fm);
        const kept = new Set((now ?? []).map((r) => r.path));
        for (const p of before) if (!kept.has(p) && !this.isNote(p)) records.set(p, null);
        if (file instanceof TFile) sources.data[path] = { mtime: file.stat.mtime, paths: [...kept] };
        else delete sources.data[path];
      } else {
        const file = this.app.vault.getAbstractFileByPath(path);
        if (file instanceof TFile) {
          if (sources.notes[path] === file.stat.mtime) continue;
          records.set(path, this.frontmatter(file));
          sources.notes[path] = file.stat.mtime;
        } else if (path in sources.notes) {
          delete sources.notes[path];
          gone.push(path);
        }
      }
    }
    // A removed note may leave a data record behind it.
    for (const path of gone) {
      const file = Object.entries(sources.data).find(([, d]) => d.paths.includes(path))?.[0];
      const data = file ? this.app.vault.getAbstractFileByPath(file) : null;
      records.set(path, data instanceof TFile ? ((await this.readData(data)).find((r) => r.path === path)?.fm ?? null) : null);
    }
    if (records.size > REBUILD_PAST) return this.build();
    if (!records.size) return;

    this.makeLookup(rules.vocab, this.allPaths(sources));
    const resolve = this.resolver();
    const changes = new Map<string, Edge[]>();
    for (const [path, fm] of records) changes.set(path, fm ? edgesOf(path, fm, rules.vocab, resolve).edges : []);
    await this.index.update(changes);
    await this.saveSources(sources);
  }
}
