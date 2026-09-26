// Appending a line under a named heading. No Obsidian imports → unit-testable.
//
// This is the only logic in the plugin that rewrites a user's note, so it is kept pure and
// covered directly: an off-by-one in a section boundary corrupts prose, which is far worse than
// any wrong suggestion.

const FENCE = /^\s*(```|~~~)/;

function headingLevel(line: string): number {
  const m = /^(#{1,6})\s+\S/.exec(line);
  return m ? m[1].length : 0;
}

function isHeading(line: string, heading: string): boolean {
  const m = /^#{1,6}\s+(.*?)\s*$/.exec(line);
  return m !== null && m[1].toLowerCase() === heading.toLowerCase();
}

/**
 * Append `line` under `## heading`, creating the section at the end if it isn't there.
 *
 * A section runs until the next heading at the same level or higher — not simply the next
 * heading, or a `### Sub` would truncate it. Fenced code is tracked throughout, because a `#`
 * inside a shell snippet is a comment, not a heading.
 */
export function appendToSection(content: string, heading: string, line: string): string {
  const lines = content.split("\n");
  let inFence = false;
  let start = -1;
  let level = 2;

  for (let i = 0; i < lines.length; i++) {
    if (FENCE.test(lines[i])) inFence = !inFence;
    if (inFence) continue;
    if (isHeading(lines[i], heading)) {
      start = i;
      level = headingLevel(lines[i]);
      break;
    }
  }

  if (start === -1) {
    const trimmed = content.replace(/\s+$/, "");
    const prefix = trimmed.length ? trimmed + "\n\n" : "";
    return `${prefix}## ${heading}\n${line}\n`;
  }

  // Walk to the end of the section, then back over its trailing blank lines.
  let end = lines.length;
  inFence = false;
  for (let i = start + 1; i < lines.length; i++) {
    if (FENCE.test(lines[i])) inFence = !inFence;
    if (inFence) continue;
    const l = headingLevel(lines[i]);
    if (l > 0 && l <= level) {
      end = i;
      break;
    }
  }
  let insertAt = end;
  while (insertAt > start + 1 && lines[insertAt - 1].trim() === "") insertAt--;

  lines.splice(insertAt, 0, line);
  return lines.join("\n");
}

/** Does this note already contain a link to `target`, as a wikilink or a markdown link? */
export function containsLink(content: string, targetBasename: string): boolean {
  const escaped = targetBasename.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\[\\[\\s*(?:[^\\]|]*/)?${escaped}\\s*(?:\\||#|\\^|\\]\\])`, "i").test(content);
}
