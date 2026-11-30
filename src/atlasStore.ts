// The one file that turns Obsidian's metadata cache into the plain snapshot everything else
// consumes. Nothing downstream imports `App` or `TFile`, which is what keeps the rest of the
// plugin testable against literal fixtures.

import { pinState } from "./pinState";
import { App, CachedMetadata, TFile, getAllTags } from "obsidian";

import { deriveCategory } from "./categories";
import { parseCoord } from "./coords";
import { fieldNameOf, isWellFormedTag, normalizeLinkpath } from "./frontmatter";
import { pinRoots, rootOf } from "./pinRoots";
import { BrewinAtlasSettings } from "./settings";
import { AtlasInput, LinkValue, NoteInput, Pin } from "./types";
import { notesInAll } from "./notesIn";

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
  /** Link targets resolved during one build, by source folder: every note in `Hydropower/Germany` names `[[Germany]]`. */
  private resolved = new Map<string, string | null>();

  constructor(
    private app: App,
    private settings: BrewinAtlasSettings
  ) {}

  /** Drops the cached snapshot. Cheap — the rebuild reads metadata, never file contents. */
  markDirty(): void {
    this.cache = null;
  }

  snapshot(): AtlasSnapshot {
    if (!this.cache) {
      const start = performance.now();
      this.resolved.clear();
      this.cache = this.build();
      this.resolved.clear();
      this.lastBuildMs = performance.now() - start;
    }
    return this.cache;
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

  private build(): AtlasSnapshot {
    const roots = pinRoots(this.settings.atlasFolder, this.settings.pinFolders);
    const notes: NoteInput[] = [];
    const pins: Pin[] = [];
    const rejected: AtlasSnapshot["rejected"] = [];
    const seen = new Set<string>();

    for (const file of notesInAll(this.app, roots)) {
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

      pins.push({
        path: note.path,
        title: note.title,
        coord: parsed.coord,
        category: deriveCategory(note, this.settings.categories),
        tags: note.tags,
        fields: note.fields,
        state: pinState(fm.Status ?? fm.status),
        frontmatter: fm,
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
