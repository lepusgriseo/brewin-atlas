// Playbooks ("when this happens, expect that") and how often the vault's own events bear them out, as the Schema
// Playbooks note has it. No Obsidian imports → unit-testable.
//
// Every count is a floor. The vault only holds what was recorded, so "followed" means a matching event is on file,
// and a case that can't be judged is set aside and reported, never counted as a miss.

export interface AtlasEvent {
  id: string;
  kind: string;
  /** YYYY, YYYY-MM or YYYY-MM-DD. */
  date: string;
  acquirer?: string;
  target?: string;
  seller?: string;
  stake?: number;
  /** Everyone and everything named, roles included. */
  entities: string[];
}

export type Role = "acquirer" | "target" | "seller";
const ROLES: Role[] = ["acquirer", "target", "seller"];

export interface Outcome {
  id: string;
  /** A later event of this kind… */
  kind?: string;
  /** …done by whoever held this role in the case. */
  by?: Role;
  /** …about the case's target, or (`subject`) about anything the case named. */
  of?: "target" | "subject";
  /** Or a dated relation starting, which events alone can't show. */
  relation?: string;
  on?: string;
  to?: Role;
  /** Months from the case's date. */
  within: number;
}

export interface Research {
  expect: string;
  rate: number;
  cases?: number;
  basis: string;
  source: string;
}

export type Condition = { name: string; value?: number | string[] };

export interface Playbook {
  title: string;
  kind: string;
  conditions: Condition[];
  expect: Outcome[];
  research: Research[];
  source: string;
}

export const CONDITIONS = ["overlap", "adds-country", "adds-kind", "cross-border", "connected", "share-over", "on-route", "acquirer-is"];

function isMap(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const linkName = (v: string): string => v.replace(/^\[\[(?:[^\]|]*\|)?([^\]]*)\]\]$/, "$1").replace(/^.*\//, "");

/** An event note's frontmatter, or null when it is not a usable event. */
export function parseEvent(id: string, fm: Record<string, unknown>): AtlasEvent | null {
  const kind = text(fm.kind);
  const date = fm.date instanceof Date ? fm.date.toISOString().slice(0, 10) : typeof fm.date === "number" ? String(fm.date) : text(fm.date);
  if (!kind || !date || !/^\d{4}(-\d{2}(-\d{2})?)?$/.test(date)) return null;
  const roles: Partial<Record<Role, string>> = {};
  for (const r of ROLES) {
    const v = text(fm[r]);
    if (v) roles[r] = linkName(v);
  }
  const named = (Array.isArray(fm.Entities) ? fm.Entities : []).filter((x): x is string => typeof x === "string").map(linkName);
  return { id, kind, date, ...roles, ...(typeof fm.stake === "number" ? { stake: fm.stake } : {}), entities: [...new Set([...named, ...Object.values(roles)])] };
}

/** A playbook note's frontmatter; a string says what is wrong with it. */
export function parsePlaybook(title: string, fm: Record<string, unknown>): Playbook | string {
  const when = fm.when;
  if (!isMap(when) || !text(when.kind)) return "no `when` with a kind";
  const conditions: Condition[] = [];
  for (const c of Array.isArray(when.if) ? when.if : []) {
    const [name, value]: [string, unknown] = typeof c === "string" ? [c, undefined] : isMap(c) ? Object.entries(c)[0] ?? ["", undefined] : ["", undefined];
    if (!CONDITIONS.includes(name)) return `unknown condition "${name}"`;
    conditions.push({ name, ...(typeof value === "number" || Array.isArray(value) ? { value: value as number | string[] } : {}) });
  }
  const expect: Outcome[] = [];
  for (const e of Array.isArray(fm.expect) ? fm.expect : []) {
    if (!isMap(e) || !text(e.id) || typeof e.within !== "number" || (!text(e.kind) && !text(e.relation))) return "an outcome needs `id`, `within` and a `kind` or `relation`";
    if (text(e.kind) && !e.by && !e.of) return `outcome "${String(e.id)}" is tied to nothing: give it \`by\` or \`of\``;
    expect.push(e as unknown as Outcome);
  }
  if (!expect.length) return "nothing is expected";
  const research = (Array.isArray(fm.research) ? fm.research : []).filter(
    (r): r is Research => isMap(r) && typeof r.rate === "number" && !!text(r.source) && !!text(r.basis) && expect.some((e) => e.id === r.expect)
  );
  return { title, kind: text(when.kind)!, conditions, expect, research, source: text(fm.source) ?? "" };
}

/** The first and last day a date of any precision can mean. */
export function span(date: string): [string, string] {
  const [y, m, d] = date.split("-");
  const last = m ? new Date(Date.UTC(Number(y), Number(m), 0)).getUTCDate() : 31;
  return [`${y}-${m ?? "01"}-${d ?? "01"}`, `${y}-${m ?? "12"}-${d ?? String(last).padStart(2, "0")}`];
}

export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const at = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
  at.setUTCDate(Math.min(d, last));
  return at.toISOString().slice(0, 10);
}

/** A sale counts whether or not its buyer was recorded. */
const isSale = (e: AtlasEvent): boolean => e.kind === "divested" || (e.kind === "acquired" && !!e.seller);

export function follows(o: Outcome, when: AtlasEvent, later: AtlasEvent): boolean {
  if (later.id === when.id || !(o.kind === "divested" ? isSale(later) : later.kind === o.kind)) return false;
  if (o.by) {
    const who = when[o.by];
    // Whoever does it: the seller of a sale, the buyer of a purchase, otherwise anyone named.
    if (!who) return false;
    if (o.kind === "divested" ? later.seller !== who : o.kind === "acquired" ? later.acquirer !== who : !later.entities.includes(who)) return false;
  }
  if (o.of === "target") {
    if (!when.target || !(later.target === when.target || later.entities.includes(when.target))) return false;
  } else if (o.of === "subject") {
    if (!later.entities.some((x) => when.entities.includes(x))) return false;
  } else if (o.kind === "acquired" && later.target === when.target) return false;
  return true;
}

/** True, false, or null when the vault can't tell. */
export type Holds = (condition: Condition, event: AtlasEvent) => boolean | null;

export interface Count {
  followed: number;
  cases: number;
}

export interface Tally {
  outcome: string;
  /** False when the vault holds no record at all that could show this, so there is nothing to count. */
  recordable: boolean;
  all: Count;
  /** Buyers like this one, and this buyer: only when asked for one. */
  like: Count | null;
  own: Count | null;
  /** Cases left out: a condition couldn't be judged, or the window has not ended. */
  unknown: number;
  open: number;
}

export interface CountOptions {
  /** YYYY-MM-DD */
  today: string;
  holds: Holds;
  actor?: string;
  like?: (other: string, actor: string) => boolean;
}

export const FEWEST = 5;

function judge(p: Playbook, e: AtlasEvent, holds: Holds): boolean | null {
  let unsure = false;
  for (const c of p.conditions) {
    const got = c.name === "acquirer-is" ? !!e.acquirer && Array.isArray(c.value) && c.value.includes(e.acquirer) : holds(c, e);
    if (got === false) return false;
    if (got === null) unsure = true;
  }
  return unsure ? null : true;
}

export function tally(p: Playbook, events: AtlasEvent[], options: CountOptions): Tally[] {
  const matching = events.filter((e) => e.kind === p.kind);
  const judged = matching.map((event) => ({ event, verdict: judge(p, event, options.holds) }));
  // Follow-ups are looked for only among events naming someone the case names.
  const naming = new Map<string, AtlasEvent[]>();
  for (const e of events) {
    for (const name of e.entities) {
      const list = naming.get(name);
      if (list) list.push(e);
      else naming.set(name, [e]);
    }
  }
  return p.expect.map((o): Tally => {
    const recordable = !!o.kind && events.some((e) => (o.kind === "divested" ? isSale(e) : e.kind === o.kind));
    const out: Tally = {
      outcome: o.id, recordable, unknown: 0, open: 0,
      all: { followed: 0, cases: 0 },
      like: options.actor && options.like ? { followed: 0, cases: 0 } : null,
      own: options.actor ? { followed: 0, cases: 0 } : null,
    };
    if (!recordable) return out;
    for (const { event, verdict } of judged) {
      if (verdict === false) continue;
      if (verdict === null) {
        out.unknown++;
        continue;
      }
      const [, ended] = span(event.date);
      const until = addMonths(ended, o.within);
      // A window still running would count against the pattern before it has had its chance.
      if (until > options.today) {
        out.open++;
        continue;
      }
      const near = new Set(event.entities.flatMap((name) => naming.get(name) ?? []));
      const followed = [...near].some((later) => {
        const [from, to] = span(later.date);
        return from > ended && to <= until && follows(o, event, later);
      });
      const add = (c: Count | null) => {
        if (!c) return;
        c.cases++;
        if (followed) c.followed++;
      };
      add(out.all);
      const actor = options.actor;
      if (actor && event.acquirer === actor) add(out.own);
      else if (actor && event.acquirer && options.like?.(event.acquirer, actor)) add(out.like);
    }
    return out;
  });
}

/** "at least 3 of 8 (38%)", "too few cases (2)" or "not recorded". */
export function describeCount(c: Count, recordable: boolean): string {
  if (!recordable) return "not recorded in the vault";
  if (c.cases < FEWEST) return `too few cases (${c.cases})`;
  return `at least ${c.followed.toLocaleString("en-GB")} of ${c.cases.toLocaleString("en-GB")} (${Math.round((100 * c.followed) / c.cases)}%)`;
}
