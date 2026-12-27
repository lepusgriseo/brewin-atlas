// Keeping score: a saved scenario's expectations become predictions with a due date, later events are set against
// them, and what is left unclear goes to a person to mark. No Obsidian imports → unit-testable.
//
// Nothing here says a prediction "failed" on its own. The vault only holds what was recorded, so a window that ended
// with no matching event is "to mark", not a miss, and only a mark or a matching event decides it.

import type { EvidenceAge } from "./evidenceAge";
import type { Scenario } from "./scenario";
import { addMonths, AtlasEvent, FEWEST, follows, Outcome, Playbook, span } from "./playbooks";

export type Mark = "came-true" | "did-not";

export interface Prediction {
  /** Unique inside its note. */
  id: string;
  playbook: string;
  outcome: string;
  made: string;
  due: string;
  kind: string;
  acquirer?: string;
  target?: string;
  entities: string[];
  mark?: Mark;
  /** How old the evidence was when the call was made; absent on calls made before this was recorded. */
  evidence?: Stamp;
}

/** The age of the evidence a note or call rests on, as it stood when the note was written. */
export interface Stamp {
  /** The oldest date its facts were true (or fetched): "2026-06" or "2026-10-21". */
  asOf?: string;
  /** Records with no date at all. */
  undated: number;
  /** Records past how long their facts stay fresh. */
  stale: number;
}

export const stampOf = (a: Pick<EvidenceAge, "oldest" | "undated" | "stale"> | null | undefined): Stamp | undefined =>
  a ? { ...(a.oldest ? { asOf: a.oldest } : {}), undated: a.undated, stale: a.stale } : undefined;

/** The note-level properties that record a stamp: evidence-as-of, evidence-undated, evidence-stale. */
export function stampYaml(s: Stamp | undefined): string[] {
  if (!s) return [];
  return [...(s.asOf ? [`evidence-as-of: ${JSON.stringify(s.asOf)}`] : []), `evidence-undated: ${s.undated}`, `evidence-stale: ${s.stale}`];
}

/** True when the evidence behind a call was already out of date, or could not be dated, when it was made. */
export const onOldData = (p: Prediction): boolean => !!p.evidence && (p.evidence.stale > 0 || p.evidence.undated > 0);

const slug = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

/** One prediction for each outcome of each playbook that applies to the scenario. Those that "can't be judged" or don't apply make none. */
export function predictionsOf(s: Scenario, made: string, evidence?: Stamp): Prediction[] {
  const c = s.case;
  if (!c) return [];
  const out: Prediction[] = [];
  for (const e of s.expectations) {
    if (e.fires !== true) continue;
    for (const o of e.outcomes) {
      if (typeof o.within !== "number") continue;
      out.push({
        id: `${slug(e.playbook)}:${o.outcome}:${made}`,
        playbook: e.playbook,
        outcome: o.outcome,
        made,
        due: addMonths(made, o.within),
        kind: c.kind,
        ...(c.acquirer ? { acquirer: c.acquirer } : {}),
        ...(c.target ? { target: c.target } : {}),
        entities: c.entities,
        ...(evidence ? { evidence } : {}),
      });
    }
  }
  return out;
}

const q = (v: string): string => JSON.stringify(v);

/** The frontmatter lines for a note's predictions; empty when there are none. */
export function predictionsYaml(ps: Prediction[]): string[] {
  if (!ps.length) return [];
  const out = ["predictions:"];
  for (const p of ps) {
    out.push(`  - id: ${q(p.id)}`, `    playbook: ${q(p.playbook)}`, `    outcome: ${q(p.outcome)}`, `    made: ${p.made}`, `    due: ${p.due}`, `    kind: ${q(p.kind)}`);
    if (p.acquirer) out.push(`    acquirer: ${q(p.acquirer)}`);
    if (p.target) out.push(`    target: ${q(p.target)}`);
    out.push(`    entities: [${p.entities.map(q).join(", ")}]`);
    if (p.evidence) out.push(`    evidence-as-of: ${p.evidence.asOf ? q(p.evidence.asOf) : '""'}`, `    evidence-undated: ${p.evidence.undated}`, `    evidence-stale: ${p.evidence.stale}`);
  }
  return out;
}

const day = (v: unknown): string | null => {
  const s = v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === "string" ? v : "";
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** The predictions in a note's frontmatter, ignoring anything malformed. */
export function readPredictions(fm: unknown): Prediction[] {
  const list = (fm as { predictions?: unknown } | null | undefined)?.predictions;
  if (!Array.isArray(list)) return [];
  const out: Prediction[] = [];
  for (const raw of list as unknown[]) {
    if (typeof raw !== "object" || raw === null) continue;
    const r = raw as Record<string, unknown>;
    const made = day(r.made), due = day(r.due);
    const id = str(r.id), playbook = str(r.playbook), outcome = str(r.outcome), kind = str(r.kind);
    if (!made || !due || !id || !playbook || !outcome || !kind) continue;
    const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : -1);
    const undated = num(r["evidence-undated"]), stale = num(r["evidence-stale"]);
    const entities = (Array.isArray(r.entities) ? r.entities : []).filter((x): x is string => typeof x === "string");
    out.push({
      id, playbook, outcome, made, due, kind, entities,
      ...(str(r.acquirer) ? { acquirer: str(r.acquirer) } : {}),
      ...(str(r.target) ? { target: str(r.target) } : {}),
      ...(undated >= 0 && stale >= 0 ? { evidence: { ...(str(r["evidence-as-of"]) ? { asOf: str(r["evidence-as-of"]) } : {}), undated, stale } } : {}),
      ...(r.mark === "came-true" || r.mark === "did-not" ? { mark: r.mark } : {}),
    });
  }
  return out;
}

export type State = "open" | "to-mark" | "seen" | "came-true" | "did-not";

export interface Verdict {
  state: State;
  /** The later event that matched, when one did. */
  event?: AtlasEvent;
}

/** Where a prediction stands. A mark decides it; otherwise a matching later event inside the window, otherwise the clock. */
export function judge(p: Prediction, playbook: Playbook | undefined, events: AtlasEvent[], today: string): Verdict {
  if (p.mark) return { state: p.mark };
  const o: Outcome | undefined = playbook?.expect.find((x) => x.id === p.outcome);
  if (o) {
    const when: AtlasEvent = { id: `prediction:${p.id}`, kind: p.kind, date: p.made, ...(p.acquirer ? { acquirer: p.acquirer } : {}), ...(p.target ? { target: p.target } : {}), entities: p.entities };
    const [, ended] = span(p.made);
    const until = addMonths(ended, o.within);
    const names = new Set(p.entities);
    const found = events.find((later) => {
      if (!later.entities.some((x) => names.has(x))) return false;
      const [from, to] = span(later.date);
      return from > ended && to <= until && follows(o, when, later);
    });
    if (found) return { state: "seen", event: found };
  }
  return { state: p.due >= today ? "open" : "to-mark" };
}

export interface Row {
  playbook: string;
  outcome: string;
  made: number;
  open: number;
  toMark: number;
  cameTrue: number;
  didNot: number;
  /** Calls made on evidence that was out of date or undated at the time. */
  onOldData: number;
  /** True once enough are decided and few came true. */
  missing: boolean;
}

/** A matching event counts as coming true, as the base rates do; only a mark says it did not. */
export function scorecard(items: { p: Prediction; v: Verdict }[]): Row[] {
  const rows = new Map<string, Row>();
  for (const { p, v } of items) {
    const key = `${p.playbook}\u0000${p.outcome}`;
    let r = rows.get(key);
    if (!r) rows.set(key, (r = { playbook: p.playbook, outcome: p.outcome, made: 0, open: 0, toMark: 0, cameTrue: 0, didNot: 0, onOldData: 0, missing: false }));
    r.made++;
    if (onOldData(p)) r.onOldData++;
    if (v.state === "came-true" || v.state === "seen") r.cameTrue++;
    else if (v.state === "did-not") r.didNot++;
    else if (v.state === "to-mark") r.toMark++;
    else r.open++;
  }
  for (const r of rows.values()) {
    const decided = r.cameTrue + r.didNot;
    r.missing = decided >= FEWEST && r.cameTrue / decided < 0.25;
  }
  return [...rows.values()].sort((a, b) => b.made - a.made || a.playbook.localeCompare(b.playbook));
}

/** "2 of 6 calls came true", "too few decided (3)", or null when nothing has been called. */
export function describeRow(r: Row): string | null {
  const decided = r.cameTrue + r.didNot;
  if (!r.made) return null;
  const tail = [r.toMark ? `${r.toMark} to mark` : "", r.open ? `${r.open} still open` : "", r.onOldData ? `${r.onOldData} made on out-of-date or undated evidence` : ""].filter(Boolean).join(", ");
  const head = decided < FEWEST ? `too few decided (${decided})` : `${r.cameTrue} of ${decided} calls came true (${Math.round((100 * r.cameTrue) / decided)}%)${r.missing ? ", which keeps missing" : ""}`;
  return tail ? `${head}; ${tail}` : head;
}
