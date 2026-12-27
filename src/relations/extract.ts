// One record's frontmatter → the edges it states. No Obsidian imports → unit-testable.

import { tagsOf } from "../dataPins";
import { isSymmetric, stepFor, Step, Vocabulary } from "./vocabulary";

export interface EdgeMeta {
  from?: string;
  to?: string;
  source?: string;
  confidence?: string;
  trust?: string;
  reviewed?: string;
  stake?: number;
}

/** An edge as the record that states it sees it. */
export interface Edge extends Step {
  /** The other end: a record's path, or `name:<folded>\u0001<as written>` for a name with no note. */
  other: string;
  /** Present on a hand-written `relations` entry. */
  meta?: EdgeMeta;
}

export interface Resolver {
  /** The record a wikilink target points at, or null. */
  link(target: string, sourcePath: string): string | null;
  /** The organisation record with this title, ignoring capitals, or null. */
  organisation(name: string): string | null;
}

export interface Extracted {
  edges: Edge[];
  warnings: string[];
}

const WHOLE_LINK = /^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]$/;

/** The part of a node id that identifies it: a name-only id also carries how it was written. */
export function keyOf(id: string): string {
  const cut = id.indexOf("\u0001");
  return cut < 0 ? id : id.slice(0, cut);
}

export function titleOf(id: string): string {
  const cut = id.indexOf("\u0001");
  if (cut >= 0) return id.slice(cut + 1);
  return id.slice(id.lastIndexOf("/") + 1).replace(/\.md$/, "");
}

export function isNameOnly(id: string): boolean {
  return id.startsWith("name:");
}

function nameId(name: string): string {
  return `name:${name.toLowerCase()}\u0001${name}`;
}

/** A link to a record that is not there yet keeps its written target, as a name-only entry. */
function linkTarget(raw: string, sourcePath: string, resolve: Resolver): string {
  return resolve.link(raw, sourcePath) ?? nameId(raw.slice(raw.lastIndexOf("/") + 1));
}

function scalar(v: unknown): string | undefined {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "string") return v.trim() || undefined;
  return typeof v === "number" ? String(v) : undefined;
}

function metaOf(entry: Record<string, unknown>): EdgeMeta {
  const meta: EdgeMeta = {};
  for (const k of ["from", "to", "source", "confidence", "trust", "reviewed"] as const) {
    const v = scalar(entry[k]);
    if (v !== undefined) meta[k] = v;
  }
  if (typeof entry.stake === "number") meta.stake = entry.stake;
  return meta;
}

export function edgesOf(path: string, fm: Record<string, unknown>, vocab: Vocabulary, resolve: Resolver): Extracted {
  const edges: Edge[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  const add = (step: Step, other: string, meta?: EdgeMeta): void => {
    if (keyOf(other) === path) return;
    const dir = isSymmetric(vocab, step.type) ? 0 : step.dir;
    const key = `${step.type}:${dir}:${keyOf(other)}`;
    // Two dated spells of the same relation are two facts; a repeated flat value is one.
    if (!meta && seen.has(key)) return;
    seen.add(key);
    edges.push({ type: step.type, dir, other, ...(meta ? { meta } : {}) });
  };

  const hand = Array.isArray(fm.relations) ? fm.relations : [];
  for (const entry of hand) {
    if (typeof entry !== "object" || entry === null) {
      warnings.push("a relations entry is not a set of fields");
      continue;
    }
    const e = entry as Record<string, unknown>;
    const step = typeof e.type === "string" ? stepFor(vocab, e.type) : null;
    if (!step) {
      warnings.push(`unknown relation type "${String(e.type)}"`);
      continue;
    }
    const m = typeof e.target === "string" ? WHOLE_LINK.exec(e.target.trim()) : null;
    const other = m ? linkTarget(m[1].trim(), path, resolve) : typeof e.target === "string" && e.target.trim() ? nameId(e.target.trim()) : null;
    if (!other) {
      warnings.push(`a ${String(e.type)} entry has no target`);
      continue;
    }
    add(step, other, metaOf(e));
  }

  let kinds: string[] | null = null;
  for (const [property, step] of vocab.derived) {
    const raw = fm[property];
    if (raw === undefined || raw === null || raw === "") continue;
    const only = vocab.onlyOnTags.get(property);
    if (only) {
      kinds ??= tagsOf(fm).map((t) => t.split("/")[0]);
      if (!kinds.some((k) => only.includes(k))) {
        warnings.push(`${property} is not read on this kind of note`);
        continue;
      }
    }
    for (const value of Array.isArray(raw) ? raw : [raw]) {
      if (typeof value !== "string" || !value.trim()) continue;
      const m = WHOLE_LINK.exec(value.trim());
      if (m) add(step, linkTarget(m[1].trim(), path, resolve));
      else if (vocab.plain.properties.has(property)) {
        for (const part of value.split(vocab.plain.splitOn)) {
          const name = part.trim();
          if (name) add(step, resolve.organisation(name) ?? nameId(name));
        }
      }
    }
  }
  return { edges, warnings };
}

/**
 * Lower-case name → record, for names written as plain text. A note's own title wins; an alias counts only when it
 * is nobody's title and one organisation alone claims it.
 */
export function organisationNames(notes: { path: string; name: string; aliases: string[] }[]): Map<string, string> {
  const out = new Map(notes.map((n) => [n.name.toLowerCase(), n.path]));
  const claimed = new Map<string, string | null>();
  for (const n of notes) {
    for (const alias of n.aliases) {
      const key = alias.trim().toLowerCase();
      if (!key || out.has(key)) continue;
      claimed.set(key, claimed.has(key) && claimed.get(key) !== n.path ? null : n.path);
    }
  }
  for (const [key, path] of claimed) if (path) out.set(key, path);
  return out;
}
