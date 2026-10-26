import { App, getAllTags, getLinkpath, parseFrontMatterAliases } from "obsidian";
import { buildGraph } from "./graph";
import { ConnectionsSettings } from "./settings";
import { FrontmatterLinkInput, GraphInput, LinkGraph, NoteInput } from "./types";

/**
 * The only file that knows how to turn an `App` into a `GraphInput`.
 *
 * Everything downstream — graph, paths, neighbourhood, suggestions — takes plain data, which is
 * what lets all of it be tested against literal fixtures with no Obsidian mocking.
 *
 * There is no incremental maintenance here: edits just drop the cache and the next read rebuilds.
 * At ~62,000 notes (October 2026) the snapshot is ~0.15–0.3 s and the world graph built from it
 * another ~0.5 s, which is why the map no longer builds it unless a filter reads it.
 */
export class GraphStore {
  private cached: LinkGraph | null = null;

  constructor(
    private readonly app: App,
    private settings: ConnectionsSettings
  ) {}

  /** Settings that change the graph's shape must throw the cached one away. */
  setSettings(settings: ConnectionsSettings): void {
    this.settings = settings;
    this.invalidate();
  }

  invalidate(): void {
    this.cached = null;
  }

  getGraph(): LinkGraph {
    if (!this.cached) this.cached = buildGraph(this.snapshot(), this.settings);
    return this.cached;
  }

  /** True once Obsidian has resolved the link tables — before that they are simply empty. */
  isReady(): boolean {
    return Object.keys(this.app.metadataCache.resolvedLinks).length > 0;
  }

  snapshot(): GraphInput {
    const { metadataCache, vault } = this.app;
    const notes: NoteInput[] = [];

    for (const file of vault.getMarkdownFiles()) {
      const cache = metadataCache.getFileCache(file);
      notes.push({
        path: file.path,
        title: file.basename,
        aliases: cache ? parseFrontMatterAliases(cache.frontmatter) ?? [] : [],
        tags: cache ? (getAllTags(cache) ?? []).map((t) => t.replace(/^#/, "")) : [],
        frontmatterLinks: this.frontmatterLinksOf(cache?.frontmatterLinks, file.path),
        links: Object.keys(metadataCache.resolvedLinks[file.path] ?? {}),
        danglingLinks: Object.keys(metadataCache.unresolvedLinks[file.path] ?? {}),
      });
    }
    return { notes };
  }

  /**
   * Resolve `up:`/`next:`/`related:` links with Obsidian's own resolver — the same one that
   * produced `resolvedLinks`. That is the point: the vault spells the same parent three ways
   * (`[[Routing Protocols]]`, `[[02_Notes/.../Computer Science]]`, `[[…/Networking|Networking]]`)
   * and using any other resolver would let the two layers disagree about what a note's parent is.
   */
  private frontmatterLinksOf(
    links: { key: string; link: string }[] | undefined,
    sourcePath: string
  ): FrontmatterLinkInput[] {
    if (!links?.length) return [];
    return links.map((l) => ({
      // A list-valued field arrives as `related.0`, `related.1` — the field is what matters.
      key: l.key.replace(/\.\d+$/, ""),
      target: this.app.metadataCache.getFirstLinkpathDest(getLinkpath(l.link), sourcePath)?.path ?? null,
      raw: l.link,
    }));
  }
}
