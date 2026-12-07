// Pure data model for the intel dashboard — no Obsidian imports, so this stays unit-testable.
//
// Same rule as brewin-atlas: `IntelSnapshot` is a plain snapshot with no `App` and no `TFile` in
// it. `feedStore.ts` is the only file that knows how to produce one.

/** One value of a link-valued frontmatter field, e.g. an entry under `Entities:`. */
export interface EntityRef {
  /** Case- and alias-folded identity, used for grouping. */
  key: string;
  /** Display text — first spelling encountered wins. */
  label: string;
  /** Vault path when the target note exists; null when the link dangles. */
  path: string | null;
}

/**
 * A note in the feed folder.
 *
 * `published` and `retrieved` are ISO `YYYY-MM-DD` strings rather than Date objects: dates are
 * the one thing a frontmatter parser reliably mangles, and keeping them as validated strings
 * means a bad value is visible rather than silently becoming 1970.
 */
export interface Article {
  path: string;
  title: string;
  url: string | null;
  published: string | null;
  retrieved: string | null;
  /** From a `Source/Reuters` tag, or the `source` field. Null when neither says. */
  source: string | null;
  entities: EntityRef[];
  tags: string[];
  /** Its `topics:` property, if it has one. */
  topics?: string[];
}

/** Anything an article can be about: a country, a commodity, a company, a place on the map. */
export interface Entity {
  path: string;
  title: string;
  aliases: string[];
  /** Which corner of the vault it came from. Drives grouping and colour, never behaviour. */
  kind: EntityKind;
  /** Carries the watch tag. */
  watched: boolean;
}

export type EntityKind = "country" | "commodity" | "place" | "organisation" | "other";

export const ENTITY_KIND_LABELS: Record<EntityKind, string> = {
  country: "Countries",
  commodity: "Commodities",
  place: "Places",
  organisation: "Organisations",
  other: "Other",
};

export interface IntelSnapshot {
  articles: Article[];
  entities: Entity[];
  /** Articles whose frontmatter could not be read properly, for the health line. */
  malformed: { path: string; title: string; reason: string }[];
}
