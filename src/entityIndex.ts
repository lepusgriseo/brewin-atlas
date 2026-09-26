// Matching entity names inside text. No Obsidian imports, so this stays unit-testable.
//
// Ported from brewin-links/src/titleMentions.ts, and the reason it is worth porting rather than
// rewriting is the shape of the problem: 491 entity names against an article body is a pairwise
// scan unless you invert it. Each name registers under its rarest word, so matching means
// tokenising one document and doing a handful of string checks.
//
// Trimmed to what this plugin needs: no alias handling beyond a flat list, and no exclusions,
// because an article is new text rather than a note being audited.

const STOPWORDS = new Set(
  ("a an and are as at be by for from has in is it its of on or that the to was were will with " +
    "new news said says report reports year years day days")
    .split(" ")
);

const isWordChar = (ch: string | undefined): boolean => ch !== undefined && /[a-z0-9]/i.test(ch);

export function words(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().split(/[^a-z0-9']+/)) {
    // Possessives are everywhere in headlines. Without this, "Norway's output" tokenises to
    // `norway's`, the anchor `norway` is never looked up, and the country is simply missed.
    const w = raw.replace(/^'+|'+$/g, "").replace(/'s$/, "");
    if (w.length < 2 || STOPWORDS.has(w)) continue;
    out.push(w);
  }
  return out;
}

/**
 * Generic words that a note title carries but a headline drops.
 *
 * The vault names things fully - `Tengiz Field`, `Johan Sverdrup oil field`, `Sudbury Basin` -
 * while the news says `Tengiz`. Without a shortened form to match, exactly the places most
 * likely to be in the news are the ones that never link.
 */
const GENERIC_SUFFIXES = [
  "oil field", "gas field", "coal mine", "diamond mine", "oil sands",
  "field", "mine", "basin", "smelter", "refinery", "terminal", "complex", "deposit",
];

/** `Tengiz Field` also indexes as `Tengiz`. Null when what is left is too short to be safe. */
export function shortForm(phrase: string): string | null {
  const lower = phrase.toLowerCase();
  for (const suffix of GENERIC_SUFFIXES) {
    if (!lower.endsWith(" " + suffix)) continue;
    const short = phrase.slice(0, phrase.length - suffix.length - 1).trim();
    // Four characters is the floor: `Mir mine` shortening to `Mir` would fire inside prose
    // constantly, and the full title still matches when the news uses it.
    return short.length >= 4 && words(short).length > 0 ? short : null;
  }
  return null;
}

/** Blank out what a match must not be found inside, keeping length so offsets still line up. */
export function maskExcluded(text: string): string {
  const blank = (m: string): string => " ".repeat(m.length);
  return text
    .replace(/^---\n[\s\S]*?\n---/, blank)
    .replace(/```[\s\S]*?```/g, blank)
    .replace(/`[^`\n]*`/g, blank)
    .replace(/!?\[\[[^\]]*\]\]/g, blank)
    .replace(/\]\([^)]*\)/g, blank)
    .replace(/https?:\/\/\S+/g, blank)
    .replace(/<[^>\n]*>/g, blank);
}

export interface Candidate {
  path: string;
  title: string;
  phrase: string;
}

export class EntityIndex {
  private anchors = new Map<string, Candidate[]>();
  private frequency = new Map<string, number>();

  get size(): number {
    return this.anchors.size;
  }

  /**
   * Build from every entity name and alias.
   *
   * Two passes: the first counts how often each word appears across all names, the second
   * anchors each name on its rarest word. Anchoring "Port of Singapore" on "port" would put it
   * in front of every article that says port; anchoring on "singapore" does not.
   */
  build(entities: { path: string; title: string; aliases: string[] }[]): void {
    this.anchors.clear();
    this.frequency.clear();

    // A derived short form must never shadow a note that really is called that.
    const realTitles = new Set(entities.map((e) => e.title.toLowerCase()));

    const phrases: { path: string; title: string; phrase: string; tokens: string[] }[] = [];
    for (const e of entities) {
      const forms = [e.title, ...e.aliases];
      const short = shortForm(e.title);
      if (short && !realTitles.has(short.toLowerCase())) forms.push(short);

      for (const phrase of forms) {
        if (phrase.trim().length < 3) continue;
        const tokens = words(phrase);
        if (tokens.length === 0) continue;
        phrases.push({ path: e.path, title: e.title, phrase, tokens });
        for (const t of new Set(tokens)) this.frequency.set(t, (this.frequency.get(t) ?? 0) + 1);
      }
    }

    for (const p of phrases) {
      let anchor = p.tokens[0];
      let rarest = Infinity;
      for (const t of p.tokens) {
        const df = this.frequency.get(t) ?? 0;
        if (df < rarest) {
          rarest = df;
          anchor = t;
        }
      }
      const list = this.anchors.get(anchor);
      const candidate: Candidate = { path: p.path, title: p.title, phrase: p.phrase };
      if (list) list.push(candidate);
      else this.anchors.set(anchor, [candidate]);
    }
  }

  /** Which entities this text names. Longest phrase first, so the specific beats the general. */
  find(text: string): Candidate[] {
    const masked = maskExcluded(text);
    const haystack = masked.toLowerCase();
    const found = new Map<string, Candidate>();

    for (const token of new Set(words(masked))) {
      for (const candidate of this.anchors.get(token) ?? []) {
        if (found.has(candidate.path)) continue;
        if (occursAsWords(haystack, candidate.phrase.toLowerCase())) found.set(candidate.path, candidate);
      }
    }

    return [...found.values()].sort(
      (a, b) => b.phrase.length - a.phrase.length || a.title.localeCompare(b.title)
    );
  }
}

/** Whole-word occurrence, so a short name cannot fire inside a longer word. */
export function occursAsWords(haystack: string, needle: string): boolean {
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return false;
    if (!isWordChar(haystack[at - 1]) && !isWordChar(haystack[at + needle.length])) return true;
    from = at + 1;
  }
}
