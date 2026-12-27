// "What if a country lost a whole group of routes?" — every cable of a kind to a far side, every pipeline, every
// railway. A pure module over a network (places joined by routes, as chokepoints.ts builds it); no Obsidian imports.
//
// What is counted is routes and where they land. The vault records no capacity for most of them, so how much is
// lost is not claimed; it says so.

import type { Net } from "./chokepoints";
import type { Line, Scenario } from "./scenario";

export interface GroupInput {
  /** The country losing them, as the vault labels it. */
  home: string;
  /** "submarine cables". */
  networkLabel: string;
  /** What the loss runs to: null is anywhere abroad. */
  far: { label: string; includes: (country: string) => boolean } | null;
  net: Net;
  /** The plain country of a place on the network, or null when the vault doesn't say. */
  countryOf: (path: string) => string | null;
  /** The overseas territory a place is in, when the vault files it under the country (British Virgin Islands under the UK). */
  territoryOf?: (path: string) => string | null;
  /** Whether two country labels are the same country. */
  same: (a: string, b: string) => boolean;
}

const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];
const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
const list = (xs: string[], max = 8): string => (xs.length > max ? `${xs.slice(0, max).join(", ")}, and ${xs.length - max} more` : xs.join(", "));
const line = (text: string, refs: string[]): Line => {
  const all = uniq(refs);
  return { text, refs: all.slice(0, 12), ...(all.length > 12 ? { full: all } : {}) };
};
const tally = (xs: string[]): [string, number][] => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
};
const tallyText = (xs: string[], max = 6): string => list(tally(xs).map(([c, n]) => `${c} (${n})`), max);

export function groupLoss(input: GroupInput): Scenario {
  const { net, home, far } = input;
  const at = (path: string): string | null => input.countryOf(path);
  const isHome = (path: string): boolean => {
    const c = at(path);
    return c !== null && input.same(c, home);
  };
  const isFar = (path: string): boolean => {
    const c = at(path);
    if (c === null || input.same(c, home)) return false;
    return far ? far.includes(c) : true;
  };
  const abroad = (path: string): boolean => {
    const c = at(path);
    return c !== null && !input.same(c, home);
  };

  const homePlaces = [...net.places.keys()].filter(isHome);
  const homeRoutes = uniq(homePlaces.flatMap((p) => net.places.get(p)!.routes));
  const reachesAbroad = homeRoutes.filter((r) => net.routes.get(r)!.places.some(abroad));
  const lost = reachesAbroad.filter((r) => net.routes.get(r)!.places.some(isFar));
  const lostSet = new Set(lost);
  const label = (id: string): string => net.routes.get(id)!.label;
  const farName = far ? far.label : "anywhere abroad";
  const title = far ? `${home} loses its ${input.networkLabel} to ${far.label}` : `${home} loses all its ${input.networkLabel} abroad`;

  const facts: Line[] = [], consequences: Line[] = [], unknowns: string[] = [];
  const show: string[] = [];

  // Facts.
  if (!homeRoutes.length) {
    facts.push(line(`The vault records no ${input.networkLabel} reaching ${home}.`, []));
    unknowns.push(`No ${input.networkLabel} are linked to a place in ${home}, so nothing can be worked out. Either there are none, or the vault does not record them.`);
    return { type: "group-loss", title, facts, consequences, expectations: [], unknowns, show, detours: [] };
  }
  facts.push(line(`The vault records ${homeRoutes.length.toLocaleString("en-GB")} working ${input.networkLabel} reaching ${home}, at ${plural(homePlaces.length, "place")}; ${reachesAbroad.length.toLocaleString("en-GB")} of them run abroad.`, homeRoutes));
  facts.push(line(`${lost.length.toLocaleString("en-GB")} of those run to ${farName}: ${list(lost.map(label))}.`, lost));

  if (!lost.length) {
    consequences.push(line(`Nothing would be lost: no recorded ${input.networkLabel.replace(/s$/, "")} of ${home} runs to ${farName}.`, []));
    unknowns.push(`The vault joins places to routes only where a note says so; ${farName} may be reached in ways it doesn't record.`);
    return { type: "group-loss", title, facts, consequences, expectations: [], unknowns, show, detours: [] };
  }

  // What is lost, and where it lands.
  const lostHome = uniq(lost.flatMap((r) => net.routes.get(r)!.places.filter(isHome)));
  const lostFar = uniq(lost.flatMap((r) => net.routes.get(r)!.places.filter(isFar)));
  show.push(...lostHome, ...lostFar);
  const territory = (p: string): string | null => input.territoryOf?.(p) ?? null;
  const overseas = lostHome.filter((p) => territory(p));
  const mainland = lostHome.filter((p) => !territory(p));
  const nameOf = (p: string): string => net.places.get(p)!.pin.title;
  facts.push(line(
    overseas.length
      ? `They land at ${plural(mainland.length, "place")} in ${home} itself (${list(mainland.map(nameOf))}) and ${plural(overseas.length, "place")} in its overseas territories (${list(uniq(overseas.map((p) => territory(p)!)))}).`
      : `They land at ${plural(lostHome.length, "place")} in ${home}: ${list(lostHome.map(nameOf))}.`,
    lostHome));
  facts.push(line(`And at ${plural(lostFar.length, "place")} in ${farName}: ${list(lostFar.map((p) => net.places.get(p)!.pin.title))}.`, lostFar));

  // Others hit by the same loss.
  const sharing = lost.flatMap((r) => uniq(net.routes.get(r)!.places.filter(abroad).map((p) => at(p)!)));
  if (sharing.length) consequences.push(line(`The same routes also serve other countries, which lose them too: ${tallyText(sharing, 10)}. The count is of the routes each country shares with ${home}.`, lost));

  // What home is left with.
  const left = homeRoutes.filter((r) => !lostSet.has(r));
  const leftAbroad = left.filter((r) => net.routes.get(r)!.places.some(abroad));
  const stranded = homePlaces.filter((p) => net.places.get(p)!.routes.every((r) => lostSet.has(r)));
  if (stranded.length) consequences.push(line(`${plural(stranded.length, "place")} in ${home} would be left with no ${input.networkLabel.replace(/s$/, "")} at all (${stranded.length} of ${homePlaces.length}): ${list(stranded.map((p) => net.places.get(p)!.pin.title))}.`, stranded));
  if (!leftAbroad.length) {
    consequences.push(line(`${home} would be left with no recorded ${input.networkLabel.replace(/s$/, "")} to anywhere abroad.`, left));
  } else {
    const where = leftAbroad.flatMap((r) => uniq(net.routes.get(r)!.places.filter(abroad).map((p) => at(p)!)));
    consequences.push(line(`${plural(leftAbroad.length, "route")} would remain abroad, to: ${tallyText(where, 10)}.`, leftAbroad));
  }

  // Can the far side still be reached, and how far round? Breadth-first over places joined by the routes that remain.
  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const queue: string[] = [];
  for (const p of homePlaces) {
    dist.set(p, 0);
    queue.push(p);
  }
  let reached: string | null = null;
  for (let i = 0; i < queue.length && !reached; i++) {
    const p = queue[i];
    for (const r of net.places.get(p)!.routes) {
      if (lostSet.has(r)) continue;
      for (const q of net.routes.get(r)!.places) {
        if (dist.has(q)) continue;
        dist.set(q, dist.get(p)! + 1);
        prev.set(q, p);
        queue.push(q);
        if (isFar(q)) {
          reached = q;
          break;
        }
      }
      if (reached) break;
    }
  }
  if (reached) {
    const path: string[] = [];
    for (let p: string | undefined = reached; p !== undefined; p = prev.get(p)) path.unshift(p);
    const hops = dist.get(reached)!;
    const countries = uniq(path.map((p) => at(p) ?? "?"));
    consequences.push(line(`${farName} could still be reached over what remains, but only ${hops} ${input.networkLabel.replace(/s$/, "")} hops away, through ${countries.slice(1, -1).join(", ") || "a neighbour"}: ${path.map((p) => net.places.get(p)!.pin.title).join(" → ")}.`, path));
  } else {
    consequences.push(line(`${farName} could not be reached from ${home} over what remains of the recorded network.`, []));
  }

  // One way left?
  if (leftAbroad.length === 1) consequences.push(line(`Everything abroad would then rest on one route: ${label(leftAbroad[0])}. Losing it too would cut ${home} off from the network.`, leftAbroad));

  unknowns.push(
    `The vault records no capacity for most ${input.networkLabel} (no Tbps, MW or tonnes), so how much would be lost is counted in routes, not in volume.`,
    `The far side is read from where routes land, not from the path they take.`,
    `Only routes the vault links to places are counted; planned and retired ones are left out.`,
    ...(homePlaces.some((p) => territory(p)) ? [`The vault files ${home}'s overseas territories under ${home}, so they are counted above; a question about the mainland alone would give a different answer.`] : []),
    `No pattern for the loss of infrastructure is written in the playbooks, so nothing is said about what usually follows.`,
  );
  return { type: "group-loss", title, facts, consequences, expectations: [], unknowns, show: uniq(show), detours: [] };
}
