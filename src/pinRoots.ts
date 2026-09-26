// Which pin folder a note belongs to, and whether that folder demands coordinates of it.
// No Obsidian imports → unit-testable, which is the point: this rule is small, easy to get wrong,
// and decides whether the health panel reports a note as a broken pin.

export interface PinRootHit {
  /** The pin folder the note sits under, without a trailing slash. */
  root: string;
  /** Whether a missing `location:` is a fault for this note. */
  strict: boolean;
  /** Whether this note is the root's own folder note (`<root>.md`) rather than a note inside it. */
  folderNote: boolean;
}

/**
 * Every pin folder, longest path first.
 *
 * Longest-first matters when one is nested inside another — the deeper root wins, so a note is
 * never labelled with a path that includes its own pin root.
 */
export function pinRoots(atlasFolder: string, pinFolders: string[]): string[] {
  return [atlasFolder, ...pinFolders]
    .map((f) => f.replace(/\/+$/, ""))
    .filter((f) => f.length > 0)
    .sort((a, b) => b.length - a.length);
}

/**
 * The pin root a file sits under, or null. The atlas folder is strict — every note in it is meant
 * to be somewhere — and the other pin folders are lax, because they hold continent and sub-region
 * pages that were never going to have a coordinate.
 *
 * **A root's own folder note is never strict.** Obsidian's folder-note convention puts an index
 * beside a folder at `<root>.md`, and this vault uses it everywhere; that note is a map of content,
 * not a place. Before this exemption, adding `05_Resources/Atlas.md` as the Atlas section's entry
 * point reported the vault's own index as a pin with no coordinates, permanently.
 */
export function rootOf(path: string, roots: string[], strictRoot: string): PinRootHit | null {
  const strictPath = strictRoot.replace(/\/+$/, "");
  for (const root of roots) {
    const folderNote = path === root + ".md";
    if (folderNote || path.startsWith(root + "/")) {
      return { root, strict: !folderNote && root === strictPath, folderNote };
    }
  }
  return null;
}
