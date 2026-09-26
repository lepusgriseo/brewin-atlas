import { App, SuggestModal, TFile } from "obsidian";
import { inExcludedFolder } from "./graph";
import { shortestPath } from "./paths";
import { RankHit, RankItem, rankItems } from "./rank";
import type { ConnectionsController } from "./controller";
import { NodeId } from "./types";

/**
 * Search, ranked by how close each hit is to the note you're already in.
 *
 * The distances come from a single Dijkstra run when the palette opens and are reused for every
 * keystroke — recomputing per keystroke would be pointless, since the origin doesn't move.
 */
export class ConnectionSearchModal extends SuggestModal<RankHit<RankItem>> {
  private readonly items: RankItem[] = [];
  private readonly hops = new Map<NodeId, number>();

  constructor(
    app: App,
    private readonly plugin: ConnectionsController,
    private readonly origin: string | null
  ) {
    super(app);
    this.setPlaceholder(origin ? "Search — results near this note rank higher…" : "Search notes…");
    this.limit = plugin.settings.searchLimit;

    for (const file of app.vault.getMarkdownFiles()) {
      if (inExcludedFolder(file.path, plugin.settings.excludedFolders)) continue;
      this.items.push({ path: file.path, title: file.basename, folder: file.parent?.path ?? "" });
    }
    if (origin) this.computeHops(origin);
  }

  /** Hop counts from the origin to everything reachable, at the settings' hop limit. */
  private computeHops(origin: string): void {
    const graph = this.plugin.graphStore.getGraph();
    if (!graph.nodes.has(origin)) return;
    for (const item of this.items) {
      if (item.path === origin) {
        this.hops.set(item.path, 0);
        continue;
      }
      const path = shortestPath(graph, origin, item.path, { ...this.plugin.settings, maxHops: 3 });
      if (path) this.hops.set(item.path, path.steps.length);
    }
  }

  getSuggestions(query: string): RankHit<RankItem>[] {
    return rankItems(
      this.items,
      query,
      (path) => this.hops.get(path) ?? null,
      this.plugin.settings.graphBoost,
      this.plugin.settings.searchLimit
    );
  }

  renderSuggestion(hit: RankHit<RankItem>, el: HTMLElement): void {
    el.createDiv({ text: hit.item.title });
    const meta = el.createDiv({ cls: "brewin-links-suggest-path" });
    meta.createSpan({ text: hit.item.folder });
    if (hit.hops !== null && hit.hops > 0) {
      meta.createSpan({ cls: "brewin-links-hops", text: ` · ${hit.hops} hop${hit.hops === 1 ? "" : "s"} away` });
    } else if (hit.hops === 0) {
      meta.createSpan({ cls: "brewin-links-hops", text: " · this note" });
    }
  }

  onChooseSuggestion(hit: RankHit<RankItem>): void {
    const file = this.app.vault.getAbstractFileByPath(hit.item.path);
    if (file instanceof TFile) void this.app.workspace.getLeaf(false).openFile(file);
  }
}
