// Writing approved claims into notes, keeping what each file said before, and putting it back. The vault is reached
// through `Files`, so all of this can be tested without Obsidian.

import { applyChange, Change, currentOf, eventNote } from "./proposals";
import { Claim } from "./claims";
import { provenanceFor, valueNow } from "./updates";

type Fm = Record<string, unknown>;

export interface Files {
  read: (path: string) => Promise<string | null>;
  write: (path: string, text: string) => Promise<void>;
  /** Make the file and any folders above it. */
  create: (path: string, text: string) => Promise<void>;
  trash: (path: string) => Promise<void>;
  /** The note at a path, made from the map's record first if it is only that; null when there is nothing to make. */
  note: (path: string) => Promise<string | null>;
  /** A file's frontmatter as it is on disk now. */
  frontmatter: (text: string) => Fm;
  /** The file's text with its frontmatter changed by `fn`. */
  edited: (path: string, fn: (fm: Fm) => void) => Promise<void>;
  /** Event notes already on file for a year. */
  events: (year: string) => Promise<string[]>;
  link: (target: string) => string;
  title: (target: string) => string;
}

export interface Entry {
  path: string;
  /** Null when the run made the file. */
  before: string | null;
  after: string;
}

export interface Approval {
  claim: Claim;
  /** The changes left ticked, with any edits. */
  changes: Change[];
  /** What the screen said the record holds now; null for an event. */
  old: string | null;
}

export interface Applied {
  entries: Entry[];
  /** One line for each thing done. */
  done: string[];
  /** The events this run made. */
  events: { path: string; change: Extract<Change, { kind: "event" }> }[];
  /** Approvals that could not be written, and why. */
  failed: { claim: Claim; why: string }[];
}

const linkName = (v: unknown): string => String(v).replace(/^\[\[(?:[^\]|]*\|)?([^\]]*)\]\]$/, "$1").replace(/^.*\//, "").toLowerCase();
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/** An event already on file of the same kind and day about the same things. */
async function sameEvent(files: Files, change: Extract<Change, { kind: "event" }>): Promise<string | null> {
  const wanted = change.entities.map((e) => linkName(files.link(e))).sort().join("|");
  for (const path of await files.events(change.date.slice(0, 4))) {
    const text = await files.read(path);
    if (text === null) continue;
    const fm = files.frontmatter(text);
    const date = fm.date instanceof Date ? fm.date.toISOString().slice(0, 10) : String(fm.date);
    if (fm.kind === change.event && date === change.date && asList(fm.Entities).map(linkName).sort().join("|") === wanted) return path;
  }
  return null;
}

export async function apply(files: Files, approvals: Approval[], eventsFolder: string): Promise<Applied> {
  const entries = new Map<string, Entry>();
  const done: string[] = [];
  const failed: Applied["failed"] = [];
  const events: Applied["events"] = [];
  // The first text seen is what undo goes back to; the last is what it must still say.
  const keep = async (path: string, before: string | null): Promise<void> => {
    const after = await files.read(path);
    if (after === null || (after === before && !entries.has(path))) return;
    const held = entries.get(path);
    entries.set(path, held ? { ...held, after } : { path, before, after });
  };

  for (const a of approvals) {
    const by = provenanceFor(a.claim.reports);
    try {
      // Everything is checked before anything is written.
      const edits = a.changes.filter((c): c is Exclude<Change, { kind: "event" }> => c.kind !== "event");
      const first = edits[0];
      if (first && a.old !== null) {
        const held = await files.read(first.note);
        const now = held === null ? null : valueNow(first, files.frontmatter(held));
        const wanted = first.kind === "status" || first.kind === "value" ? String(first.value) : null;
        if (now !== null && (now || "nothing recorded") !== a.old && now.toLowerCase() !== wanted?.toLowerCase() && !has(files, files.frontmatter(held ?? ""), first)) {
          throw new Error("the note has changed since this was shown");
        }
      }
      for (const change of a.changes) {
        if (change.kind === "event") {
          const found = await sameEvent(files, change);
          if (found) {
            const before = await files.read(found);
            const fm = files.frontmatter(before ?? "");
            const fresh = asList(by.source).filter((s) => !asList(fm.source).includes(s));
            if (!fresh.length) continue;
            await files.edited(found, (f) => (f.source = [...asList(f.source), ...fresh]));
            await keep(found, before);
            done.push(`Added a source to ${found}`);
            continue;
          }
          const note = eventNote(change, by, files.link, files.title, a.claim.state === "confirmed" ? "confirmed" : "reported");
          const folder = `${eventsFolder}/${note.year}`;
          let path = `${folder}/${note.name}.md`;
          for (let i = 2; (await files.read(path)) !== null; i++) path = `${folder}/${note.name} ${i}.md`;
          await files.create(path, note.text);
          await keep(path, null);
          done.push(`New event: ${path}`);
          events.push({ path, change });
          continue;
        }
        const existed = (await files.read(change.note)) !== null;
        const path = await files.note(change.note);
        if (!path) throw new Error(`there is no note for ${files.title(change.note)}`);
        const before = await files.read(path);
        const fm = files.frontmatter(before ?? "");
        const next = structuredClone(fm);
        applyChange(next, change, by, files.link);
        if (JSON.stringify(next) !== JSON.stringify(fm)) {
          await files.edited(path, (f) => applyChange(f, change, by, files.link));
          done.push(`${files.title(change.note)}: ${change.kind === "value" ? `${change.field} is ${change.value}` : change.kind === "status" ? `status is ${change.value}` : `${change.kind === "close" ? "ended " : ""}${change.type.replace("-", " ")} ${files.title(change.target)}`}`);
        }
        await keep(path, existed ? before : null);
      }
    } catch (err) {
      failed.push({ claim: a.claim, why: err instanceof Error ? err.message : String(err) });
    }
  }
  return { entries: [...entries.values()], done, events, failed };
}

/** Does the record already hold the relation a change would add? Then there is nothing to be stale about. */
function has(files: Files, fm: Fm, c: Change): boolean {
  if (c.kind !== "relation") return false;
  return currentOf(fm, c.type).map(linkName).includes(linkName(files.link(c.target)));
}

const FENCE = "~~~~";

/** The note that records one run: what it did, then everything needed to take it back. */
export function logText(when: string, applied: Pick<Applied, "entries" | "done">, keys: string[]): string {
  return [
    "---", "tags: [UpdateLog]", `date: ${when.slice(0, 10)}`, "---",
    `# Updates applied ${when}`, "",
    ...applied.done.map((d) => `- ${d}`), "",
    "Undo this run from the Updates tab. It puts back only files that still read as this run left them.", "",
    `${FENCE}json`, JSON.stringify({ keys, entries: applied.entries }), FENCE, "",
  ].join("\n");
}

export function readLog(text: string): { keys: string[]; entries: Entry[] } | null {
  const start = text.indexOf(`\n${FENCE}json\n`);
  const end = text.lastIndexOf(`\n${FENCE}`);
  if (start < 0 || end <= start) return null;
  try {
    const j = JSON.parse(text.slice(start + FENCE.length + 6, end)) as { keys?: unknown; entries?: unknown };
    const entries = (Array.isArray(j.entries) ? j.entries : []) as Entry[];
    const ok = entries.every((e) => typeof e.path === "string" && !e.path.split("/").includes("..") && (e.before === null || typeof e.before === "string") && typeof e.after === "string");
    return ok && Array.isArray(j.keys) ? { keys: j.keys.filter((k): k is string => typeof k === "string"), entries } : null;
  } catch {
    return null;
  }
}

/** Put back what a run changed, leaving alone any file that has been edited since. */
export async function undo(files: Files, entries: Entry[]): Promise<{ undone: string[]; left: string[] }> {
  const undone: string[] = [], left: string[] = [];
  for (const e of entries) {
    const now = await files.read(e.path);
    if (now === e.before) continue;
    if (now !== e.after) left.push(e.path);
    else {
      if (e.before === null) await files.trash(e.path);
      else await files.write(e.path, e.before);
      undone.push(e.path);
    }
  }
  return { undone, left };
}
