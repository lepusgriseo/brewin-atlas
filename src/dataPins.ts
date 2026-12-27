// Pins kept as data rather than notes. No Obsidian imports → unit-testable.
//
// A quarter of a million generated pins as notes made Obsidian index for minutes every time the vault opened. The
// pins nothing links to now live in JSON files under `<atlas>/_data/`, one per folder they came from:
//
//   <Kind>/<Country>.json        {"version": 1, "folder": "<vault folder>", "pins": [{"name", "fm", "links"?}]}
//   <Kind>/<Country>.notes.json  {"version": 1, "folder": …, "notes": {"<name>": "<the whole note, byte for byte>"}}
//
// A data pin keeps the path its note had (`<folder>/<name>.md`), so selections, recent finds and links by path all
// carry on working, and "Make a note" writes that note back exactly as it was. Where a note exists at that path, the
// note wins and the data record is ignored.

/** The folder, under the atlas folder, where the data files live. */
export const DATA_DIR = "_data";

export interface DataRecord {
  name: string;
  /** Frontmatter as Obsidian would parse it. */
  fm: Record<string, unknown>;
  /** Wikilink targets from the note's body, raw (`Wind Farms`, `Folder/Note`). */
  links?: string[];
}

export interface DataIndex {
  folder: string;
  pins: DataRecord[];
}

/** A data file's index, or null when it isn't one (a notes file, another JSON file, a newer version). */
export function parseDataIndex(text: string): DataIndex | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (o.version !== 1 || typeof o.folder !== "string" || !Array.isArray(o.pins)) return null;
  const pins: DataRecord[] = [];
  for (const p of o.pins) {
    if (!p || typeof p !== "object") continue;
    const r = p as Record<string, unknown>;
    if (typeof r.name !== "string" || !r.fm || typeof r.fm !== "object" || Array.isArray(r.fm)) continue;
    const links = Array.isArray(r.links) ? r.links.filter((l): l is string => typeof l === "string") : undefined;
    pins.push({ name: r.name, fm: r.fm as Record<string, unknown>, ...(links?.length ? { links } : {}) });
  }
  return { folder: o.folder.replace(/\/+$/, ""), pins };
}

/** The notes file beside an index file. */
export function notesFileOf(indexPath: string): string {
  return indexPath.replace(/\.json$/, ".notes.json");
}

export function isIndexFile(path: string, dataRoot: string): boolean {
  return path.startsWith(dataRoot + "/") && path.endsWith(".json") && !path.endsWith(".notes.json");
}

/** A notes file's notes by name; empty when it isn't one. */
export function parseNotesFile(text: string): Record<string, unknown> {
  try {
    const o = JSON.parse(text) as { version?: unknown; notes?: unknown };
    return o.version === 1 && o.notes && typeof o.notes === "object" ? (o.notes as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export interface FrontmatterLink {
  key: string;
  link: string;
  original: string;
  displayText?: string;
}

const WHOLE_LINK = /^\[\[([^\]|]+?)(?:\|([^\]]*))?\]\]$/;

/**
 * The links Obsidian would list in `frontmatterLinks`: a value that is exactly one wikilink, keyed by property name,
 * and `Name.0`, `Name.1` for the items of a list.
 */
export function frontmatterLinks(fm: Record<string, unknown>): FrontmatterLink[] {
  const out: FrontmatterLink[] = [];
  const one = (key: string, v: unknown) => {
    if (typeof v !== "string") return;
    const m = WHOLE_LINK.exec(v.trim());
    if (!m) return;
    out.push({ key, link: m[1].trim(), original: v.trim(), ...(m[2] !== undefined ? { displayText: m[2] } : {}) });
  };
  for (const [key, value] of Object.entries(fm)) {
    if (Array.isArray(value)) value.forEach((v, i) => one(`${key}.${i}`, v));
    else one(key, value);
  }
  return out;
}

/** Frontmatter tags without their `#`: a list, or a string separated by commas or spaces. */
export function tagsOf(fm: Record<string, unknown>): string[] {
  const raw = fm.tags ?? fm.tag;
  const items = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,\s]+/) : [];
  return items.filter((t): t is string => typeof t === "string").map((t) => t.trim().replace(/^#/, "")).filter((t) => t.length > 0);
}

/** The body of a note: everything after its frontmatter. */
export function bodyOf(text: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(text);
  return m ? text.slice(m[0].length) : text;
}
