// Finding what is wrong with the data. No Obsidian imports → unit-testable.
//
// Reports, never repairs. The point is to hand the user a list they can act on, not to rewrite
// 205 notes on a guess — and one of the problems here is a coordinate whose sign was lost, where
// a confident automatic fix would put an oil field in the wrong hemisphere.

import { parseCoord, suggestDecimalFix } from "./coords";
import { isWellFormedTag } from "./frontmatter";
import { AtlasInput, Coord, NoteInput } from "./types";

export type IssueKind =
  | "location-absent"
  | "location-empty"
  | "location-malformed"
  | "location-out-of-range"
  | "unlinked"
  | "tag-malformed"
  | "uncategorised";

export interface Issue {
  kind: IssueKind;
  path: string;
  title: string;
  /** One line, written for the user rather than the developer. */
  detail: string;
  /** A correction the user could apply, when one can be worked out. Never applied automatically. */
  suggestion?: Coord;
}

const LOCATION_KIND: Record<string, IssueKind> = {
  absent: "location-absent",
  empty: "location-empty",
  malformed: "location-malformed",
  "out-of-range": "location-out-of-range",
};

function locationIssue(note: NoteInput, locationField: string): Issue | null {
  const parsed = parseCoord(note.rawLocation);
  if (parsed.ok) return null;

  // A lax pin-folder note was never going to be a place — a continent MOC or a country's
  // sub-region page has no coordinate by design, the same exception the pin builder itself
  // makes. An explicit but broken value is still worth flagging; only a plain absence is exempt.
  if (parsed.reason === "absent" && note.requiresLocation === false) return null;

  const base = { path: note.path, title: note.title, kind: LOCATION_KIND[parsed.reason] };

  if (parsed.reason === "absent") {
    return { ...base, kind: "location-absent", detail: `No \`${locationField}\` in the frontmatter.` };
  }
  if (parsed.reason === "empty") {
    return { ...base, kind: "location-empty", detail: `\`${locationField}\` is there but blank.` };
  }
  if (parsed.reason === "out-of-range") {
    const fix = suggestDecimalFix(note.rawLocation);
    return {
      ...base,
      kind: "location-out-of-range",
      detail: fix
        ? `\`${parsed.raw}\` is not on Earth — looks like a lost decimal point.`
        : `\`${parsed.raw}\` is not on Earth.`,
      suggestion: fix ?? undefined,
    };
  }
  return { ...base, kind: "location-malformed", detail: `\`${parsed.raw}\` is not a lat,lon pair.` };
}

export interface HealthOptions {
  locationField: string;
  /** The parent-link field (`up:`) — excluded when deciding whether a note relates to anything. */
  hierarchyField: string;
  categoryOf: (note: NoteInput) => string;
  fallbackCategory: string;
}

/**
 * Nothing here connects this note to anything else — no link-valued frontmatter field, no
 * resolved body link, not even a dangling one pointing at a missing note. It can still sit on
 * the map, but the reason the atlas exists is to trace how places relate, and a note with zero
 * outgoing wikilinks of any kind cannot take part in that at all.
 *
 * The hierarchy field (`up:`) is excluded from the count: `AtlasStore` already strips its
 * resolved target out of `links`, but `fields` still carries it (nothing downstream needed it
 * gone), and every note in scope has one — counting it would mean this check never fires.
 */
/**
 * Whether a note is a place at all. A strict-folder note is meant to be one even while its
 * location is missing; a lax pin-folder note becomes one only once it has coordinates. The
 * "unlinked" check is about places — "Countries", the continent pages and a mythology note filed
 * under Greece are not places, and flagging them buried the real gaps.
 */
function isPlace(note: NoteInput): boolean {
  return note.requiresLocation !== false || parseCoord(note.rawLocation).ok;
}

function isUnlinked(note: NoteInput, hierarchyField: string): boolean {
  const relates = [...note.fields.keys()].some((f) => f !== hierarchyField);
  return !relates && note.links.length === 0 && note.danglingLinks.length === 0;
}

export function findIssues(input: AtlasInput, opts: HealthOptions): Issue[] {
  const out: Issue[] = [];

  for (const note of input.notes) {
    const location = locationIssue(note, opts.locationField);
    if (location) out.push(location);

    if (isPlace(note) && isUnlinked(note, opts.hierarchyField)) {
      out.push({
        kind: "unlinked",
        path: note.path,
        title: note.title,
        detail: "No wikilinks at all — nothing connects it to the rest of the atlas.",
      });
    }

    // Anything in `tags:` that Obsidian could not read as a tag — a wikilink typed into the
    // list, or a value that picked up a second pair of quotes.
    const raw = Array.isArray(note.rawTags) ? note.rawTags : note.rawTags ? [note.rawTags] : [];
    for (const entry of raw) {
      const text = String(entry).trim();
      if (text === "" || isWellFormedTag(text)) continue;
      out.push({
        kind: "tag-malformed",
        path: note.path,
        title: note.title,
        detail: `\`${text}\` is in \`tags:\` but is not a tag.`,
      });
    }

    if (opts.categoryOf(note) === opts.fallbackCategory) {
      out.push({
        kind: "uncategorised",
        path: note.path,
        title: note.title,
        detail: `No tag and no known folder — it will show in the fallback colour.`,
      });
    }
  }

  // Grouped by kind so the panel can head each run, and alphabetical within, so the list does
  // not reshuffle between rebuilds.
  const order: IssueKind[] = [
    "location-out-of-range",
    "location-malformed",
    "location-empty",
    "location-absent",
    "unlinked",
    "tag-malformed",
    "uncategorised",
  ];
  return out.sort(
    (a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.title.localeCompare(b.title)
  );
}

export const ISSUE_HEADINGS: Record<IssueKind, string> = {
  "location-out-of-range": "Coordinates that are not on Earth",
  "location-malformed": "Coordinates that cannot be read",
  "location-empty": "Coordinates left blank",
  "location-absent": "No coordinates at all",
  unlinked: "No wikilinks — nothing to relate it by",
  "tag-malformed": "Broken tags",
  uncategorised: "No category",
};

/** Issues that stop a note appearing on the map at all. */
export function isBlocking(kind: IssueKind): boolean {
  return kind.startsWith("location-");
}
