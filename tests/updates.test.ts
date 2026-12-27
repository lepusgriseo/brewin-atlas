import assert from "node:assert/strict";
import test from "node:test";

import { Claim, Report } from "../src/claims";
import { Change } from "../src/proposals";
import { sourceOf } from "../src/trust";
import { provenanceFor, rowOf, undecided } from "../src/updates";
import { apply, Files, logText, readLog, undo } from "../src/updateWriter";

const report = (publisher: string, date = "2026-12-20", more: Partial<Report> = {}): Report => ({
  id: `${publisher}|x`, article: `07_Feed/${publisher}.md`, publisher, source: publisher, url: `https://${publisher}/a`, date,
  title: "t", text: "t", evidence: "e", official: false, ...more,
});
const claim = (changes: Change[], reports = [report("a.example"), report("b.example")], state: Claim["state"] = "confirmed"): Claim => ({
  key: JSON.stringify(changes[0]), changes, reports, state, why: "",
});

/** A vault in memory, with frontmatter kept as one line of JSON. */
function vault(start: Record<string, string> = {}) {
  const held = new Map(Object.entries(start));
  const parse = (t: string): Record<string, unknown> => {
    const m = /^---\n([\s\S]*?)\n---/.exec(t);
    if (!m) return {};
    try {
      return JSON.parse(m[1]) as Record<string, unknown>;
    } catch {
      return Object.fromEntries(m[1].split("\n").map((l) => [l.slice(0, l.indexOf(":")), safe(l.slice(l.indexOf(":") + 2))]));
    }
  };
  const safe = (v: string): unknown => {
    try {
      return JSON.parse(v) as unknown;
    } catch {
      return v.startsWith("[") ? v.slice(1, -1).split(", ").map((x) => x.replace(/"/g, "")) : v;
    }
  };
  const files: Files = {
    read: async (p) => held.get(p) ?? null,
    write: async (p, t) => void held.set(p, t),
    create: async (p, t) => void held.set(p, t),
    trash: async (p) => void held.delete(p),
    note: async (p) => {
      if (!held.has(p) && p.startsWith("data/")) held.set(p, '---\n{"Status":"Operating"}\n---\nfrom the map\n');
      return held.has(p) ? p : null;
    },
    frontmatter: parse,
    edited: async (p, fn) => {
      const text = held.get(p)!;
      const fm = parse(text);
      fn(fm);
      held.set(p, `---\n${JSON.stringify(fm)}\n---${text.replace(/^---\n[\s\S]*?\n---/, "")}`);
    },
    events: async (year) => [...held.keys()].filter((p) => p.startsWith(`Events/${year}/`)),
    link: (t) => `[[${t.replace(/^.*\//, "").replace(/\.md$/, "")}]]`,
    title: (t) => t.replace(/^.*\//, "").replace(/\.md$/, ""),
  };
  return { files, held };
}

const MINE = '---\n{"Status": "Operating",  "Owner": "Old Co",  "source": "https://old"}\n---\nMy  own words.\r\n';
const status: Change = { kind: "status", note: "Mine.md", value: "Closed", date: "2026-12-20" };
const bought: Change[] = [
  { kind: "relation", note: "Mine.md", type: "owned-by", target: "New Co.md", date: "2026-12-20" },
  { kind: "close", note: "Mine.md", type: "owned-by", target: "Old Co", date: "2026-12-20" },
  { kind: "event", event: "acquired", entities: ["Mine.md", "New Co.md"], date: "2026-12-20", summary: "s", acquirer: "New Co.md", target: "Mine.md" },
];
const approve = (changes: Change[], old: string | null, c = claim(changes)) => ({ claim: c, changes, old });

test("an approved change keeps the old value and records every report", async () => {
  const v = vault({ "Mine.md": MINE });
  const got = await apply(v.files, [approve([status], "Operating")], "Events");
  assert.deepEqual(got.failed, []);
  const fm = v.files.frontmatter(v.held.get("Mine.md")!);
  assert.equal(fm.Status, "Closed");
  const history = fm.history as { value?: string; source: unknown; trust: string }[];
  assert.equal(history[0].value, "Operating");
  assert.deepEqual([history[1].source, history[1].trust], [["https://a.example/a", "https://b.example/a"], "sourced"]);
});

test("applying then undoing gives back identical text, and takes away what was made", async () => {
  const start = { "Mine.md": MINE };
  const v = vault(start);
  const got = await apply(v.files, [approve(bought, "Old Co"), approve([{ ...status, note: "data/Pit.md" }], "nothing recorded")], "Events");
  assert.deepEqual(got.failed.map((f) => f.why), []);
  assert.equal(v.held.size, 3);
  const log = readLog(logText("2026-12-20 10:00:00", got, ["k"]));
  assert.deepEqual(log?.keys, ["k"]);
  const back = await undo(v.files, log!.entries);
  assert.deepEqual(back.left, []);
  assert.deepEqual(Object.fromEntries(v.held), start);
});

test("a file edited since is left alone", async () => {
  const v = vault({ "Mine.md": MINE });
  const got = await apply(v.files, [approve([status], "Operating")], "Events");
  const edited = `${v.held.get("Mine.md")!}more of my own\n`;
  v.held.set("Mine.md", edited);
  const back = await undo(v.files, got.entries);
  assert.deepEqual([back.undone, back.left], [[], ["Mine.md"]]);
  assert.equal(v.held.get("Mine.md"), edited);
});

test("applying twice changes nothing the second time", async () => {
  const v = vault({ "Mine.md": MINE });
  await apply(v.files, [approve(bought, "Old Co")], "Events");
  const once = Object.fromEntries(v.held);
  const again = await apply(v.files, [approve(bought, "Old Co")], "Events");
  assert.deepEqual([again.failed.map((f) => f.why), again.entries, again.done], [[], [], []]);
  assert.deepEqual(Object.fromEntries(v.held), once);
});

test("a note that no longer says what the screen showed is not written", async () => {
  const v = vault({ "Mine.md": MINE.replace('"Operating"', '"Mothballed"') });
  const before = v.held.get("Mine.md");
  const got = await apply(v.files, [approve([status], "Operating")], "Events");
  assert.match(got.failed[0].why, /changed since/);
  assert.equal(v.held.get("Mine.md"), before);
});

test("a second report of an event on file adds its link, and unconfirmed events stay reported", async () => {
  const v = vault();
  const event: Change = { kind: "event", event: "policy", entities: ["Chile.md"], date: "2026-12-20", summary: "s" };
  await apply(v.files, [approve([event], null, claim([event], [report("a.example")], "waiting"))], "Events");
  const [path] = [...v.held.keys()];
  assert.match(v.held.get(path)!, /confidence: reported\ntrust: sourced/);
  await apply(v.files, [approve([event], null, claim([event], [report("c.example")]))], "Events");
  assert.equal(v.held.size, 1);
  assert.deepEqual(v.files.frontmatter(v.held.get(path)!).source, ["https://a.example/a", "https://c.example/a"]);
});

test("a list of sources is read as one, the first leading", () => {
  assert.equal(sourceOf({ source: ["https://a", " https://b ", 3] }), "https://a; https://b");
  assert.equal(provenanceFor([report("a.example", "2026-12-20", { source: "model-generated x" })]).trust, "unverified");
});

test("a decided claim stays away until a later report, and old decisions drop their report", () => {
  const c = claim([status]);
  assert.equal(undecided([c], { [c.key]: "2026-12-20" }, {}).length, 0);
  assert.equal(undecided([claim([status], [report("a.example"), report("b.example", "2026-12-25")])], { [c.key]: "2026-12-20" }, {}).length, 1);
  assert.equal(undecided([c], {}, { "a.example|x": "approved" })[0].reports.length, 1);
  assert.equal(undecided([c], {}, { "a.example|x": "approved", "b.example|x": "rejected" }).length, 0);
});

test("a row says what the record holds and what it would say", () => {
  const row = rowOf(claim(bought), () => ({ Owner: "[[Old Co]]" }));
  assert.deepEqual([row.name, row.old, row.next], ["Mine", "Old Co", "owned by New Co"]);
  assert.equal(rowOf(claim([bought[2]]), () => ({})).old, null);
});
