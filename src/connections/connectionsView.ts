import { ItemView, Notice, TFile, WorkspaceLeaf } from "obsidian";
import { whenShown } from "../visibility";
import { isVirtual } from "./graph";
import { disambiguateTitles, pathSummary, pathTokens, reasonText, titleOf } from "./format";
import { Bridge, neighbourCount, neighbourhoodOf } from "./neighbourhood";
import type { ConnectionsController } from "./controller";
import { GraphPath, NodeId, Suggestion } from "./types";
import { runAsync } from "../runAsync";

export const CONNECTIONS_VIEW_TYPE = "brewin-atlas-connections";
/** The view type the standalone Brewin Links plugin used, so saved workspace layouts still open. */
export const LEGACY_CONNECTIONS_VIEW_TYPE = "brewin-links-connections";

/**
 * One view with two tabs rather than two view types — the two are never wanted at the same
 * time, and this keeps the workspace to a single leaf to manage.
 */
export class ConnectionsView extends ItemView {
  private paths: GraphPath[] = [];
  private pathEndpoints: [NodeId, NodeId] | null = null;
  private textBridges: { path: NodeId; score: number }[] = [];
  private searchedHubs = false;
  private showCosts = false;
  /** Suggestions are async, so they are cached per note and rendered when they arrive. */
  private suggestions: { path: string; items: Suggestion[] } | null = null;
  private suggestionsPending: string | null = null;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: ConnectionsController
  ) {
    super(leaf);
  }

  getViewType(): string {
    return CONNECTIONS_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Connections";
  }

  getIcon(): string {
    return "network";
  }

  /** Set when a refresh arrived while the panel was out of sight. */
  stale = false;

  async onOpen(): Promise<void> {
    // The first visit is when a phone starts reading note text (see the controller).
    this.plugin.ensureTextIndex();
    const observer = whenShown(this.containerEl, () => {
      if (!this.stale) return;
      this.stale = false;
      this.render();
    });
    this.register(() => observer.disconnect());
    this.render();
  }

  /** Called by the plugin once a path search has run. */
  showPaths(
    from: NodeId,
    to: NodeId,
    paths: GraphPath[],
    textBridges: { path: NodeId; score: number }[] = [],
    searchedHubs = false
  ): void {
    this.pathEndpoints = [from, to];
    this.paths = paths;
    this.textBridges = textBridges;
    this.searchedHubs = searchedHubs;
    this.plugin.settings.lastTab = "paths";
    void this.plugin.saveSettings();
    this.render();
  }

  render(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("brewin-links");

    this.renderTabs(root);
    if (this.plugin.settings.lastTab === "paths") this.renderPathsTab(root);
    else this.renderNeighbourhoodTab(root);
  }

  private renderTabs(root: HTMLElement): void {
    const tabs = root.createDiv({ cls: "brewin-links-tabs" });
    const tab = (key: "neighbourhood" | "paths", label: string): void => {
      const el = tabs.createEl("button", {
        text: label,
        cls: "brewin-links-tab" + (this.plugin.settings.lastTab === key ? " is-active" : ""),
      });
      el.addEventListener("click", () => {
        this.plugin.settings.lastTab = key;
        void this.plugin.saveSettings();
        this.render();
      });
    };
    tab("neighbourhood", "Neighbourhood");
    tab("paths", "Paths");
  }

  // ── Neighbourhood ──────────────────────────────────────────────────────────

  private renderNeighbourhoodTab(root: HTMLElement): void {
    const file = this.app.workspace.getActiveFile();
    if (!file) {
      root.createDiv({ cls: "brewin-links-empty", text: "Open a note to see what it connects to." });
      return;
    }
    if (!this.plugin.graphStore.isReady()) {
      root.createDiv({ cls: "brewin-links-empty", text: "Indexing the vault…" });
      return;
    }

    const graph = this.plugin.graphStore.getGraph();
    if (!graph.nodes.has(file.path)) {
      root.createDiv({
        cls: "brewin-links-empty",
        text: "This note is outside the connection graph — check the excluded folders in settings.",
      });
      return;
    }

    root.createDiv({ cls: "brewin-links-title", text: titleOf(graph, file.path) });
    const n = neighbourhoodOf(graph, file.path);

    if (n.ancestors.length) {
      const trail = root.createDiv({ cls: "brewin-links-breadcrumb" });
      n.ancestors.forEach((id, i) => {
        if (i > 0) trail.createSpan({ cls: "brewin-links-sep", text: " › " });
        this.noteLink(trail, graph.nodes.get(id)?.title ?? id, id);
      });
    }

    this.section(root, "children", "↓ Children", n.children.length, (body) =>
      this.noteList(body, n.children)
    );
    this.section(root, "outgoing", "→ Outgoing", n.outgoing.length, (body) =>
      this.noteList(body, n.outgoing)
    );
    this.section(root, "backlinks", "← Backlinks", n.backlinks.length, (body) =>
      this.noteList(body, n.backlinks)
    );
    this.section(root, "cocited", "⇄ Co-cited", countBridged(n.coCited), (body) =>
      this.bridgeList(body, n.coCited, (via) => `via missing note "${via}"`)
    );
    this.section(root, "tagged", "# Shared tags", countBridged(n.sharedTags), (body) =>
      this.bridgeList(body, n.sharedTags, (via) => `via #${via}`)
    );
    this.section(root, "broken", "⚠ Broken links", n.broken.length, (body) =>
      this.brokenList(body, n.broken)
    );
    this.renderSuggestions(root, file);

    if (neighbourCount(n) === 0 && n.broken.length === 0) {
      root.createDiv({
        cls: "brewin-links-empty",
        text: "Nothing links here yet. Try Paths to find a route to another note.",
      });
    }

    const actions = root.createDiv({ cls: "brewin-links-actions" });
    const findBtn = actions.createEl("button", { text: "Find path to…" });
    findBtn.addEventListener("click", () => this.plugin.openPathModal(file.path));
  }

  /**
   * Suggestions need the note read off disk, so they arrive after the panel does. The request
   * is fired once per note and the result cached — re-rendering must not re-read the vault.
   */
  private renderSuggestions(root: HTMLElement, file: TFile): void {
    const progress = this.plugin.textStore.progress;
    if (!progress.ready) {
      this.plugin.ensureTextIndex();
      root.createDiv({
        cls: "brewin-links-progress",
        text: progress.building ? `Reading note text… ${progress.done} / ${progress.total}` : "Reading note text…",
      });
      return;
    }

    if (this.suggestions?.path !== file.path) {
      if (this.suggestionsPending !== file.path) {
        this.suggestionsPending = file.path;
        void this.plugin.computeSuggestions(file).then((items) => {
          this.suggestions = { path: file.path, items };
          if (this.suggestionsPending === file.path) this.suggestionsPending = null;
          if (this.app.workspace.getActiveFile()?.path === file.path) this.render();
        });
      }
      root.createDiv({ cls: "brewin-links-progress", text: "Looking for missing links…" });
      return;
    }

    const items = this.suggestions.items;
    const labels = disambiguateTitles(items);
    this.section(root, "suggested", "💡 Suggested links", items.length, (body) => {
      for (const s of items.slice(0, 5)) {
        const row = body.createDiv({ cls: "brewin-links-row" });
        this.noteLink(row, labels.get(s.path) ?? s.title, s.path);
        row.createDiv({ cls: "brewin-links-caption", text: reasonText(s.reasons) });
      }
      const actions = body.createDiv({ cls: "brewin-links-actions" });
      const btn = actions.createEl("button", {
        text: items.length > 5 ? `See all ${items.length} and insert…` : "Review and insert…",
      });
      btn.addEventListener("click", () => void this.plugin.openSuggestions(file));
    });
  }

  private noteList(body: HTMLElement, ids: NodeId[]): void {
    const graph = this.plugin.graphStore.getGraph();
    for (const id of ids) {
      const row = body.createDiv({ cls: "brewin-links-row" });
      this.noteLink(row, titleOf(graph, id), id);
    }
  }

  private bridgeList(body: HTMLElement, bridges: Bridge[], caption: (via: string) => string): void {
    const graph = this.plugin.graphStore.getGraph();
    for (const bridge of bridges) {
      body.createDiv({ cls: "brewin-links-caption", text: caption(bridge.via) });
      for (const id of bridge.notes) {
        const row = body.createDiv({ cls: "brewin-links-row brewin-links-indent" });
        this.noteLink(row, titleOf(graph, id), id);
      }
    }
  }

  private brokenList(body: HTMLElement, broken: string[]): void {
    for (const raw of broken) {
      const row = body.createDiv({ cls: "brewin-links-row" });
      row.createSpan({ cls: "brewin-links-broken", text: raw });
    }
  }

  /** A collapsible section whose open/closed state survives a re-render and a restart. */
  private section(
    root: HTMLElement,
    key: string,
    label: string,
    count: number,
    renderBody: (body: HTMLElement) => void
  ): void {
    if (count === 0) return;
    const open = this.plugin.settings.openSections[key] ?? true;
    const wrapper = root.createDiv({ cls: "brewin-links-section" });
    const header = wrapper.createDiv({ cls: "brewin-links-section-header" });
    header.createSpan({ cls: "brewin-links-chevron", text: open ? "▾" : "▸" });
    header.createSpan({ text: label });
    header.createSpan({ cls: "brewin-links-count", text: String(count) });
    header.addEventListener("click", () => {
      this.plugin.settings.openSections[key] = !open;
      void this.plugin.saveSettings();
      this.render();
    });
    if (open) renderBody(wrapper.createDiv({ cls: "brewin-links-section-body" }));
  }

  // ── Paths ──────────────────────────────────────────────────────────────────

  private renderPathsTab(root: HTMLElement): void {
    const actions = root.createDiv({ cls: "brewin-links-actions" });
    const btn = actions.createEl("button", { cls: "mod-cta", text: "Find path between two notes" });
    btn.addEventListener("click", () => this.plugin.openPathModal(this.app.workspace.getActiveFile()?.path));

    if (!this.pathEndpoints) {
      root.createDiv({
        cls: "brewin-links-empty",
        text: "Pick two notes to see how they connect.",
      });
      return;
    }

    const graph = this.plugin.graphStore.getGraph();
    const [from, to] = this.pathEndpoints;
    root.createDiv({
      cls: "brewin-links-title",
      text: `${titleOf(graph, from)} → ${titleOf(graph, to)}`,
    });

    if (this.paths.length === 0) {
      root.createDiv({
        cls: "brewin-links-empty",
        text: this.searchedHubs
          ? "No route between these notes, even through hub notes."
          : `No route within ${this.plugin.settings.maxHops} hops.`,
      });
      this.renderTextBridges(root, from, to);
      this.renderHubEscape(root, from, to);
      return;
    }

    const toggle = root.createDiv({ cls: "brewin-links-why" });
    const toggleBtn = toggle.createEl("button", { text: this.showCosts ? "hide why" : "why?" });
    toggleBtn.addEventListener("click", () => {
      this.showCosts = !this.showCosts;
      this.render();
    });

    this.paths.forEach((path, i) => {
      const card = root.createDiv({ cls: "brewin-links-path" + (i === 0 ? " is-best" : "") });
      const chips = card.createDiv({ cls: "brewin-links-chips" });
      for (const token of pathTokens(graph, path)) {
        if (token.kind === "node" && token.id && !isVirtual(token.id)) {
          this.noteLink(chips, token.text, token.id, "brewin-links-chip");
        } else if (token.kind === "node") {
          chips.createSpan({ cls: "brewin-links-chip is-virtual", text: token.text });
        } else {
          const conn = chips.createSpan({ cls: "brewin-links-connector", text: token.text });
          if (token.detail) conn.setAttr("aria-label", token.detail);
        }
      }
      card.createDiv({ cls: "brewin-links-summary", text: pathSummary(path) });
      if (this.showCosts) {
        const why = card.createDiv({ cls: "brewin-links-detail" });
        for (const token of pathTokens(graph, path)) {
          if (token.kind === "connector" && token.detail) why.createDiv({ text: `${token.text}  ${token.detail}` });
        }
      }
    });
  }

  /**
   * When the links themselves offer no route, fall back to what the notes talk about. Labelled
   * unambiguously — a text resemblance is a lead, not a connection, and conflating the two
   * would undermine every real route the panel reports.
   */
  private renderTextBridges(root: HTMLElement, from: NodeId, to: NodeId): void {
    if (this.textBridges.length === 0) {
      if (!this.plugin.textStore.progress.ready) {
        root.createDiv({ cls: "brewin-links-progress", text: "Text index still building — try again shortly." });
      }
      return;
    }
    const graph = this.plugin.graphStore.getGraph();
    root.createDiv({ cls: "brewin-links-section-header", text: "No link path — closest by text" });
    const body = root.createDiv({ cls: "brewin-links-section-body" });
    body.createDiv({
      cls: "brewin-links-caption",
      text: "These notes sit between the two by wording alone. Nothing links them yet.",
    });
    for (const bridge of this.textBridges) {
      const row = body.createDiv({ cls: "brewin-links-row" });
      this.noteLink(row, titleOf(graph, bridge.path), bridge.path);
      const insert = row.createEl("button", { cls: "brewin-links-inline-btn", text: "link both" });
      insert.addEventListener("click", () => void this.bridgeBoth(from, to, bridge.path));
    }
  }

  /** Make a suggested text bridge real, by linking it from both endpoints. */
  private async bridgeBoth(from: NodeId, to: NodeId, bridge: NodeId): Promise<void> {
    const a = await this.plugin.linkWriter.insert(from, bridge);
    const b = await this.plugin.linkWriter.insert(to, bridge);
    const written = [a, b].filter((r) => r === "written").length;
    new Notice(written ? `Linked from ${written} note${written === 1 ? "" : "s"}.` : "Both were already linked.");
    this.plugin.refreshViews();
  }

  /**
   * The blocklist keeps routes out of `Days` and `05_Resources`, which is usually right and
   * occasionally the reason there's no answer at all. Say so, and offer the other search.
   */
  private renderHubEscape(root: HTMLElement, from: NodeId, to: NodeId): void {
    if (this.plugin.settings.excludedHubNotes.length === 0 || this.searchedHubs) return;
    const actions = root.createDiv({ cls: "brewin-links-actions" });
    const btn = actions.createEl("button", { text: "Search again, including hub notes" });
    btn.addEventListener("click", () => runAsync(async () => this.plugin.findPaths(from, to, true)));
  }

  // ── Shared ─────────────────────────────────────────────────────────────────

  private noteLink(parent: HTMLElement, label: string, path: NodeId, cls = "brewin-links-link"): void {
    const el = parent.createEl("a", { cls, text: label });
    el.addEventListener("click", (evt) => {
      evt.preventDefault();
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) void this.app.workspace.getLeaf(false).openFile(file);
    });
    // Hand off to Obsidian's own page preview rather than reimplementing it.
    el.addEventListener("mouseover", (event) => {
      this.app.workspace.trigger("hover-link", {
        event,
        source: CONNECTIONS_VIEW_TYPE,
        hoverParent: this,
        targetEl: el,
        linktext: path,
        sourcePath: path,
      });
    });
  }
}

function countBridged(bridges: Bridge[]): number {
  const ids = new Set<NodeId>();
  for (const b of bridges) for (const n of b.notes) ids.add(n);
  return ids.size;
}
