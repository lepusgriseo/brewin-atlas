// Finding notes named in this note's prose but not linked. No Obsidian imports → unit-testable.
//
// The naive shape of this is 2,700 titles × 2,700 bodies. It is avoided by inverting the
// question: mentions are only ever wanted inside the *one* note that is open. So each note
// registers its title under its single rarest word, and searching means tokenizing one note and
// doing a handful of string checks. There is no pairwise scan anywhere.

import { tokenize } from "./tokenize";

export interface TitleCandidate {
  path: string;
  /** The exact phrase to look for — a title or one of its aliases. */
  phrase: string;
  alias: boolean;
}

export interface Mention {
  path: string;
  phrase: string;
  alias: boolean;
}

/**
 * Blank out everything a mention must not be found inside, keeping the text the same length so
 * offsets still line up. Masking beats stripping here: a match simply cannot land in a code
 * block or an existing `[[link]]`, so there is no second "was that inside something?" pass to
 * get wrong.
 */
export function maskExcluded(text: string): string {
  const blank = (m: string): string => " ".repeat(m.length);
  return text
    .replace(/^---\n[\s\S]*?\n---/, blank)
    .replace(/```[\s\S]*?```/g, blank)
    .replace(/~~~[\s\S]*?~~~/g, blank)
    .replace(/`[^`\n]*`/g, blank)
    .replace(/!?\[\[[^\]]*\]\]/g, blank) // already linked — the whole point
    .replace(/\]\([^)]*\)/g, blank) // markdown link targets
    .replace(/https?:\/\/\S+/g, blank)
    .replace(/<[^>\n]*>/g, blank);
}

const isWordChar = (ch: string | undefined): boolean => ch !== undefined && /[a-z0-9]/i.test(ch);

export class MentionIndex {
  private readonly anchors = new Map<string, TitleCandidate[]>();
  private readonly byPath = new Map<string, string[]>();

  get anchorCount(): number {
    return this.anchors.size;
  }

  /**
   * Register a note's title and aliases.
   *
   * `documentFrequency` picks the anchor: for "Border Gateway Protocol (BGP)" the rarest word
   * is `bgp`, not `protocol`, and anchoring on the common word would put this candidate in
   * front of every note that says "protocol".
   */
  add(
    path: string,
    title: string,
    aliases: string[],
    documentFrequency: (term: string) => number,
    minTokenLength: number
  ): void {
    this.remove(path);
    const used: string[] = [];

    for (const [phrase, alias] of [[title, false] as const, ...aliases.map((a) => [a, true] as const)]) {
      // Two characters is the floor, not three: `IP`, `AS` and `OS` are real notes here, and
      // whole-word matching is what keeps them from firing inside "equipment".
      if (phrase.trim().length < 2) continue;
      const tokens = tokenize(phrase, { minTokenLength });
      if (tokens.length === 0) continue;

      let anchor = tokens[0];
      let rarest = Infinity;
      for (const t of tokens) {
        const df = documentFrequency(t);
        if (df < rarest) {
          rarest = df;
          anchor = t;
        }
      }

      const list = this.anchors.get(anchor);
      if (list) list.push({ path, phrase, alias });
      else this.anchors.set(anchor, [{ path, phrase, alias }]);
      used.push(anchor);
    }
    this.byPath.set(path, used);
  }

  remove(path: string): void {
    const used = this.byPath.get(path);
    if (!used) return;
    for (const anchor of used) {
      const list = this.anchors.get(anchor);
      if (!list) continue;
      const kept = list.filter((c) => c.path !== path);
      if (kept.length) this.anchors.set(anchor, kept);
      else this.anchors.delete(anchor);
    }
    this.byPath.delete(path);
  }

  /**
   * Which notes this text names without linking them.
   *
   * Cost is one tokenization of `text` plus a string search for each candidate its own words
   * turned up — typically a handful, never the whole vault.
   */
  find(text: string, selfPath: string, minTokenLength: number, exclude?: Set<string>): Mention[] {
    const masked = maskExcluded(text);
    const haystack = masked.toLowerCase();
    const tokens = new Set(tokenize(masked, { minTokenLength }));

    const found = new Map<string, Mention>();
    for (const token of tokens) {
      for (const candidate of this.anchors.get(token) ?? []) {
        if (candidate.path === selfPath || exclude?.has(candidate.path)) continue;
        if (found.has(candidate.path)) continue;
        if (this.occursAsWords(haystack, candidate.phrase.toLowerCase())) {
          found.set(candidate.path, { path: candidate.path, phrase: candidate.phrase, alias: candidate.alias });
        }
      }
    }
    return [...found.values()].sort((a, b) => b.phrase.length - a.phrase.length || a.path.localeCompare(b.path));
  }

  /** Whole-word occurrence — "IP" must not match inside "equipment". */
  private occursAsWords(haystack: string, needle: string): boolean {
    let from = 0;
    for (;;) {
      const at = haystack.indexOf(needle, from);
      if (at === -1) return false;
      if (!isWordChar(haystack[at - 1]) && !isWordChar(haystack[at + needle.length])) return true;
      from = at + 1;
    }
  }
}
