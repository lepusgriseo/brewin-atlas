// Building the text of a new place note. No Obsidian imports → unit-testable.
//
// Kept apart from noteCreator.ts, which does the vault I/O, for the same reason frontmatter.ts
// is kept apart from atlasStore.ts: the `obsidian` package has no runtime entry point, so any
// module a test loads must not import it.

import { formatCoord } from "./coords";
import { CategoryRule } from "./categories";
import { Coord } from "./types";

/** Characters Obsidian will not accept in a filename on at least one supported platform. */
export function sanitiseName(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|#^[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Build the note body.
 *
 * When a template exists its frontmatter is kept exactly as written — including the order of the
 * keys — which is why this splices the coordinate into the existing block rather than parsing
 * and re-serialising it. Re-serialising would work, but it would also quietly reformat a
 * template the user wrote by hand, and the first thing they would do is wonder what changed it.
 */
export function buildBody(
  template: string | null,
  rule: CategoryRule | undefined,
  locationField: string,
  coord: Coord
): string {
  const value = formatCoord(coord);

  if (template !== null) {
    const match = template.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (match) {
      const block = match[1];
      const line = new RegExp(`^${locationField}:.*$`, "m");
      // `_Template/Port Template.md` already has an empty `location:` waiting to be filled, so
      // the common case is a replacement rather than an append.
      const updated = line.test(block)
        ? block.replace(line, `${locationField}: ${value}`)
        : `${block}\n${locationField}: ${value}`;
      return template.replace(match[0], `---\n${updated}\n---`);
    }
    // A template with no frontmatter at all still needs somewhere to put the coordinate.
    return `---\n${locationField}: ${value}\n---\n${template}`;
  }

  // Shaped like the notes already in these folders: an `up` link, the category tag, the
  // coordinate, and nothing else to delete.
  const lines = ['up: "[[05_Resources]]"'];
  const tag = rule?.tags[0];
  if (tag) lines.push("tags:", `  - ${tag}`);
  lines.push(`${locationField}: ${value}`);
  return `---\n${lines.join("\n")}\n---\n`;
}
