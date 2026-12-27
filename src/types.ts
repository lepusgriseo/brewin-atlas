// Pure data model for the atlas — no Obsidian imports, so this stays unit-testable.
//
// The rule inherited from brewin-links: `AtlasInput` is a plain snapshot with no `App` and no
// `TFile` in it. `atlasStore.ts` is the only file that knows how to produce one, so everything
// downstream can be tested against literal fixtures with no Obsidian mocking.

import type { TimeFilter } from "./timeline";

export interface Coord {
  lat: number;
  lon: number;
}

/**
 * One value of a link-valued frontmatter field, e.g. an entry under `Operators:`.
 *
 * `key` and `label` are separate because the vault spells the same target several ways —
 * `[[ExxonMobil]]` and `[[exxonmobil|Exxon]]` are one operator with two spellings. Grouping on
 * `key` merges them; `label` is what the filter panel shows.
 */
export interface LinkValue {
  /** Case- and alias-folded identity, used for grouping. */
  key: string;
  /** Display text. First spelling encountered wins. */
  label: string;
  /** Vault path when the target note exists; null for the many that dangle. */
  path: string | null;
}

/**
 * A note in the atlas folder, before coordinates are validated.
 *
 * `rawLocation` and `rawTags` are kept unparsed because the health panel needs to describe what
 * is wrong with them, which it cannot do from a value that has already been discarded.
 */
export interface NoteInput {
  path: string;
  /** Basename without extension. */
  title: string;
  /** Folder relative to the atlas root — `"Port"`, or `""` for notes at the root. */
  folder: string;
  rawLocation: unknown;
  /**
   * Whether a missing `location:` is actually a fault for this note. True in the strict atlas
   * folder, where every note is meant to be somewhere. False for a lax pin-folder note — a
   * continent MOC or a country's sub-region page was never going to get a pin, the same
   * exception `AtlasStore` already makes when deciding what counts as a rejected coordinate.
   * Optional, and missing means "yes, required" — the common case, and what every existing
   * fixture already assumes without setting it.
   */
  requiresLocation?: boolean;
  /** Well-formed tags only; anything that is not a plain tag string is left for `rawTags`. */
  tags: string[];
  rawTags: unknown;
  /** Link-valued frontmatter, keyed by field name. */
  fields: Map<string, LinkValue[]>;
  /** Outgoing links that resolve to a note, as vault paths. */
  links: string[];
  /** Raw text of outgoing links that resolve to nothing. */
  danglingLinks: string[];
}

/** A note that made it onto the map. */
export interface Pin {
  path: string;
  title: string;
  coord: Coord;
  /** Derived from tag first, folder second. Never empty — falls back to the "other" category. */
  category: string;
  tags: string[];
  fields: Map<string, LinkValue[]>;
  /** Built, still coming, or not happening — from the note's `Status:`. Absent means built. */
  state?: "built" | "planned" | "gone";
  /** On the time slider: shown because it is known to have existed by then, not because its start is known. */
  knownBy?: boolean;
  /** Plain facts for the card (status, capacity, …), in display order. Built when a card opens, from `frontmatter`. */
  details?: [string, string][];
  /**
   * The note's frontmatter, kept so the card's facts can be read when its card opens: formatting them for every
   * pin up front cost a tenth of the build on a quarter-million pins, for cards opened one at a time.
   */
  frontmatter?: Record<string, unknown>;
  /** Kept in the atlas's data files rather than as a note (see dataPins.ts). Its path is where its note would be. */
  data?: boolean;
}

export interface AtlasInput {
  notes: NoteInput[];
  /**
   * Notes outside the atlas folder whose own outgoing links extend the graph — the company
   * register, not places. A site's `Owner:` field reaches its operating company; nothing before
   * this carried the chain past that one hop, so [[Cleveland Potash Limited]]'s own note saying
   * it is owned by ICL, and ICL's saying it is owned by Israel Corporation Ltd, went unseen.
   * Optional so every existing fixture and call site that builds an `AtlasInput` literal by hand
   * keeps compiling unchanged; `buildGraph` treats a missing array as empty.
   */
  entityNotes?: NoteInput[];
}

// ── Filtering ────────────────────────────────────────────────────────────────

export interface FacetValue {
  key: string;
  label: string;
  count: number;
}

export interface Facet {
  /** Frontmatter field name, or one of the `__`-prefixed pseudo-fields. */
  field: string;
  label: string;
  values: FacetValue[];
}

export interface FilterState {
  /** Field → chosen value keys. An absent or empty entry means "no opinion". */
  selections: Map<string, Set<string>>;
  /** Note the hop filter radiates from, or null when it is off. */
  focusPath: string | null;
  hops: number;
  /** Whether the focus follows whatever note is in front. */
  followActive: boolean;
  /** Only these places, under a name: "In the news, 7 – 13 Dec". Session only. */
  only?: { label: string; paths: Set<string> };
  /** The year the map is set to, while the time slider is up. */
  time?: TimeFilter;
  /** "Show all pins" was pressed while the map starts empty (settings.startEmpty): this session only. */
  showAll?: boolean;
}

// ── Graph ────────────────────────────────────────────────────────────────────
//
// Adapted from brewin-links/src/types.ts. The virtual-node idea is the load-bearing part: in
// this folder almost every link points at a note that does not exist, so without virtual nodes
// the graph would have essentially no edges at all.

/**
 * A node is either a real note (its vault path) or a virtual node — a dangling wikilink target
 * (`?exxonmobil`) or a tag (`#Port`). Virtual nodes exist only to bridge two real notes; they
 * are never opened and never shown as destinations.
 */
export type NodeId = string;

export type Direction = "forward" | "reverse";

export type EdgeType = "up" | "fm" | "link" | "dangling" | "tag";

export interface Adjacent {
  to: NodeId;
  type: EdgeType;
  /** What the edge is "via" — the tag name, or the dangling link's display text. */
  via?: string;
  /**
   * The frontmatter field this edge came from — `"Operators"`, `"Country"`, and so on, or the
   * fixed value `"Tag"` for a tag edge. What the relations view groups and colours nodes by.
   */
  field: string;
  /**
   * Which way the underlying link runs: `forward` from the note that wrote it, `reverse` on the
   * note it points at. Only the hierarchy needs it — it is what tells a note's parent from its
   * children, and so an index note from a note nobody has linked (see analytics.ts).
   */
  dir?: Direction;
}

export interface GraphNode {
  id: NodeId;
  title: string;
  /** False for tag and dangling nodes, which are bridges rather than destinations. */
  real: boolean;
}

export interface LinkGraph {
  nodes: Map<NodeId, GraphNode>;
  adjacency: Map<NodeId, Adjacent[]>;
  /** How many notes bridge through each node. Drives the hub cutoff. */
  degree: Map<NodeId, number>;
}
