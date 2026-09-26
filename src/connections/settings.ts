// Settings shape and defaults. No Obsidian imports → unit-testable, and the tests can use the
// real defaults rather than a parallel set of magic numbers that drifts out of step.
// The setting *tab* lives in settingsTab.ts.
//
// `ConnectionsSettings` is a structural superset of GraphOptions and PathOptions, so the
// settings object can be handed straight to buildGraph() and shortestPath().

import { GraphOptions, PathOptions } from "./types";

export interface ConnectionsSettings extends GraphOptions, PathOptions {
  // ── Scope ──────────────────────────────────────────────────────────────────
  /** Folders left out of the graph entirely. _Archive alone is 6,400 of 9,400 notes. */
  excludedFolders: string[];
  excludedTags: string[];
  /** Frontmatter key holding the parent link. 3,234 notes use `up`. */
  hierarchyField: string;
  /** Other frontmatter keys whose links count as connections. */
  extraLinkFields: string[];

  // ── Path finding ───────────────────────────────────────────────────────────
  maxHops: number;
  maxPaths: number;
  hubPenaltyEnabled: boolean;
  /** Degree considered normal — below this a note is charged no hub penalty at all. */
  hubSoftDegree: number;
  /** How sharply degree above the soft threshold is punished. */
  hubExponent: number;
  /** Never route *through* these. Basename or full path. */
  excludedHubNotes: string[];
  costUp: number;
  costLink: number;
  costFrontmatter: number;
  useDanglingEdges: boolean;
  /** Cost of each leg of a note→missing-note→note bridge. */
  costDanglingHalfEdge: number;
  /** A missing note cited by more than this many notes bridges nothing — drop it. */
  danglingHubThreshold: number;
  useTagEdges: boolean;
  costTagHalfEdge: number;
  /** A tag on more notes than this is a category, not a connection. */
  tagHubThreshold: number;

  // ── Suggestions ────────────────────────────────────────────────────────────
  maxSuggestions: number;
  minSuggestionScore: number;
  weightTfidf: number;
  weightTitleMention: number;
  weightGraph: number;
  weightTags: number;
  weightSibling: number;
  /** Holds central notes down in suggestion lists without banning them outright. */
  hubDamping: number;
  insertTarget: "section" | "cursor" | "frontmatter";
  insertHeading: string;

  // ── Search ─────────────────────────────────────────────────────────────────
  /** How much graph proximity may reorder text matches. Multiplicative — it never adds hits. */
  graphBoost: number;
  searchLimit: number;

  // ── Index ──────────────────────────────────────────────────────────────────
  indexOnStartup: boolean;
  /** Files per idle slice while building the text index. */
  indexChunkSize: number;
  /** Shortest token kept. 2, not 3 — LAN, IP and OS are load-bearing in this vault. */
  minTokenLength: number;
  maxTermsPerNote: number;

  // ── View state (not user-facing) ───────────────────────────────────────────
  openSections: Record<string, boolean>;
  lastTab: "neighbourhood" | "paths";
}

export const CONNECTIONS_DEFAULTS: ConnectionsSettings = {
  excludedFolders: ["_Archive", "_Template", "06_Attachments", "00_Systems/AI Prompts", "00_Systems/Scripts/article_digest"],
  excludedTags: [],
  hierarchyField: "up",
  extraLinkFields: ["next", "related"],

  maxHops: 5,
  maxPaths: 5,
  hubPenaltyEnabled: true,
  hubSoftDegree: 12,
  hubExponent: 2,
  excludedHubNotes: ["Days", "Weeks", "05_Resources", "Dictionary", "Books", "Films", "People", "Home"],
  costUp: 1.0,
  costLink: 1.0,
  costFrontmatter: 1.2,
  useDanglingEdges: true,
  costDanglingHalfEdge: 1.1,
  danglingHubThreshold: 15,
  useTagEdges: true,
  costTagHalfEdge: 1.6,
  tagHubThreshold: 40,

  maxSuggestions: 12,
  minSuggestionScore: 0.25,
  weightTfidf: 0.4,
  weightTitleMention: 0.25,
  weightGraph: 0.2,
  weightTags: 0.1,
  weightSibling: 0.05,
  hubDamping: 0.25,
  insertTarget: "section",
  insertHeading: "Related",

  graphBoost: 0.6,
  searchLimit: 40,

  indexOnStartup: true,
  indexChunkSize: 50,
  minTokenLength: 2,
  maxTermsPerNote: 40,

  openSections: {},
  lastTab: "neighbourhood",
};
