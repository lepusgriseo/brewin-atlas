// The relations view — a focus note at the centre with concentric rings of what connects to it,
// drawn as an SVG diagram rather than on the map. Same graph the "connected to" map filter uses
// (graph.ts / radialLayout.ts), just rendered as the thing itself instead of used to narrow pins.

import { ItemView, Menu, Notice, setIcon, TFile, WorkspaceLeaf } from "obsidian";

import { routeLanes, routeTokens } from "./comparePaths";
import { pathSummary } from "./connections/format";
import { GraphPath } from "./connections/types";
import { colorForField } from "./fieldColors";
import { focusCandidates, isVirtual } from "./graph";
import { leaders } from "./dashboard";
import { renderNav } from "./shell";
import type BrewinAtlasPlugin from "./main";
import { whenShown } from "./visibility";
import { NotePickerModal } from "./notePickerModal";
import {
  Bounds,
  collapseBridges,
  computeFieldBoxes,
  LayoutEdge,
  LayoutNode,
  nodeRadius,
  RadialLayout,
  radialLayout,
  treeParents,
} from "./radialLayout";
import { directRelations } from "./relatedNotes";
import { SaveViewModal, SavedViewsModal } from "./relationsModals";
import { SavedRelationsView } from "./settings";
import { LinkGraph, NodeId } from "./types";

export const RELATIONS_VIEW_TYPE = "brewin-atlas-relations";

const SVG_NS = "http://www.w3.org/2000/svg";
const MIN_ZOOM = 0.15;
const MAX_ZOOM = 3;
/** How far (px) a press on a group box may wander and still count as a click, not a pan. */
const TAP_SLOP = 6;
const MIN_RING_SPACING = 60;
const MAX_RING_SPACING = 320;
/** Rough per-character width at the label's 11px font, used to estimate label extent for "Fit to
 *  view" without forcing a DOM measurement pass on every node. */
const LABEL_CHAR_WIDTH = 6.2;

function edgeKey(a: NodeId, b: NodeId): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * An active "Compare with…". `hubs` records how the hub blocklist was treated: `avoided` (the
 * default), `allowed` (the user lifted it), or `needed` (no route avoided it, so it was lifted
 * automatically — offering to put it back would find nothing).
 */
interface CompareState {
  target: NodeId;
  routes: GraphPath[];
  selected: number;
  hubs: "avoided" | "allowed" | "needed";
}

export class RelationsView extends ItemView {
  private focus: NodeId | null = null;
  private hops: number;
  private followActive: boolean;
  /** Back/forward history of focus pivots, browser-style. */
  private history: NodeId[] = [];
  private historyIndex = -1;

  private svg: SVGSVGElement | null = null;
  private world: SVGGElement | null = null;
  private hopsLabel: HTMLElement | null = null;
  private hopsSlider: HTMLInputElement | null = null;
  private pickBtn: HTMLElement | null = null;
  private backBtn: HTMLElement | null = null;
  private forwardBtn: HTMLElement | null = null;
  private emptyEl: HTMLElement | null = null;
  private legendEl: HTMLElement | null = null;
  private spacingLabel: HTMLElement | null = null;
  private spacingSlider: HTMLInputElement | null = null;
  private breadcrumbEl: HTMLElement | null = null;
  private searchInput: HTMLInputElement | null = null;
  private searchStatusEl: HTMLElement | null = null;
  private declutterBtn: HTMLElement | null = null;

  /** World units between rings — the "expand and retract" control. Separate from zoom on
   *  purpose: zoom scales node and label together, so it cannot relieve a crowded ring, while
   *  this changes the actual layout distances everything is placed at. */
  private ringSpacing: number;

  /** Categories collapsed from the legend — their nodes, and anything reachable only through
   *  them, drop out of the layout and the rest reflows to fill the freed space. Carried into a
   *  bookmarked view when one is saved, but otherwise a per-session choice. Compare mode ignores
   *  them: its diagram is only the routes, and a route with a stop removed would not be a route. */
  private hiddenFields = new Set<string>();

  /** "Hide bridge nodes" — collapse shared operators/fields/tags into a direct line. Persisted:
   *  unlike hiddenFields this is a standing preference about how the diagram reads, not a
   *  transient exploration state. */
  private declutter: boolean;

  /** "Boxes around each property category" — a bounding rect drawn behind the diagram for every
   *  field present, in that field's own colour. Persisted, like declutter: a standing preference
   *  about how the diagram reads, not a transient exploration state. */
  private showGroups: boolean;
  private groupsBtn: HTMLElement | null = null;

  private searchQuery = "";
  /** Where a click or keyboard selection landed — distinct from `focus`, which is the centre. */
  private selectedNode: NodeId | null = null;
  private compare: CompareState | null = null;

  /** The last layout actually drawn (post-declutter), so search/fit/keyboard-nav all work from
   *  the same source rather than each recomputing it. */
  private currentLayout: RadialLayout | null = null;
  private currentBounds: Bounds | null = null;
  private nodeElements = new Map<NodeId, SVGGElement>();
  private edgeElements: { el: SVGLineElement; from: NodeId; to: NodeId }[] = [];
  /** Each node's tree-parent in the current layout, so search can walk a match back to the focus
   *  and know which nodes sit on that connecting path. */
  private parentOf = new Map<NodeId, NodeId>();

  private pan = { x: 0, y: 0 };
  private zoom = 1;
  private resizeObserver: ResizeObserver | null = null;
  /** A new focus or comparison should arrive fitted to the screen; kept until a fit succeeds. */
  private fitPending = false;
  /** Set by the plugin when a refresh arrived while this view was out of sight. */
  stale = false;

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: BrewinAtlasPlugin
  ) {
    super(leaf);
    this.hops = plugin.settings.relationsHops;
    this.followActive = plugin.settings.relationsFollowActive;
    this.ringSpacing = plugin.settings.relationsRingSpacing;
    this.declutter = plugin.settings.relationsDeclutter;
    this.showGroups = plugin.settings.relationsShowGroups;
  }

  getViewType(): string {
    return RELATIONS_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Relations";
  }

  getIcon(): string {
    return "git-fork";
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("brewin-atlas");
    root.addClass("brewin-atlas-relations");

    this.renderHeader(root);
    this.breadcrumbEl = root.createDiv({ cls: "brewin-atlas-relations-breadcrumb is-hidden" });

    const stage = root.createDiv({ cls: "brewin-atlas-relations-stage" });
    stage.tabIndex = 0;
    this.emptyEl = stage.createDiv({ cls: "brewin-atlas-relations-empty" });

    this.svg = activeDocument.createElementNS(SVG_NS, "svg");
    this.svg.addClass("brewin-atlas-relations-svg");
    this.world = activeDocument.createElementNS(SVG_NS, "g");
    this.svg.appendChild(this.world);
    stage.appendChild(this.svg);
    this.bindPanZoom(stage);
    this.bindKeyboard(stage);

    this.renderSearchControl(stage);
    this.legendEl = stage.createDiv({ cls: "brewin-atlas-relations-legend" });
    // Every overlay sits inside the same element the pan/zoom drag listener is bound to; without
    // this, pressing down on a legend chip — or, worse, dragging the spacing slider's thumb —
    // would also register as a pan gesture and fight the control for the pointer.
    this.legendEl.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.renderSpacingControl(stage);

    this.resizeObserver = new ResizeObserver(() => {
      // The first layout of a just-opened pane can come after the first render.
      if (this.fitPending && this.fitNow()) return;
      this.applyTransform();
    });
    this.resizeObserver.observe(stage);
    const shown = whenShown(this.containerEl, () => this.onResize());
    this.register(() => shown.disconnect());

    // If a pin's popup or a command handed us a starting focus before the leaf opened, use it;
    // otherwise fall back to whatever note is open, the same way the map's "follow" does.
    if (!this.focus && this.followActive) this.followActiveNote();

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        if (this.followActive) this.followActiveNote();
      })
    );

    this.render();
  }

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

  async onClose(): Promise<void> {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.svg = null;
    this.world = null;
    this.legendEl = null;
  }

  private followCheck: HTMLInputElement | null = null;

  private setFollow(on: boolean): void {
    this.followActive = on;
    if (this.followCheck) this.followCheck.checked = on;
    this.plugin.settings.relationsFollowActive = on;
    void this.plugin.saveSettings();
    if (on) this.followActiveNote();
  }

  /** Called from outside — the "show relations for active note" command, or a pin's context menu. */
  setFocus(id: NodeId, pushHistory = true): void {
    if (pushHistory && id !== this.focus) {
      // Standard browser-history shape: drop anything ahead of where we are, then append.
      this.history = [...this.history.slice(0, this.historyIndex + 1), id];
      this.historyIndex = this.history.length - 1;
    }
    this.focus = id;
    this.compare = null;
    this.selectedNode = null;
    this.pan = { x: 0, y: 0 };
    this.zoom = 1;
    // At 1:1 a busy neighbourhood is wider than a phone, and the first thing seen was a label cut
    // off at the edge. Arrive fitted instead (never enlarged past 1:1).
    this.fitPending = true;
    this.render();
  }

  private followActiveNote(): void {
    const path = this.app.workspace.getActiveFile()?.path;
    if (path && this.plugin.graph().nodes.has(path)) this.setFocus(path, false);
  }

  /** Somewhere to begin: the notes last open, and the countries with the most places. */
  private renderStart(): void {
    const el = this.emptyEl;
    if (!el) return;
    el.empty();
    el.createDiv({ cls: "brewin-atlas-starter-title", text: "Pick a note to see everything it is tied to" });
    const folders = this.plugin.settings.worldFolders.map((f) => `${f.replace(/\/+$/, "")}/`);
    const recent = this.app.workspace.getLastOpenFiles().filter((p) => folders.some((f) => p.startsWith(f))).slice(0, 6);
    const countries = leaders(this.plugin.dashboardNow()?.countries ?? [], null, 10)
      .map((c) => this.app.metadataCache.getFirstLinkpathDest(c.label, "")?.path)
      .filter((p): p is string => !!p);
    const group = (title: string, paths: string[], family: number): void => {
      if (!paths.length) return;
      el.createDiv({ cls: "brewin-atlas-insight-label", text: title });
      const row = el.createDiv({ cls: "brewin-atlas-starter-chips" });
      for (const path of paths) {
        const b = row.createEl("button", { cls: `brewin-atlas-foot-chip brewin-atlas-fam-${family}`, text: path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "") });
        b.addEventListener("pointerdown", (e) => e.stopPropagation());
        b.addEventListener("click", () => this.setFocus(path));
      }
    };
    group("Open lately", recent, 1);
    group("Countries with the most places", countries, 5);
    const find = el.createEl("button", { cls: "brewin-atlas-starter-all", text: "Find any note" });
    find.addEventListener("pointerdown", (e) => e.stopPropagation());
    find.addEventListener("click", () => this.pickFocus());
  }

  // ── Header ───────────────────────────────────────────────────────────────

  private renderHeader(root: HTMLElement): void {
    renderNav(root, "relations", this.plugin);
    const header = root.createDiv({ cls: "brewin-atlas-header brewin-atlas-relations-header" });

    this.backBtn = header.createEl("button", { cls: "brewin-atlas-header-btn" });
    setIcon(this.backBtn, "chevron-left");
    this.backBtn.setAttr("aria-label", "Back");
    this.backBtn.addEventListener("click", () => this.stepHistory(-1));

    this.forwardBtn = header.createEl("button", { cls: "brewin-atlas-header-btn" });
    setIcon(this.forwardBtn, "chevron-right");
    this.forwardBtn.setAttr("aria-label", "Forward");
    this.forwardBtn.addEventListener("click", () => this.stepHistory(1));

    const focusBox = header.createDiv({ cls: "brewin-atlas-focus brewin-atlas-relations-focus" });
    const row = focusBox.createDiv({ cls: "brewin-atlas-focus-row" });
    this.pickBtn = row.createEl("button", { cls: "brewin-atlas-focus-pick", text: "Choose a note…" });
    this.pickBtn.addEventListener("click", () => this.pickFocus());

    const hops = header.createDiv({ cls: "brewin-atlas-hops" });
    hops.createSpan({ cls: "brewin-atlas-focus-label", text: "within" });
    const slider = hops.createEl("input", { type: "range" });
    this.hopsSlider = slider;
    slider.min = "1";
    slider.max = "4";
    slider.step = "1";
    slider.value = String(this.hops);
    this.hopsLabel = hops.createSpan({
      cls: "brewin-atlas-hops-value",
      text: `${this.hops} hop${this.hops === 1 ? "" : "s"}`,
    });
    slider.addEventListener("input", () => {
      this.hopsLabel!.setText(`${slider.value} hop${slider.value === "1" ? "" : "s"}`);
    });
    slider.addEventListener("change", () => {
      this.hops = Number(slider.value);
      this.plugin.settings.relationsHops = this.hops;
      void this.plugin.saveSettings();
      this.render();
    });

    const follow = header.createDiv({ cls: "brewin-atlas-follow brewin-atlas-wide-only" });
    const check = follow.createEl("input", { type: "checkbox" });
    check.checked = this.followActive;
    check.id = "brewin-atlas-relations-follow";
    const label = follow.createEl("label", { text: "Follow the open note" });
    label.htmlFor = check.id;
    this.followCheck = check;
    check.addEventListener("change", () => this.setFollow(check.checked));

    header.createDiv({ cls: "brewin-atlas-header-spacer" });

    // These two are view preferences, set once and left. On a phone they live in the ⋯ menu so
    // the header keeps to two rows.
    this.declutterBtn = header.createEl("button", { cls: "brewin-atlas-header-btn brewin-atlas-wide-only" });
    setIcon(this.declutterBtn, "git-merge");
    this.declutterBtn.toggleClass("is-active", this.declutter);
    this.declutterBtn.setAttr("aria-label", "Hide bridge nodes — collapse shared fields into a direct line");
    this.declutterBtn.addEventListener("click", () => {
      this.declutter = !this.declutter;
      this.declutterBtn!.toggleClass("is-active", this.declutter);
      this.plugin.settings.relationsDeclutter = this.declutter;
      void this.plugin.saveSettings();
      this.render();
    });

    this.groupsBtn = header.createEl("button", { cls: "brewin-atlas-header-btn brewin-atlas-wide-only" });
    setIcon(this.groupsBtn, "square-dashed");
    this.groupsBtn.toggleClass("is-active", this.showGroups);
    this.groupsBtn.setAttr("aria-label", "Draw a box behind each property group");
    this.groupsBtn.addEventListener("click", () => {
      this.showGroups = !this.showGroups;
      this.groupsBtn!.toggleClass("is-active", this.showGroups);
      this.plugin.settings.relationsShowGroups = this.showGroups;
      void this.plugin.saveSettings();
      this.render();
    });

    const mapBtn = header.createEl("button", { cls: "brewin-atlas-header-btn brewin-atlas-first-row" });
    setIcon(mapBtn, "map");
    mapBtn.setAttr("aria-label", "Show this neighbourhood on the map");
    mapBtn.addEventListener("click", () => {
      if (this.focus) void this.plugin.showFilterOnMap(this.focus, this.hops);
    });

    const typedBtn = header.createEl("button", { cls: "brewin-atlas-header-btn brewin-atlas-first-row" });
    setIcon(typedBtn, "list-tree");
    typedBtn.setAttr("aria-label", "Typed relations of this note");
    typedBtn.addEventListener("click", () => {
      if (this.focus) this.plugin.showTypedRelations(this.focus);
    });

    const fitBtn = header.createEl("button", { cls: "brewin-atlas-header-btn" });
    setIcon(fitBtn, "scan-search");
    fitBtn.setAttr("aria-label", "Fit everything on screen");
    fitBtn.addEventListener("click", () => this.fitToView());

    const resetBtn = header.createEl("button", { cls: "brewin-atlas-header-btn" });
    setIcon(resetBtn, "scan");
    resetBtn.createSpan({ text: "Recentre" });
    resetBtn.setAttr("aria-label", "Reset pan and zoom");
    resetBtn.addEventListener("click", () => {
      this.pan = { x: 0, y: 0 };
      this.zoom = 1;
      this.applyTransform();
    });

    const moreBtn = header.createEl("button", { cls: "brewin-atlas-header-btn brewin-atlas-first-row" });
    setIcon(moreBtn, "more-horizontal");
    moreBtn.setAttr("aria-label", "More");
    moreBtn.addEventListener("click", (e) => this.showMoreMenu(e));
  }

  private showMoreMenu(event: MouseEvent): void {
    const menu = new Menu();
    // On a phone the header's toggles are here instead (see renderHeader).
    if (window.matchMedia("(max-width: 700px)").matches) {
      menu.addItem((i) =>
        i
          .setTitle("Follow the open note")
          .setIcon("crosshair")
          .setChecked(this.followActive)
          .onClick(() => this.setFollow(!this.followActive))
      );
      menu.addItem((i) =>
        i
          .setTitle("Hide bridge nodes")
          .setIcon("git-merge")
          .setChecked(this.declutter)
          .onClick(() => this.declutterBtn?.click())
      );
      menu.addItem((i) =>
        i
          .setTitle("Boxes behind groups")
          .setIcon("square-dashed")
          .setChecked(this.showGroups)
          .onClick(() => this.groupsBtn?.click())
      );
      menu.addSeparator();
    }
    menu.addItem((i) =>
      i
        .setTitle("Typed relations…")
        .setIcon("list-tree")
        .setDisabled(!this.focus)
        .onClick(() => this.focus && this.plugin.showTypedRelations(this.focus))
    );
    menu.addItem((i) =>
      i
        .setTitle("Compare with…")
        .setIcon("git-compare")
        .setDisabled(!this.focus)
        .onClick(() => this.compareWith())
    );
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle("Save this view…")
        .setIcon("bookmark-plus")
        .setDisabled(!this.focus)
        .onClick(() => this.saveCurrentView())
    );
    menu.addItem((i) =>
      i
        .setTitle(`Saved views (${this.plugin.settings.relationsSavedViews.length})`)
        .setIcon("bookmark")
        .onClick(() => this.manageSavedViews())
    );
    menu.showAtMouseEvent(event);
  }

  /**
   * The "expand and retract" control, floating over the top-right of the canvas rather than
   * competing for space in the already-busy header — it is a dial on the diagram, not a setting.
   *
   * Deliberately separate from zoom (bound to the mouse wheel): zoom scales the whole picture,
   * node and label together, so two overlapping labels on a crowded ring stay exactly as
   * overlapped at any zoom level. This changes the ring radius itself, which is the only thing
   * that actually buys more room between siblings relative to a label's fixed size.
   */
  private renderSpacingControl(stage: HTMLElement): void {
    const box = stage.createDiv({ cls: "brewin-atlas-relations-spacing" });
    // See the matching note on the legend — without this the slider's own drag would double as
    // a pan gesture on the canvas underneath it.
    box.addEventListener("pointerdown", (e) => e.stopPropagation());
    setIcon(box.createSpan({ cls: "brewin-atlas-relations-spacing-icon" }), "unfold-horizontal");
    const slider = box.createEl("input", { type: "range" });
    this.spacingSlider = slider;
    slider.min = String(MIN_RING_SPACING);
    slider.max = String(MAX_RING_SPACING);
    slider.step = "10";
    slider.value = String(this.ringSpacing);
    this.spacingLabel = box.createSpan({ cls: "brewin-atlas-relations-spacing-value", text: `${this.ringSpacing}` });

    // Live on every drag frame, not just on release — "expand and retract" reads as something
    // you pull on and watch respond, not a value you set and confirm.
    slider.addEventListener("input", () => {
      this.ringSpacing = Number(slider.value);
      this.spacingLabel!.setText(String(this.ringSpacing));
      this.render();
    });
    slider.addEventListener("change", () => {
      this.plugin.settings.relationsRingSpacing = this.ringSpacing;
      void this.plugin.saveSettings();
    });
  }

  /** Top-left overlay, matching the legend/spacing corners. A quick filter over whatever is
   *  currently drawn — not a vault-wide search, which Obsidian's own search already covers. */
  private renderSearchControl(stage: HTMLElement): void {
    const box = stage.createDiv({ cls: "brewin-atlas-relations-search" });
    box.addEventListener("pointerdown", (e) => e.stopPropagation());
    setIcon(box.createSpan({ cls: "brewin-atlas-relations-search-icon" }), "search");
    const input = box.createEl("input", { type: "search", placeholder: "Find a node… ( / )" });
    this.searchInput = input;
    input.addEventListener("input", () => {
      this.searchQuery = input.value.trim().toLowerCase();
      this.updateSearchHighlight();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      input.value = "";
      this.searchQuery = "";
      this.updateSearchHighlight();
      input.blur();
    });
    this.searchStatusEl = box.createSpan({ cls: "brewin-atlas-relations-search-status" });
  }

  private stepHistory(dir: 1 | -1): void {
    const next = this.historyIndex + dir;
    if (next < 0 || next >= this.history.length) return;
    this.jumpToHistory(next);
  }

  private jumpToHistory(index: number): void {
    if (index < 0 || index >= this.history.length) return;
    this.historyIndex = index;
    this.focus = this.history[index];
    this.compare = null;
    this.selectedNode = null;
    this.pan = { x: 0, y: 0 };
    this.zoom = 1;
    this.render();
  }

  private pickFocus(): void {
    const candidates = focusCandidates(this.plugin.graph(), { hubCutoff: this.plugin.settings.hubCutoff });
    new NotePickerModal(this.app, candidates, (choice) => this.setFocus(choice.id)).open();
  }

  // ── Compare ──────────────────────────────────────────────────────────────

  private compareWith(): void {
    if (!this.focus) return;
    const candidates = focusCandidates(this.plugin.graph(), { hubCutoff: this.plugin.settings.hubCutoff }).filter(
      (c) => c.id !== this.focus
    );
    new NotePickerModal(this.app, candidates, (choice) => this.startCompare(choice.id)).open();
  }

  /**
   * Find the weighted routes from the focus to `target` and switch the diagram to lanes. Routes
   * avoid the hub blocklist unless `allowHubs`; when none does, the blocklist is lifted rather
   * than reporting "no connection", and the breadcrumb says the answer runs through hubs.
   */
  private startCompare(target: NodeId, allowHubs = false): void {
    if (!this.focus) return;
    let hubs: CompareState["hubs"] = allowHubs ? "allowed" : "avoided";
    let routes = this.plugin.compareRoutes(this.focus, target, allowHubs);
    if (routes.length === 0 && !allowHubs) {
      routes = this.plugin.compareRoutes(this.focus, target, true);
      hubs = "needed";
    }
    if (routes.length === 0) {
      const hops = this.plugin.settings.worldPath.maxHops;
      new Notice(`Brewin Atlas: no route to ${this.titleOf(target)} within ${hops} hops`);
      return;
    }
    this.compare = { target, routes, selected: 0, hubs };
    this.selectedNode = null;
    // Capped at 1:1 — a two-hop answer is three nodes, and fitting those would blow them up to
    // three times their size. On a phone a six-hop answer would shrink to dots; it keeps a
    // readable floor and starts at the focus end instead.
    this.fitPending = true;
    this.render();
  }

  private clearCompare(): void {
    this.compare = null;
    this.selectedNode = null;
    // The lanes' framing means nothing to the rings, which are laid out around the origin.
    this.pan = { x: 0, y: 0 };
    this.zoom = 1;
    this.render();
  }

  // ── Saved views ──────────────────────────────────────────────────────────

  private saveCurrentView(): void {
    if (!this.focus) return;
    new SaveViewModal(this.app, (name) => {
      const view: SavedRelationsView = {
        name,
        focus: this.focus as NodeId,
        hops: this.hops,
        ringSpacing: this.ringSpacing,
        hiddenFields: [...this.hiddenFields],
      };
      this.plugin.settings.relationsSavedViews = [...this.plugin.settings.relationsSavedViews, view];
      void this.plugin.saveSettings();
      new Notice(`Brewin Atlas: saved "${name}"`);
    }).open();
  }

  private manageSavedViews(): void {
    new SavedViewsModal(this.app, this.plugin.settings.relationsSavedViews, {
      onLoad: (view) => this.loadSavedView(view),
      onDelete: (view) => {
        this.plugin.settings.relationsSavedViews = this.plugin.settings.relationsSavedViews.filter(
          (v) => v !== view
        );
        void this.plugin.saveSettings();
      },
    }).open();
  }

  private loadSavedView(view: SavedRelationsView): void {
    this.hops = view.hops;
    this.ringSpacing = view.ringSpacing;
    this.hiddenFields = new Set(view.hiddenFields);
    if (this.hopsSlider) this.hopsSlider.value = String(this.hops);
    if (this.hopsLabel) this.hopsLabel.setText(`${this.hops} hop${this.hops === 1 ? "" : "s"}`);
    if (this.spacingSlider) this.spacingSlider.value = String(this.ringSpacing);
    if (this.spacingLabel) this.spacingLabel.setText(String(this.ringSpacing));
    this.setFocus(view.focus);
  }

  // ── Pan / zoom ───────────────────────────────────────────────────────────

  private bindPanZoom(stage: HTMLElement): void {
    let dragging = false;
    let last = { x: 0, y: 0 };
    // Pinch-to-zoom state. A mouse or trackpad never has more than one pointer down at once, so
    // this whole branch is simply never reached for those — the wheel handler below covers them.
    const pointers = new Map<number, { x: number; y: number }>();
    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    // A press on a group box: its field, and where it started. Cleared once the pointer travels
    // past TAP_SLOP (it's a pan after all) or a second finger lands (it's a pinch).
    let pressedField: string | null = null;
    let pressedAt = { x: 0, y: 0 };

    const pinchDistance = (): number => {
      const [a, b] = [...pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };

    stage.addEventListener("pointerdown", (e) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      stage.setPointerCapture(e.pointerId);

      if (pointers.size === 2) {
        // A second finger always means "pinch", never "pan" — even mid-drag.
        dragging = false;
        pressedField = null;
        pinchStartDist = pinchDistance();
        pinchStartZoom = this.zoom;
        return;
      }
      if (pointers.size > 2 || e.button !== 0) return;
      // A click on a node handles its own event and stops propagation, so a drag start here
      // means empty canvas or a group box — both pan.
      dragging = true;
      last = { x: e.clientX, y: e.clientY };
      const box = (e.target as Element).closest?.(".brewin-atlas-relations-fieldbox");
      pressedField = box?.getAttribute("data-field") ?? null;
      pressedAt = last;
    });
    stage.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 2) {
        if (pinchStartDist > 0) {
          this.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinchStartZoom * (pinchDistance() / pinchStartDist)));
          this.applyTransform();
        }
        return;
      }
      if (!dragging) return;
      if (pressedField && Math.hypot(e.clientX - pressedAt.x, e.clientY - pressedAt.y) > TAP_SLOP) {
        pressedField = null;
      }
      this.pan.x += e.clientX - last.x;
      this.pan.y += e.clientY - last.y;
      last = { x: e.clientX, y: e.clientY };
      this.applyTransform();
    });
    // Lifting either finger ends the current gesture outright rather than trying to seamlessly
    // hand off from a pinch back to a one-finger pan — simple to reason about, and a fresh touch
    // starts a fresh gesture immediately after.
    const release = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      pinchStartDist = 0;
      dragging = false;
      pressedField = null;
    };
    stage.addEventListener("pointerup", (e) => {
      // Handled here rather than as a click on the box: the stage holds pointer capture, so the
      // click lands on the stage, not the rect.
      const field = dragging ? pressedField : null;
      release(e);
      if (!field) return;
      if (this.hiddenFields.has(field)) this.hiddenFields.delete(field);
      else this.hiddenFields.add(field);
      this.render();
    });
    stage.addEventListener("pointercancel", release);

    stage.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        this.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.zoom * factor));
        this.applyTransform();
      },
      { passive: false }
    );
  }

  private applyTransform(): void {
    if (!this.world || !this.svg) return;
    const rect = this.svg.getBoundingClientRect();
    const cx = rect.width / 2 + this.pan.x;
    const cy = rect.height / 2 + this.pan.y;
    this.world.setAttr("transform", `translate(${cx} ${cy}) scale(${this.zoom})`);
    // Fitted to a phone, a diagram shrinks its labels past reading. They are drawn larger to make up for it, as far
    // as they can be without running into each other.
    const narrow = window.matchMedia("(max-width: 700px)").matches;
    this.svg.style.setProperty("--brewin-atlas-label", `${narrow ? Math.min(20, Math.max(11, 9 / this.zoom)) : 11}px`);
  }

  private panTo(worldX: number, worldY: number): void {
    this.pan = { x: -worldX * this.zoom, y: -worldY * this.zoom };
    this.applyTransform();
  }

  /**
   * Zoom and pan so everything currently drawn fits in the stage, with a little breathing room.
   * `minZoom` stops a wide diagram shrinking past legibility; what then overflows is anchored at
   * its left — the focus — and the rest is a pan away. Returns false if the stage has no size yet.
   */
  private fitToView(maxZoom = MAX_ZOOM, minZoom = MIN_ZOOM): boolean {
    if (!this.currentBounds || !this.svg) return false;
    const rect = this.svg.getBoundingClientRect();
    const { minX, minY, maxX, maxY } = this.currentBounds;
    const w = maxX - minX;
    const h = maxY - minY;
    if (w <= 0 || h <= 0 || rect.width === 0 || rect.height === 0) return false;
    // Labels drawn larger to be read on a phone (see applyTransform) reach further than the diagram's own bounds.
    const PADDING = window.matchMedia("(max-width: 700px)").matches ? 96 : 48;
    const scale = Math.min((rect.width - PADDING) / w, (rect.height - PADDING) / h);
    this.zoom = Math.min(maxZoom, Math.max(minZoom, scale));
    const visibleW = (rect.width - PADDING) / this.zoom;
    const centreX = w > visibleW ? minX + visibleW / 2 : (minX + maxX) / 2;
    this.panTo(centreX, (minY + maxY) / 2);
    return true;
  }

  /** The fit a new focus or comparison arrives with. Lanes keep a phone-legible floor. */
  private fitNow(): boolean {
    const narrow = window.matchMedia("(max-width: 700px)").matches;
    const done = this.fitToView(1, this.compare && narrow ? 0.5 : MIN_ZOOM);
    if (done) this.fitPending = false;
    return done;
  }

  // ── Keyboard navigation ──────────────────────────────────────────────────

  private bindKeyboard(stage: HTMLElement): void {
    stage.addEventListener("keydown", (e) => {
      if (activeDocument.activeElement === this.searchInput) return; // let the input type normally

      if (e.key === "/") {
        e.preventDefault();
        this.searchInput?.focus();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (this.compare) this.clearCompare();
        else this.stepHistory(-1);
        return;
      }

      const order = this.navOrder();
      if (order.length === 0) return;
      const currentIndex = this.selectedNode ? order.findIndex((n) => n.id === this.selectedNode) : -1;

      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        this.selectedNode = order[(currentIndex + 1 + order.length) % order.length].id;
        this.render();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        this.selectedNode = order[currentIndex <= 0 ? order.length - 1 : currentIndex - 1].id;
        this.render();
      } else if (e.key === "Enter") {
        if (this.selectedNode && this.selectedNode !== this.focus) {
          e.preventDefault();
          this.setFocus(this.selectedNode);
        }
      } else if (e.key === " " || e.key.toLowerCase() === "o") {
        if (this.selectedNode && !isVirtual(this.selectedNode)) {
          e.preventDefault();
          void this.openNote(this.selectedNode, false);
        }
      }
    });
  }

  /** Stable cycling order for the arrow keys — ring first, then angle, so it sweeps outward and
   *  around rather than jumping unpredictably between siblings. */
  private navOrder(): LayoutNode[] {
    if (!this.currentLayout) return [];
    return [...this.currentLayout.nodes].sort((a, b) => a.ring - b.ring || a.angle - b.angle);
  }

  // ── Search ───────────────────────────────────────────────────────────────

  /**
   * Highlights matches in place rather than re-rendering, so the search box never loses focus or
   * its caret position while the user types.
   *
   * With a match, everything except the connecting path — the matches themselves, and each
   * match's chain of tree-parents back to the focus — disappears entirely rather than merely
   * dimming, on the theory that "how does this relate" is a question best answered by removing
   * the clutter, not by asking the eye to pick a bright thread out of a dim one.
   */
  private updateSearchHighlight(): void {
    const query = this.searchQuery;
    const matches = query && this.currentLayout ? this.currentLayout.nodes.filter((n) => n.title.toLowerCase().includes(query)) : [];
    const matchIds = new Set(matches.map((n) => n.id));

    const connecting = new Set<NodeId>();
    for (const match of matches) {
      let cur: NodeId | undefined = match.id;
      while (cur !== undefined && !connecting.has(cur)) {
        connecting.add(cur);
        cur = this.parentOf.get(cur);
      }
    }
    const filtering = matches.length > 0;

    for (const [id, el] of this.nodeElements) {
      el.toggleClass("is-search-match", matchIds.has(id));
      el.toggleClass("is-search-hidden", filtering && !connecting.has(id));
    }
    for (const { el, from, to } of this.edgeElements) {
      el.toggleClass("is-search-hidden", filtering && !(connecting.has(from) && connecting.has(to)));
    }

    if (!this.searchStatusEl) return;
    if (!query) {
      this.searchStatusEl.setText("");
    } else if (matches.length === 0) {
      const graph = this.plugin.graph();
      const existsElsewhere = [...graph.nodes.values()].some((n) => n.title.toLowerCase().includes(query));
      this.searchStatusEl.setText(existsElsewhere ? "not in range" : "no match");
    } else if (matches.length === 1) {
      this.searchStatusEl.setText("1 match");
      this.panTo(matches[0].x, matches[0].y);
    } else {
      this.searchStatusEl.setText(`${matches.length} matches`);
    }
  }

  // ── Rendering ────────────────────────────────────────────────────────────

  render(): void {
    if (!this.svg || !this.world) return;

    if (this.pickBtn) {
      this.pickBtn.setText(this.focus ? this.titleOf(this.focus) : "Choose a note…");
    }
    if (this.backBtn) this.backBtn.toggleClass("is-disabled", this.historyIndex <= 0);
    if (this.forwardBtn) {
      this.forwardBtn.toggleClass("is-disabled", this.historyIndex >= this.history.length - 1);
    }

    this.world.empty();
    this.nodeElements.clear();
    this.edgeElements = [];
    this.renderBreadcrumb();
    // The ring count means nothing to a lane diagram, whose reach is the route length — a live
    // slider reading "2 hops" over a six-hop route would look like the view had ignored it.
    if (this.hopsSlider) this.hopsSlider.disabled = this.compare !== null;

    if (!this.focus) {
      this.renderStart();
      this.emptyEl?.removeClass("is-hidden");
      this.svg.addClass("is-hidden");
      this.legendEl?.empty();
      this.currentLayout = null;
      this.currentBounds = null;
      this.parentOf = new Map();
      this.updateSearchHighlight();
      return;
    }

    // Colours are indexed into the vault's actual field order, not hashed, so "Operators" is
    // always the same colour rather than shifting with whatever happens to be on screen — see
    // fieldColors.ts. Computed before the layout call, not after, so the same order also decides
    // which field's sector comes first going round the circle — the legend and the diagram agree
    // on "where Operators is" rather than each picking independently.
    // "Parent" isn't a facet field — it never appears in an atlas site's own frontmatter, only on
    // the entity-note edges that chain an ownership relationship past it (see graph.ts) — but it
    // deserves the same guaranteed-distinct treatment "Tag" gets, not a hashed fallback colour.
    const knownOrder = [...this.plugin.settings.facetFields, "Tag", "Parent"];

    const graph = this.plugin.graph();
    this.svg.toggleClass("is-comparing", this.compare !== null);
    if (this.compare) {
      this.renderCompare(graph, this.compare, knownOrder);
      return;
    }

    const baseOpts = {
      hops: this.hops,
      hubCutoff: this.plugin.settings.hubCutoff,
      ringSpacing: this.ringSpacing,
      fieldOrder: knownOrder,
    };
    // The uncollapsed layout, always computed — the legend is built from it so a collapsed
    // category still has a chip to click to bring it back, and it tells "nothing connects" apart
    // from "you collapsed everything".
    const full = radialLayout(graph, this.focus, baseOpts);
    const collapsing = this.hiddenFields.size > 0;
    const raw = collapsing
      ? radialLayout(graph, this.focus, { ...baseOpts, collapsedFields: [...this.hiddenFields] })
      : full;
    const layout = this.declutter ? collapseBridges(raw) : raw;

    if (this.selectedNode && !layout.nodes.some((n) => n.id === this.selectedNode)) this.selectedNode = null;

    // Built from `full`, not `layout` — a collapsed field has no nodes on screen but still needs
    // its chip.
    this.renderLegend(full.nodes, knownOrder);

    if (layout.nodes.length <= 1) {
      const allCollapsed = collapsing && full.nodes.length > 1;
      this.emptyEl?.setText(
        allCollapsed
          ? "Every category is collapsed — click a legend chip to bring one back."
          : `Nothing within ${this.hops} hop${this.hops === 1 ? "" : "s"} of this note.`
      );
      this.emptyEl?.removeClass("is-hidden");
      this.svg.addClass("is-hidden");
      this.currentLayout = layout;
      this.currentBounds = null;
      this.parentOf = treeParents(layout);
      this.updateSearchHighlight();
      return;
    }

    this.emptyEl?.addClass("is-hidden");
    this.svg.removeClass("is-hidden");
    this.currentLayout = layout;
    this.currentBounds = this.computeBounds(layout.nodes);
    this.parentOf = treeParents(layout);

    const byId = new Map(layout.nodes.map((n) => [n.id, n]));

    // Rings, then group boxes, then edges, then nodes — each layer painted over the last, so a
    // box never covers an edge and an edge never covers a node or its label.
    this.drawRings(layout.nodes);
    if (this.showGroups) this.drawFieldBoxes(layout.nodes, knownOrder);
    for (const edge of layout.edges) this.drawEdge(edge, byId, knownOrder, null);
    for (const node of layout.nodes) this.drawNode(node, knownOrder, null);

    if (!(this.fitPending && this.fitNow())) this.applyTransform();
    this.updateSearchHighlight();
  }

  /**
   * Compare mode's diagram: one lane per route, the selected route drawn full strength and the
   * others receding. No rings, group boxes, collapsing or declutter — each of those rearranges a
   * neighbourhood, and this diagram is only the routes.
   */
  private renderCompare(graph: LinkGraph, compare: CompareState, knownOrder: string[]): void {
    // The spacing slider still means "give me more room": steps a little wider than rings, since
    // lane labels run diagonally and need the extra reach.
    const layout = routeLanes(graph, compare.routes, {
      stepSpacing: this.ringSpacing * 1.4,
      laneSpacing: this.ringSpacing,
    });
    if (this.selectedNode && !layout.nodes.some((n) => n.id === this.selectedNode)) this.selectedNode = null;
    this.renderLegend(layout.nodes, knownOrder, false);

    this.emptyEl?.addClass("is-hidden");
    this.svg?.removeClass("is-hidden");
    this.currentLayout = layout;
    this.currentBounds = this.computeBounds(layout.nodes);
    this.parentOf = treeParents(layout);

    const route = compare.routes[compare.selected];
    const pathNodes = new Set(route.nodes);
    const pathEdges = new Set(route.nodes.slice(0, -1).map((id, i) => edgeKey(id, route.nodes[i + 1])));
    const byId = new Map(layout.nodes.map((n) => [n.id, n]));
    for (const edge of layout.edges) this.drawEdge(edge, byId, knownOrder, pathEdges);
    for (const node of layout.nodes) this.drawNode(node, knownOrder, pathNodes);

    if (!(this.fitPending && this.fitNow())) this.applyTransform();
    this.updateSearchHighlight();
  }

  /**
   * How far one node reaches, in world units — its dot plus its label to the right of it.
   * Estimated rather than measured: a per-node getBBox() call works but costs a style/layout
   * read for every node on every render, and an estimate is all either caller needs, whether
   * that's "everything visible" (Fit) or "everything sharing a field" (the grouping boxes).
   */
  private nodeExtent(n: LayoutNode): Bounds {
    const r = nodeRadius(n);
    const labelLen = r + 6 + n.title.length * LABEL_CHAR_WIDTH;
    // The focus, and both ends of a compare route, keep a plain horizontal label on the side
    // they face.
    if (n.ring === 0 || n.endpoint) {
      return Math.cos(n.angle) < 0
        ? { minX: n.x - labelLen, minY: n.y - r, maxX: n.x + r, maxY: n.y + r + 10 }
        : { minX: n.x - r, minY: n.y - r, maxX: n.x + labelLen, maxY: n.y + r + 10 };
    }
    // Every other label runs outward along the node's own spoke (see drawNode), so its far end
    // sits roughly this far along that angle — estimated, as the horizontal version was.
    const tipX = n.x + Math.cos(n.angle) * labelLen;
    const tipY = n.y + Math.sin(n.angle) * labelLen;
    return {
      minX: Math.min(n.x - r, tipX) - 4,
      minY: Math.min(n.y - r, tipY) - 9,
      maxX: Math.max(n.x + r, tipX) + 4,
      maxY: Math.max(n.y + r, tipY) + 9,
    };
  }

  private computeBounds(nodes: LayoutNode[]): Bounds | null {
    if (nodes.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of nodes) {
      const e = this.nodeExtent(n);
      minX = Math.min(minX, e.minX);
      minY = Math.min(minY, e.minY);
      maxX = Math.max(maxX, e.maxX);
      maxY = Math.max(maxY, e.maxY);
    }
    return { minX, minY, maxX, maxY };
  }

  /** Compare-mode status if a comparison is active, else the pivot trail — never both, since
   *  showing "how did I get here" and "how do these two relate" at once would be one row too many. */
  private renderBreadcrumb(): void {
    if (!this.breadcrumbEl) return;
    this.breadcrumbEl.empty();

    if (this.compare) {
      this.renderCompareRoutes(this.breadcrumbEl, this.compare);
      return;
    }

    if (this.history.length <= 1) {
      this.breadcrumbEl.addClass("is-hidden");
      return;
    }
    this.breadcrumbEl.removeClass("is-hidden");
    const trail = this.breadcrumbEl.createDiv({ cls: "brewin-atlas-relations-trail" });
    this.history.slice(0, this.historyIndex + 1).forEach((id, i) => {
      if (i > 0) trail.createSpan({ cls: "brewin-atlas-relations-trail-sep", text: " › " });
      const isCurrent = i === this.historyIndex;
      const item = trail.createEl(isCurrent ? "span" : "a", {
        cls: "brewin-atlas-relations-trail-item" + (isCurrent ? " is-current" : ""),
        text: this.titleOf(id),
      });
      if (!isCurrent) item.addEventListener("click", () => this.jumpToHistory(i));
    });
  }

  /**
   * The compare status row and one line per route: its hop count and cost, then the route itself
   * with each connector naming the field it crossed. Clicking a line highlights that route.
   */
  private renderCompareRoutes(el: HTMLElement, compare: CompareState): void {
    el.removeClass("is-hidden");
    const graph = this.plugin.graph();
    const count = compare.routes.length;

    const row = el.createDiv({ cls: "brewin-atlas-relations-compare" });
    row.createSpan({ text: "Comparing to " });
    row.createSpan({ cls: "brewin-atlas-relations-compare-target", text: this.titleOf(compare.target) });
    const note =
      compare.hubs === "needed"
        ? " — only through hub notes"
        : compare.hubs === "allowed"
          ? " — hub notes allowed"
          : "";
    row.createSpan({
      cls: "brewin-atlas-relations-compare-note",
      text: ` · ${count} route${count === 1 ? "" : "s"}${note}`,
    });
    if (compare.hubs !== "needed") {
      const avoided = compare.hubs === "avoided";
      const toggle = row.createEl("button", {
        cls: "brewin-atlas-inline-btn brewin-atlas-relations-compare-hubs",
        text: avoided ? "Allow hub notes" : "Avoid hub notes",
      });
      toggle.setAttr(
        "aria-label",
        avoided
          ? "Also route through the notes on the hub blocklist (Settings → World graph)"
          : "Route around the notes on the hub blocklist again"
      );
      toggle.addEventListener("click", () => this.startCompare(compare.target, avoided));
    }
    const clear = row.createEl("button", { cls: "brewin-atlas-inline-btn" });
    setIcon(clear, "x");
    clear.setAttr("aria-label", "Stop comparing");
    clear.addEventListener("click", () => this.clearCompare());

    const list = el.createDiv({ cls: "brewin-atlas-relations-routes" });
    compare.routes.forEach((route, i) => {
      const item = list.createDiv({ cls: "brewin-atlas-relations-route" });
      item.toggleClass("is-selected", i === compare.selected);
      item.createSpan({ cls: "brewin-atlas-relations-route-summary", text: `${i + 1} · ${pathSummary(route)}` });
      const chain = item.createSpan({ cls: "brewin-atlas-relations-route-chain" });
      const tokens = routeTokens(graph, route);
      for (const token of tokens) {
        chain.createSpan({
          cls: token.kind === "node" ? "brewin-atlas-relations-route-note" : "brewin-atlas-relations-route-link",
          text: token.text,
        });
      }
      // An unselected line is cut to one row, so the full route goes in the tooltip.
      item.setAttr("title", tokens.map((t) => t.text).join(" "));
      item.addEventListener("click", () => {
        compare.selected = i;
        this.render();
      });
    });
  }

  /** One chip per field, built from the uncollapsed layout so every category always has a chip.
   *  Clicking a chip collapses that category — its nodes leave the layout and the rest reflows —
   *  or brings it back if already collapsed. The chevron is the affordance; `is-off` fades a
   *  collapsed chip. Compare mode passes `collapsible: false` — there the legend is only a colour
   *  key, since collapsing does not apply to routes. */
  private renderLegend(nodes: LayoutNode[], knownOrder: string[], collapsible = true): void {
    if (!this.legendEl) return;
    this.legendEl.empty();

    const counts = new Map<string, number>();
    for (const node of nodes) {
      if (!node.field) continue; // the focus itself carries no field
      counts.set(node.field, (counts.get(node.field) ?? 0) + 1);
    }
    if (counts.size === 0) return;

    const fields = [...counts.keys()].sort((a, b) => {
      const ai = knownOrder.indexOf(a);
      const bi = knownOrder.indexOf(b);
      if (ai >= 0 && bi >= 0) return ai - bi;
      if (ai >= 0) return -1;
      if (bi >= 0) return 1;
      return a.localeCompare(b);
    });

    for (const field of fields) {
      const item = this.legendEl.createDiv({ cls: "brewin-atlas-relations-legend-item" });
      if (!collapsible) {
        item.addClass("is-static");
        const swatch = item.createSpan({ cls: "brewin-atlas-relations-legend-swatch" });
        swatch.style.background = colorForField(field, knownOrder);
        item.createSpan({ cls: "brewin-atlas-relations-legend-label", text: field });
        item.createSpan({ cls: "brewin-atlas-relations-legend-count", text: String(counts.get(field)) });
        continue;
      }
      const collapsed = this.hiddenFields.has(field);
      item.toggleClass("is-off", collapsed);
      setIcon(
        item.createSpan({ cls: "brewin-atlas-relations-legend-toggle" }),
        collapsed ? "chevron-right" : "chevron-down"
      );
      const swatch = item.createSpan({ cls: "brewin-atlas-relations-legend-swatch" });
      swatch.style.background = colorForField(field, knownOrder);
      item.createSpan({ cls: "brewin-atlas-relations-legend-label", text: field });
      item.createSpan({ cls: "brewin-atlas-relations-legend-count", text: String(counts.get(field)) });
      item.setAttr("aria-label", collapsed ? `Show ${field}` : `Collapse ${field}`);
      item.addEventListener("click", () => {
        if (this.hiddenFields.has(field)) this.hiddenFields.delete(field);
        else this.hiddenFields.add(field);
        this.render();
      });
    }
  }

  private drawRings(nodes: LayoutNode[]): void {
    // Radius per ring is read back from where the nodes actually landed, not recomputed from
    // `ringSpacing` — the layout may have pushed a crowded ring further out, and the guide circle
    // has to follow it.
    const radiusByRing = new Map<number, number>();
    for (const n of nodes) {
      if (n.ring > 0 && !radiusByRing.has(n.ring)) radiusByRing.set(n.ring, Math.hypot(n.x, n.y));
    }
    for (const radius of radiusByRing.values()) {
      const circle = activeDocument.createElementNS(SVG_NS, "circle");
      circle.setAttr("cx", "0");
      circle.setAttr("cy", "0");
      circle.setAttr("r", String(radius));
      circle.addClass("brewin-atlas-relations-ring");
      this.world!.appendChild(circle);
    }
  }

  /**
   * "Boxes around each property category" — one loosely-fitted rect per field, in that field's
   * own colour, drawn behind everything else. Clicking a box collapses that category, exactly
   * like clicking its legend chip does; the box is the same control offered at a larger,
   * on-canvas target. (Bringing a category back is done from the legend, since a collapsed one
   * has no box.)
   */
  private drawFieldBoxes(nodes: LayoutNode[], knownOrder: string[]): void {
    const boxes = computeFieldBoxes(nodes, (n) => this.nodeExtent(n));
    const padding = 14;

    // The legend's own order, so which box paints over which where two overlap — the only place
    // draw order is visible at all — stays the same from one render to the next.
    const fields = [...boxes.keys()].sort((a, b) => {
      const ai = knownOrder.indexOf(a);
      const bi = knownOrder.indexOf(b);
      if (ai >= 0 && bi >= 0) return ai - bi;
      if (ai >= 0) return -1;
      if (bi >= 0) return 1;
      return a.localeCompare(b);
    });

    for (const field of fields) {
      const box = boxes.get(field)!;
      const colour = colorForField(field, knownOrder);
      const x = box.minX - padding;
      const y = box.minY - padding;
      const dimmed = this.hiddenFields.has(field);

      const rect = activeDocument.createElementNS(SVG_NS, "rect");
      rect.setAttr("x", String(x));
      rect.setAttr("y", String(y));
      rect.setAttr("width", String(box.maxX - box.minX + padding * 2));
      rect.setAttr("height", String(box.maxY - box.minY + padding * 2));
      rect.setAttr("rx", "16");
      rect.addClass("brewin-atlas-relations-fieldbox");
      if (dimmed) rect.addClass("is-dimmed");
      rect.style.stroke = colour;
      rect.style.fill = colour;

      const titleEl = activeDocument.createElementNS(SVG_NS, "title");
      titleEl.textContent = `${field} — click to collapse`;
      rect.appendChild(titleEl);

      // Same action the legend chip offers, just reachable from the diagram itself — a click
      // anywhere in the box, not only on a node inside it. Unlike a node, a box covers most of
      // the canvas, so a press here must still pan: bindPanZoom reads `data-field` and treats
      // the press as a click only if the pointer barely moved.
      rect.setAttr("data-field", field);

      this.world!.appendChild(rect);

      const label = activeDocument.createElementNS(SVG_NS, "text");
      label.textContent = field;
      label.setAttr("x", String(x + 10));
      label.setAttr("y", String(y + 16));
      label.setAttr("pointer-events", "none");
      label.addClass("brewin-atlas-relations-fieldbox-label");
      if (dimmed) label.addClass("is-dimmed");
      label.style.fill = colour;
      this.world!.appendChild(label);
    }
  }

  private drawEdge(
    edge: LayoutEdge,
    byId: Map<NodeId, LayoutNode>,
    knownOrder: string[],
    pathEdges: Set<string> | null
  ): void {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) return;
    const line = activeDocument.createElementNS(SVG_NS, "line");
    line.setAttr("x1", String(a.x));
    line.setAttr("y1", String(a.y));
    line.setAttr("x2", String(b.x));
    line.setAttr("y2", String(b.y));
    line.addClass("brewin-atlas-relations-edge");
    if (!edge.tree) line.addClass("is-extra");
    line.style.stroke = colorForField(edge.field, knownOrder);

    const onPath = pathEdges?.has(edgeKey(edge.from, edge.to)) ?? false;
    if (onPath) line.addClass("is-path");
    else if (pathEdges) line.addClass("is-dimmed");
    // Only reachable while comparing — otherwise a collapsed field's edges are gone from the
    // layout entirely. Here they stay but recede, so the path still reads against them.
    else if (this.hiddenFields.has(edge.field)) line.addClass("is-dimmed");

    this.world!.appendChild(line);
    this.edgeElements.push({ el: line, from: edge.from, to: edge.to });
  }

  private drawNode(node: LayoutNode, knownOrder: string[], pathNodes: Set<NodeId> | null): void {
    const g = activeDocument.createElementNS(SVG_NS, "g");
    g.addClass("brewin-atlas-relations-node");
    if (node.ring === 0 || node.endpoint) g.addClass("is-focus");
    if (isVirtual(node.id)) g.addClass("is-virtual");
    if (node.id === this.selectedNode) g.addClass("is-kbd-selected");

    const onPath = pathNodes?.has(node.id) ?? false;
    if (onPath) g.addClass("is-path");
    else if (pathNodes) g.addClass("is-dimmed");
    // Only reachable while comparing (see the matching note in drawEdge).
    else if (node.field && this.hiddenFields.has(node.field)) g.addClass("is-dimmed");

    g.setAttr("transform", `translate(${node.x} ${node.y})`);

    const radius = nodeRadius(node);

    // An invisible circle, larger than the visible one, drawn first so the real one paints over
    // it — the smallest nodes are a 10px dot, which a finger cannot reliably land on. Capped
    // rather than fixed at a generous size (44px is the usual touch-target guideline) because a
    // crowded ring can pack siblings closer together than that, and overlapping hit areas would
    // make mis-taps more likely, not less; every listener below is bound to the group, so this
    // widens what any of them respond to without duplicating a single handler.
    const hit = activeDocument.createElementNS(SVG_NS, "circle");
    hit.setAttr("r", String(Math.max(radius, 12)));
    hit.addClass("brewin-atlas-relations-node-hit");
    g.appendChild(hit);

    const circle = activeDocument.createElementNS(SVG_NS, "circle");
    circle.setAttr("r", String(radius));
    circle.addClass("brewin-atlas-relations-node-dot");
    // The focus keeps the theme accent colour regardless of field — it has none, being the
    // thing everything else here is related *to* rather than related by way of.
    if (node.field) {
      circle.style.stroke = colorForField(node.field, knownOrder);
      circle.style.setProperty("--dot", colorForField(node.field, knownOrder));
    }
    g.appendChild(circle);

    const label = activeDocument.createElementNS(SVG_NS, "text");
    label.textContent = node.title;
    // `dy` in em rather than `dominant-baseline`, which some Electron/Chromium builds render
    // inconsistently for SVG text — this offset is the same everywhere and roughly centres the
    // cap height on the baseline point.
    label.setAttr("y", "0");
    label.setAttr("dy", "0.32em");
    if (node.ring === 0 || node.endpoint) {
      // The focus is at the centre with no meaningful angle — a plain horizontal label, as before.
      // A compare route's ends face outwards, so the left one puts its label on the left.
      const left = Math.cos(node.angle) < 0;
      label.setAttr("x", String(left ? -(radius + 6) : radius + 6));
      if (left) label.setAttr("text-anchor", "end");
    } else {
      // Every other label runs along its own spoke, so adjacent labels on a ring fan apart
      // instead of stacking straight on top of each other — the failure mode of a horizontal
      // label on a busy ring. Flipped upright on the left half so it never reads backwards; the
      // hover tooltip carries the full text for the near-vertical labels around 12 and 6 o'clock.
      const deg = (node.angle * 180) / Math.PI;
      const flip = Math.cos(node.angle) < 0;
      label.setAttr("transform", `rotate(${flip ? deg + 180 : deg})`);
      label.setAttr("x", String(flip ? -(radius + 6) : radius + 6));
      label.setAttr("text-anchor", flip ? "end" : "start");
    }
    g.appendChild(label);

    // Openability tracks whether the id is an actual vault path, not `node.real` — a node like
    // Australia's country note is "not real" in this graph's sense (it is not an atlas pin) but
    // is a perfectly real, openable file. Only a dangling link or a tag has no file behind it.
    const openable = !isVirtual(node.id);
    const titleEl = activeDocument.createElementNS(SVG_NS, "title");
    titleEl.textContent = openable
      ? `${node.title} — click to explore from here, right-click to open or see related notes`
      : `${node.title} — no note behind this; click to explore, right-click to see related notes`;
    g.appendChild(titleEl);

    g.addEventListener("pointerdown", (e) => e.stopPropagation());
    // Deliberately not double-click-to-open: a click re-centres the whole layout on this node
    // first, so by the time a second click would land the node has already moved out from under
    // the cursor. Right-click's "Open note" is the reliable path instead.
    g.addEventListener("click", (e) => {
      e.stopPropagation();
      this.selectedNode = node.id;
      if (node.id !== this.focus) this.setFocus(node.id);
      else this.render();
    });
    // Every node gets a menu, openable or not — a bridge like a shared operator has nothing to
    // open, but its whole purpose here is the list of notes it relates, which the menu still owes.
    g.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.showNodeMenu(node, e);
    });
    if (openable) {
      g.addEventListener("mouseover", (event) => {
        this.app.workspace.trigger("hover-link", {
          event,
          source: RELATIONS_VIEW_TYPE,
          hoverParent: this,
          targetEl: g,
          linktext: node.id,
          sourcePath: node.id,
        });
      });
    }

    this.world!.appendChild(g);
    this.nodeElements.set(node.id, g);
  }

  private showNodeMenu(node: LayoutNode, event: MouseEvent): void {
    const menu = new Menu();
    const openable = !isVirtual(node.id);

    if (openable) {
      menu.addItem((i) =>
        i.setTitle("Open note").setIcon("file-text").onClick(() => void this.openNote(node.id, false))
      );
      menu.addItem((i) =>
        i
          .setTitle("Open in new tab")
          .setIcon("file-plus")
          .onClick(() => void this.openNote(node.id, true))
      );
      // Only an actual atlas pin has coordinates to show — Australia's note, say, would not.
      if (node.real) {
        menu.addItem((i) =>
          i
            .setTitle("Show on map")
            .setIcon("map-pin")
            .onClick(() => void this.plugin.showOnMap(node.id))
        );
      }
    }

    const groups = directRelations(this.plugin.graph(), node.id, { hubCutoff: this.plugin.settings.hubCutoff });
    if (groups.length > 0) {
      if (openable) menu.addSeparator();
      for (const group of groups) {
        menu.addItem((i) => i.setTitle(group.via ? `via ${group.via}` : "Directly linked").setDisabled(true));
        for (const related of group.notes) {
          menu.addItem((i) =>
            i
              .setTitle(related.title)
              .setIcon("file-text")
              .onClick(() => void this.openNote(related.id, false))
          );
        }
      }
    } else if (!openable) {
      // A bridge cited by only one note has nothing to relate — worth saying, since right-
      // clicking it would otherwise produce a menu with nothing in it at all.
      menu.addItem((i) => i.setTitle("Nothing else shares this").setDisabled(true));
    }

    if (this.focus && node.id !== this.focus) {
      menu.addSeparator();
      menu.addItem((i) =>
        i
          .setTitle("Compare with focus")
          .setIcon("git-compare")
          .onClick(() => this.startCompare(node.id))
      );
    }

    menu.showAtMouseEvent(event);
  }

  private async openNote(path: string, newLeaf: boolean): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(`Brewin Atlas: ${path} is no longer in the vault`);
      return;
    }
    await this.app.workspace.getLeaf(newLeaf ? "tab" : false).openFile(file);
  }

  private titleOf(id: NodeId): string {
    return this.plugin.graph().nodes.get(id)?.title ?? id;
  }
}
