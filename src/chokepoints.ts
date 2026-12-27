// What passes through a narrow place, what hangs off it, and which single site or line a network relies on. No
// Obsidian imports → unit-testable.
//
// Nothing in the notes says what passes through a strait, so it is worked out from the lines: a route that runs
// within a set distance of a chokepoint counts as passing it. The networks are the pins' own link fields: a
// landing's `Cables:`, a pipeline end's `Pipelines:`. Only what is in service is counted.

import { Near } from "./atlasPredicates";
import { isGoneRoute, isPlannedRoute, Route } from "./routes";
import { Coord, Pin } from "./types";

/** One network: places, the routes each is on, and the places each route serves. */
export interface Net {
  places: Map<string, { pin: Pin; routes: string[] }>;
  routes: Map<string, { label: string; places: string[] }>;
}

/** `dead` holds the note paths of routes that are planned or gone. */
export function netOf(pins: Pin[], field: string, dead: Set<string>): Net {
  const net: Net = { places: new Map(), routes: new Map() };
  for (const pin of pins) {
    if (pin.state && pin.state !== "built") continue;
    const on: string[] = [];
    for (const v of pin.fields.get(field) ?? []) {
      const id = v.path ?? v.key;
      if (dead.has(id) || on.includes(id)) continue;
      on.push(id);
      const route = net.routes.get(id);
      if (route) route.places.push(pin.path);
      else net.routes.set(id, { label: v.label, places: [pin.path] });
    }
    if (on.length) net.places.set(pin.path, { pin, routes: on });
  }
  return net;
}

export function deadRoutes(routes: Route[]): Set<string> {
  return new Set(routes.filter((r) => r.note && (isPlannedRoute(r) || isGoneRoute(r))).map((r) => r.note as string));
}

export function countryOf(pin: Pin): string | null {
  return pin.fields.get("Country")?.[0]?.label ?? null;
}

// The graph behind a network: places and routes are both nodes, joined where a place is on a route.
const place = (id: string): string => `p${id}`;
const route = (id: string): string => `r${id}`;

function neighbours(net: Net, node: string): string[] {
  const id = node.slice(1);
  return node[0] === "p" ? (net.places.get(id)?.routes ?? []).map(route) : (net.routes.get(id)?.places ?? []).map(place);
}

export interface SinglePoint {
  id: string;
  kind: "place" | "route";
  label: string;
  /** Places that lose the rest of their network without it. */
  cut: number;
  /** Their paths, for the map. */
  lost: string[];
}

/**
 * The sites and routes whose loss parts the most places from the rest of their network (articulation points, with
 * the size of what falls off). Iterative, as a chain of cables is deeper than the call stack.
 */
export function singlePoints(net: Net, limit = 20): SinglePoint[] {
  const disc = new Map<string, number>();
  const low = new Map<string, number>();
  /** Places in the subtree under a node, itself included. */
  const size = new Map<string, number>();
  const found: { node: string; cut: number }[] = [];
  let time = 0;
  for (const start of net.places.keys()) {
    const root = place(start);
    if (disc.has(root)) continue;
    const order: string[] = [];
    const cutChildren = new Map<string, string[]>();
    const stack: { node: string; parent: string; next: string[]; i: number }[] = [];
    const open = (node: string, parent: string): void => {
      disc.set(node, time);
      low.set(node, time++);
      size.set(node, node[0] === "p" ? 1 : 0);
      order.push(node);
      stack.push({ node, parent, next: neighbours(net, node), i: 0 });
    };
    open(root, "");
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (top.i < top.next.length) {
        const to = top.next[top.i++];
        if (!disc.has(to)) open(to, top.node);
        else if (to !== top.parent) low.set(top.node, Math.min(low.get(top.node)!, disc.get(to)!));
        continue;
      }
      stack.pop();
      const up = stack[stack.length - 1];
      if (!up) continue;
      low.set(up.node, Math.min(low.get(up.node)!, low.get(top.node)!));
      size.set(up.node, size.get(up.node)! + size.get(top.node)!);
      if (low.get(top.node)! >= disc.get(up.node)!) cutChildren.set(up.node, [...(cutChildren.get(up.node) ?? []), top.node]);
    }
    const total = size.get(root)!;
    for (const [node, children] of cutChildren) {
      const self = node[0] === "p" ? 1 : 0;
      const pieces = children.map((c) => size.get(c)!);
      const rest = total - self - pieces.reduce((a, b) => a + b, 0);
      // The biggest piece is "the network"; everything outside it has lost it.
      const cut = total - self - Math.max(rest, ...pieces);
      if (cut > 0) found.push({ node, cut });
    }
  }
  found.sort((a, b) => b.cut - a.cut || a.node.localeCompare(b.node));
  return found.slice(0, limit).map(({ node, cut }) => {
    const id = node.slice(1);
    const kind = node[0] === "p" ? ("place" as const) : ("route" as const);
    const label = kind === "place" ? net.places.get(id)!.pin.title : net.routes.get(id)!.label;
    return { id, kind, label, cut, lost: lostWithout(net, node) };
  });
}

/** The places left outside the largest remaining piece when `gone` is taken away from its component. */
function lostWithout(net: Net, gone: string): string[] {
  const seen = new Set([gone]);
  const pieces: string[][] = [];
  for (const first of neighbours(net, gone)) {
    if (seen.has(first)) continue;
    seen.add(first);
    const queue = [first];
    const places: string[] = [];
    for (let i = 0; i < queue.length; i++) {
      if (queue[i][0] === "p") places.push(queue[i].slice(1));
      for (const to of neighbours(net, queue[i])) {
        if (!seen.has(to)) {
          seen.add(to);
          queue.push(to);
        }
      }
    }
    pieces.push(places);
  }
  pieces.sort((a, b) => b.length - a.length);
  return pieces.slice(1).flat();
}

export interface Diversity {
  country: string;
  sites: string[];
  routes: string[];
  /** Sites or routes abroad or at home whose loss alone leaves no way out of the country. */
  single: { kind: "place" | "route"; label: string; id: string }[];
}

/** Whether a country's places all depend on one site or route to reach anywhere abroad. */
export function diversity(net: Net, country: string): Diversity {
  const home = new Set([...net.places].filter(([, p]) => countryOf(p.pin) === country).map(([id]) => id));
  const routes = new Set<string>();
  for (const id of home) for (const r of net.places.get(id)!.routes) routes.add(r);
  const out: Diversity = { country, sites: [...home], routes: [...routes], single: [] };

  const reachesAbroad = (gone: string): boolean => {
    const queue = [...home].map(place).filter((n) => n !== gone);
    const seen = new Set([...queue, gone]);
    for (let i = 0; i < queue.length; i++) {
      if (queue[i][0] === "p" && !home.has(queue[i].slice(1))) return true;
      for (const to of neighbours(net, queue[i])) {
        if (!seen.has(to)) {
          seen.add(to);
          queue.push(to);
        }
      }
    }
    return false;
  };
  if (!reachesAbroad("")) return out;
  // Only something every way out passes can be single, and every way out starts on one of these routes.
  const candidates = new Set<string>([...routes].map(route));
  for (const r of routes) for (const p of net.routes.get(r)!.places) candidates.add(place(p));
  for (const node of candidates) {
    if (reachesAbroad(node)) continue;
    const id = node.slice(1);
    const kind = node[0] === "p" ? ("place" as const) : ("route" as const);
    out.single.push({ kind, id, label: kind === "place" ? net.places.get(id)!.pin.title : net.routes.get(id)!.label });
  }
  return out;
}

export interface Chokepoint {
  path: string;
  title: string;
  /** Note paths of the live routes running past, by network. */
  routes: Record<string, string[]>;
  /** Countries by the share of their live submarine cables that pass here. */
  exposed: { country: string; through: number; of: number }[];
}

/** Routes within `km` of each chokepoint, and who depends on the cables among them. */
export function chokepoints(points: { path: string; title: string; coord: Coord }[], routes: Record<string, Route[]>, cables: Net, km: number): Chokepoint[] {
  const out: Chokepoint[] = points.map((p) => ({ path: p.path, title: p.title, routes: {}, exposed: [] }));
  const nets = points.map((p) => new Near(km, [{ a: p.coord, b: p.coord }]));
  const margin = km / 111;
  for (const [network, list] of Object.entries(routes)) {
    for (const r of list) {
      if (!r.note || isPlannedRoute(r) || isGoneRoute(r)) continue;
      // A cheap look at the route's box first; most routes are nowhere near most straits.
      let south = 90, north = -90;
      for (const part of r.parts) for (const c of part) {
        south = Math.min(south, c.lat);
        north = Math.max(north, c.lat);
      }
      points.forEach((point, i) => {
        if (point.coord.lat < south - margin || point.coord.lat > north + margin) return;
        const passes = r.parts.some((part) => part.slice(1).some((b, j) => passesNear(nets[i], point.coord, part[j], b, km)));
        if (passes) (out[i].routes[network] ??= []).push(r.note as string);
      });
    }
  }
  const byCountry = new Map<string, Set<string>>();
  for (const p of cables.places.values()) {
    const country = countryOf(p.pin);
    if (!country) continue;
    const set = byCountry.get(country) ?? new Set<string>();
    for (const r of p.routes) set.add(r);
    byCountry.set(country, set);
  }
  for (const c of out) {
    const here = new Set(c.routes.cables ?? []);
    for (const [country, set] of byCountry) {
      const through = [...set].filter((r) => here.has(r)).length;
      if (through) c.exposed.push({ country, through, of: set.size });
    }
    c.exposed.sort((a, b) => b.through / b.of - a.through / a.of || b.through - a.through || a.country.localeCompare(b.country));
  }
  const weight = (c: Chokepoint) => Object.values(c.routes).reduce((n, l) => n + l.length, 0);
  return out.sort((a, b) => weight(b) - weight(a) || a.title.localeCompare(b.title));
}

/** Whether the line from a to b comes within `km` of the point: the point is tried against the line's own cells. */
function passesNear(near: Near, point: Coord, a: Coord, b: Coord, km: number): boolean {
  // A vertex close by settles it without measuring the line.
  if (near.distance(a) !== null || near.distance(b) !== null) return true;
  const reach = km / 111;
  const wide = reach / Math.max(0.05, Math.cos((point.lat * Math.PI) / 180));
  if (point.lat < Math.min(a.lat, b.lat) - reach || point.lat > Math.max(a.lat, b.lat) + reach) return false;
  if (Math.abs(a.lon - b.lon) < 180 && (point.lon < Math.min(a.lon, b.lon) - wide || point.lon > Math.max(a.lon, b.lon) + wide)) return false;
  return new Near(km, [{ a, b }]).distance(point) !== null;
}
