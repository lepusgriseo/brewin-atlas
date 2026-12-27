// The query block's questions: how near, whose, and when. No Obsidian imports → unit-testable.

import { AtlasQuery } from "./atlasQuery";
import { distanceMetres } from "./coords";
import { stateOf, TrustState } from "./trust";
import { factsAt, buildTimeIndex, pinsAt, TimeFields, yearIn } from "./timeline";
import { Coord, Pin } from "./types";

/** One kind of relation followed from a record: the vocabulary's type name, and which way. */
export interface Hop {
  type: string;
  dir: 0 | 1;
}

export interface QueryContext {
  /** A named record's path (or name-only id), or null. */
  resolve: (name: string) => string | null;
  /** Everything reachable from `starts` by those hops, the starts included. Null without a relation index. */
  reach: (starts: string[], hops: Hop[], depth: number) => Promise<Set<string> | null>;
  /** The lines of the route whose note this is, empty when there is none. */
  route: (path: string) => Promise<Coord[][]>;
  /** A status' lifecycle state, or null when the vocabulary does not list it. */
  lifecycle: (status: string) => string | null;
  timeFields: TimeFields;
}

export interface Answer {
  pins: Pin[];
  /** Kilometres from what was asked about, when the question was about distance. */
  km: Map<string, number>;
  /** Left out of an as-of question for having no date at all. */
  undated: number;
  errors: string[];
}

const KM_PER_DEGREE = 111.2;
/** Deep enough for any ownership chain or cable run; a guard against cycles is the visited set. */
const ALL_THE_WAY = 50;

interface Segment {
  a: Coord;
  b: Coord;
}

/** Points or line pieces filed by the cells they can be near, so each pin looks in one. */
export class Near {
  private cells = new Map<string, Segment[]>();
  private size: number;

  constructor(private km: number, segments: Segment[]) {
    this.size = Math.max(0.25, km / KM_PER_DEGREE);
    for (const s of segments) this.add(s);
  }

  private add(s: Segment): void {
    // A long piece is cut so that its box stays near it.
    const span = Math.max(Math.abs(s.a.lat - s.b.lat), Math.abs(s.a.lon - s.b.lon));
    const pieces = Math.max(1, Math.ceil(span / (this.size * 2)));
    const at = (i: number): Coord => ({ lat: s.a.lat + ((s.b.lat - s.a.lat) * i) / pieces, lon: s.a.lon + ((s.b.lon - s.a.lon) * i) / pieces });
    for (let i = 0; i < pieces; i++) {
      const piece = { a: at(i), b: at(i + 1) };
      const reach = this.km / KM_PER_DEGREE;
      const south = Math.min(piece.a.lat, piece.b.lat) - reach, north = Math.max(piece.a.lat, piece.b.lat) + reach;
      const wide = reach / Math.max(0.05, Math.cos((Math.min(89, Math.max(Math.abs(south), Math.abs(north))) * Math.PI) / 180));
      const west = Math.min(piece.a.lon, piece.b.lon) - wide, east = Math.max(piece.a.lon, piece.b.lon) + wide;
      for (let y = Math.floor(south / this.size); y <= Math.floor(north / this.size); y++) {
        for (let x = Math.floor(west / this.size); x <= Math.floor(east / this.size); x++) {
          const key = `${x},${y}`;
          const list = this.cells.get(key);
          if (list) list.push(piece);
          else this.cells.set(key, [piece]);
        }
      }
    }
  }

  /** Kilometres to the nearest piece, or null when none is within range. */
  distance(c: Coord): number | null {
    const y = Math.floor(c.lat / this.size);
    let best = Infinity;
    // Across the date line the same spot is a turn of the globe away.
    for (const lon of [c.lon, c.lon - 360, c.lon + 360]) {
      for (const s of this.cells.get(`${Math.floor(lon / this.size)},${y}`) ?? []) best = Math.min(best, toSegment(c, s));
    }
    return best <= this.km ? best : null;
  }
}

/** Kilometres from a point to a short line: the nearest point on a flat picture of it, measured over the globe. */
function toSegment(c: Coord, s: Segment): number {
  const squash = Math.cos((c.lat * Math.PI) / 180);
  const turn = (lon: number): number => c.lon + ((((lon - c.lon + 180) % 360) + 360) % 360) - 180;
  const ax = turn(s.a.lon) * squash, bx = turn(s.b.lon) * squash, px = c.lon * squash;
  const dx = bx - ax, dy = s.b.lat - s.a.lat;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (c.lat - s.a.lat) * dy) / length)) : 0;
  const lat = s.a.lat + dy * t, lon = squash ? (ax + dx * t) / squash : c.lon;
  return distanceMetres(c, { lat, lon }) / 1000;
}

const point = (c: Coord): Segment => ({ a: c, b: c });

export function hasPredicates(q: AtlasQuery): boolean {
  return !!(q.within || q.along || q.nearest || q.inside.length || q.graph.length || q.asOf !== null || q.changed || q.status.length || q.trust);
}

/** Narrow `pins` by every question asked. `all` is every pin, for the things asked about. */
export async function answer(pins: Pin[], all: Pin[], q: AtlasQuery, ctx: QueryContext): Promise<Answer> {
  const out: Answer = { pins, km: new Map(), undated: 0, errors: [] };
  const byPath = new Map(all.map((p) => [p.path, p]));
  const find = (name: string): string | null => {
    const path = ctx.resolve(name);
    if (!path) out.errors.push(`nothing is called "${name}"`);
    return path;
  };
  /** The places a distance is measured from. */
  const anchors = (what: string): Coord[] => {
    const coords = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/.exec(what);
    if (coords) return [{ lat: Number(coords[1]), lon: Number(coords[2]) }];
    const kind = /^kind:\s*(\S+)$/i.exec(what);
    if (kind) return all.filter((p) => p.category === kind[1]).map((p) => p.coord);
    const path = find(what);
    const pin = path ? byPath.get(path) : undefined;
    if (path && !pin) out.errors.push(`"${what}" is not a place on the map`);
    return pin ? [pin.coord] : [];
  };

  if (q.inside.length) {
    const wanted = new Set(q.inside.map(find).filter((p): p is string => !!p));
    out.pins = out.pins.filter((p) => (p.fields.get("Country") ?? []).some((v) => v.path !== null && wanted.has(v.path)));
  }
  if (q.asOf !== null) {
    const index = buildTimeIndex(out.pins, ctx.timeFields, new Date().getFullYear());
    out.undated = q.undated ? 0 : out.pins.length - index.dated;
    out.pins = pinsAt(index, { year: q.asOf, mode: "standing", undated: q.undated });
  }
  if (q.changed) {
    const [from, to] = q.changed;
    const during = (v: unknown): boolean => {
      const y = yearIn(v);
      return y !== null && y >= from && y <= to;
    };
    out.pins = out.pins.filter((p) => {
      const fm = p.frontmatter ?? {};
      if ([...ctx.timeFields.start, ...ctx.timeFields.end].some((f) => during(fm[f]))) return true;
      return Array.isArray(fm.history) && (fm.history as unknown[]).some((e) => {
        const entry = (e ?? {}) as Record<string, unknown>;
        return during(entry.from) || during(entry.to);
      });
    });
  }
  if (q.status.length) {
    out.pins = out.pins.filter((p) => {
      const fm = p.frontmatter ?? {};
      const status = (q.asOf === null ? fm : factsAt(fm, q.asOf)).Status;
      return typeof status === "string" && q.status.includes(ctx.lifecycle(status) ?? "");
    });
  }
  if (q.trust) out.pins = out.pins.filter((p) => stateOf(p.frontmatter) === (q.trust as TrustState));

  for (const g of q.graph) {
    const starts = g.of.map(find).filter((p): p is string => !!p);
    const reached = starts.length ? await ctx.reach(starts, g.hops, g.depth ?? ALL_THE_WAY) : new Set<string>();
    if (!reached) {
      out.errors.push("this needs the relation index: run “Rebuild the relation index”");
      out.pins = [];
      break;
    }
    out.pins = out.pins.filter((p) => reached.has(p.path));
  }

  const measure = (near: Near): void => {
    out.pins = out.pins.filter((p) => {
      const km = near.distance(p.coord);
      if (km === null) return false;
      out.km.set(p.path, Math.min(km, out.km.get(p.path) ?? Infinity));
      return true;
    });
  };
  if (q.within) {
    const from = anchors(q.within.of);
    // A place is not "near" itself.
    const self = new Set(from.map((c) => `${c.lat},${c.lon}`));
    measure(new Near(q.within.km, from.map(point)));
    out.pins = out.pins.filter((p) => !(self.has(`${p.coord.lat},${p.coord.lon}`) && out.km.get(p.path) === 0 && !q.kinds.length));
  }
  if (q.along) {
    const path = find(q.along.of);
    const lines = path ? await ctx.route(path) : [];
    if (path && !lines.length) out.errors.push(`"${q.along.of}" has no line in the route files`);
    measure(new Near(q.along.km, lines.flatMap((line) => line.slice(1).map((b, i) => ({ a: line[i], b })))));
  }
  if (q.nearest) {
    const from = anchors(q.nearest.of);
    const own = q.within || q.along;
    const ranked = out.pins
      .map((p) => ({ p, km: Math.min(...from.map((c) => distanceMetres(p.coord, c) / 1000)) }))
      .filter((r) => Number.isFinite(r.km) && r.km > 0.001)
      .sort((a, b) => a.km - b.km)
      .slice(0, q.nearest.n);
    out.pins = ranked.map((r) => r.p);
    if (!own) out.km = new Map(ranked.map((r) => [r.p.path, r.km]));
  }
  if (out.errors.length) out.pins = [];
  return out;
}
