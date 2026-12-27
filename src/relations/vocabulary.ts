// The relation vocabulary, as written in the vault's schema note. No Obsidian imports → unit-testable.
//
// The note is the only list of relation types; nothing here names one.

export interface Vocabulary {
  /** Forward names, in the note's order. An edge stores an index into this list. */
  types: string[];
  inverses: string[];
  /** Flat property → the relation read from the note that has it. */
  derived: Map<string, Step>;
  /** Property → the tags (first level) a record needs for the property to be derived. */
  onlyOnTags: Map<string, string[]>;
  plain: { properties: Set<string>; splitOn: string; organisationFolders: string[] };
}

/** A relation as seen from one end: `dir` 0 reads "this `type` that", 1 reads the inverse. */
export interface Step {
  type: number;
  dir: 0 | 1;
}

function isMap(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** The text of every ```yaml block in a note. */
export function yamlBlocks(text: string): string[] {
  return [...text.matchAll(/```ya?ml\r?\n([\s\S]*?)```/g)].map((m) => m[1]);
}

export function stepFor(vocab: Vocabulary, name: string): Step | null {
  const forward = vocab.types.indexOf(name);
  if (forward >= 0) return { type: forward, dir: 0 };
  const inverse = vocab.inverses.indexOf(name);
  return inverse >= 0 ? { type: inverse, dir: 1 } : null;
}

export function isSymmetric(vocab: Vocabulary, type: number): boolean {
  return vocab.types[type] === vocab.inverses[type];
}

/** The vocabulary from the parsed yaml blocks of the schema note, or null when there are no types. */
export function parseVocabulary(blocks: unknown[]): Vocabulary | null {
  const all = blocks.filter(isMap).reduce<Record<string, unknown>>((a, b) => ({ ...a, ...b }), {});
  if (!isMap(all.types)) return null;
  const pairs = Object.entries(all.types).filter((p): p is [string, string] => typeof p[1] === "string");
  if (!pairs.length) return null;
  const plain = isMap(all.plain_text_names) ? all.plain_text_names : {};
  const vocab: Vocabulary = {
    types: pairs.map((p) => p[0]),
    inverses: pairs.map((p) => p[1]),
    derived: new Map(),
    onlyOnTags: new Map(),
    plain: {
      properties: new Set(strings(plain.properties)),
      splitOn: typeof plain.split_on === "string" ? plain.split_on : ";",
      organisationFolders: strings(plain.organisation_folders).map((f) => f.replace(/\/+$/, "")),
    },
  };
  if (isMap(all.derived)) {
    for (const [property, name] of Object.entries(all.derived)) {
      const step = typeof name === "string" ? stepFor(vocab, name) : null;
      if (step) vocab.derived.set(property, step);
    }
  }
  if (isMap(all.only_on_tags)) {
    for (const [property, tags] of Object.entries(all.only_on_tags)) vocab.onlyOnTags.set(property, strings(tags));
  }
  return vocab;
}
