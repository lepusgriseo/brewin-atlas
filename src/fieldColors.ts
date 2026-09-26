// A stable colour per frontmatter field, used to group nodes in the relations view the way
// Obsidian's own graph view lets you colour nodes by a query. No Obsidian imports.

const PALETTE = [
  "#e06666", // red
  "#f6b26b", // orange
  "#ffd966", // yellow
  "#93c47d", // green
  "#76a5af", // teal
  "#6fa8dc", // blue
  "#8e7cc3", // purple
  "#c27ba0", // pink
];

/**
 * `field`'s colour, given the vault's actual configured field order (`facetFields` plus `"Tag"`).
 *
 * Indexed into that list rather than hashed: with only eight colours and a vocabulary this small
 * — six facet fields plus tags, by default — a hash collides often enough to be the normal case,
 * not the exception (Owner and Partners land on the same green). Indexing guarantees every field
 * the vault actually uses gets its own colour, stable for as long as the field order in settings
 * doesn't change. A field outside that list — reachable only via a custom `linkFields` entry that
 * was added after `facetFields` — falls back to a hash so it still gets *a* colour rather than
 * none, just not a guaranteed-distinct one.
 */
export function colorForField(field: string, knownOrder: readonly string[]): string {
  const index = knownOrder.indexOf(field);
  if (index >= 0) return PALETTE[index % PALETTE.length];
  return PALETTE[hashOf(field) % PALETTE.length];
}

function hashOf(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) >>> 0;
  return hash;
}
