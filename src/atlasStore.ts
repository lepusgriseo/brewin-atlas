// The one file that turns Obsidian's metadata cache into the plain snapshot everything else
// consumes. Nothing downstream imports `App` or `TFile`, which is what keeps the rest of the
// plugin testable against literal fixtures.

import { pinState } from "./pinState";
import { App, CachedMetadata, TFile, getAllTags } from "obsidian";

import { deriveCategory } from "./categories";
import { parseCoord } from "./coords";
import { fieldNameOf, isWellFormedTag, normalizeLinkpath } from "./frontmatter";
import { kindShown } from "./layers";
import { pinRoots, rootOf } from "./pinRoots";
import { BrewinAtlasSettings } from "./settings";
import { AtlasInput, LinkValue, NoteInput, Pin } from "./types";
import { notesInAll } from "./notesIn";
import { DataPinSource } from "./dataSource";
import { FrontmatterLink, frontmatterLinks, tagsOf } from "./dataPins";

export interface AtlasSnapshot {
  input: AtlasInput;
  pins: Pin[];
  /** Notes in scope that produced no pin, with the reason. Feeds the health panel. */
  rejected: { path: string; title: string; reason: string; raw: string }[];
}


/**
 * A note whose outgoing links are resolved only when something reads them — the relations graph and the health
 * report do; drawing the map does not. Resolving them for a quarter of a million notes on every build cost about
 * 0.2 s that a plain map never used.
 */
class StoreNote implements NoteInput {
  path: string;
  title: string;
  folder: string;
  rawLocation: unknown;
  requiresLocation?: boolean;
  tags: string[];
  rawTags: unknown;
  fields: Map<string, LinkValue[]>;
  private linksMemo: string[] | undefined;
  private danglingMemo: string[] | undefined;

  constructor(
    base: Omit<NoteInput, "links" | "danglingLinks">,
    private readLinks: () => string[],
    private readDangling: () => string[]
  ) {
    this.path = base.path;
    this.title = base.title;
    this.folder = base.folder;
    this.rawLocation = base.rawLocation;
    this.requiresLocation = base.requiresLocation;
    this.tags = base.tags;
    this.rawTags = base.rawTags;
    this.fields = base.fields;
  }

  get links(): string[] {
    return (this.linksMemo ??= this.readLinks());
  }

  get danglingLinks(): string[] {
    return (this.danglingMemo ??= this.readDangling());
  }
}
export class AtlasStore {
  private cache: AtlasSnapshot | null = null;
  /** What the last full build took, in ms. The plugin spaces refreshes out by it. */
  lastBuildMs = 0;
  /** Told of every finished build. */
  onBuilt: ((snapshot: AtlasSnapshot) => void) | null = null;
  /** Link targets resolved during one build, by source folder: every note in `Hydropower/Germany` names `[[Germany]]`. */
  private resolved = new Map<string, string | null>();

  constructor(
    private app: App,
    private settings: BrewinAtlasSettings,
    /** Pins kept as data rather than notes. Without one (tests, fixtures) the store reads notes only. */
    private data: DataPinSource | null = null
  ) {}

  /** A build under way: in slices while the app goes on, or finished on the spot by whoever cannot wait. */
  private run: Generator<void, AtlasSnapshot, void> | null = null;
  private spent = 0;
  private preparing: Promise<void> | null = null;

  /** Drops the cached snapshot. Cheap — the rebuild reads metadata, never file contents. */
  markDirty(): void {
    this.cache = null;
    this.run = null;
  }

  isReady(): boolean {
    return this.cache !== null;
  }

  isPreparing(): boolean {
    return this.preparing !== null;
  }

  snapshot(): AtlasSnapshot {
    this.advance(Infinity);
    return this.cache!;
  }

  /** Work on the build for about `ms`. */
  private advance(ms: number): void {
    if (this.cache) return;
    if (!this.run) {
      // A build that cannot wait goes ahead without the data pins; the source calls back when they are read.
      if (this.data && !this.data.isLoaded()) void this.data.load();
      this.resolved.clear();
      this.spent = 0;
      this.run = this.steps();
    }
    const start = performance.now();
    for (;;) {
      const step = this.run.next();
      const took = performance.now() - start;
      if (step.done) {
        this.cache = step.value;
        this.run = null;
        this.resolved.clear();
        this.lastBuildMs = this.spent + took;
        this.onBuilt?.(step.value);
        return;
      }
      if (took >= ms) {
        this.spent += took;
        return;
      }
    }
  }

  /**
   * Build the snapshot a little at a time, so a phone reading a quarter of a million notes still scrolls and draws
   * meanwhile. Resolves once there is one.
   */
  prepare(): Promise<void> {
    if (this.cache) return Promise.resolve();
    this.preparing ??= (async () => {
      try {
        // Waiting for the data files first draws the map once, with everything, rather than twice.
        if (this.data && !this.data.isLoaded()) await this.data.load();
        while (!this.cache) {
          this.advance(12);
          if (!this.cache) await new Promise((r) => window.setTimeout(r, 0));
        }
      } finally {
        this.preparing = null;
      }
    })();
    return this.preparing;
  }

  /**
   * Obsidian's resolver, remembered for the length of one build. Resolution depends on the link and
   * on the source note's folder (a tie goes to the nearest note), so that pair is the key.
   */
  private dest(link: string, sourcePath: string): string | null {
    const key = sourcePath.slice(0, sourcePath.lastIndexOf("/") + 1) + "\u0000" + link;
    let hit = this.resolved.get(key);
    if (hit === undefined) {
      hit = this.app.metadataCache.getFirstLinkpathDest(link, sourcePath)?.path ?? null;
      this.resolved.set(key, hit);
    }
    return hit;
  }

  private *steps(): Generator<void, AtlasSnapshot, void> {
    const roots = pinRoots(this.settings.atlasFolder, this.settings.pinFolders);
    const notes: NoteInput[] = [];
    const pins: Pin[] = [];
    const rejected: AtlasSnapshot["rejected"] = [];
    const seen = new Set<string>();

    let n = 0;
    for (const file of notesInAll(this.app, roots)) {
      if (++n % 200 === 0) yield;
      const hit = rootOf(file.path, roots, this.settings.atlasFolder);
      if (!hit || seen.has(file.path)) continue;
      seen.add(file.path);

      const cache = this.app.metadataCache.getFileCache(file);
      if (!cache) continue;

      const fm = cache.frontmatter ?? {};
      const relative = file.path.slice(hit.root.length + 1);
      const slash = relative.lastIndexOf("/");
      const folder = slash >= 0 ? relative.slice(0, slash) : "";

      // `getAllTags` returns tags with a leading '#', from frontmatter and body alike.
      const allTags = (getAllTags(cache) ?? []).map((t) => t.replace(/^#/, ""));
      const tags = allTags.filter(isWellFormedTag);

      const note: NoteInput = new StoreNote(
        {
          path: file.path,
          title: file.basename,
          folder,
          rawLocation: fm[this.settings.locationField],
          requiresLocation: hit.strict,
          tags,
          rawTags: fm.tags,
          fields: this.readFields(cache.frontmatterLinks, file.path),
        },
        () => this.linksExcludingHierarchy(cache, file),
        () => Object.keys(this.app.metadataCache.unresolvedLinks[file.path] ?? {})
      );
      notes.push(note);

      // A pin-folder note with no `location:` key at all is a MOC or sub-region page, not a
      // broken place — skip it silently. The strict atlas folder still flags an absent field,
      // because every note there is meant to be somewhere. The root's own folder note is exempt
      // for the same reason, even under the strict root: it indexes the folder, it is not in it.
      if ((!hit.strict || hit.folderNote) && note.rawLocation == null) continue;

      const parsed = parseCoord(note.rawLocation);
      if (!parsed.ok) {
        rejected.push({ path: file.path, title: file.basename, reason: parsed.reason, raw: parsed.raw });
        continue;
      }

      const category = deriveCategory(note, this.settings.categories);
      if (!kindShown(category, this.settings.layerFamilies)) continue;

      pins.push({
        path: note.path,
        title: note.title,
        coord: parsed.coord,
        category,
        tags: note.tags,
        fields: note.fields,
        state: pinState(fm.Status ?? fm.status),
        frontmatter: fm,
      });
    }

    // Pins kept as data. A note at the same path wins: it is what "Make a note" leaves behind.
    const atlas = this.settings.atlasFolder.replace(/\/+$/, "");
    for (const entry of this.data?.all() ?? []) {
      if (++n % 200 === 0) yield;
      if (seen.has(entry.path)) continue;
      seen.add(entry.path);
      const fm = entry.record.fm;
      const fl = frontmatterLinks(fm);
      const tags = tagsOf(fm).filter(isWellFormedTag);
      const note: NoteInput = new StoreNote(
        {
          path: entry.path,
          title: entry.record.name,
          folder: entry.folder.startsWith(atlas + "/") ? entry.folder.slice(atlas.length + 1) : entry.folder,
          rawLocation: fm[this.settings.locationField],
          requiresLocation: true,
          tags,
          rawTags: fm.tags,
          fields: this.readFields(fl, entry.path),
        },
        () => this.dataLinks(fl, entry.record.links, entry.path).links,
        () => this.dataLinks(fl, entry.record.links, entry.path).dangling
      );
      notes.push(note);
      const parsed = parseCoord(note.rawLocation);
      if (!parsed.ok) {
        rejected.push({ path: entry.path, title: entry.record.name, reason: parsed.reason, raw: parsed.raw });
        continue;
      }
      const category = deriveCategory(note, this.settings.categories);
      if (!kindShown(category, this.settings.layerFamilies)) continue;
      pins.push({
        path: entry.path,
        title: entry.record.name,
        coord: parsed.coord,
        category,
        tags,
        fields: note.fields,
        state: pinState(fm.Status ?? fm.status),
        frontmatter: fm,
        data: true,
      });
    }

    return { input: { notes, entityNotes: this.entityNotesInScope() }, pins, rejected };
  }

  /**
   * Company-register notes, scanned for the graph only — never for pins, so they cannot become
   * places or trip the health report's "missing coordinates" check the way an atlas note would.
   */
  private entityNotesInScope(): NoteInput[] {
    const pinned = new Set(pinRoots(this.settings.atlasFolder, this.settings.pinFolders));
    const roots = this.settings.entityFolders
      .map((f) => f.replace(/\/+$/, ""))
      .filter((f) => f.length > 0 && !pinned.has(f));
    if (roots.length === 0) return [];

    const single = roots
      .map((root) => this.app.vault.getAbstractFileByPath(root))
      .filter((f): f is TFile => f instanceof TFile && f.extension === "md");
    const files = [...new Map([...notesInAll(this.app, roots), ...single].map((f) => [f.path, f])).values()];

    return files.map((file) => {
      const cache = this.app.metadataCache.getFileCache(file);
      return {
        path: file.path,
        title: file.basename,
        folder: "",
        rawLocation: undefined,
        tags: [],
        rawTags: undefined,
        fields: new Map(),
        links: this.linksExcludingHierarchy(cache, file),
        danglingLinks: Object.keys(this.app.metadataCache.unresolvedLinks[file.path] ?? {}),
      };
    });
  }

  /**
   * Outgoing resolved links, minus the note's own hierarchy-field target (`up:`, typically).
   *
   * Every note in scope points `up:` at one shared MOC, so leaving it in would make every note
   * look "linked to something" regardless of whether it relates to anything else at all — which
   * is exactly the wrong answer for an entity folder's ownership-chain pass (they would all
   * bridge through the one hub they share) and for the health report's "no wikilinks" check
   * (see `health.ts`), which would otherwise never fire.
   */
  private linksExcludingHierarchy(cache: CachedMetadata | null, file: TFile): string[] {
    const hierarchyTarget = (cache?.frontmatterLinks ?? [])
      .filter((l) => fieldNameOf(l.key) === this.settings.hierarchyField)
      .map((l) => this.dest(l.link, file.path))
      .find((p): p is string => !!p);

    return Object.keys(this.app.metadataCache.resolvedLinks[file.path] ?? {}).filter(
      (p) => p !== hierarchyTarget
    );
  }

  /**
   * A data pin's outgoing links, as a note's would be: frontmatter links and body links, resolved, minus the
   * hierarchy field's target; and the ones that resolve to nothing.
   */
  private dataLinks(fl: FrontmatterLink[], body: string[] | undefined, sourcePath: string): { links: string[]; dangling: string[] } {
    const links = new Set<string>();
    const dangling = new Set<string>();
    const add = (link: string) => {
      const dest = this.app.metadataCache.getFirstLinkpathDest(link, sourcePath)?.path ?? null;
      if (dest) links.add(dest);
      else dangling.add(link);
    };
    for (const l of fl) if (fieldNameOf(l.key) !== this.settings.hierarchyField) add(l.link);
    for (const l of body ?? []) add(l);
    const up = fl.find((l) => fieldNameOf(l.key) === this.settings.hierarchyField);
    const upDest = up ? this.app.metadataCache.getFirstLinkpathDest(up.link, sourcePath)?.path : null;
    if (upDest) links.delete(upDest);
    return { links: [...links], dangling: [...dangling] };
  }

  /**
   * Read link-valued frontmatter into `field → values`.
   *
   * Nearly every one of these targets is missing from the vault — only `Australia.md` exists out
   * of 149 `Country` links — so a value whose `path` is null is the norm here, not an error.
   */
  private readFields(
    links: { key: string; link: string; displayText?: string }[] | undefined,
    sourcePath: string
  ): Map<string, LinkValue[]> {
    const out = new Map<string, LinkValue[]>();
    for (const fl of links ?? []) {
      const field = fieldNameOf(fl.key);
      // `tags.0` reaches us when a wikilink was typed into the tags list. That is a data fault,
      // reported by the health panel, and must not become a facet.
      if (field === "tags") continue;

      const key = normalizeLinkpath(fl.link);
      if (key === "") continue;

      const bucket = out.get(field) ?? [];
      if (!bucket.some((v) => v.key === key)) {
        bucket.push({
          key,
          label: (fl.displayText || fl.link).trim(),
          path: this.dest(fl.link, sourcePath),
        });
      }
      out.set(field, bucket);
    }
    return out;
  }
}
