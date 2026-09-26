// Reading Obsidian's frontmatter conventions. No Obsidian imports → unit-testable.
//
// These live apart from `atlasStore.ts` on purpose. That file is the only one allowed to touch
// `App`, and the `obsidian` package has no runtime entry point — importing it from anything a
// test loads makes the test unrunnable. Keeping the pure rules here is what lets them be tested
// at all, and is the same split brewin-links uses between `graph.ts` and `graphStore.ts`.

/**
 * Collapse a link to one identity: `[[ExxonMobil]]`, `[[exxonmobil]]` and `[[ExxonMobil#Assets]]`
 * all name the same target and must group together. Ported from brewin-links/src/graph.ts, where
 * the same rule keeps dangling bridges from splitting three ways.
 */
export function normalizeLinkpath(raw: string): string {
  let s = raw.trim();
  const pipe = s.indexOf("|");
  if (pipe >= 0) s = s.slice(0, pipe);
  const hash = s.indexOf("#");
  if (hash >= 0) s = s.slice(0, hash);
  const caret = s.indexOf("^");
  if (caret >= 0) s = s.slice(0, caret);
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Strip the array index Obsidian appends to frontmatter link keys.
 *
 * A list under `Country:` yields keys `Country.0`, `Country.1`, … while a scalar yields plain
 * `Country`. The facet panel wants one field either way.
 */
export function fieldNameOf(key: string): string {
  const dot = key.indexOf(".");
  return dot >= 0 ? key.slice(0, dot) : key;
}

/**
 * Is this something Obsidian would accept as a tag?
 *
 * A guard rather than a fix. Nothing in the atlas currently fails it, but the facet panel builds
 * a row per distinct tag, and one wikilink typed into a `tags:` list would otherwise become a
 * permanent filter labelled `"[[Aruba]]"`.
 */
export function isWellFormedTag(tag: string): boolean {
  return /^[\p{L}\p{N}_/-]+$/u.test(tag);
}
