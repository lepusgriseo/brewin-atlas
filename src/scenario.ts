// "What if…": the consequences of one thing happening, worked out from what the vault holds. No Obsidian imports →
// unit-testable.
//
// The plugin does the reasoning here and a model, later, only words it. So every result is made of four parts that are
// kept apart, and every line names the notes it rests on:
//
//   facts          what the vault records, with its trust where it has one
//   consequences   what follows from those facts and the links between them
//   expectations   what the playbooks say tends to happen next, with how often it did in the vault's own events
//                  (counted, and a floor) and what research says (labelled as such, never mixed in)
//   unknowns       what the vault lacks, so a gap reads as a gap and not as "nothing will happen"
//
// The caller (a later stage) gathers holdings, links and events from the notes; this module takes them as plain data.

import type { EvidenceAge } from "./evidenceAge";
import { AtlasEvent, Condition, describeCount, FEWEST, Holds, Playbook, tally } from "./playbooks";

export interface Holding {
  id: string;
  title: string;
  kind: string;
  country?: string;
  /** In `unit`; absent when the vault doesn't say. */
  size?: number;
  unit?: string;
  trust?: string;
  /** As the note records it: "Operational", "Application Refused"… Absent for kinds that have none. */
  status?: string;
}

/** Not working: planned, refused, withdrawn, abandoned, retired or closed. A record with no status counts as working. */
const NOT_LIVE = /refus|withdrawn|abandon|cancel|expired|retired|decommission|shelved|clos|awaiting|submitted|pre-?construction|under construction|announced|propos|planned|revised|lodged|mothball|suspend/i;

export const isLive = (status?: string): boolean => !status || !NOT_LIVE.test(status);

export interface Party {
  id: string;
  title: string;
  /** Where the company is based, when the vault says. */
  country?: string;
  /** What it owns or operates. Empty means none are recorded, not that it has none. */
  holdings: Holding[];
}

export interface Ref {
  id: string;
  title: string;
}

/** Two places or records joined: a pipeline, cable, railway or dependency. */
export interface Link {
  a: Ref;
  b: Ref;
  type: string;
}

export interface Line {
  text: string;
  /** Paths of the notes the line rests on, so an answer can be traced and a model can be held to them. */
  refs: string[];
  trust?: string;
  /** Every note it rests on when `refs` was cut short, so the age of the evidence covers all of them. */
  full?: string[];
  /** How old that evidence is, in a few words: "(as of Sep 2026)". Added after the reasoning, from the notes. */
  age?: string;
}

export interface Expectation {
  playbook: string;
  /** True, false, or null when a condition can't be judged from the vault. */
  fires: boolean | null;
  /** The kind of event the playbook is about, so a saved prediction can be judged later. */
  kind?: string;
  outcomes: {
    outcome: string;
    vault: string;
    ownDeals: string | null;
    research: string[];
    /** Months the playbook gives it. */
    within?: number;
    /** How the calls made on this outcome have gone so far, from saved predictions. */
    track?: string | null;
  }[];
}

/** The event this scenario stands for, so its expectations can be set against what happens next. */
export interface CaseEvent {
  kind: string;
  acquirer?: string;
  target?: string;
  entities: string[];
}

export interface Scenario {
  type: "acquisition" | "closure" | "supply" | "group-loss";
  title: string;
  facts: Line[];
  consequences: Line[];
  expectations: Expectation[];
  /** What happened, as an event: acquirer and target, or the one thing lost. */
  case?: CaseEvent;
  unknowns: string[];
  /** Recent reports that name what the scenario is about. They are not evidence for any count. */
  news?: string[];
  /** How old the evidence is, over everything the facts and consequences rest on; absent when no note could be dated. */
  age?: EvidenceAge;
  ageLine?: string;
  /** Where that evidence came from, with each source's date and whether it is due a refresh. */
  ageSources?: string;
  /** Everything worth lighting on the map. */
  show: string[];
  detours: Detour[];
}

const MAX_REFS = 12;
const num = (n: number): string => (Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString("en-GB");
const pct = (n: number): string => `${n < 10 ? Math.round(n * 10) / 10 : Math.round(n)}%`;
const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];
const line = (text: string, refs: string[], trust?: string): Line => {
  const all = uniq(refs);
  return { text, refs: all.slice(0, MAX_REFS), ...(all.length > MAX_REFS ? { full: all } : {}), ...(trust ? { trust } : {}) };
};
const key = (h: Holding): string => `${h.kind}|${h.country ?? ""}`;

function groups(hs: Holding[]): Map<string, Holding[]> {
  const out = new Map<string, Holding[]>();
  for (const h of hs) {
    const list = out.get(key(h));
    if (list) list.push(h);
    else out.set(key(h), [h]);
  }
  return out;
}

/** Sizes in the unit most of them use: a site in another unit is counted as having no size, never added in. */
function sizeOf(hs: Holding[]): { total: number; missing: number; unit: string } {
  const units = new Map<string, number>();
  for (const h of hs) if (typeof h.size === "number") units.set(h.unit ?? "", (units.get(h.unit ?? "") ?? 0) + 1);
  const unit = [...units].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "";
  let total = 0, missing = 0;
  for (const h of hs) {
    if (typeof h.size === "number" && (h.unit ?? "") === unit) total += h.size;
    else missing++;
  }
  return { total, missing, unit };
}

/** Totals per unit, for a mixed set: "126,495 MW, 40 Mt". */
function sizesText(hs: Holding[]): string {
  const by = new Map<string, number>();
  for (const h of hs) if (typeof h.size === "number") by.set(h.unit ?? "", (by.get(h.unit ?? "") ?? 0) + h.size);
  return [...by].map(([u, n]) => withUnit(n, u)).join(", ");
}

/** A site named as both owner and operator is one site. */
function distinct(hs: Holding[]): Holding[] {
  const seen = new Set<string>();
  return hs.filter((h) => (seen.has(h.id) ? false : (seen.add(h.id), true)));
}

const sites = (n: number, kind: string): string => `${n.toLocaleString("en-GB")} ${kind} site${n === 1 ? "" : "s"}`;
const plural = (n: number, one: string): string => `${n.toLocaleString("en-GB")} ${one}${n === 1 ? "" : "s"}`;
const withUnit = (n: number, unit: string): string => `${num(n)}${unit ? ` ${unit}` : ""}`;

// ── Conditions ────────────────────────────────────────────────────────────

export interface Ground {
  /** The vault's recorded total size of a kind in a country, keyed `kind|country`. */
  totals: Record<string, number>;
  /** Whether something joins the two sets of holdings; null when links aren't known. */
  linked?: (a: Holding[], b: Holding[]) => boolean | null;
  /** Whether what happened touches something a corridor, route or line passes through. */
  onRoute?: () => boolean | null;
}

/** A playbook condition for one buyer and one target: true, false, or null when the vault can't say. */
export function judgeCondition(c: Condition, a: Party | null, b: Party | null, ground: Ground): boolean | null {
  if (c.name === "on-route") return ground.onRoute ? ground.onRoute() : null;
  if (!a || !b) return null;
  if (c.name === "acquirer-is") return Array.isArray(c.value) ? c.value.includes(a.title) : null;
  if (c.name === "cross-border") return a.country && b.country ? a.country !== b.country : null;
  // Only what is working counts, and nothing recorded is not the same as nothing held.
  const mine = distinct(a.holdings).filter((h) => isLive(h.status)), theirs = distinct(b.holdings).filter((h) => isLive(h.status));
  if (!mine.length || !theirs.length) return null;
  const ga = groups(mine), gb = groups(theirs);
  switch (c.name) {
    case "overlap":
      return [...gb.keys()].some((k) => ga.has(k) && !k.endsWith("|"));
    case "adds-kind": {
      const kinds = new Set(mine.map((h) => h.kind));
      return theirs.some((h) => !kinds.has(h.kind));
    }
    case "adds-country": {
      const countries = new Set(mine.map((h) => h.country).filter(Boolean));
      return theirs.some((h) => h.country && !countries.has(h.country));
    }
    case "connected":
      return ground.linked ? ground.linked(mine, theirs) : null;
    case "share-over": {
      if (typeof c.value !== "number") return null;
      let judged = false;
      for (const [k, hb] of gb) {
        const ha = ga.get(k);
        const total = ground.totals[k];
        if (!ha || !total || k.endsWith("|")) continue;
        const sa = sizeOf(ha), sb = sizeOf(hb);
        if (sa.missing || sb.missing) continue;
        judged = true;
        if (((sa.total + sb.total) / total) * 100 > c.value) return true;
      }
      return judged ? false : null;
    }
    default:
      return null;
  }
}

/** The conditions for a case that has already happened: the parties' holdings come from `partyOf`. */
export function historicalHolds(partyOf: (name: string) => Party | null, ground: Ground): Holds {
  return (c, e: AtlasEvent) => judgeCondition(c, e.acquirer ? partyOf(e.acquirer) : null, e.target ? partyOf(e.target) : null, ground);
}

function all(values: (boolean | null)[]): boolean | null {
  if (values.includes(false)) return false;
  return values.includes(null) ? null : true;
}

/**
 * The playbooks for one kind of event, each with whether it fires here and how often its outcomes followed in the
 * events on file. `actor` is whoever does it (the buyer), so their own history is counted too.
 */
export function expectations(
  kind: string,
  playbooks: Playbook[],
  events: AtlasEvent[],
  today: string,
  fires: (c: Condition) => boolean | null,
  history: Holds,
  actor?: string,
  like?: (other: string, actor: string) => boolean
): Expectation[] {
  const out: Expectation[] = [];
  for (const p of playbooks.filter((x) => x.kind === kind)) {
    const verdict = all(p.conditions.map((c) => fires(c)));
    const counts = tally(p, events, { today, holds: history, actor, like });
    out.push({
      playbook: p.title,
      kind: p.kind,
      fires: verdict,
      outcomes: p.expect.map((o) => {
        const t = counts.find((x) => x.outcome === o.id);
        const research = p.research.filter((r) => r.expect === o.id).map((r) => `from research: ${Math.round(r.rate * 100)}% (${r.basis}; ${r.source})`);
        return {
          outcome: o.id,
          vault: t ? describeCount(t.all, t.recordable) : "not recorded in the vault",
          ownDeals: t?.own && t.own.cases ? describeCount(t.own, t.recordable) : null,
          research,
          within: o.within,
        };
      }),
    });
  }
  // Those that fire first, then those that can't be judged, then those that don't apply.
  const rank = (e: Expectation) => (e.fires === true ? 0 : e.fires === null ? 1 : 2);
  return out.sort((x, y) => rank(x) - rank(y) || x.playbook.localeCompare(y.playbook));
}

// ── Detours ───────────────────────────────────────────────────────────────

/** A trade route with one of its chokepoints closed: the longer way round, modelled. */
export interface Detour {
  route: string;
  routeName: string;
  /** The closed place's note. */
  closed: string;
  closedName: string;
  baseKm: number;
  detourKm: number | null;
  extraKm: number | null;
  /** The chokepoints the longer way passes. */
  passes: string[];
  method: string;
  found: boolean;
  /** The longer way as lines of [lon, lat], to draw; none when there is no way. */
  parts: [number, number][][];
}

/** The detours in `Shipping/Detours.geojson`; anything that isn't one is left out. */
export function parseDetours(json: unknown): Detour[] {
  const features = (json as { features?: unknown[] } | null)?.features;
  if (!Array.isArray(features)) return [];
  const out: Detour[] = [];
  for (const f of features) {
    const p = (f as { properties?: Record<string, unknown> } | null)?.properties;
    const geometry = (f as { geometry?: { coordinates?: unknown } | null } | null)?.geometry;
    const coordinates = geometry?.coordinates;
    const parts = Array.isArray(coordinates) ? (coordinates as [number, number][][]) : [];
    if (!p || typeof p.route !== "string" || typeof p.closed !== "string") continue;
    const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
    out.push({
      route: p.route,
      routeName: typeof p.name === "string" ? p.name.replace(/,\s*if .* is closed$/, "") : p.route,
      closed: p.closed,
      closedName: typeof p["closed name"] === "string" ? p["closed name"] : p.closed,
      baseKm: n(p["base km"]) ?? 0,
      detourKm: n(p["detour km"]),
      extraKm: n(p["extra km"]),
      passes: Array.isArray(p.passes) ? p.passes.filter((x): x is string => typeof x === "string") : [],
      method: typeof p.method === "string" ? p.method : "",
      found: p.found === true,
      parts,
    });
  }
  return out;
}

// ── Acquisition ───────────────────────────────────────────────────────────

export interface AcquisitionInput {
  acquirer: Party;
  target: Party;
  ground: Ground;
  /** Pipelines, cables, railways and dependencies touching either side's holdings. */
  links?: Link[];
  events: AtlasEvent[];
  playbooks: Playbook[];
  today: string;
  /** Who the parties of a past event were and what they held, so its conditions can be judged as they are here. */
  partyOf: (name: string) => Party | null;
  like?: (other: string, actor: string) => boolean;
}

const ids = (hs: Holding[]): string[] => hs.map((h) => h.id);

/** What a party holds, in one sentence: how many working sites, how big, and of what kind and where. */
export function holdingsText(party: Party): string {
  const p: Party = { ...party, holdings: distinct(party.holdings).filter((h) => isLive(h.status)) };
  if (!p.holdings.length) return "";
  const sizeNote = (hs: Holding[]): string => {
    const s = sizesText(hs);
    return s ? ` (${s} where stated)` : "";
  };
  const kinds = [...groups(p.holdings)].sort((x, y) => y[1].length - x[1].length).map(([k, hs]) => `${sites(hs.length, k.split("|")[0])}${k.endsWith("|") ? "" : ` in ${k.split("|")[1]}`}`);
  return `${p.title} holds ${plural(p.holdings.length, "recorded site")}${sizeNote(p.holdings)}: ${kinds.slice(0, 8).join(", ")}${kinds.length > 8 ? `, and ${kinds.length - 8} more` : ""}.`;
}

export function acquisition(input: AcquisitionInput): Scenario {
  const { ground, today } = input;
  const everything = (p: Party): Holding[] => distinct(p.holdings);
  const a: Party = { ...input.acquirer, holdings: everything(input.acquirer).filter((h) => isLive(h.status)) };
  const b: Party = { ...input.target, holdings: everything(input.target).filter((h) => isLive(h.status)) };
  const facts: Line[] = [], consequences: Line[] = [], unknowns: string[] = [];

  // What each holds.
  for (const p of [a, b]) {
    const original = p === a ? input.acquirer : input.target;
    const left = everything(original).length - p.holdings.length;
    if (!p.holdings.length) {
      unknowns.push(left
        ? `${p.title} has ${plural(left, "site")} on record, but none is working (all planned, refused, retired or closed), so overlaps and what it would add can't be found.`
        : `The vault records no sites held by ${p.title}, so overlaps and what it would add can't be found.`);
      continue;
    }
    if (left) unknowns.push(`${plural(left, "further site")} of ${p.title} are recorded as planned, refused, retired or closed and are left out of every count here.`);
    facts.push(line(holdingsText(p), [p.id, ...ids(p.holdings)], trustOf(p.holdings)));
  }

  const ga = groups(a.holdings), gb = groups(b.holdings);
  const known = a.holdings.length > 0 && b.holdings.length > 0;

  if (known) {
    // Overlaps, with what they do to the buyer's share of what the vault records there.
    for (const [k, hb] of gb) {
      const ha = ga.get(k);
      if (!ha || k.endsWith("|")) continue;
      const [kind, country] = k.split("|");
      const sa = sizeOf(ha), sb = sizeOf(hb);
      let text = `Both hold ${kind} sites in ${country}: ${a.title} ${ha.length}, ${b.title} ${hb.length}`;
      const total = ground.totals[k];
      if (!sa.missing && !sb.missing && sa.total + sb.total > 0) {
        text += sa.unit === sb.unit || !sa.unit || !sb.unit ? `, ${withUnit(sa.total + sb.total, sa.unit || sb.unit)} together` : "";
        if (total && (sa.unit === sb.unit || !sa.unit || !sb.unit)) text += `: ${a.title}'s share of the vault's recorded total there would go from ${pct((sa.total / total) * 100)} to ${pct(((sa.total + sb.total) / total) * 100)}`;
      } else if (sa.missing || sb.missing) {
        text += `; ${plural(sa.missing + sb.missing, "site")} with no size recorded, so no share can be worked out`;
      }
      consequences.push(line(`${text}.`, [...ids(ha), ...ids(hb)]));
    }
    const countries = new Set(a.holdings.map((h) => h.country).filter(Boolean));
    const newCountries = uniq(b.holdings.filter((h) => h.country && !countries.has(h.country)).map((h) => h.country as string));
    if (newCountries.length) consequences.push(line(`It would add ${plural(newCountries.length, "country").replace(/countrys/, "countries")} where ${a.title} holds nothing recorded: ${newCountries.slice(0, 10).join(", ")}${newCountries.length > 10 ? ", and more" : ""}.`, ids(b.holdings.filter((h) => newCountries.includes(h.country as string)))));
    const kindsA = new Set(a.holdings.map((h) => h.kind));
    const newKinds = uniq(b.holdings.filter((h) => !kindsA.has(h.kind)).map((h) => h.kind));
    if (newKinds.length) consequences.push(line(`It would add kinds of site ${a.title} holds none of: ${newKinds.slice(0, 10).join(", ")}.`, ids(b.holdings.filter((h) => newKinds.includes(h.kind)))));
    if (!consequences.length) consequences.push(line("No overlap, new country or new kind of site shows in the recorded holdings.", [a.id, b.id]));
  }

  // What joins the two: one link, or one place between them.
  const mine = new Set(ids(a.holdings)), theirs = new Set(ids(b.holdings));
  const near = new Map<string, { ref: Ref; via: Link[] }[]>();
  for (const l of input.links ?? []) {
    for (const [x, y] of [[l.a, l.b], [l.b, l.a]]) {
      const list = near.get(x.id);
      const entry = { ref: y, via: [l] };
      if (list) list.push(entry);
      else near.set(x.id, [entry]);
    }
  }
  const joins: Line[] = [];
  for (const id of mine) {
    for (const first of near.get(id) ?? []) {
      if (theirs.has(first.ref.id)) joins.push(line(`${first.via[0].a.title} and ${first.via[0].b.title} are joined (${first.via[0].type}).`, [first.via[0].a.id, first.via[0].b.id]));
      else {
        for (const second of near.get(first.ref.id) ?? []) {
          if (theirs.has(second.ref.id)) joins.push(line(`${first.via[0].a.id === id ? first.via[0].a.title : first.via[0].b.title} and ${second.ref.title} both connect to ${first.ref.title} (${first.via[0].type}, ${second.via[0].type}).`, [id, first.ref.id, second.ref.id]));
        }
      }
    }
  }
  if (joins.length) {
    consequences.push(line(`${plural(joins.length, "link")} already join the two: ${joins.slice(0, 3).map((j) => j.text.replace(/\.$/, "")).join("; ")}${joins.length > 3 ? "; and more" : ""}.`, joins.flatMap((j) => j.refs)));
  } else if (!input.links) unknowns.push("No pipelines, cables or railways were supplied, so whether they join the two couldn't be checked.");

  // What the buyer has done before.
  const earlier = input.events.filter((e) => e.acquirer === a.title).sort((x, y) => x.date.localeCompare(y.date));
  if (earlier.length) {
    const kinds = new Map<string, number>();
    for (const e of earlier) kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
    facts.push(line(`${a.title} has ${plural(earlier.length, "recorded deal")} as buyer, from ${earlier[0].date} to ${earlier[earlier.length - 1].date}.`, earlier.slice(-5).map((e) => e.id)));
    if (earlier.length < FEWEST) unknowns.push(`Only ${plural(earlier.length, "deal")} by ${a.title} is on file, too few to see how it behaves.`);
  } else unknowns.push(`No earlier deal by ${a.title} is on file, so its past behaviour can't be counted.`);

  const history = historicalHolds(input.partyOf, ground);
  const here = (c: Condition) => judgeCondition(c, a, b, ground);
  const expect = expectations("acquired", input.playbooks, input.events, today, here, history, a.title, input.like);
  for (const e of expect) {
    if (e.fires === null) unknowns.push(`Can't tell whether "${e.playbook}" applies: a condition needs information the vault lacks.`);
  }
  if (!expect.length) unknowns.push("No playbook covers an acquisition.");

  return {
    type: "acquisition",
    title: `${a.title} buys ${b.title}`,
    case: { kind: "acquired", acquirer: a.title, target: b.title, entities: [a.title, b.title] },
    facts, consequences, expectations: expect, unknowns,
    show: uniq([...ids(a.holdings), ...ids(b.holdings)]),
    detours: [],
  };
}

/** The trust the holdings share, or the least of it: "unverified" outranks "sourced" for a reader. */
function trustOf(hs: Holding[]): string | undefined {
  const seen = new Set(hs.map((h) => h.trust).filter(Boolean));
  for (const t of ["unverified", "sourced", "verified"]) if (seen.has(t)) return t;
  return undefined;
}

// ── Closure or loss ───────────────────────────────────────────────────────

export interface Affected extends Ref {
  kind: string;
  country?: string;
  /** What it does to the subject, as a verb phrase: "pass within 60 km of", "link to". */
  relation: string;
  /** The field that says so, where the link comes from one. */
  via?: string;
}

export interface ClosureInput {
  subject: Ref & { kind: string };
  affected: Affected[];
  /** Countries by the share of their live cables through the subject, from `chokepoints()`. */
  exposed?: { country: string; through: number; of: number }[];
  /** Other routes between the same ends, where the caller found some. */
  alternatives?: Ref[];
  detours?: Detour[];
  events: AtlasEvent[];
  playbooks: Playbook[];
  today: string;
  partyOf?: (name: string) => Party | null;
}

export function closure(input: ClosureInput): Scenario {
  const { subject, affected } = input;
  const facts: Line[] = [line(`${subject.title} is a ${subject.kind} in the vault.`, [subject.id])];
  const consequences: Line[] = [], unknowns: string[] = [];

  if (!affected.length) unknowns.push(`Nothing in the vault is recorded as depending on, passing through or connecting to ${subject.title}, so the effect of losing it can't be traced.`);
  const byRelation = new Map<string, Affected[]>();
  for (const x of affected) {
    const k = `${x.relation}|${x.via ?? ""}`;
    const list = byRelation.get(k);
    if (list) list.push(x);
    else byRelation.set(k, [x]);
  }
  for (const [k, list] of byRelation) {
    const [relation, via] = k.split("|");
    const kinds = new Map<string, number>();
    for (const x of list) kinds.set(x.kind, (kinds.get(x.kind) ?? 0) + 1);
    const summary = [...kinds].sort((p, q) => q[1] - p[1]).slice(0, 5).map(([k, n]) => plural(n, k)).join(", ");
    consequences.push(line(`${plural(list.length, "record")} ${relation} ${subject.title}${via ? ` (through their ${via} field)` : ""}: ${summary}.`, list.map((x) => x.id)));
  }
  const countries = new Map<string, number>();
  for (const x of affected) if (x.country) countries.set(x.country, (countries.get(x.country) ?? 0) + 1);
  if (countries.size) {
    const top = [...countries].sort((p, q) => q[1] - p[1] || p[0].localeCompare(q[0])).slice(0, 6).map(([c, n]) => `${c} ${n}`);
    consequences.push(line(`Most affected by country: ${top.join(", ")}.`, affected.filter((x) => x.country).map((x) => x.id)));
  }
  if (input.exposed?.length) {
    const top = input.exposed.slice(0, 5).map((e) => `${e.country} (${e.through} of ${e.of} cables, ${pct((100 * e.through) / e.of)})`);
    consequences.push(line(`Countries with the largest share of their cables through ${subject.title}: ${top.join(", ")}.`, [subject.id]));
  }

  const detours = input.detours ?? [];
  const lost = detours.filter((d) => !d.found);
  const longer = detours.filter((d) => d.found).sort((x, y) => (y.extraKm ?? 0) - (x.extraKm ?? 0));
  for (const d of longer) {
    const extra = d.extraKm ?? 0;
    const via = d.passes.length ? `, passing ${d.passes.slice(0, 4).join(", ")}` : "";
    consequences.push(line(`${d.routeName} would be ${num(extra)} km longer (${num(d.baseKm)} to ${num(d.detourKm ?? 0)} km, ${pct((100 * extra) / (d.baseKm || 1))})${via}. Modelled.`, [d.route, d.closed], "unverified"));
  }
  for (const d of lost) {
    consequences.push(line(`${d.routeName} would have no way through in the sea network if ${d.closedName} closed: its ports on the far side have no other way out. Modelled.`, [d.route, d.closed], "unverified"));
  }
  if (detours.length) unknowns.push("Detours are shortest paths on a modelled sea network, not where ships would sail; speed, cost and port capacity aren't included.");
  else if (subject.kind.toLowerCase().includes("chokepoint")) unknowns.push(`No trade route in the vault passes ${subject.title}, so no detour could be worked out.`);
  if (input.alternatives?.length) consequences.push(line(`Other recorded routes between the same ends: ${input.alternatives.slice(0, 5).map((r) => r.title).join(", ")}.`, input.alternatives.map((r) => r.id)));
  else if (input.alternatives) unknowns.push("No other recorded route links the same ends.");

  const onRoute = affected.length > 0;
  const expect = expectations("closed", input.playbooks, input.events, input.today, (c) => (c.name === "on-route" ? onRoute : null), () => null);
  for (const e of expect) if (e.fires === null) unknowns.push(`Can't tell whether "${e.playbook}" applies: a condition needs information the vault lacks.`);
  if (!expect.length) unknowns.push("No playbook covers a closure.");

  return {
    type: "closure",
    title: `${subject.title} is closed or lost`,
    case: { kind: "closed", entities: [subject.title] },
    facts, consequences, expectations: expect, unknowns,
    show: uniq([subject.id, ...affected.map((x) => x.id), ...detours.map((d) => d.route)]),
    detours,
  };
}

// ── Supply change ─────────────────────────────────────────────────────────

export interface SupplyInput {
  subject: Ref & { kind: string; country?: string; size?: number; unit?: string };
  commodity?: string;
  /** The vault's recorded total supply of the same kind in the same country, and everywhere. */
  totalHere?: number;
  totalWorld?: number;
  /** Who takes the supply: depends-on, supplies, carries. */
  dependents: Affected[];
  /** Other sources of the same thing. */
  alternatives: (Ref & { country?: string; size?: number })[];
  /** The kind of event it is: output-change, outage or price-shock. */
  eventKind: string;
  events: AtlasEvent[];
  playbooks: Playbook[];
  today: string;
}

export function supply(input: SupplyInput): Scenario {
  const { subject } = input;
  const facts: Line[] = [], consequences: Line[] = [], unknowns: string[] = [];
  const unit = subject.unit ?? "";
  facts.push(line(`${subject.title} is a ${subject.kind}${subject.country ? ` in ${subject.country}` : ""}${typeof subject.size === "number" ? `, recorded at ${withUnit(subject.size, unit)}` : ""}.`, [subject.id]));
  if (typeof subject.size !== "number") unknowns.push(`${subject.title} has no size recorded, so its share of supply can't be worked out.`);
  else {
    if (input.totalHere) consequences.push(line(`It is ${pct((100 * subject.size) / input.totalHere)} of the ${subject.kind} capacity the vault records in ${subject.country ?? "its country"} (${withUnit(input.totalHere, unit)}).`, [subject.id]));
    if (input.totalWorld) consequences.push(line(`It is ${pct((100 * subject.size) / input.totalWorld)} of the vault's recorded ${subject.kind} capacity worldwide.`, [subject.id]));
    if (!input.totalHere && !input.totalWorld) unknowns.push("No total is recorded for this kind, so its share can't be worked out.");
  }
  if (!input.dependents.length) unknowns.push(`Nothing in the vault is recorded as taking its output, so who would feel a change can't be traced.`);
  else {
    const countries = new Map<string, number>();
    for (const x of input.dependents) if (x.country) countries.set(x.country, (countries.get(x.country) ?? 0) + 1);
    const top = [...countries].sort((p, q) => q[1] - p[1] || p[0].localeCompare(q[0])).slice(0, 6).map(([c, n]) => `${c} ${n}`);
    consequences.push(line(`${plural(input.dependents.length, "record")} take its output${top.length ? `; by country: ${top.join(", ")}` : ""}.`, input.dependents.map((x) => x.id)));
  }
  const others = input.alternatives.filter((x) => x.id !== subject.id);
  if (others.length) {
    const sized = others.filter((x) => typeof x.size === "number");
    const sum = sized.reduce((n, x) => n + (x.size as number), 0);
    consequences.push(line(`${plural(others.length, "other source")} of the same thing are recorded${sized.length ? `, ${withUnit(sum, unit)} where sizes are stated${sized.length < others.length ? ` (${others.length - sized.length} have none)` : ""}` : ""}.`, others.map((x) => x.id)));
    if (typeof subject.size === "number" && sum > 0) {
      const cover = sum / subject.size;
      consequences.push(line(`Their combined recorded size is ${cover >= 1 ? `${num(cover)} times` : pct(cover * 100) + " of"} ${subject.title}'s own, but the vault doesn't record how much spare capacity they have.`, others.map((x) => x.id)));
    }
  } else unknowns.push("No other source of the same thing is recorded, so what could replace it can't be shown.");

  const expect = expectations(input.eventKind, input.playbooks, input.events, input.today, () => true, () => null);
  if (!expect.length) unknowns.push(`No playbook covers "${input.eventKind}".`);
  return {
    type: "supply",
    title: `${subject.title}${input.commodity ? ` (${input.commodity})` : ""}: supply ${input.eventKind === "outage" ? "stops" : "changes"}`,
    case: { kind: input.eventKind, entities: [subject.title] },
    facts, consequences, expectations: expect, unknowns,
    show: uniq([subject.id, ...input.dependents.map((x) => x.id)]),
    detours: [],
  };
}

// ── Reading it ────────────────────────────────────────────────────────────

/** The four parts as a note body: what a saved scenario and, later, a model's evidence pack both read. */
export function toMarkdown(s: Scenario, link: (path: string) => string = (p) => p): string {
  const out: string[] = [`# ${s.title}`, ""];
  const section = (name: string, lines: Line[]): void => {
    out.push(`## ${name}`, "");
    if (!lines.length) out.push("Nothing recorded.", "");
    else {
      for (const l of lines) out.push(`- ${l.text}${l.trust ? ` *(${l.trust})*` : ""}${l.refs.length ? ` ${l.refs.slice(0, 3).map(link).join(" ")}` : ""}`);
      out.push("");
    }
  };
  section("Facts", s.facts);
  section("Consequences", s.consequences);
  out.push("## Expectations", "");
  if (!s.expectations.length) out.push("No playbook applies.", "");
  for (const e of s.expectations) {
    const state = e.fires === true ? "applies" : e.fires === null ? "can't be judged" : "does not apply";
    out.push(`- **${e.playbook}** (${state})`);
    if (e.fires !== false) {
      for (const o of e.outcomes) {
        const bits = [`in this vault: ${o.vault}`, ...(o.ownDeals ? [`this buyer's own deals: ${o.ownDeals}`] : []), ...(o.track ? [`your own calls on this: ${o.track}`] : []), ...o.research];
        out.push(`  - ${o.outcome}: ${bits.join("; ")}`);
      }
    }
  }
  if (s.news?.length) out.push("", "## Recent news", "", ...s.news.map((n) => `- ${n}`));
  out.push("", "## Unknowns", "");
  if (!s.unknowns.length) out.push("Nothing flagged.");
  for (const u of s.unknowns) out.push(`- ${u}`);
  out.push("");
  return out.join("\n");
}

/** Every note a scenario rests on, for an evidence pack. */
export function evidenceOf(s: Scenario): string[] {
  return uniq([...s.facts, ...s.consequences].flatMap((l) => l.refs));
}
