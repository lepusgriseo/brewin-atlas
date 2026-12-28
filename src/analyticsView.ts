// The analytics view: what the vault's reference knowledge looks like as a body of work —
// its shape, its gaps, the links it is missing, and what the world feed has been saying.
//
// Rendering only: every judgement it presents is made by the pure modules (analytics.ts,
// coverage.ts, trends.ts, gaps.ts, cooccurrence.ts). It grew out of the Brewin Intel dashboard,
// which is now its News tab — hence the `brewin-atlas-intel-*` class names throughout.

import { ItemView, Notice, Platform, TFile, WorkspaceLeaf, setIcon } from "obsidian";

import { betweenness, betweennessIsEstimated, communities, components, cutPoints, degreeRanking, formatShare, routeShare, suggestedLinks } from "./analytics";
import { PROBLEM_TEXT, articleProblems, byNewest, within } from "./article";
import { MissingTarget, NoteRecord, fieldFill, missingTargets, staleNotes, thinNotes } from "./coverage";
import { briefingPrompt, connectionPrompt, existingFor, subjectsFrom } from "./briefing";
import { coOccurring } from "./cooccurrence";
import { isoDate, relativeDays } from "./dates";
import { Digest, articleDay, pinsNaming, weekLabel, weekStart, weeksWithNews } from "./digest";
import { neverCovered, quietWatches } from "./gaps";
import { CountriesScreen } from "./countriesScreen";
import { drawShares, stack } from "./charts";
import { renderNav } from "./shell";
import type BrewinAtlasPlugin from "./main";
import { whenShown } from "./visibility";
import { movers } from "./trends";
import { Article, ENTITY_KIND_LABELS, Entity, EntityKind } from "./feedTypes";
import { RunDigestModal } from "./runModal";
import { unavailableReason } from "./runner";
import { AnalyticsTab } from "./settings";
import { countryOf, diversity, singlePoints } from "./chokepoints";
import { EdgeType, LinkGraph } from "./types";
import { CaptureUrlModal } from "./urlCapture";
import { notesInAll } from "./notesIn";
import { describeRow, Mark, scorecard } from "./predictions";
import { runAsync } from "./runAsync";
import { ageText, niceDate } from "./sources";
import { TrustReport } from "./trustReport";
import { renderUpdates } from "./updatesView";

export const ANALYTICS_VIEW_TYPE = "brewin-atlas-analytics";
/** What the view was called while it was the Brewin Intel dashboard — see `main.ts`. */
export const LEGACY_INTEL_VIEW_TYPE = "brewin-atlas-intel";

/** How near a route must run to count as passing a chokepoint. */
export const CHOKEPOINT_KM = 60;

const TABS: { id: AnalyticsTab; label: string; icon: string }[] = [
  { id: "countries", label: "Countries", icon: "flag" },
  { id: "structure", label: "Structure", icon: "git-fork" },
  { id: "coverage", label: "Coverage", icon: "clipboard-list" },
  { id: "trust", label: "Trust", icon: "shield-check" },
  { id: "chokepoints", label: "Chokepoints", icon: "unplug" },
  { id: "links", label: "Suggested links", icon: "link" },
  { id: "predictions", label: "Predictions", icon: "target" },
  { id: "updates", label: "Updates", icon: "inbox" },
  { id: "news", label: "News", icon: "globe" },
];

export class AnalyticsView extends ItemView {
  constructor(
    leaf: WorkspaceLeaf,
    private plugin: BrewinAtlasPlugin
  ) {
    super(leaf);
    this.countries = new CountriesScreen(plugin, (path, newTab) => this.openNote(path, newTab));
  }

  getViewType(): string {
    return ANALYTICS_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Analytics";
  }

  getIcon(): string {
    return "bar-chart-2";
  }

  async onOpen(): Promise<void> {
    const shown = whenShown(this.containerEl, () => this.onResize());
    this.register(() => shown.disconnect());
    this.render();
  }

  async onClose(): Promise<void> {
    this.countries.close();
  }

  /** Today, as the pure modules want it. Read once per render so a section cannot disagree. */
  private today(): string {
    return isoDate(new Date()) ?? "1970-01-01";
  }

  private countries: CountriesScreen;

  showCountries(code?: string, year?: number): void {
    this.countries.show(code, year);
    this.render();
  }

  /** Set by the plugin when a refresh arrived while this view was out of sight. */
  stale = false;

  /** Drawn late: a refresh that arrived while this tab was hidden. */
  onResize(): void {
    if (!this.stale) return;
    this.stale = false;
    this.render();
  }

  /** What the plugin calls after a vault change. */
  redraw(): void {
    this.render();
  }

  render(): void {
    const root = this.contentEl;
    root.empty();
    root.addClass("brewin-atlas-intel");
    root.addClass("brewin-atlas-analytics");

    const tab = this.plugin.settings.analytics.lastTab;
    renderNav(root, "analytics", this.plugin);
    this.renderTabs(root, tab);
    const body = root.createDiv({ cls: `brewin-atlas-analytics-body is-${tab}` });

    // Drawn first and measured after: a section whose rows all count the same thing gets bars behind them.
    const measure = () => drawShares(body);
    if (tab === "countries") void this.countries.render(body);
    else if (tab === "structure") this.renderStructure(body);
    else if (tab === "coverage") this.renderCoverage(body);
    else if (tab === "trust") void this.renderTrust(body).then(measure);
    else if (tab === "chokepoints") void this.renderChokepoints(body).then(measure);
    else if (tab === "links") this.renderSuggestions(body);
    else if (tab === "predictions") void this.renderPredictions(body);
    else if (tab === "updates") renderUpdates(body, { app: this.app, updates: this.plugin.updates, openNote: (path, newTab) => this.openNote(path, newTab) });
    else this.renderNews(body);
    measure();
  }

  private renderTabs(root: HTMLElement, current: AnalyticsTab): void {
    // One row that scrolls sideways on a phone, where four tabs do not fit and News fell off the edge.
    const bar = root.createDiv({ cls: "brewin-atlas-analytics-tabs" });
    for (const tab of TABS) {
      const btn = bar.createEl("button", { cls: "brewin-atlas-analytics-tab" });
      btn.toggleClass("is-active", tab.id === current);
      if (tab.id === current) window.requestAnimationFrame(() => btn.scrollIntoView({ block: "nearest", inline: "nearest" }));
      setIcon(btn.createSpan({ cls: "brewin-atlas-analytics-tab-icon" }), tab.icon);
      btn.createSpan({ text: tab.label });
      btn.addEventListener("click", () => {
        this.plugin.settings.analytics.lastTab = tab.id;
        void this.plugin.saveSettings();
        this.render();
      });
    }
  }

  /** The world feed, which is what this view was before the graph tabs joined it. */
  private renderNews(root: HTMLElement): void {
    const s = this.plugin.settings;
    const snap = this.plugin.feedStore.snapshot();
    const today = this.today();

    this.renderHeader(root, snap.articles, today);
    this.renderDigest(root, snap.articles, today);
    this.renderExplore(root);
    this.renderMovers(root, snap.articles, today);
    this.renderQuiet(root, snap.entities, snap.articles, today);
    this.renderConnections(root, snap.articles);
    this.renderFeed(root, snap.articles, today, s.feedRows);
    this.renderKnowledgeBase(root, snap.entities, snap.articles);
    this.renderHealth(root, snap.articles, snap.malformed);
  }

  // ── Graph tabs ─────────────────────────────────────────────────────────────

  /** Edge types the structure tabs leave out — the hierarchy, unless the user says otherwise. */
  private ignoreTypes(): EdgeType[] {
    return this.plugin.settings.analytics.ignoreHierarchy ? ["up"] : [];
  }

  /**
   * The toggle that decides what every structure figure means: with `up:` counted the vault is
   * one island and every cluster is a folder, so it is offered at the top of the tab rather than
   * buried in settings.
   */
  private renderScopeRow(root: HTMLElement, graph: LinkGraph): void {
    const row = root.createDiv({ cls: "brewin-atlas-analytics-scope" });
    const a = this.plugin.settings.analytics;
    const real = [...graph.nodes.values()].filter((n) => n.real).length;
    row.createSpan({
      cls: "brewin-atlas-intel-row-meta",
      text: `${real} notes in ${this.plugin.settings.worldFolders.join(", ")}`,
    });
    const btn = row.createEl("button", {
      cls: "brewin-atlas-intel-copy",
      text: a.ignoreHierarchy ? "Ignoring up: links" : "Counting up: links",
    });
    btn.setAttr(
      "aria-label",
      "Whether a note's parent counts as a connection. Off answers 'what is related', on answers 'what is filed together'."
    );
    btn.addEventListener("click", () => {
      a.ignoreHierarchy = !a.ignoreHierarchy;
      void this.plugin.saveSettings();
      this.render();
    });
  }

  private renderStructure(root: HTMLElement): void {
    const graph = this.plugin.graph();
    const a = this.plugin.settings.analytics;
    const scope = { ignoreTypes: this.ignoreTypes() };
    this.renderScopeRow(root, graph);

    const central = this.section(root, "Most connected", "Notes the rest of the vault hangs off");
    for (const node of degreeRanking(graph, { ...scope, limit: a.rows })) {
      const row = central.createDiv({ cls: "brewin-atlas-intel-row" });
      this.noteLink(row, node.title, node.id, "brewin-atlas-intel-row-name");
      row.createSpan({ cls: "brewin-atlas-intel-row-meta", text: `${node.score} links` });
    }

    const between = this.section(
      root,
      "Holds the vault together",
      "How often a note lies on the shortest route between two others" +
        (betweennessIsEstimated(graph.nodes.size) ? " — estimated from a sample of routes, as the graph is large" : "")
    );
    for (const node of betweenness(graph, { ...scope, limit: a.rows })) {
      const row = between.createDiv({ cls: "brewin-atlas-intel-row" });
      this.noteLink(row, node.title, node.id, "brewin-atlas-intel-row-name");
      // A share of all routes, not the raw score: "695,506" meant nothing; "24% of routes" does.
      const share = formatShare(routeShare(node.score, graph.nodes.size));
      const meta = row.createSpan({ cls: "brewin-atlas-intel-row-meta", text: `${share} of routes` });
      meta.setAttr("aria-label", `On ${share} of the shortest routes between two notes (${Math.round(node.score).toLocaleString()} of them)`);
    }

    const themes = this.section(root, "Clusters", "Groups that link each other more than anything else");
    const groups = communities(graph, { ...scope, minSize: 5 });
    if (groups.length === 0) this.empty(themes, "No group is large enough to be a theme yet.");
    for (const group of groups.slice(0, a.rows)) {
      const row = themes.createDiv({ cls: "brewin-atlas-intel-row" });
      this.noteLink(row, group.label, group.nodes[0], "brewin-atlas-intel-row-name");
      row.createSpan({ cls: "brewin-atlas-intel-row-meta", text: `${group.nodes.length} notes` });
      const chips = row.createDiv({ cls: "brewin-atlas-intel-chips" });
      for (const id of group.nodes.slice(1, 6)) this.noteLink(chips, this.titleOf(graph, id), id, "brewin-atlas-intel-chip");
    }

    const cuts = cutPoints(graph, { ...scope, limit: a.rows });
    const weak = this.section(root, "Single points of failure", "Remove one of these and the vault falls apart");
    if (cuts.articulation.length === 0) this.empty(weak, "Nothing the vault depends on alone.");
    for (const node of cuts.articulation) {
      const row = weak.createDiv({ cls: "brewin-atlas-intel-row" });
      this.noteLink(row, node.title, node.id, "brewin-atlas-intel-row-name");
      row.createSpan({ cls: "brewin-atlas-intel-row-meta", text: `${node.score} links` });
    }
    if (cuts.bridges.length > 0) {
      const body = this.section(root, "Only one way across", "The single link joining two parts of the vault");
      for (const bridge of cuts.bridges) {
        const row = body.createDiv({ cls: "brewin-atlas-intel-row" });
        this.noteLink(row, bridge.fromTitle, bridge.from);
        row.createSpan({ cls: "brewin-atlas-intel-joiner", text: "—" });
        this.noteLink(row, bridge.toTitle, bridge.to);
      }
    }
  }

  private renderCoverage(root: HTMLElement): void {
    const graph = this.plugin.graph();
    const a = this.plugin.settings.analytics;
    const notes = this.plugin.worldNotes();
    this.renderScopeRow(root, graph);

    const islands = components(graph, {
      ignoreTypes: this.ignoreTypes(),
      ignoreFolders: a.isolationIgnoreFolders,
    });

    const alone = this.section(
      root,
      "Nothing links these",
      a.isolationIgnoreFolders.length > 0
        ? `Ignoring ${a.isolationIgnoreFolders.length} folder${a.isolationIgnoreFolders.length === 1 ? " that is" : "s that are"} standalone by design`
        : "Notes nobody can arrive at"
    );
    if (islands.isolated.length === 0) this.empty(alone, "Every note is connected to something.");
    else this.renderByFolder(alone, islands.isolated, a.rows);

    const small = islands.components.filter((c) => c.nodes.length < 12);
    if (small.length > 0) {
      const body = this.section(root, "Islands", "Groups connected to each other but to nothing else");
      for (const island of small.slice(0, a.rows)) {
        const row = body.createDiv({ cls: "brewin-atlas-intel-row" });
        this.noteLink(row, island.label, island.nodes[0], "brewin-atlas-intel-row-name");
        row.createSpan({ cls: "brewin-atlas-intel-row-meta", text: `${island.real} notes` });
      }
    }

    const missing = missingTargets(notes, {
      folders: this.plugin.settings.worldFolders,
      minCiters: 2,
      limit: a.rows,
    });
    const gaps = this.section(root, "Cited but never written", "Links pointing at notes that do not exist");
    if (missing.length === 0) this.empty(gaps, "Nothing is cited twice without a note behind it.");
    for (const target of missing) this.renderMissingRow(gaps, target);

    const fields = this.plugin.settings.facetFields;
    const fill = this.section(root, "Fields filled in", `Across ${this.plugin.settings.atlasFolder}`);
    for (const f of fieldFill(notes, fields, { folders: [this.plugin.settings.atlasFolder] })) {
      const row = fill.createDiv({ cls: "brewin-atlas-intel-row" });
      row.createSpan({ cls: "brewin-atlas-intel-row-name", text: f.field });
      row.createSpan({ cls: "brewin-atlas-intel-row-meta", text: `${f.filled} of ${f.total}` });
      if (f.filled > f.resolved) {
        row.createSpan({
          cls: "brewin-atlas-intel-row-meta brewin-atlas-intel-warn",
          text: `${f.filled - f.resolved} pointing at nothing`,
        });
      }
    }

    const records = this.noteRecords();
    const stubs = thinNotes(records, {
      minBytes: a.thinBytes,
      folders: this.plugin.settings.worldFolders,
      limit: a.rows,
    });
    const thin = this.section(root, "Barely written", `Under ${a.thinBytes} bytes`);
    if (stubs.length === 0) this.empty(thin, "No stubs left.");
    for (const record of stubs) {
      const row = thin.createDiv({ cls: "brewin-atlas-intel-row" });
      this.noteLink(row, record.title, record.path, "brewin-atlas-intel-row-name");
      row.createSpan({ cls: "brewin-atlas-intel-row-meta", text: `${record.size} bytes` });
    }

    const old = staleNotes(records, {
      staleDays: a.staleDays,
      now: Date.now(),
      folders: this.plugin.settings.worldFolders,
      limit: a.rows,
    });
    const stale = this.section(root, "Untouched", `Nothing has edited these for ${a.staleDays} days`);
    if (old.length === 0) this.empty(stale, "Everything has been touched recently.");
    for (const record of old) {
      const row = stale.createDiv({ cls: "brewin-atlas-intel-row" });
      this.noteLink(row, record.title, record.path, "brewin-atlas-intel-row-name");
      row.createSpan({ cls: "brewin-atlas-intel-row-meta", text: `${record.days} days` });
    }
  }

  private renderSuggestions(root: HTMLElement): void {
    const graph = this.plugin.graph();
    const a = this.plugin.settings.analytics;
    this.renderScopeRow(root, graph);

    const body = this.section(
      root,
      "Worth linking",
      "Notes with several neighbours in common and no link between them"
    );
    const pairs = suggestedLinks(graph, {
      ignoreTypes: this.ignoreTypes(),
      limit: a.rows,
      minShared: a.suggestMinShared,
      hubCutoff: this.plugin.settings.hubCutoff,
    });
    if (pairs.length === 0) {
      this.empty(body, `Nothing shares ${a.suggestMinShared} neighbours without already being linked.`);
      return;
    }

    for (const pair of pairs) {
      const row = body.createDiv({ cls: "brewin-atlas-intel-row brewin-atlas-analytics-pair" });
      const head = row.createDiv({ cls: "brewin-atlas-analytics-pair-head" });
      const names = head.createDiv({ cls: "brewin-atlas-pair-names" });
      this.noteLink(names, pair.aTitle, pair.a, "brewin-atlas-intel-row-name");
      names.createSpan({ cls: "brewin-atlas-intel-joiner", text: "+" });
      this.noteLink(names, pair.bTitle, pair.b, "brewin-atlas-intel-row-name");
      // Acting on a suggestion used to mean opening a note and typing the link by hand.
      const link = head.createEl("button", { cls: "brewin-atlas-pair-link", text: "Link" });
      link.setAttr("aria-label", `Add [[${pair.bTitle}]] to ${pair.aTitle}'s ${this.plugin.connections.settings.insertHeading || "Related"} section`);
      link.addEventListener("click", () => void this.linkPair(pair.a, pair.aTitle, pair.b, pair.bTitle, link));
      row.createDiv({
        cls: "brewin-atlas-intel-row-meta brewin-atlas-pair-meta",
        text: `${pair.shared.length} shared · ${Math.round(pair.overlap * 100)}% overlap`,
      });
      const chips = row.createDiv({ cls: "brewin-atlas-intel-chips" });
      for (const shared of pair.shared.slice(0, 6)) {
        this.noteLink(chips, shared.title, shared.id.startsWith("?") ? null : shared.id, "brewin-atlas-intel-chip");
      }
    }

    const feed = this.section(root, "Named together in the feed", "What the news links that the vault does not");
    this.renderCoOccurring(feed, this.plugin.feedStore.snapshot().articles);
  }

  /**
   * Write the suggested link through Connections' link writer, so it lands where every other link
   * Atlas writes does (the note's "Related" section, by default) and in the vault's own link style.
   */
  private async linkPair(a: string, aTitle: string, b: string, bTitle: string, button: HTMLElement): Promise<void> {
    button.setAttr("disabled", "true");
    const result = await this.plugin.connections.linkWriter.insert(a, b);
    if (result === "written") new Notice(`Linked ${aTitle} → ${bTitle}`);
    else if (result === "already-linked") new Notice(`${aTitle} already links to ${bTitle}`);
    else {
      new Notice(`Could not link ${aTitle} → ${bTitle}`);
      button.removeAttribute("disabled");
    }
  }

  // ── Graph-tab helpers ──────────────────────────────────────────────────────

  private titleOf(graph: LinkGraph, id: string): string {
    return graph.nodes.get(id)?.title ?? id;
  }

  /** Every note in the world folders, with its size and last edit — `TFile.stat`, which the graph drops. */
  private noteRecords(): NoteRecord[] {
    const folders = this.plugin.settings.worldFolders.map((f) => f.replace(/\/+$/, ""));
    return notesInAll(this.app, folders, true)
      .map((f) => ({ path: f.path, title: f.basename, size: f.stat.size, mtime: f.stat.mtime }));
  }

  /** A long list of paths, grouped by folder so it reads as "this corner of the vault" rather than 278 rows. */
  private renderByFolder(body: HTMLElement, paths: string[], rows: number): void {
    const byFolder = new Map<string, string[]>();
    for (const path of paths) {
      const folder = path.slice(0, path.lastIndexOf("/"));
      byFolder.set(folder, [...(byFolder.get(folder) ?? []), path]);
    }
    const groups = [...byFolder].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

    for (const [folder, members] of groups.slice(0, rows)) {
      const row = body.createDiv({ cls: "brewin-atlas-intel-row" });
      // The folder's own name and the one it sits in; the whole path, which wrapped to five lines
      // on a phone, is the tooltip.
      const parts = folder.split("/");
      const name = row.createDiv({ cls: "brewin-atlas-intel-row-name brewin-atlas-folder-name" });
      name.createDiv({ text: parts[parts.length - 1] || folder });
      if (parts.length > 1) name.createDiv({ cls: "brewin-atlas-folder-parent", text: `in ${parts[parts.length - 2]}` });
      name.setAttr("aria-label", folder);
      row.createSpan({ cls: "brewin-atlas-intel-row-meta", text: `${members.length}` });
      const chips = row.createDiv({ cls: "brewin-atlas-intel-chips" });
      for (const path of members.slice(0, 8)) {
        this.noteLink(chips, path.slice(folder.length + 1).replace(/\.md$/, ""), path, "brewin-atlas-intel-chip");
      }
      const hidden = members.length - 8;
      if (hidden > 0) chips.createSpan({ cls: "brewin-atlas-intel-more", text: `and ${hidden} more` });
    }
    if (groups.length > rows) {
      body.createDiv({ cls: "brewin-atlas-intel-more", text: `and ${groups.length - rows} more folders` });
    }
  }

  private renderMissingRow(body: HTMLElement, target: MissingTarget): void {
    const row = body.createDiv({ cls: "brewin-atlas-intel-row" });
    row.createSpan({ cls: "brewin-atlas-intel-row-name brewin-atlas-intel-dangling", text: target.label });
    row.createSpan({
      cls: "brewin-atlas-intel-row-meta",
      text: `${target.citers.length} notes · ${target.fields.join(", ")}`,
    });
    const chips = row.createDiv({ cls: "brewin-atlas-intel-chips" });
    for (const citer of target.citers.slice(0, 6)) this.noteLink(chips, citer.title, citer.path, "brewin-atlas-intel-chip");
  }

  // ── Trust ──────────────────────────────────────────────────────────────────

  private async renderTrust(root: HTMLElement): Promise<void> {
    const waiting = root.createDiv({ cls: "brewin-atlas-intel-empty", text: "Reading every record…" });
    const report = await this.plugin.trustReport(this.today());
    // Another tab, or a redraw, may have taken the place while it was being worked out.
    if (!waiting.isConnected) return;
    waiting.remove();
    const n = (x: number) => x.toLocaleString("en-GB");

    const counts = this.section(root, "What can be relied on", `${n(report.total)} records`);
    stack(counts, [
      { name: "Verified", value: report.verified, family: 3 },
      { name: "Sourced", value: report.sourced, family: 1 },
      { name: "Written by a model", value: report.unverifiedModel, family: 0 },
      { name: "No source", value: report.unverifiedNoSource, family: 5 },
    ]).addClass("is-tall");
    for (const [label, value] of [
      ["Verified: checked by a person", report.verified],
      ["Sourced: cited, not checked", report.sourced],
      ["Unverified: written by a model", report.unverifiedModel],
      ["Unverified: no source", report.unverifiedNoSource],
    ] as const) this.trustRow(counts, label, n(value)).addClass("is-keyed");

    if (report.bySource.length) this.renderSourceAges(root, report, n);

    const queue = this.section(root, "Check these first", "The most connected unverified records");
    if (!report.queue.length) this.empty(queue, "Nothing unverified.");
    for (const q of report.queue) {
      const row = this.trustRow(queue, q.title, `${n(q.relations)} relations, ${n(q.links)} links${q.model ? "" : ", no source"}`, q.path, q.data);
      this.checkButton(row, q.path, q.title);
    }

    if (report.recheck.length) {
      const again = this.section(root, "Check these again", `${n(report.recheckCount)} sourced records are past how long their facts stay fresh; the most connected first`);
      for (const q of report.recheck) {
        const row = this.trustRow(again, q.title, `${ageText(q.ageMonths).replace(" old", "")}: ${q.stale.join(", ")}`, q.path, q.data);
        this.checkButton(row, q.path, q.title);
      }
    }

    const stale = this.section(root, "Overdue a re-check", "By how fast each kind of fact moves");
    for (const s of report.stale) this.trustRow(stale, s.kind, n(s.count));
    if (!report.stale.length) {
      this.empty(stale, report.nextDue ? `Nothing yet. The first falls due in ${report.nextDue}.` : "Nothing is dated, or there are no half-lives.");
    }

    const sources = this.section(root, "Resting on one source", "How much of the atlas each source carries");
    for (const s of report.sources) this.trustRow(sources, s.source, `${n(s.count)} (${Math.round((s.count / report.total) * 100)}%)`);

    const orphans = this.section(root, "Inert pins", "Data pins with no relation at all");
    if (!(await this.plugin.relations.open())) {
      this.empty(orphans, "Needs the relation index: run “Rebuild the relation index”.");
      return;
    }
    this.trustRow(orphans, "No relations", n(report.orphanCount));
    this.trustRow(orphans, "Only say where they are", n(report.placeOnlyCount));
    for (const o of report.orphans) this.trustRow(orphans, o.title, "", o.path, true);
  }

  /** Every source: how old its facts are, when it falls due, and what the last spot check found. */
  private renderSourceAges(root: HTMLElement, report: TrustReport, n: (x: number) => string): void {
    const box = this.section(root, "How old each source is", "Date the facts were true, not the day they were fetched. Overdue first");
    for (const s of report.bySource) {
      const when = s.newest ? `${niceDate(s.newest)}, ${ageText(s.ageMonths ?? 0)}` : "no date";
      let due = "";
      if (s.dueMonths !== null) due = s.dueMonths < 0 ? `overdue by ${ageText(-s.dueMonths).replace(" old", "")}` : `due in ${ageText(s.dueMonths).replace(" old", "")}`;
      else if (s.refreshMonths === 0 && s.ageMonths !== null) due = "not refreshed";
      const row = this.trustRow(box, s.name, n(s.count));
      const entry = this.plugin.sources.entries.find((e) => e.id === s.id);
      if (entry) {
        const spot = row.createEl("button", { cls: "brewin-atlas-trust-btn", text: "Spot check" });
        spot.addEventListener("click", () => void this.plugin.spotCheck(entry, () => this.render()));
      }
      const sub = [when, due, s.oldest && s.oldest !== s.newest ? `oldest ${niceDate(s.oldest)}` : "", s.undated && s.newest ? `${n(s.undated)} undated` : "", s.lastSpotCheck ? `spot check: ${s.lastSpotCheck}` : ""]
        .filter(Boolean)
        .join(" · ");
      box.createDiv({ cls: `brewin-atlas-trust-sub${s.dueMonths !== null && s.dueMonths < 0 ? " is-overdue" : ""}`, text: sub });
    }
  }

  // ── Predictions ────────────────────────────────────────────────────────────

  /** What saved answers expected, set against what has happened since. */
  private renderPredictions(root: HTMLElement): void {
    const items = this.plugin.scenarios.predictionItems();
    const intro = this.section(root, "Predictions", "Saved answers freeze what the playbooks expect, with a date it is due");
    if (!items.length) {
      this.empty(intro, "Nothing saved yet. Save a What if… or an Ask Atlas answer where a pattern applies, and what it expects is kept here.");
      return;
    }
    this.empty(intro, "An event on file that matches counts as it coming true. A window that ended with none is not a miss: the vault only holds what was recorded, so you mark it.");

    const rows = scorecard(items);
    const board = this.section(root, "By pattern", "How your calls have gone");
    for (const r of rows) this.trustRow(board, `${r.playbook} · ${r.outcome.replace(/-/g, " ")}`, describeRow(r) ?? "");

    const group = (title: string, sub: string, keep: (s: string) => boolean, buttons: boolean): void => {
      const list = items.filter((i) => keep(i.v.state)).sort((a, b) => a.p.due.localeCompare(b.p.due));
      if (!list.length) return;
      const box = this.section(root, title, `${list.length.toLocaleString("en-GB")} ${sub}`);
      for (const { p, v, path } of list) {
        const row = box.createDiv({ cls: "brewin-atlas-trust-row brewin-atlas-prediction" });
        const text = row.createDiv({ cls: "brewin-atlas-prediction-text" });
        const a = text.createEl("a", { text: path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "") });
        a.addEventListener("click", (e) => {
          e.preventDefault();
          this.openNote(path, e.ctrlKey || e.metaKey);
        });
        text.createDiv({ cls: "brewin-atlas-prediction-what", text: `${p.playbook}: ${p.outcome.replace(/-/g, " ")}` });
        text.createDiv({ cls: "brewin-atlas-prediction-when", text: `Made ${p.made}, due ${p.due}${v.event ? `. On file: ${v.event.id} (${v.event.date})` : ""}` });
        if (v.event) this.eventSources(text, v.event.id);
        const actions = row.createDiv({ cls: "brewin-atlas-prediction-actions" });
        const mark = (label: string, value: Mark | null): void => {
          const b = actions.createEl("button", { cls: "brewin-atlas-prediction-btn", text: label });
          b.addEventListener("click", () => void this.plugin.scenarios.markPrediction(path, p.id, value).then(() => window.setTimeout(() => this.render(), 400)));
        };
        if (buttons) {
          mark("Came true", "came-true");
          mark("Did not", "did-not");
        } else mark("Undo", null);
      }
    };
    group("To mark", "past their date, or matched by an event", (s) => s === "to-mark" || s === "seen", true);
    group("Open", "still inside their window", (s) => s === "open", true);
    group("Marked", "decided by you", (s) => s === "came-true" || s === "did-not", false);
  }

  /** The event that matched a call, with the links it rests on. */
  private eventSources(parent: HTMLElement, id: string): void {
    const file = this.app.metadataCache.getFirstLinkpathDest(id, "");
    if (!file) return;
    const el = parent.createDiv({ cls: "brewin-atlas-prediction-when" });
    const open = el.createEl("a", { text: "The event" });
    open.addEventListener("click", (e) => {
      e.preventDefault();
      this.openNote(file.path, e.ctrlKey || e.metaKey);
    });
    const links = [this.app.metadataCache.getFileCache(file)?.frontmatter?.source as unknown].flat().filter((u): u is string => typeof u === "string" && /^https?:\/\//i.test(u));
    for (const u of links.slice(0, 5)) {
      el.createSpan({ text: " · " });
      el.createEl("a", { text: new URL(u).hostname.replace(/^www\./, ""), href: u, attr: { target: "_blank", rel: "noopener" } });
    }
  }

  private trustRow(parent: HTMLElement, label: string, value: string, path?: string, data?: boolean): HTMLElement {
    const row = parent.createDiv({ cls: "brewin-atlas-trust-row" });
    if (path) {
      const a = row.createEl("a", { text: label });
      a.addEventListener("click", (e) => {
        e.preventDefault();
        if (data) void this.plugin.revealPlace(path);
        else this.openNote(path, e.ctrlKey || e.metaKey);
      });
    } else row.createSpan({ text: label });
    row.createSpan({ cls: "brewin-atlas-trust-value", text: value });
    return row;
  }

  /** A button at the end of a Trust row that opens "Mark as checked" for that record. */
  private checkButton(row: HTMLElement, path: string, title: string): void {
    const b = row.createEl("button", { cls: "brewin-atlas-trust-btn", text: "Mark as checked" });
    b.addEventListener("click", () => this.plugin.checkRecord(path, title, () => this.render()));
  }

  // ── Chokepoints ────────────────────────────────────────────────────────────

  private async renderChokepoints(root: HTMLElement): Promise<void> {
    const waiting = root.createDiv({ cls: "brewin-atlas-intel-empty", text: "Reading every place and route…" });
    const got = await this.plugin.exposure();
    if (!waiting.isConnected) return;
    waiting.remove();
    const n = (x: number) => x.toLocaleString("en-GB");
    const show = (label: string, paths: string[]) => void this.plugin.showPaths(label, paths);

    const straits = this.section(root, "Narrow places", `Live routes running within ${CHOKEPOINT_KM} km, worked out from their lines`);
    for (const c of got.chokepoints) {
      const count = (k: string) => c.routes[k]?.length ?? 0;
      const top = c.exposed.slice(0, 3).map((e) => `${e.country} ${e.through}/${e.of}`);
      const value = `${count("cables")} cables, ${count("gas") + count("oil")} pipelines, ${count("shipping")} shipping routes${top.length ? `; ${top.join(", ")}` : ""}`;
      const landings = [...new Set((c.routes.cables ?? []).flatMap((r) => got.nets.cables.routes.get(r)?.places ?? []))];
      this.chokeRow(straits, c.title, value, () => show(c.title, [c.path, ...landings]));
    }

    for (const [key, title, note] of [
      ["cables", "Submarine cables: single points of failure", "Sites and cables whose loss alone parts the most landing sites from the network"],
      ["pipelines", "Pipelines: single points of failure", "Only partly joined up in the data: read with care"],
    ] as const) {
      const body = this.section(root, title, note);
      for (const p of singlePoints(got.nets[key], 15)) {
        this.chokeRow(body, p.label, `${p.kind === "place" ? "site" : "route"}, cuts off ${n(p.cut)}`, () =>
          show(`Cut off without ${p.label}`, [...(p.kind === "place" ? [p.id] : []), ...p.lost])
        );
      }
    }

    const one = this.section(root, "Countries with one way out", "By submarine cable only: overland links are not in the data");
    const countries = [...new Set([...got.nets.cables.places.values()].map((p) => countryOf(p.pin)).filter((c): c is string => !!c))].sort();
    let found = 0;
    for (const country of countries) {
      const d = diversity(got.nets.cables, country);
      if (!d.single.length) continue;
      found++;
      this.chokeRow(one, country, `${d.sites.length} sites, ${d.routes.length} cables; all through ${d.single.map((s) => s.label).slice(0, 2).join(" and ")}`, () =>
        show(`${country}: landing sites`, d.sites)
      );
    }
    if (!found) this.empty(one, "None.");
  }

  private chokeRow(parent: HTMLElement, label: string, value: string, onMap: () => void): void {
    const row = parent.createDiv({ cls: "brewin-atlas-trust-row" });
    const a = row.createEl("a", { text: label });
    a.addEventListener("click", (e) => {
      e.preventDefault();
      onMap();
    });
    row.createSpan({ cls: "brewin-atlas-trust-value", text: value });
  }

  // ── Building blocks ────────────────────────────────────────────────────────

  private section(root: HTMLElement, title: string, subtitle?: string): HTMLElement {
    const el = root.createDiv({ cls: "brewin-atlas-intel-section" });
    const head = el.createDiv({ cls: "brewin-atlas-intel-section-head" });
    head.createDiv({ cls: "brewin-atlas-intel-section-title", text: title });
    if (subtitle) head.createDiv({ cls: "brewin-atlas-intel-section-sub", text: subtitle });
    return el.createDiv({ cls: "brewin-atlas-intel-section-body" });
  }

  private empty(parent: HTMLElement, text: string): void {
    parent.createDiv({ cls: "brewin-atlas-intel-empty", text });
  }

  private copyButton(parent: HTMLElement, label: string, text: () => string): HTMLElement {
    const btn = parent.createEl("button", { cls: "brewin-atlas-intel-copy", text: label });
    btn.addEventListener("click", () => runAsync(async () => {
      await navigator.clipboard.writeText(text());
      new Notice("Brewin Atlas: prompt copied - paste it to Claude");
    }));
    return btn;
  }

  private openNote(path: string, newTab: boolean): void {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(`Brewin Atlas: ${path} is no longer in the vault`);
      return;
    }
    void this.app.workspace.getLeaf(newTab ? "tab" : false).openFile(file);
  }

  private noteLink(parent: HTMLElement, label: string, path: string | null, cls = ""): HTMLElement {
    if (!path) {
      // An entity the feed names but the vault does not hold. Shown, not hidden, because it is
      // usually a spelling that needs fixing rather than a note that needs writing.
      return parent.createSpan({ cls: "brewin-atlas-intel-dangling " + cls, text: label });
    }
    const a = parent.createEl("a", { cls: "brewin-atlas-intel-link " + cls, text: label });
    a.addEventListener("click", (e) => {
      e.preventDefault();
      this.openNote(path, e.ctrlKey || e.metaKey);
    });
    return a;
  }

  // ── Sections ───────────────────────────────────────────────────────────────

  private renderHeader(root: HTMLElement, articles: Article[], today: string): void {
    const head = root.createDiv({ cls: "brewin-atlas-intel-header" });
    head.createDiv({ cls: "brewin-atlas-intel-title", text: "The world" });

    const week = within(articles, today, 7).length;
    head.createDiv({
      cls: "brewin-atlas-intel-subtitle",
      text:
        articles.length === 0
          ? "Nothing in the feed yet"
          : `${articles.length} ${articles.length === 1 ? "article" : "articles"} on file, ${week} this week`,
    });
  }

  /** The week on show: the newest with articles, until another is picked. */
  private digestWeek: string | null = null;
  private digestCache: { articles: Article[]; start: string; digest: Digest } | null = null;

  /** A week of the feed by topic, each article with the places it mentions. */
  private renderDigest(root: HTMLElement, articles: Article[], today: string): void {
    const weeks = weeksWithNews(articles, today);
    if (weeks.length === 0) return;
    const start = this.digestWeek && weeks.includes(this.digestWeek) ? this.digestWeek : weeks[0];
    if (this.digestCache?.articles !== articles || this.digestCache.start !== start) {
      this.digestCache = { articles, start, digest: this.plugin.digest(start) };
    }
    const { digest } = this.digestCache;
    const { pins } = this.plugin.store.snapshot();
    const body = this.section(root, start === weekStart(today) ? "This week" : "The week in the feed");

    const nav = body.createDiv({ cls: "brewin-atlas-digest-nav" });
    const step = (icon: string, label: string, to: string | undefined) => {
      const b = nav.createEl("button", { cls: "clickable-icon brewin-atlas-digest-step" });
      setIcon(b, icon);
      b.setAttr("aria-label", label);
      b.disabled = to === undefined;
      b.addEventListener("click", () => {
        this.digestWeek = to ?? null;
        this.render();
      });
    };
    const at = weeks.indexOf(start);
    step("chevron-left", "The week with articles before this", weeks[at + 1]);
    const read = nav.createDiv({ cls: "brewin-atlas-digest-week" });
    read.createDiv({ cls: "brewin-atlas-digest-dates", text: weekLabel(start) });
    const count = `${digest.total} ${digest.total === 1 ? "article" : "articles"}`;
    read.createDiv({ cls: "brewin-atlas-digest-count", text: digest.previous > 0 ? `${count}, ${digest.previous} the week before` : count });
    step("chevron-right", "The week with articles after this", weeks[at - 1]);

    const buttons = body.createDiv({ cls: "brewin-atlas-intel-buttons" });
    const button = (icon: string, text: string, onClick: () => void) => {
      const b = buttons.createEl("button", { cls: "brewin-atlas-intel-big-button" });
      setIcon(b.createSpan({ cls: "brewin-atlas-intel-button-icon" }), icon);
      b.createSpan({ text });
      b.addEventListener("click", onClick);
    };
    const inNews = new Set(digest.places.map((p) => p.path));
    const label = `In the news, ${weekLabel(start)}`;
    if (inNews.size > 0) {
      const text = inNews.size === 1 ? "Show the place mentioned" : `Show the ${inNews.size} places mentioned`;
      button("map", text, () => void this.plugin.showOnlyOnMap(label, pins.filter((p) => inNews.has(p.path))));
    }
    const written = this.app.vault.getAbstractFileByPath(this.plugin.digestPath(start)) !== null;
    button("file-text", written ? "Open its note" : "Save as a note", () => runAsync(() => this.plugin.openDigest(start)));

    for (const topic of digest.topics) {
      const box = body.createDiv({ cls: "brewin-atlas-digest-topic" });
      const head = box.createDiv({ cls: "brewin-atlas-digest-topic-head" });
      head.createSpan({ text: topic.name });
      head.createSpan({ cls: "brewin-atlas-digest-topic-count", text: String(topic.items.length) });
      for (const item of topic.items) {
        const row = box.createDiv({ cls: "brewin-atlas-digest-item" });
        this.noteLink(row, item.article.title, item.article.path, "brewin-atlas-intel-article-title");
        const day = articleDay(item.article);
        const meta = [item.article.source, day ? relativeDays(day, today) : null].filter(Boolean).join(" · ");
        if (meta) row.createDiv({ cls: "brewin-atlas-digest-meta", text: meta });
        if (item.places.length === 0) continue;
        const chips = row.createDiv({ cls: "brewin-atlas-digest-places" });
        for (const place of item.places) {
          const chip = chips.createEl("button", { cls: "brewin-atlas-digest-place" });
          setIcon(chip.createSpan({ cls: "brewin-atlas-digest-place-icon" }), "map-pin");
          chip.createSpan({ text: place.title });
          chip.setAttr("aria-label", `Show ${place.title} on the map`);
          chip.addEventListener("click", () => void this.plugin.revealPlace(place.path));
        }
      }
    }

    if (digest.subjects.length > 0) {
      const box = body.createDiv({ cls: "brewin-atlas-digest-topic" });
      box.createDiv({ cls: "brewin-atlas-digest-topic-head", text: "On the map, for what these are about" });
      const chips = box.createDiv({ cls: "brewin-atlas-digest-places" });
      for (const x of digest.subjects.slice(0, 12)) {
        const chip = chips.createEl("button", { cls: "brewin-atlas-digest-place" });
        chip.createSpan({ text: x.label });
        chip.createSpan({ cls: "brewin-atlas-digest-topic-count", text: x.pins.toLocaleString("en-GB") });
        chip.setAttr("aria-label", `Show the ${x.pins} places that name ${x.label}`);
        chip.addEventListener("click", () => void this.plugin.showOnlyOnMap(x.label, pinsNaming(pins, x.key)));
      }
    }
  }

  private renderExplore(root: HTMLElement): void {
    const body = this.section(root, "Explore");
    const row = body.createDiv({ cls: "brewin-atlas-intel-buttons" });

    const button = (label: string, icon: string, onClick: () => void) => {
      const b = row.createEl("button", { cls: "brewin-atlas-intel-big-button" });
      const i = b.createSpan({ cls: "brewin-atlas-intel-button-icon" });
      setIcon(i, icon);
      b.createSpan({ text: label });
      b.addEventListener("click", onClick);
    };

    // The map lives in this same plugin now — no cross-plugin hop needed for it.
    button("Map", "map", () => void this.plugin.activateView());
    button("Connections", "network", () => void this.plugin.connections.activateConnections());
    button("Add article from URL", "link", () => {
      new CaptureUrlModal(this.app, (url) => void this.plugin.captureUrl(url)).open();
    });

    // The digest script runs a local Python process, which only a desktop can do: on a phone the
    // button could only ever say so.
    if (this.plugin.settings.script.enabled && Platform.isDesktopApp) {
      const blocked = unavailableReason();
      button("Fetch articles", "download", () => {
        if (blocked) {
          new Notice(`Brewin Atlas: ${blocked}`);
          return;
        }
        // Prefilled with whatever has gone quiet: the dashboard already knows what
        // is worth asking for, so the dialog should not make the user retype it.
        new RunDigestModal(this.app, this.plugin.settings, this.quietSubjects(), {
          onFinished: () => this.plugin.invalidate(),
          save: () => this.plugin.saveSettings(),
        }).open();
      });
    }
  }

  /** Titles of watched subjects with no recent coverage, for prefilling the dialog. */
  private quietSubjects(): string[] {
    const snap = this.plugin.feedStore.snapshot();
    const gaps = quietWatches(snap.entities, snap.articles, this.today(), this.plugin.settings.quietAfterDays);
    return subjectsFrom(gaps.map((g) => g.entity), 8);
  }

  private renderMovers(root: HTMLElement, articles: Article[], today: string): void {
    const t = this.plugin.settings.trends;
    const body = this.section(
      root,
      "What is moving",
      `Last ${t.recentDays} days against the ${t.baselineDays} before`
    );
    const rows = movers(articles, today, t);

    if (rows.length === 0) {
      this.empty(
        body,
        articles.length === 0
          ? "Nothing to compare yet. Ask Claude for a briefing, or capture a URL, and this fills in."
          : "Nothing has picked up lately. The feed is steady."
      );
      return;
    }

    for (const m of rows.slice(0, 8)) {
      const row = body.createDiv({ cls: "brewin-atlas-intel-row" });
      this.noteLink(row, m.label, this.plugin.pathForEntity(m.key), "brewin-atlas-intel-row-name");
      row.createSpan({
        cls: "brewin-atlas-intel-badge" + (m.fresh ? " is-fresh" : ""),
        text: m.fresh ? "new" : `x${m.ratio.toFixed(1)}`,
      });
      row.createSpan({
        cls: "brewin-atlas-intel-row-meta",
        text: `${m.recent} ${m.recent === 1 ? "article" : "articles"}`,
      });
    }
  }

  private renderQuiet(root: HTMLElement, entities: Entity[], articles: Article[], today: string): void {
    const s = this.plugin.settings;
    const watched = entities.filter((e) => e.watched);
    const body = this.section(root, "Quiet watches", `Nothing for ${s.quietAfterDays} days or more`);

    if (watched.length === 0) {
      this.empty(body, `Nothing is being watched. Add the #${s.watchTag} tag to any note to follow it here.`);
      return;
    }

    const gaps = quietWatches(entities, articles, today, s.quietAfterDays);
    if (gaps.length === 0) {
      this.empty(body, `All ${watched.length} watched subjects have had coverage recently.`);
      return;
    }

    for (const g of gaps.slice(0, 10)) {
      const row = body.createDiv({ cls: "brewin-atlas-intel-row" });
      this.noteLink(row, g.entity.title, g.entity.path, "brewin-atlas-intel-row-name");
      row.createSpan({
        cls: "brewin-atlas-intel-row-meta",
        text: g.quietFor === null ? "never covered" : `${g.quietFor} days`,
      });
    }

    const subjects = subjectsFrom(gaps.map((g) => g.entity), 8);
    this.copyButton(body.createDiv({ cls: "brewin-atlas-intel-actions" }), "Copy briefing prompt", () =>
      briefingPrompt({
        subjects,
        sinceDays: s.briefingDays,
        feedFolder: s.feedFolder,
        existing: existingFor(articles, subjects),
      })
    );
  }

  private renderConnections(root: HTMLElement, articles: Article[]): void {
    const body = this.section(
      root,
      "Worth connecting",
      "Named together in the feed, unlinked in the vault"
    );
    this.renderCoOccurring(body, articles);
  }

  /** Entity pairs the feed keeps naming together while the vault keeps them apart. */
  private renderCoOccurring(body: HTMLElement, articles: Article[]): void {
    const pairs = coOccurring(articles, this.plugin.feedStore.linkedPairs(), this.plugin.settings.cooccurrence);

    if (pairs.length === 0) {
      this.empty(
        body,
        articles.length === 0
          ? "Needs a feed to work from."
          : "Nothing the feed connects is missing from the vault."
      );
      return;
    }

    for (const p of pairs) {
      const row = body.createDiv({ cls: "brewin-atlas-intel-row" });
      this.noteLink(row, p.labelA, this.plugin.pathForEntity(p.a));
      row.createSpan({ cls: "brewin-atlas-intel-joiner", text: "+" });
      this.noteLink(row, p.labelB, this.plugin.pathForEntity(p.b));
      row.createSpan({ cls: "brewin-atlas-intel-row-meta", text: `${p.count} articles` });
      this.copyButton(row, "Copy prompt", () => connectionPrompt(p.labelA, p.labelB, p.examples));
    }
  }

  private renderFeed(root: HTMLElement, articles: Article[], today: string, limit: number): void {
    const body = this.section(root, "The feed");

    if (articles.length === 0) {
      const box = body.createDiv({ cls: "brewin-atlas-intel-empty" });
      box.createDiv({ text: `Nothing in ${this.plugin.settings.feedFolder} yet. Two ways to fill it:` });
      const list = box.createEl("ul");
      list.createEl("li", { text: "Ask Claude for a briefing - the buttons above compose the prompt." });
      list.createEl("li", { text: "Paste a link into 'Add article from URL' to stub one yourself." });
      return;
    }

    for (const a of [...articles].sort(byNewest).slice(0, limit)) {
      const row = body.createDiv({ cls: "brewin-atlas-intel-article" });

      const head = row.createDiv({ cls: "brewin-atlas-intel-article-head" });
      this.noteLink(head, a.title, a.path, "brewin-atlas-intel-article-title");

      const meta = row.createDiv({ cls: "brewin-atlas-intel-article-meta" });
      meta.createSpan({ text: a.published ? relativeDays(a.published, today) : "undated" });
      if (a.source) meta.createSpan({ text: a.source });
      if (a.url) {
        const link = meta.createEl("a", { cls: "brewin-atlas-intel-external", text: "source" });
        link.href = a.url;
        link.target = "_blank";
      }

      if (a.entities.length) {
        const chips = row.createDiv({ cls: "brewin-atlas-intel-chips" });
        for (const e of a.entities) this.noteLink(chips, e.label, e.path, "brewin-atlas-intel-chip");
      }
    }

    if (articles.length > limit) {
      body.createDiv({
        cls: "brewin-atlas-intel-more",
        text: `and ${articles.length - limit} older`,
      });
    }
  }

  private renderKnowledgeBase(root: HTMLElement, entities: Entity[], articles: Article[]): void {
    const body = this.section(root, "What the vault knows");

    const byKind = new Map<EntityKind, number>();
    for (const e of entities) byKind.set(e.kind, (byKind.get(e.kind) ?? 0) + 1);

    const grid = body.createDiv({ cls: "brewin-atlas-intel-stats" });
    for (const [kind, label] of Object.entries(ENTITY_KIND_LABELS) as [EntityKind, string][]) {
      const n = byKind.get(kind);
      if (!n) continue;
      const cell = grid.createDiv({ cls: "brewin-atlas-intel-stat" });
      cell.createDiv({ cls: "brewin-atlas-intel-stat-number", text: String(n) });
      cell.createDiv({ cls: "brewin-atlas-intel-stat-label", text: label });
    }

    const uncovered = neverCovered(entities, articles);
    body.createDiv({
      cls: "brewin-atlas-intel-caption",
      text:
        articles.length === 0
          ? `${entities.length} entities are ready to be written about.`
          : `${entities.length - uncovered.length} of ${entities.length} have been in the news at least once.`,
    });
  }

  private renderHealth(root: HTMLElement, articles: Article[], malformed: { title: string; reason: string }[]): void {
    const troubled = articles
      .map((a) => ({ a, problems: articleProblems(a) }))
      .filter((x) => x.problems.length > 0);

    if (troubled.length === 0 && malformed.length === 0) return;

    const body = this.section(root, "Needs attention");
    for (const { a, problems } of troubled.slice(0, 10)) {
      const row = body.createDiv({ cls: "brewin-atlas-intel-row" });
      this.noteLink(row, a.title, a.path, "brewin-atlas-intel-row-name");
      row.createSpan({
        cls: "brewin-atlas-intel-row-meta brewin-atlas-intel-warn",
        text: problems.map((p) => PROBLEM_TEXT[p]).join("; "),
      });
    }
    for (const m of malformed.slice(0, 5)) {
      const row = body.createDiv({ cls: "brewin-atlas-intel-row" });
      row.createSpan({ cls: "brewin-atlas-intel-row-name", text: m.title });
      row.createSpan({ cls: "brewin-atlas-intel-row-meta brewin-atlas-intel-warn", text: m.reason });
    }
  }
}
