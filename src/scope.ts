// Which vault paths Atlas reads from. No Obsidian imports → unit-testable.
//
// Every Atlas snapshot is built from a handful of folders. An edit anywhere else — a day note, a
// task, a workout tally — cannot change a pin, an edge or a feed entry, so it should not cost a
// rebuild of every open Atlas view.

import { BrewinAtlasSettings } from "./settings";

type ScopeSettings = Pick<
  BrewinAtlasSettings,
  "atlasFolder" | "pinFolders" | "entityFolders" | "worldFolders" | "feedFolder" | "entitySources"
>;

/** The folders the map, the world graph and the feed are built from, without duplicates. */
export function scopeFolders(s: ScopeSettings): string[] {
  const all = [s.atlasFolder, ...s.pinFolders, ...s.entityFolders, ...s.worldFolders, s.feedFolder, ...s.entitySources.map((e) => e.folder)];
  const clean = all.map((f) => (f ?? "").trim().replace(/^\/+|\/+$/g, "")).filter((f) => f !== "");
  // A folder inside another one adds nothing: "05_Resources" already covers "05_Resources/Atlas".
  return [...new Set(clean)].filter((f, _, list) => !list.some((other) => other !== f && f.startsWith(other + "/")));
}

/** Whether an edit to the note at `path` can change anything Atlas draws. */
export function inScope(path: string, folders: string[]): boolean {
  return folders.some((f) => path.startsWith(f + "/") || path === f + ".md");
}
