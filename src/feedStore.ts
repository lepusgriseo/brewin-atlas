// The one file that turns Obsidian's metadata cache into the plain snapshot everything else
// consumes. Nothing downstream imports `App` or `TFile`, which is what keeps the rest testable.

import { App, TFile, getAllTags } from "obsidian";

import { makeRef, normalizeKey, sourceFromTag } from "./article";
import { isoDate } from "./dates";
import { DIGEST_TAG } from "./digest";
import { EntityIndex } from "./entityIndex";
import { BrewinAtlasSettings } from "./settings";
import { Article, Entity, EntityKind, IntelSnapshot } from "./feedTypes";
import { notesInAll } from "./notesIn";

export class FeedStore {
  private cache: IntelSnapshot | null = null;
  private index: EntityIndex | null = null;

  constructor(
    private app: App,
    private settings: BrewinAtlasSettings
  ) {}

  markDirty(): void {
    this.cache = null;
    this.index = null;
  }

  snapshot(): IntelSnapshot {
    if (!this.cache) this.cache = this.build();
    return this.cache;
  }

  /** Built lazily: 491 names is fast, but only the URL capture ever needs it. */
  entityIndex(): EntityIndex {
    if (!this.index) {
      this.index = new EntityIndex();
      this.index.build(this.snapshot().entities);
    }
    return this.index;
  }

  /**
   * Which entities are linked to each other already, for the co-occurrence filter.
   *
   * Undirected on purpose: if the Kamoto note names Glencore, proposing that Glencore name
   * Kamoto is not a discovery. Same reasoning as brewin-links' `alreadyLinked`.
   */
  linkedPairs(): (a: string, b: string) => boolean {
    const byKey = new Map<string, string>();
    for (const e of this.snapshot().entities) byKey.set(normalizeKey(e.title), e.path);

    const pairs = new Set<string>();
    const resolved = this.app.metadataCache.resolvedLinks;
    for (const [from, targets] of Object.entries(resolved)) {
      for (const to of Object.keys(targets)) {
        pairs.add(from < to ? from + " " + to : to + " " + from);
      }
    }

    return (a, b) => {
      const pa = byKey.get(a);
      const pb = byKey.get(b);
      if (!pa || !pb) return false;
      return pairs.has(pa < pb ? pa + " " + pb : pb + " " + pa);
    };
  }

  private inFolder(path: string, folder: string): boolean {
    const root = folder.replace(/\/+$/, "");
    return path === root + ".md" || path.startsWith(root + "/");
  }

  private build(): IntelSnapshot {
    const articles: Article[] = [];
    const entities: Entity[] = [];
    const malformed: IntelSnapshot["malformed"] = [];

    const folders = [this.settings.feedFolder, ...this.settings.entitySources.map((s) => s.folder)];
    for (const file of notesInAll(this.app, folders, true)) {
      const cache = this.app.metadataCache.getFileCache(file);
      if (!cache) continue;
      const fm = cache.frontmatter ?? {};
      const tags = (getAllTags(cache) ?? []).map((t) => t.replace(/^#/, ""));

      if (this.inFolder(file.path, this.settings.feedFolder)) {
        // A digest is about the feed, not part of it.
        if (tags.includes(DIGEST_TAG)) continue;
        articles.push(this.readArticle(file, fm, tags, malformed));
        continue;
      }

      const kind = this.kindOf(file.path);
      if (kind) {
        entities.push({
          path: file.path,
          title: file.basename,
          aliases: toStrings(fm.aliases ?? fm.alias),
          kind,
          watched: tags.some((t) => t === this.settings.watchTag || t.startsWith(this.settings.watchTag + "/")),
        });
      }
    }

    return { articles, entities, malformed };
  }

  private kindOf(path: string): EntityKind | null {
    // First match wins, so a more specific folder must be listed before a broader one. The
    // Commodities folder sits under Sciences and the Atlas under Resources, so ordering the
    // settings list from narrow to wide is what keeps them apart.
    for (const source of this.settings.entitySources) {
      if (this.inFolder(path, source.folder)) return source.kind;
    }
    return null;
  }

  private readArticle(
    file: TFile,
    fm: Record<string, unknown>,
    tags: string[],
    malformed: IntelSnapshot["malformed"]
  ): Article {
    const links = (this.app.metadataCache.getFileCache(file)?.frontmatterLinks ?? []).filter(
      (fl) => fl.key === this.settings.entityField || fl.key.startsWith(this.settings.entityField + ".")
    );

    const entities = [];
    const seen = new Set<string>();
    for (const fl of links) {
      const key = normalizeKey(fl.link);
      if (key === "" || seen.has(key)) continue;
      seen.add(key);
      entities.push(
        makeRef(fl.displayText || fl.link, this.app.metadataCache.getFirstLinkpathDest(fl.link, file.path)?.path ?? null)
      );
    }

    const published = isoDate(fm.published ?? fm.Published);
    if (fm.published !== undefined && published === null) {
      malformed.push({ path: file.path, title: file.basename, reason: `unreadable date: ${String(fm.published)}` });
    }

    let source: string | null = typeof fm.source === "string" && !fm.source.startsWith("model-generated") ? fm.source : null;
    for (const tag of tags) {
      const fromTag = sourceFromTag(tag, this.settings.sourceTagPrefix);
      if (fromTag) source = fromTag;
    }

    return {
      path: file.path,
      title: typeof fm.title === "string" && fm.title.trim() ? fm.title.trim() : file.basename,
      url: typeof fm.url === "string" && fm.url.trim() ? fm.url.trim() : null,
      published,
      retrieved: isoDate(fm.retrieved),
      source,
      entities,
      tags,
      topics: toStrings(fm.topics ?? fm.topic),
    };
  }
}

function toStrings(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return [];
}
