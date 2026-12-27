// The saved relation index. No Obsidian imports → unit-testable.
//
// Cut into pieces so that reading one record's relations reads one small file, which is what a phone can afford:
//
//   meta.json               {"version": 1, "types": …, "inverses": …, "edges": n}   written last; absent = no index
//   n/<bucket>.json         {"s": [ids], "n": {id: [type, flags, other, meta?]}, "big": {id: [[type, dir, count]]}}
//   big/<hash>-<type>-<dir>-<page>.json   one page of a record with too many relations for its bucket
//
// Each edge is stored at both ends. `flags` bit 0 is the direction, bit 1 says the record at this end stated it, so
// the record's own entry lists everything it has to take back when it changes.

import { Edge, EdgeMeta, keyOf, titleOf } from "./extract";

export const INDEX_VERSION = 1;
const BUCKETS = 512;
/** A record with more relations than this is paged by type, outside its bucket. */
const BIG = 600;
export const PAGE = 500;

export interface IndexFiles {
  read(path: string): Promise<string | null>;
  write(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export interface Entry extends Edge {
  own: boolean;
}

export interface IndexMeta {
  version: number;
  types: string[];
  inverses: string[];
  edges: number;
  built: string;
  /** The schema note's yaml, so a change of rules is noticed. */
  rules?: string;
}

export interface Group {
  type: number;
  dir: 0 | 1;
  total: number;
  items: Entry[];
}

type Packed = [number, number, number] | [number, number, number, EdgeMeta];

interface Shard {
  nodes: Map<string, Entry[]>;
  big: Map<string, [number, 0 | 1, number][]>;
}

function hash(s: string, seed = 0x811c9dc5): number {
  let h = seed;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

const bucketOf = (id: string): number => hash(id) % BUCKETS;
const bigName = (id: string, type: number, dir: number, page: number): string =>
  `big/${hash(id).toString(16)}${hash(id, 0x050c5d1f).toString(16)}-${type}-${dir}-${page}.json`;

function pack(entries: Entry[], strings: string[], at: Map<string, number>): Packed[] {
  return entries.map((e) => {
    let i = at.get(e.other);
    if (i === undefined) {
      i = strings.push(e.other) - 1;
      at.set(e.other, i);
    }
    const flags = e.dir | (e.own ? 2 : 0);
    return e.meta ? [e.type, flags, i, e.meta] : [e.type, flags, i];
  });
}

function unpack(packed: Packed[], strings: string[]): Entry[] {
  return packed.map((p) => ({
    type: p[0],
    dir: (p[1] & 1) as 0 | 1,
    own: (p[1] & 2) !== 0,
    other: strings[p[2]],
    ...(p[3] ? { meta: p[3] } : {}),
  }));
}

/** One line per relation: a pair stated at both ends is one. */
export function merged(entries: Entry[]): Entry[] {
  const key = (e: Entry): string => `${e.type}:${e.dir}:${keyOf(e.other)}`;
  // A hand-written entry wins over the flat field; two dated spells stay two.
  const written = new Set(entries.filter((e) => e.meta).map(key));
  const out = new Map<string, Entry>();
  for (const e of entries) {
    const k = key(e);
    if (e.meta) out.set(`${k}:${e.meta.from ?? ""}:${e.meta.to ?? ""}`, e);
    else if (!written.has(k)) out.set(k, e);
  }
  return [...out.values()];
}

const byTitle = (a: Entry, b: Entry): number => {
  const x = titleOf(a.other);
  const y = titleOf(b.other);
  return x < y ? -1 : x > y ? 1 : 0;
};

export class RelationIndex {
  private cache = new Map<number, Shard>();
  private metaCache: IndexMeta | null | undefined;

  constructor(
    private files: IndexFiles,
    /** Hands the app a turn during a long write. */
    private breathe: () => Promise<void> = () => Promise.resolve()
  ) {}

  /** Forget what has been read: the files may have been replaced. */
  forget(): void {
    this.cache.clear();
    this.metaCache = undefined;
  }

  async meta(): Promise<IndexMeta | null> {
    if (this.metaCache !== undefined) return this.metaCache;
    const text = await this.files.read("meta.json");
    const parsed = text ? (JSON.parse(text) as IndexMeta) : null;
    this.metaCache = parsed?.version === INDEX_VERSION ? parsed : null;
    return this.metaCache;
  }

  private async shard(bucket: number): Promise<Shard> {
    const hit = this.cache.get(bucket);
    if (hit) return hit;
    const text = await this.files.read(`n/${bucket}.json`);
    const shard: Shard = { nodes: new Map(), big: new Map() };
    if (text) {
      const raw = JSON.parse(text) as { s: string[]; n: Record<string, Packed[]>; big: Record<string, [number, 0 | 1, number][]> };
      for (const [id, packed] of Object.entries(raw.n)) shard.nodes.set(id, unpack(packed, raw.s));
      for (const [id, groups] of Object.entries(raw.big)) shard.big.set(id, groups);
    }
    this.cache.set(bucket, shard);
    // A few is enough: a card and the taps from it.
    if (this.cache.size > 12) this.cache.delete(this.cache.keys().next().value as number);
    return shard;
  }

  private async page(id: string, type: number, dir: 0 | 1, page: number): Promise<Entry[]> {
    const text = await this.files.read(bigName(id, type, dir, page));
    if (!text) return [];
    const raw = JSON.parse(text) as { s: string[]; e: Packed[] };
    return unpack(raw.e, raw.s);
  }

  /** A record's relations grouped by kind, with at most `limit` of each. */
  async groups(id: string, limit: number): Promise<Group[]> {
    const shard = await this.shard(bucketOf(id));
    const paged = shard.big.get(id);
    const out: Group[] = [];
    if (paged) {
      for (const [type, dir, total] of paged) {
        const items: Entry[] = [];
        for (let p = 0; items.length < Math.min(limit, total) && p * PAGE < total; p++) items.push(...(await this.page(id, type, dir, p)));
        out.push({ type, dir, total, items: items.slice(0, limit) });
      }
    } else {
      const by = new Map<string, Entry[]>();
      for (const e of merged(shard.nodes.get(id) ?? [])) {
        const k = `${e.type}:${e.dir}`;
        const list = by.get(k);
        if (list) list.push(e);
        else by.set(k, [e]);
      }
      for (const list of by.values()) {
        list.sort(byTitle);
        out.push({ type: list[0].type, dir: list[0].dir, total: list.length, items: list.slice(0, limit) });
      }
    }
    return out.sort((a, b) => a.type - b.type || a.dir - b.dir);
  }

  /** The other ends of a record's relations of one type, one way round. */
  async neighbours(id: string, type: number, dir: 0 | 1): Promise<string[]> {
    if (!(await this.meta())) return [];
    const symmetric = this.metaCache!.types[type] === this.metaCache!.inverses[type];
    const want = symmetric ? 0 : dir;
    return (await this.entries(id)).filter((e) => e.type === type && e.dir === want).map((e) => keyOf(e.other));
  }

  /** How many relations every record has, read once through without filling the cache. */
  async degrees(placeType: number): Promise<Map<string, { relations: number; placeOnly: boolean }>> {
    const out = new Map<string, { relations: number; placeOnly: boolean }>();
    if (!(await this.meta())) return out;
    for (let b = 0; b < BUCKETS; b++) {
      const shard = await this.shard(b);
      this.cache.delete(b);
      for (const [id, entries] of shard.nodes) {
        const list = merged(entries);
        out.set(id, { relations: list.length, placeOnly: list.every((e) => e.type === placeType) });
      }
      for (const [id, groups] of shard.big) {
        out.set(id, { relations: groups.reduce((n, g) => n + g[2], 0), placeOnly: groups.every((g) => g[0] === placeType) });
      }
      if (b % 32 === 31) await this.breathe();
    }
    return out;
  }

  /** Every entry of a record, for rewriting it. */
  private async entries(id: string): Promise<Entry[]> {
    const shard = await this.shard(bucketOf(id));
    const paged = shard.big.get(id);
    if (!paged) return shard.nodes.get(id) ?? [];
    const out: Entry[] = [];
    for (const [type, dir, total] of paged) {
      for (let p = 0; p * PAGE < total; p++) out.push(...(await this.page(id, type, dir, p)));
    }
    return out;
  }

  /** Put a record's entries into its shard, paging them out when there are too many. */
  private async place(shard: Shard, id: string, entries: Entry[]): Promise<void> {
    const before = shard.big.get(id) ?? [];
    const after: [number, 0 | 1, number][] = [];
    shard.nodes.delete(id);
    shard.big.delete(id);
    if (entries.length > BIG) {
      const by = new Map<string, Entry[]>();
      for (const e of merged(entries)) {
        const k = `${e.type}:${e.dir}`;
        const list = by.get(k);
        if (list) list.push(e);
        else by.set(k, [e]);
      }
      for (const list of by.values()) {
        list.sort(byTitle);
        const { type, dir } = list[0];
        after.push([type, dir, list.length]);
        for (let p = 0; p * PAGE < list.length; p++) {
          const s: string[] = [];
          const e = pack(list.slice(p * PAGE, (p + 1) * PAGE), s, new Map());
          await this.files.write(bigName(id, type, dir, p), JSON.stringify({ s, e }));
        }
      }
      shard.big.set(id, after);
    } else if (entries.length) {
      shard.nodes.set(id, entries);
    }
    for (const [type, dir, total] of before) {
      const kept = after.find((g) => g[0] === type && g[1] === dir)?.[2] ?? 0;
      for (let p = Math.ceil(kept / PAGE); p * PAGE < total; p++) await this.files.remove(bigName(id, type, dir, p));
    }
  }

  private async writeShard(bucket: number, shard: Shard): Promise<void> {
    const s: string[] = [];
    const at = new Map<string, number>();
    const n: Record<string, Packed[]> = {};
    for (const [id, entries] of shard.nodes) n[id] = pack(entries, s, at);
    await this.files.write(`n/${bucket}.json`, JSON.stringify({ s, n, big: Object.fromEntries(shard.big) }));
  }

  /** A whole index from nothing: each record's stated edges, by the record's path. */
  async build(records: Map<string, Edge[]>, meta: Omit<IndexMeta, "version" | "edges">): Promise<IndexMeta> {
    await this.files.remove("meta.json");
    this.forget();
    const buckets: Map<string, Entry[]>[] = Array.from({ length: BUCKETS }, () => new Map<string, Entry[]>());
    const push = (id: string, e: Entry): void => {
      const map = buckets[bucketOf(id)];
      const list = map.get(id);
      if (list) list.push(e);
      else map.set(id, [e]);
    };
    let edges = 0;
    for (const [origin, stated] of records) {
      for (const e of stated) {
        edges++;
        push(origin, { ...e, own: true });
        push(keyOf(e.other), mirror(origin, e, meta.types, meta.inverses));
      }
    }
    for (let b = 0; b < BUCKETS; b++) {
      const shard: Shard = { nodes: new Map(), big: new Map() };
      for (const [id, entries] of buckets[b]) await this.place(shard, id, entries);
      await this.writeShard(b, shard);
      buckets[b] = new Map();
      await this.breathe();
    }
    const full: IndexMeta = { version: INDEX_VERSION, edges, ...meta };
    await this.files.write("meta.json", JSON.stringify(full));
    this.forget();
    return full;
  }

  /** Replace what some records state. An empty list takes a record's statements away. */
  async update(changes: Map<string, Edge[]>): Promise<void> {
    const meta = await this.meta();
    if (!meta || !changes.size) return;
    const patches = new Map<string, { drop: Set<string>; own: boolean; add: Entry[] }>();
    const patch = (id: string) => {
      let p = patches.get(id);
      if (!p) patches.set(id, (p = { drop: new Set(), own: false, add: [] }));
      return p;
    };
    let delta = 0;
    for (const [origin, stated] of changes) {
      for (const e of await this.entries(origin)) {
        if (!e.own) continue;
        delta--;
        patch(keyOf(e.other)).drop.add(origin);
      }
      patch(origin).own = true;
      for (const e of stated) {
        delta++;
        patch(origin).add.push({ ...e, own: true });
        patch(keyOf(e.other)).add.push(mirror(origin, e, meta.types, meta.inverses));
      }
    }
    const byBucket = new Map<number, string[]>();
    for (const id of patches.keys()) {
      const b = bucketOf(id);
      const list = byBucket.get(b);
      if (list) list.push(id);
      else byBucket.set(b, [id]);
    }
    for (const [bucket, ids] of byBucket) {
      // Gathered before the shard is touched: reading a paged record needs it as it was.
      const next: [string, Entry[]][] = [];
      for (const id of ids) {
        const p = patches.get(id)!;
        const kept = (await this.entries(id)).filter((e) => (e.own ? !p.own : !p.drop.has(keyOf(e.other))));
        next.push([id, [...kept, ...p.add]]);
      }
      const shard = await this.shard(bucket);
      for (const [id, entries] of next) await this.place(shard, id, entries);
      await this.writeShard(bucket, shard);
      await this.breathe();
    }
    meta.edges += delta;
    await this.files.write("meta.json", JSON.stringify(meta));
  }
}

/** The same edge as the other end holds it. */
function mirror(origin: string, e: Edge, types: string[], inverses: string[]): Entry {
  const symmetric = types[e.type] === inverses[e.type];
  return { type: e.type, dir: symmetric ? 0 : e.dir === 0 ? 1 : 0, other: origin, own: false, ...(e.meta ? { meta: e.meta } : {}) };
}
