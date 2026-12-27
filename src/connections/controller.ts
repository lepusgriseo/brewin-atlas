import { App, Notice, Platform, Plugin, TFile, WorkspaceLeaf } from "obsidian";
import { isShown } from "../visibility";
import { ConnectionsSettings } from "./settings";
import { GraphStore } from "./graphStore";
import { TextStore } from "./textStore";
import { LinkWriter } from "./linkWriter";
import { CONNECTIONS_VIEW_TYPE, ConnectionsView, LEGACY_CONNECTIONS_VIEW_TYPE } from "./connectionsView";
import { PathModal } from "./pathModal";
import { SuggestionModal } from "./suggestionModal";
import { ConnectionSearchModal } from "./connectionSearchModal";
import { kShortestPaths } from "./paths";
import { alreadyLinked, suggestLinks } from "./suggest";
import { NodeId, Suggestion } from "./types";

/**
 * The whole-vault link finder (formerly the standalone Brewin Links plugin), hosted by Brewin
 * Atlas.
 *
 * It keeps the member names the old plugin class had — `settings`, `graphStore`, `textStore`,
 * `linkWriter`, `saveSettings()`, `refreshViews()` … — because the view and modals were written
 * against them, so they moved over unchanged apart from their type import. Registration goes
 * through the host plugin, and the settings object is the `connections` block inside the host's
 * settings, so one `data.json` holds both.
 */
/** Above this, note text is read when a feature first asks for it rather than at start. */
const STARTUP_INDEX_MAX_NOTES = 10_000;

export class ConnectionsController {
  readonly app: App;
  readonly graphStore: GraphStore;
  readonly textStore: TextStore;
  readonly linkWriter: LinkWriter;
  /** Told as note text is read, and when it all has been. */
  readonly onTextProgress = new Set<() => void>();
  private refreshQueued = false;
  private legacyRegistered = false;

  constructor(
    private readonly host: Plugin,
    public settings: ConnectionsSettings,
    private readonly persist: () => Promise<void>
  ) {
    this.app = host.app;
    this.graphStore = new GraphStore(this.app, settings);
    this.textStore = new TextStore(this.app, settings, () => {
      this.refreshViews();
      for (const tell of this.onTextProgress) tell();
    });
    this.linkWriter = new LinkWriter(this.app, settings);
  }

  /** Views, ribbon, commands and events. Called once from the host's `onload`. */
  register(): void {
    const { host, app } = this;
    host.registerView(CONNECTIONS_VIEW_TYPE, (leaf: WorkspaceLeaf) => new ConnectionsView(leaf, this));
    // A layout saved while Brewin Links was its own plugin names the old view type. Registering
    // that type too lets such a leaf reopen — but only when Links is no longer enabled, since two
    // plugins may not register the same view type.
    const enabled = (app as unknown as { plugins?: { enabledPlugins?: Set<string> } }).plugins?.enabledPlugins;
    if (!enabled?.has("brewin-links")) this.registerLegacyView();
    // No ribbon icon of its own: Atlas has one way in, its home screen, where Connections is a tile.
    this.registerCommands();

    // A vault edit can add or remove a link, so the cached graph is no longer trustworthy.
    // Rebuilding it takes milliseconds; the debounce only avoids doing it once per keystroke.
    host.registerEvent(
      app.metadataCache.on("changed", (file) => {
        this.textStore.markDirty(file.path);
        this.queueRefresh();
      })
    );
    host.registerEvent(app.metadataCache.on("resolved", () => this.queueRefresh()));
    host.registerEvent(app.vault.on("create", () => this.queueRefresh()));
    host.registerEvent(
      app.vault.on("delete", (file) => {
        this.textStore.forget(file.path);
        this.queueRefresh();
      })
    );
    host.registerEvent(
      app.vault.on("rename", (file, oldPath) => {
        this.textStore.rename(oldPath, file.path);
        this.queueRefresh();
      })
    );
    // The neighbourhood tab follows whatever note is in front.
    host.registerEvent(app.workspace.on("file-open", () => this.refreshViews()));
    host.registerEvent(app.workspace.on("active-leaf-change", () => this.refreshViews()));

    // `resolvedLinks` is empty at onload, so the text index waits for Obsidian to finish its
    // own pass before reading the vault. Graph features are live long before this completes.
    // On a phone it waits for first use instead: reading every note at each start costs battery
    // and a sluggish first minute, for similar-notes and text bridges that most visits never open.
    app.workspace.onLayoutReady(() => {
      // In a very large vault reading every note at each start costs more than it gives; it waits for first use.
      const small = app.vault.getMarkdownFiles().length <= STARTUP_INDEX_MAX_NOTES;
      if (this.settings.indexOnStartup && !Platform.isMobile && small) void this.textStore.build();
    });
  }

  /** Start reading note text if nothing has yet — the first time a feature needs it. */
  ensureTextIndex(): void {
    const p = this.textStore.progress;
    if (!p.ready && !p.building) void this.textStore.build();
  }

  /** Reopen panels saved by the old Brewin Links plugin as this view — possible once Links is off. */
  registerLegacyView(): void {
    if (this.legacyRegistered) return;
    try {
      this.host.registerView(LEGACY_CONNECTIONS_VIEW_TYPE, (leaf: WorkspaceLeaf) => new ConnectionsView(leaf, this));
      this.legacyRegistered = true;
    } catch {
      // Still registered by Brewin Links, which has not finished unloading: next start, then.
    }
  }

  private registerCommands(): void {
    const { host } = this;
    host.addCommand({
      id: "connections-open",
      name: "Open connections panel",
      callback: () => void this.activateConnections(),
    });
    host.addCommand({
      id: "connections-find-path",
      name: "Find path between two notes",
      callback: () => this.openPathModal(this.app.workspace.getActiveFile()?.path),
    });
    host.addCommand({
      id: "connections-path-from-active",
      name: "Find path from this note to…",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        if (!checking) this.openPathModal(file.path);
        return true;
      },
    });
    host.addCommand({
      id: "connections-suggest",
      name: "Suggest missing links for this note",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file) return false;
        if (!checking) void this.openSuggestions(file);
        return true;
      },
    });
    host.addCommand({
      id: "connections-search",
      name: "Connection-aware search",
      callback: () =>
        new ConnectionSearchModal(this.app, this, this.app.workspace.getActiveFile()?.path ?? null).open(),
    });
    host.addCommand({
      id: "connections-rebuild-index",
      name: "Rebuild link and text index",
      callback: () => {
        this.graphStore.invalidate();
        const graph = this.graphStore.getGraph();
        new Notice(`Indexed ${graph.nodes.size} nodes and ${graph.edges.length} connections. Reading note text…`);
        void this.textStore.build();
        this.refreshViews();
      },
    });
  }

  openPathModal(fromPath?: string): void {
    new PathModal(this.app, this, fromPath).open();
  }

  /**
   * Run a path search and show it. `includeHubs` re-runs without the blocklist, for when it is
   * the blocklist rather than the vault that produced "no path".
   */
  async findPaths(from: NodeId, to: NodeId, includeHubs = false): Promise<void> {
    const opts = includeHubs ? { ...this.settings, excludedHubNotes: [] } : this.settings;
    const graph = this.graphStore.getGraph();
    const paths = kShortestPaths(graph, from, to, opts);

    // No route through the links themselves — fall back to what the notes actually talk about.
    if (paths.length === 0) this.ensureTextIndex();
    const bridges = paths.length === 0 ? this.textStore.bridges(from, to, 8) : [];

    await this.activateConnections();
    for (const leaf of this.app.workspace.getLeavesOfType(CONNECTIONS_VIEW_TYPE)) {
      if (leaf.view instanceof ConnectionsView) {
        leaf.view.showPaths(from, to, paths, bridges, includeHubs);
      }
    }
  }

  /** Rank notes this one ought to link. Reads the note, so it is async. */
  async computeSuggestions(file: TFile): Promise<Suggestion[]> {
    const graph = this.graphStore.getGraph();
    if (!graph.nodes.has(file.path)) return [];
    const excluded = alreadyLinked(graph, file.path);

    const similarity = new Map(this.textStore.similar(file.path, 60, excluded).map((s) => [s.path, s.score]));
    const mentions = new Map(
      (await this.textStore.mentionsIn(file, excluded)).map((m) => [m.path, { phrase: m.phrase, alias: m.alias }])
    );

    return suggestLinks(
      graph,
      file.path,
      { similarity, mentions, sharedTerms: (path) => this.textStore.tfidf.sharedTerms(file.path, path, 3) },
      this.settings
    );
  }

  async openSuggestions(file: TFile): Promise<void> {
    if (!this.textStore.progress.ready) {
      this.ensureTextIndex();
      new Notice("Reading your notes for the first time — try again in a moment.");
      return;
    }
    const suggestions = await this.computeSuggestions(file);
    new SuggestionModal(this.app, this, file.path, suggestions, () => this.refreshViews()).open();
  }

  async activateConnections(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(CONNECTIONS_VIEW_TYPE)[0];
    if (!leaf) {
      leaf = workspace.getRightLeaf(false) ?? workspace.getLeaf(true);
      await leaf.setViewState({ type: CONNECTIONS_VIEW_TYPE, active: true });
    }
    await workspace.revealLeaf(leaf);
  }

  /** Redraw the panel if it is on screen; in a closed drawer or sidebar it waits until opened. */
  refreshViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(CONNECTIONS_VIEW_TYPE)) {
      const view = leaf.view;
      if (!(view instanceof ConnectionsView)) continue;
      if (isShown(view.containerEl)) view.render();
      else view.stale = true;
    }
  }

  private queueRefresh(): void {
    this.graphStore.invalidate();
    if (this.refreshQueued) return;
    this.refreshQueued = true;
    window.setTimeout(() => {
      this.refreshQueued = false;
      this.refreshViews();
    }, 300);
  }

  async saveSettings(): Promise<void> {
    await this.persist();
    this.graphStore.setSettings(this.settings);
    this.textStore.setSettings(this.settings);
    this.linkWriter.setSettings(this.settings);
  }
}
