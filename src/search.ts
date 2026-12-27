// The one search box: places, companies, articles and every other note, ranked together. No Obsidian imports →
// unit-testable.
//
// It runs over a quarter of a million names on every keystroke, so matching is plain substring tests on folded
// names, the best few of each kind are kept as it goes rather than sorted at the end, and a place's detail line is
// shared between every place with the same one.

export type FindKind = "place" | "company" | "article" | "topic";

export const FIND_KINDS: { id: FindKind; label: string; icon: string }[] = [
  { id: "place", label: "Places", icon: "map-pin" },
  { id: "company", label: "Companies", icon: "building-2" },
  { id: "article", label: "Articles", icon: "newspaper" },
  { id: "topic", label: "Topics", icon: "git-fork" },
];

export interface FindItem {
  kind: FindKind;
  /** Vault path. */
  path: string;
  title: string;
  /** "Port · Netherlands", the folder a topic is filed in, an article's source and date. Searched too. */
  detail: string;
  aliases?: string[];
}

export interface FindResult {
  /** The best of each kind, the kind with the best hit first. */
  items: FindItem[];
  /** How many match, by kind. */
  counts: Record<FindKind, number>;
}

/** Lower case and without accents, so "sao paulo" finds São Paulo. */
export function fold(text: string): string {
  const lower = text.toLowerCase();
  // eslint-disable-next-line no-control-regex -- "only plain ASCII", which most names are, needs no folding
  if (/^[\x00-\x7f]*$/.test(lower)) return lower;
  return lower.normalize("NFD").replace(/\p{M}/gu, "").replace(/ø/g, "o").replace(/ł/g, "l").replace(/æ/g, "ae").replace(/ß/g, "ss").replace(/[’‘]/g, "'");
}

const isWordChar = (c: number) => (c >= 48 && c <= 57) || (c >= 97 && c <= 122) || c > 127;

/** Whether a word of `text` begins with `q`. */
function atWordStart(text: string, q: string): boolean {
  for (let i = text.indexOf(q); i >= 0; i = text.indexOf(q, i + 1)) {
    if (i === 0 || !isWordChar(text.charCodeAt(i - 1))) return true;
  }
  return false;
}

/** How well a name answers what was typed; 0 is not at all. Every word must be in the name or its detail. */
export function scoreName(name: string, detail: string, q: string, words: string[]): number {
  let inName = 0, starts = 0;
  for (const w of words) {
    if (name.includes(w)) {
      inName++;
      if (atWordStart(name, w)) starts++;
    } else if (!detail.includes(w)) return 0;
  }
  // Among equals the shorter name is the more exact.
  const brevity = 1 - Math.min(name.length, 99) / 100;
  if (name === q) return 1000;
  // A port is known by its town: "rotterdam" means Port of Rotterdam before Rotterdam Wind Farm.
  if (name === `port of ${q}`) return 900;
  if (inName === words.length) {
    if (name.startsWith(q)) return 600 + brevity;
    if (atWordStart(name, q)) return 400 + brevity;
    if (starts === words.length) return 250 + brevity;
    return 150 + brevity;
  }
  // "port netherlands": some in the name, the rest in what it is and where. Found only in the detail comes last.
  return (inName > 0 ? 80 + starts * 5 : 20) + brevity;
}

/** A word of the name with its letters in order and a couple missed: "roterdam", when nothing matched properly. */
function nearly(name: string, q: string): boolean {
  return inOrder(name, q) || (name.includes(" ") && name.split(" ").some((w) => inOrder(w, q)));
}

function inOrder(name: string, q: string): boolean {
  if (name[0] !== q[0] || name.length > q.length + 2) return false;
  let at = 0;
  for (const c of q) {
    at = name.indexOf(c, at) + 1;
    if (at === 0) return false;
  }
  return true;
}

interface Kept {
  item: FindItem;
  score: number;
}

/** Keeps the best few of many without sorting them all. */
class Best {
  list: Kept[] = [];
  constructor(private size: number) {}

  add(item: FindItem, score: number): void {
    const { list } = this;
    if (list.length === this.size && score <= list[list.length - 1].score) return;
    let i = list.length;
    while (i > 0 && list[i - 1].score < score) i--;
    list.splice(i, 0, { item, score });
    if (list.length > this.size) list.pop();
  }
}

export class FindIndex {
  private names: string[];
  private details: string[];
  /** The last search's matches: typing another letter can only narrow them. */
  private last: { q: string; hits: number[] } | null = null;

  constructor(readonly items: FindItem[]) {
    this.names = items.map((i) => fold(i.title));
    const shared = new Map<string, string>();
    this.details = items.map((i) => {
      let d = shared.get(i.detail);
      if (d === undefined) shared.set(i.detail, (d = fold(i.detail)));
      return d;
    });
  }

  private scoreOf(i: number, q: string, words: string[]): number {
    let score = scoreName(this.names[i], this.details[i], q, words);
    for (const alias of this.items[i].aliases ?? []) score = Math.max(score, scoreName(fold(alias), this.details[i], q, words) - 10);
    return score;
  }

  /** The items `fit` scores highest on their name or an alias, best first; ones scored 0 are left out. */
  fitting(fit: (name: string) => number): { item: FindItem; score: number }[] {
    const out: { item: FindItem; score: number }[] = [];
    this.items.forEach((item, i) => {
      let score = fit(this.names[i]);
      for (const alias of item.aliases ?? []) score = Math.max(score, fit(fold(alias)) - 0.5);
      if (score > 0) out.push({ item, score });
    });
    return out.sort((a, b) => b.score - a.score);
  }

  /** The matches for what was typed, all kinds or one. */
  search(query: string, scope: FindKind | null = null, perKind = 6): FindResult {
    const counts: Record<FindKind, number> = { place: 0, company: 0, article: 0, topic: 0 };
    const q = fold(query).trim().replace(/\s+/g, " ");
    if (q === "") return { items: [], counts };
    const words = q.split(" ");
    const best: Record<FindKind, Best> = { place: new Best(scope ? 50 : perKind), company: new Best(scope ? 50 : perKind), article: new Best(scope ? 50 : perKind), topic: new Best(scope ? 50 : perKind) };
    const hits: number[] = [];
    const take = (i: number, score: number) => {
      const item = this.items[i];
      hits.push(i);
      counts[item.kind]++;
      best[item.kind].add(item, score);
    };

    // A longer query finds a subset of what its start found, unless that start found nothing.
    const from = this.last && this.last.hits.length > 0 && q.startsWith(this.last.q) ? this.last.hits : null;
    const n = from ? from.length : this.items.length;
    for (let k = 0; k < n; k++) {
      const i = from ? from[k] : k;
      const score = this.scoreOf(i, q, words);
      if (score > 0) take(i, score);
    }
    this.last = { q, hits: [...hits] };
    if (hits.length === 0 && q.length >= 4) {
      for (let i = 0; i < this.items.length; i++) if (nearly(this.names[i], q)) take(i, 1 - this.names[i].length / 100);
      this.last = null;
    }

    const groups = FIND_KINDS.filter((k) => !scope || k.id === scope)
      .map((k) => best[k.id].list)
      .filter((l) => l.length > 0)
      .sort((a, b) => b[0].score - a[0].score);
    return { items: groups.flatMap((l) => l.map((x) => x.item)), counts };
  }

  /** The path of every place that matches. */
  places(query: string): string[] {
    const q = fold(query).trim().replace(/\s+/g, " ");
    if (q === "") return [];
    const words = q.split(" ");
    const out: string[] = [];
    this.items.forEach((item, i) => {
      if (item.kind === "place" && this.scoreOf(i, q, words) > 0) out.push(item.path);
    });
    return out;
  }
}

/** A search's history: newest first, each once. */
export function remember(recent: string[], path: string, keep = 8): string[] {
  return [path, ...recent.filter((p) => p !== path)].slice(0, keep);
}
