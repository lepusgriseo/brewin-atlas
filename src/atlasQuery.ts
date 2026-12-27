// The `brewin-atlas` code block: lists and counts of pins, notes and data pins alike, for notes that used to ask
// Dataview (which cannot see data pins). No Obsidian imports → unit-testable.
//
//   ```brewin-atlas
//   link: Owner, Operators, Partners     pins whose fields link to this note ("any" for any field)
//   from: Wind Farm/United Kingdom (UK)  pins under this atlas folder (several, comma-separated)
//   kinds: windfarm, solarfarm           map kinds (category ids)
//   where: Products                      pins with this field filled
//   group: kind                          counts by kind, or by any field ("Country", "Status", …)
//   sum: MW                              with group: add up this number
//   columns: Products, Country           with no group: the table's columns after the pin
//   sort: MW desc                        "name" (default), a field, or "count" with group; "desc" to reverse
//   limit: 50                            rows shown; the rest are counted and can be shown on the map
//
//   within: 50 km of kind:nuclear        near a kind, a [[Place]] or "51.5, -0.1"
//   along: 10 km of [[Route]]            near a route's line
//   nearest: 5 of [[Place]]              the closest of what is otherwise selected
//   inside: [[United Kingdom (UK)]]      by the pin's Country
//   owned-by: [[Company]]                through every step of ownership and part-of (operated-by likewise)
//   depends-on: [[Thing]]                what depends on it; `hops:` limits the steps
//   transits: [[Chokepoint]]
//   connected-to: [[Thing]] via connects
//   as-of: 2015                          as it stood then; `undated: yes` keeps the undated
//   changed-between: 2020 and 2025
//   status: operational                  a lifecycle state, several comma-separated
//   trust: unverified
//   ```

import type { Hop } from "./atlasPredicates";
import { Pin } from "./types";

export interface AtlasQuery {
  link: string[] | "any" | null;
  from: string[];
  kinds: string[];
  where: string[];
  group: string | null;
  sum: string | null;
  columns: string[];
  sort: { by: string; desc: boolean };
  /** Whether `sort:` was given. Without it a list runs by name, a grouped table by count, biggest first. */
  sortGiven: boolean;
  limit: number;
  within: { km: number; of: string } | null;
  along: { km: number; of: string } | null;
  nearest: { n: number; of: string } | null;
  inside: string[];
  graph: { of: string[]; hops: Hop[]; depth: number | null }[];
  asOf: number | null;
  undated: boolean;
  changed: [number, number] | null;
  status: string[];
  trust: string | null;
}

/** The names in a value: every [[link]] in it, or else the whole value. */
const names = (v: string): string[] => {
  const links = [...v.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)].map((m) => m[1].trim());
  return links.length ? links : [v.trim()].filter((s) => s.length > 0);
};

const bare = (v: string): string => names(v)[0] ?? "";

/** What each ownership-like key follows, from the thing named outwards. */
const FOLLOWS: Record<string, Hop[]> = {
  "owned-by": [{ type: "owns", dir: 0 }, { type: "part-of", dir: 1 }],
  "operated-by": [{ type: "operated-by", dir: 1 }, { type: "part-of", dir: 1 }],
  "depends-on": [{ type: "depends-on", dir: 1 }],
  transits: [{ type: "transits", dir: 1 }],
};

const list = (v: string) => v.split(",").map((s) => s.trim()).filter((s) => s.length > 0);

export function parseQuery(source: string): { query: AtlasQuery; errors: string[] } {
  const q: AtlasQuery = { link: null, from: [], kinds: [], where: [], group: null, sum: null, columns: [], sort: { by: "name", desc: false }, sortGiven: false, limit: 50,
    within: null, along: null, nearest: null, inside: [], graph: [], asOf: null, undated: false, changed: null, status: [], trust: null };
  const errors: string[] = [];
  let depth: number | null = null;
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf(":");
    if (i < 0) {
      errors.push(`"${line}" is not "key: value"`);
      continue;
    }
    const key = line.slice(0, i).trim().toLowerCase();
    const value = line.slice(i + 1).trim();
    switch (key) {
      case "link":
        q.link = value.toLowerCase() === "any" ? "any" : list(value);
        break;
      case "from":
        q.from = list(value).map((f) => f.replace(/^\/+|\/+$/g, ""));
        break;
      case "kinds":
      case "kind":
        q.kinds = list(value);
        break;
      case "where":
        q.where = list(value);
        break;
      case "group":
        q.group = value || null;
        break;
      case "sum":
        q.sum = value || null;
        break;
      case "columns":
        q.columns = list(value);
        break;
      case "sort": {
        const m = /^(.*?)(\s+(asc|desc))?$/i.exec(value);
        q.sort = { by: (m?.[1] ?? "name").trim() || "name", desc: (m?.[3] ?? "").toLowerCase() === "desc" };
        q.sortGiven = true;
        break;
      }
      case "limit": {
        const n = Number(value);
        if (Number.isFinite(n) && n > 0) q.limit = Math.floor(n);
        else errors.push(`limit "${value}" is not a number`);
        break;
      }
      case "within":
      case "along": {
        const m = /^([\d.]+)\s*km\s+of\s+(.+)$/i.exec(value);
        if (m) q[key] = { km: Number(m[1]), of: m[2].startsWith("[[") ? bare(m[2]) : m[2].trim() };
        else errors.push(`${key} is written "50 km of …"`);
        break;
      }
      case "nearest": {
        const m = /^(\d+)\s+(?:of|to)\s+(.+)$/i.exec(value);
        if (m) q.nearest = { n: Number(m[1]), of: m[2].startsWith("[[") ? bare(m[2]) : m[2].trim() };
        else errors.push(`nearest is written "5 of …"`);
        break;
      }
      case "inside":
        q.inside = names(value);
        break;
      case "owned-by":
      case "operated-by":
      case "depends-on":
      case "transits":
        q.graph.push({ of: names(value), hops: FOLLOWS[key], depth: null });
        break;
      case "connected-to": {
        const m = /^(.*?)(?:\s+via\s+([a-z-]+))?$/i.exec(value)!;
        const type = m[2] ?? "connects";
        q.graph.push({ of: names(m[1]), hops: [{ type, dir: 0 }, { type, dir: 1 }], depth: null });
        break;
      }
      case "hops":
        depth = Math.max(1, Math.floor(Number(value))) || null;
        break;
      case "as-of": {
        const n = /^\d{4}/.exec(value);
        if (n) q.asOf = Number(n[0]);
        else errors.push(`as-of "${value}" is not a year`);
        break;
      }
      case "undated":
        q.undated = /^(yes|true)$/i.test(value);
        break;
      case "changed-between": {
        const m = /(\d{4}).*?(\d{4})/.exec(value);
        if (m) q.changed = [Number(m[1]), Number(m[2])];
        else errors.push(`changed-between is written "2020 and 2025"`);
        break;
      }
      case "status":
        q.status = list(value).map((s) => s.toLowerCase());
        break;
      case "trust":
        q.trust = value.toLowerCase();
        break;
      default:
        errors.push(`unknown key "${key}"`);
    }
  }
  for (const g of q.graph) g.depth = depth;
  return { query: q, errors };
}

/** A pin's value for a field, for display, sorting and grouping: link labels, or the frontmatter's plain value. */
export function fieldValues(pin: Pin, field: string): string[] {
  const links = pin.fields.get(field);
  if (links?.length) return links.map((l) => l.label);
  const raw = pin.frontmatter?.[field];
  const items = Array.isArray(raw) ? raw : raw == null || raw === "" ? [] : [raw];
  return items.map((v) => String(v).replace(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/, (_, t: string, a?: string) => a ?? t));
}

function numberOf(pin: Pin, field: string): number | null {
  const raw = pin.frontmatter?.[field];
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.replace(/,/g, "")) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Pins the query selects. `here` is the path of the note the block is in; `folderOf` gives a pin's atlas folder. */
export function selectPins(pins: Pin[], q: AtlasQuery, here: string, folderOf: (pin: Pin) => string): Pin[] {
  const hereKey = here.replace(/\.md$/, "").split("/").pop()!.toLowerCase();
  const links = (pin: Pin): boolean => {
    if (q.link === null) return true;
    const fields = q.link === "any" ? [...pin.fields.keys()] : q.link;
    return fields.some((f) => (pin.fields.get(f) ?? []).some((v) => v.path === here || (v.path === null && v.key === hereKey)));
  };
  return pins.filter(
    (p) =>
      (q.kinds.length === 0 || q.kinds.includes(p.category)) &&
      (q.from.length === 0 || q.from.some((f) => folderOf(p) === f || folderOf(p).startsWith(f + "/"))) &&
      q.where.every((f) => fieldValues(p, f).length > 0) &&
      links(p)
  );
}

export interface GroupRow {
  label: string;
  /** The kind's id when grouping by kind, so the view can show its icon and label. */
  kind?: string;
  count: number;
  sum: number;
  pins: Pin[];
}

export function groupPins(pins: Pin[], q: AtlasQuery): GroupRow[] {
  const by = q.group!;
  const rows = new Map<string, GroupRow>();
  for (const pin of pins) {
    const keys = by.toLowerCase() === "kind" ? [pin.category] : fieldValues(pin, by);
    for (const key of keys.length ? keys : ["—"]) {
      const row = rows.get(key) ?? { label: key, ...(by.toLowerCase() === "kind" ? { kind: key } : {}), count: 0, sum: 0, pins: [] };
      row.count++;
      if (q.sum) row.sum += numberOf(pin, q.sum) ?? 0;
      row.pins.push(pin);
      rows.set(key, row);
    }
  }
  const out = [...rows.values()];
  const s = q.sortGiven ? q.sort.by.toLowerCase() : "count";
  if (s === "name") out.sort((a, b) => a.label.localeCompare(b.label) * (q.sort.desc ? -1 : 1));
  else if (q.sum && s === q.sum.toLowerCase()) out.sort((a, b) => (b.sum - a.sum) * (q.sort.desc ? 1 : -1) || b.count - a.count);
  // By count: biggest first unless "sort: count" asked for ascending.
  else out.sort((a, b) => (b.count - a.count) * (q.sortGiven && s === "count" && !q.sort.desc ? -1 : 1) || a.label.localeCompare(b.label));
  return out;
}

export function sortPins(pins: Pin[], q: AtlasQuery): Pin[] {
  const by = q.sort.by;
  const dir = q.sort.desc ? -1 : 1;
  if (by.toLowerCase() === "name") return [...pins].sort((a, b) => a.title.localeCompare(b.title) * dir);
  return [...pins].sort((a, b) => {
    const x = numberOf(a, by);
    const y = numberOf(b, by);
    if (x !== null || y !== null) {
      // Missing numbers last, whichever way the rest run.
      if (x === null) return 1;
      if (y === null) return -1;
      return (x - y) * dir || a.title.localeCompare(b.title);
    }
    return (fieldValues(a, by).join(", ").localeCompare(fieldValues(b, by).join(", ")) * dir) || a.title.localeCompare(b.title);
  });
}
