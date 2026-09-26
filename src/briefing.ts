// Composing the prompt the dashboard hands to Claude. No Obsidian imports, so this is testable.
//
// This is the whole integration between the two halves of the system. The plugin never fetches
// anything; it works out what is missing and writes a request precise enough that the answer
// comes back in the right shape, filed in the right place, without duplicating what is already
// held.
//
// The listing of articles already on file is the part that earns its place. Without it the same
// three stories get fetched every week and the feed fills with near-duplicates.

import { Article, Entity } from "./feedTypes";
import { normalizeKey } from "./article";

export interface BriefingRequest {
  /** Entity titles to cover. */
  subjects: string[];
  /** How far back to look. */
  sinceDays: number;
  /** Where the notes should be written. */
  feedFolder: string;
  /** Article titles and dates already held for these subjects. */
  existing: { title: string; published: string | null }[];
  /** Optional extra instruction from the user. */
  note?: string;
}

/** Everything already on file about any of these entities, newest first. */
export function existingFor(articles: Article[], subjects: string[]): BriefingRequest["existing"] {
  const wanted = new Set(subjects.map(normalizeKey));
  return articles
    .filter((a) => a.entities.some((e) => wanted.has(e.key)))
    .sort((a, b) => (b.published ?? "").localeCompare(a.published ?? ""))
    .map((a) => ({ title: a.title, published: a.published }));
}

export function briefingPrompt(req: BriefingRequest): string {
  const subjects = req.subjects.length === 1 ? req.subjects[0] : req.subjects.join(", ");
  const lines: string[] = [];

  lines.push(
    `Catch me up on ${subjects}. Find what has happened in roughly the last ${req.sinceDays} days,`,
    `then write one note per story into ${req.feedFolder}/ using the article schema:`,
    "",
    "```yaml",
    "---",
    `up: "[[${req.feedFolder}]]"`,
    "tags:",
    "  - Article",
    "  - Source/<publisher>",
    "url: <the source URL>",
    "published: YYYY-MM-DD",
    "retrieved: <today>",
    "Entities:",
    '  - "[[Entity]]"   # only names that already exist as notes in the vault',
    "---",
    "## Summary",
    "## Why it matters",
    "## Key points",
    "```",
    ""
  );

  lines.push(
    "Link only to entities that already have notes, and prefer the specific over the general:",
    "a story about one mine should name that mine as well as its country and commodity.",
    ""
  );

  if (req.existing.length > 0) {
    lines.push(`Already on file, so skip these stories and anything that merely restates them:`);
    // Capped because a long tail of old headlines costs tokens without changing the answer.
    for (const a of req.existing.slice(0, 25)) {
      lines.push(`- ${a.published ?? "undated"} — ${a.title}`);
    }
    if (req.existing.length > 25) {
      lines.push(`- ...and ${req.existing.length - 25} older ones`);
    }
    lines.push("");
  } else {
    lines.push("Nothing is on file for this yet, so start from whatever is most significant.", "");
  }

  if (req.note?.trim()) lines.push(req.note.trim(), "");

  lines.push("If there is genuinely no news worth recording, say so rather than padding the feed.");
  return lines.join("\n");
}

/** The prompt for a co-occurrence pair, which is a different question: connect, do not fetch. */
export function connectionPrompt(labelA: string, labelB: string, examples: string[]): string {
  const lines = [
    `The feed keeps mentioning ${labelA} and ${labelB} together, but neither note links the other.`,
    "",
    "Work out what the relationship actually is, and if it is real, record it: add the link to",
    "whichever note it belongs on, with a sentence saying what the connection is. If the two",
    "only share a news cycle and nothing more, say so and change nothing.",
    "",
  ];
  if (examples.length) {
    lines.push("Articles that mention both:");
    for (const t of examples) lines.push(`- ${t}`);
  }
  return lines.join("\n");
}

/** Subjects for the whole quiet-watch list, deduplicated and capped. */
export function subjectsFrom(entities: Entity[], max: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const e of entities) {
    const key = normalizeKey(e.title);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e.title);
    if (out.length >= max) break;
  }
  return out;
}
