// Pure data model for the link graph — no Obsidian imports, so this stays unit-testable.
//
// The whole plugin is built around one rule: `GraphInput` is a plain snapshot with no `App`
// and no `TFile` in it. `graphStore.ts` is the only file that knows how to produce one, so
// everything downstream can be tested against literal fixtures with no Obsidian mocking.

/**
 * A node is either a real note (its vault path) or a virtual node — a dangling wikilink
 * target (`?mac`) or a tag (`#ComputerScience/Networking`). Virtual nodes exist only to
 * bridge two real notes; they are never opened and never suggested.
 */
export type NodeId = string;

export type EdgeType = "up" | "link" | "fm" | "dangling" | "tag";

/** Which way an edge was walked — the same edge renders as ↑ forward and ↓ in reverse. */
export type Direction = "forward" | "reverse";

/** One edge, stored in its natural source→target direction. */
export interface Edge {
  from: NodeId;
  to: NodeId;
  type: EdgeType;
  /** What the edge is "via" — the tag name, or the dangling link's display text. */
  via?: string;
  /**
   * Which field made the edge: the frontmatter key (`up`, `Author`, `Country` …), `link` for a
   * body link, `tag` for a tag bridge. Brewin Atlas's radial view groups its rings by this.
   */
  field?: string;
}

/** An edge as seen from one endpoint, ready to traverse. */
export interface Adjacent {
  to: NodeId;
  type: EdgeType;
  dir: Direction;
  via?: string;
  field?: string;
}

export interface GraphNode {
  id: NodeId;
  /** Display title — a note's basename, or the tag/dangling text for virtual nodes. */
  title: string;
  /** False for tag and dangling nodes, which are bridges rather than destinations. */
  real: boolean;
  tags: string[];
  aliases: string[];
  /**
   * Raw text of this note's links that resolve to nothing. Kept per-note rather than read off
   * the dangling bridges, because a link cited by only this note builds no bridge but is still
   * exactly what the "broken links" list needs to show.
   */
  dangling: string[];
}

export interface LinkGraph {
  nodes: Map<NodeId, GraphNode>;
  adjacency: Map<NodeId, Adjacent[]>;
  edges: Edge[];
  /**
   * How connected a node is, and therefore how little it says that two notes both touch it.
   * For real notes this counts `up`/`link`/`fm` edges only in both directions — counting tag
   * edges here would make every tagged note look like a hub and collapse the penalty formula.
   * For virtual nodes it is the number of notes bridging through them.
   */
  degree: Map<NodeId, number>;
}

/** One frontmatter link, already resolved by Obsidian's own resolver. */
export interface FrontmatterLinkInput {
  /** The frontmatter key it came from — `up`, `next`, `related`. */
  key: string;
  /** Resolved vault path, or null when the link points at nothing. */
  target: string | null;
  /** The raw link text, kept for display of broken hierarchy links. */
  raw: string;
}

/** Everything the graph needs to know about one note. No Obsidian objects. */
export interface NoteInput {
  path: string;
  /** The note's basename, without the `.md`. */
  title: string;
  aliases: string[];
  /** Full tag strings without the leading `#`, e.g. `ComputerScience/Networking`. */
  tags: string[];
  frontmatterLinks: FrontmatterLinkInput[];
  /** Resolved outgoing link targets (vault paths), from `metadataCache.resolvedLinks`. */
  links: string[];
  /** Raw link text of links that resolve to nothing, from `metadataCache.unresolvedLinks`. */
  danglingLinks: string[];
}

export interface GraphInput {
  notes: NoteInput[];
}

/** The slice of settings the pure graph builder needs. */
export interface GraphOptions {
  hierarchyField: string;
  extraLinkFields: string[];
  excludedFolders: string[];
  excludedTags: string[];
  useDanglingEdges: boolean;
  danglingHubThreshold: number;
  useTagEdges: boolean;
  tagHubThreshold: number;
  /**
   * Allow-list scope: when non-empty, only notes inside one of these folders are in the graph.
   * The whole-vault graph leaves it unset and uses `excludedFolders`; Atlas's world graph sets it.
   */
  includedFolders?: string[];
  /** Type every frontmatter link field as `fm`, not only `extraLinkFields` (Atlas's world graph). */
  allFrontmatterFields?: boolean;
  /**
   * Treat a link to a note outside the scope as a bridge, like a dangling link, instead of
   * dropping it — two in-scope notes citing the same out-of-scope note are still related.
   */
  bridgeOutOfScope?: boolean;
}

/**
 * Just enough to charge for arriving at a busy note. Split out because suggestion ranking damps
 * hubs too, and should not have to carry path-finding settings it never reads.
 */
export interface HubOptions {
  hubPenaltyEnabled: boolean;
  hubSoftDegree: number;
  hubExponent: number;
}

/** The slice of settings path finding needs. */
export interface PathOptions extends HubOptions {
  maxHops: number;
  maxPaths: number;
  excludedHubNotes: string[];
  costUp: number;
  costLink: number;
  costFrontmatter: number;
  costDanglingHalfEdge: number;
  costTagHalfEdge: number;
}

export interface PathStep {
  from: NodeId;
  to: NodeId;
  type: EdgeType;
  dir: Direction;
  via?: string;
  /** What entering `to` across this edge cost — surfaced by the "why?" toggle. */
  cost: number;
}

export interface GraphPath {
  nodes: NodeId[];
  steps: PathStep[];
  cost: number;
}

export type SuggestionReason =
  | { kind: "mention"; text: string }
  | { kind: "shared-links"; count: number }
  | { kind: "terms"; terms: string[] }
  | { kind: "tags"; tags: string[] }
  | { kind: "sibling"; parent: string };

export interface Suggestion {
  path: string;
  title: string;
  score: number;
  reasons: SuggestionReason[];
}
