import { strict as assert } from "node:assert";
import { test } from "node:test";

import { addressProblem, checkAnswer, classify, Evidence, packOf, questionName, questionNote, readReply, SYSTEM_PROMPT, userPrompt } from "../src/ask";
import { Names } from "../src/proposals";
import type { Scenario } from "../src/scenario";

const names = new Names([
  { path: "Companies/Northwind.md", title: "Northwind", kind: "organisation" },
  { path: "Companies/Southgate Energy.md", title: "Southgate Energy", kind: "organisation" },
  { path: "Atlas/Chokepoint/Narrows Strait.md", title: "Narrows Strait", kind: "place" },
  { path: "Atlas/Coal Mine/Deep Mine.md", title: "Deep Mine", kind: "place" },
]);
const spec = (q: string) => classify(q, names.in(q));

test("a company buying another is an acquisition, whichever way round it is said", () => {
  const a = spec("What happens if Northwind buys Southgate Energy?");
  assert.ok(a && a.type === "acquisition");
  assert.equal((a as { acquirer: { label: string } }).acquirer.label, "Northwind");
  const p = spec("What if Northwind is bought by Southgate Energy?");
  assert.ok(p && p.type === "acquisition");
  assert.equal((p as { acquirer: { label: string } }).acquirer.label, "Southgate Energy");
  assert.equal((p as { target: { label: string } }).target.label, "Northwind");
});

test("a closed or stopped place is a closure or a supply question, anything else is left to the model", () => {
  assert.deepEqual(spec("How would ships get round it if Narrows Strait was closed?"), { type: "closure", subject: { link: "Atlas/Chokepoint/Narrows Strait", label: "Narrows Strait" } });
  assert.equal(spec("What if production at Deep Mine stops?")?.type, "supply");
  assert.equal(spec("Why is Northwind so large?"), null);
  assert.equal(spec("Who owns the most mines?"), null);
});

const scenario: Scenario = {
  type: "closure", title: "t", detours: [], show: [],
  facts: [{ text: "Narrows Strait is a chokepoint.", refs: ["Atlas/Chokepoint/Narrows Strait.md"] }],
  consequences: [{ text: "4 cables pass within 60 km.", refs: ["cables/A.md", "cables/B.md"] }],
  expectations: [
    { playbook: "Rerouting", fires: true, outcomes: [{ outcome: "reroutes", vault: "not recorded in the vault", ownDeals: null, research: ["from research: 60% (a study; a source)"] }] },
    { playbook: "Off", fires: false, outcomes: [{ outcome: "x", vault: "y", ownDeals: null, research: [] }] },
  ],
  unknowns: ["No other route is recorded."],
};

test("the pack numbers its evidence, keeps the note each rests on, and drops patterns that don't apply", () => {
  const pack = packOf(scenario, [{ text: "Extra fact.", path: "x/Y.md" }]);
  assert.deepEqual(pack.map((e) => e.id), ["E1", "E2", "E3", "E4", "E5"]);
  assert.equal(pack[1].path, "cables/A.md");
  assert.ok(pack[2].text.includes('Pattern "Rerouting" applies') && pack[2].text.includes("from research: 60%"));
  assert.ok(!pack.some((e) => e.text.includes('"Off"')));
  assert.equal(pack[3].text, "Not known: No other route is recorded.");
});

test("the pack stops at its limit rather than cutting a line", () => {
  const long = Array.from({ length: 50 }, (_, i) => ({ text: `Line number ${i} ${"x".repeat(100)}` }));
  const pack = packOf(null, long, 1000);
  assert.ok(pack.length > 0 && pack.length < 10);
  assert.ok(pack.every((e) => e.text.endsWith("x")));
  assert.match(userPrompt("Why?", []), /no evidence was found/);
  assert.match(userPrompt("Why?", pack0, "Suez Canal is closed"), /^Scenario worked out: Suez Canal is closed\n\nEvidence:\nE1: a/);
});

test("only a model on this computer is spoken to", () => {
  assert.equal(addressProblem("http://localhost:11434"), null);
  assert.equal(addressProblem("http://127.0.0.1:11434"), null);
  assert.match(addressProblem("http://example.com:11434")!, /only talks to Ollama on this computer/);
  assert.match(addressProblem("localhost")!, /not a web address/);
  assert.match(addressProblem("ftp://localhost")!, /http/);
});

test("a reply is read without its thinking, and an error is passed on", () => {
  assert.deepEqual(readReply({ message: { content: "<think>hmm</think>The answer [E1]." }, eval_count: 7, total_duration: 2_500_000_000 }), { text: "The answer [E1].", tokens: 7, ms: 2500 });
  assert.equal(readReply({ error: "model not found" }), "Ollama said: model not found");
  assert.equal(readReply({ message: { content: "  " } }), "Ollama sent an empty answer.");
  assert.equal(readReply(null), "Ollama sent no answer.");
});

const pack0: Evidence[] = [{ id: "E1", text: "a" }];
const pack: Evidence[] = [
  { id: "E1", text: "Narrows Strait carried 60,580 ships a year." },
  { id: "E2", text: "4 cables pass within 60 km of it. Not known: no other route." },
];

test("an answer that sticks to the evidence is not flagged", () => {
  const ok = "About 60,580 ships a year pass Narrows Strait [E1]. Four of the 4 cables run close [E2]. The evidence does not say what could replace it.";
  assert.deepEqual(checkAnswer(ok, pack, "What if Narrows Strait closed?"), []);
});

test("a citation, a figure, a name and a claim the evidence lacks are each flagged", () => {
  const bad = "Around 90,000 ships use Narrows Strait [E1] and Egypt would lose income [E7]. Tankers always reroute round it every time.";
  const kinds = checkAnswer(bad, pack, "What if Narrows Strait closed?").map((c) => `${c.kind}:${c.text}`);
  assert.ok(kinds.some((k) => k.startsWith("unknown-citation:") && k.includes("E7")));
  assert.ok(kinds.some((k) => k.startsWith("unlisted-figure:") && k.includes("90000")));
  assert.ok(kinds.some((k) => k.startsWith("unlisted-name:") && k.includes("Egypt")));
  assert.ok(kinds.some((k) => k.startsWith("uncited:") && k.includes("Tankers always reroute round")));
});

test("a plural or a possessive of a listed word is not a new name", () => {
  const p: Evidence[] = [{ id: "E1", text: "Both hold Wind Farm sites in United Kingdom." }];
  assert.deepEqual(checkAnswer("Both hold Wind Farms in United Kingdom [E1].", p, "q"), []);
});

test("a list's own numbers are not figures", () => {
  assert.deepEqual(checkAnswer("1. Ships pass [E1].\n2. Cables pass [E2].", pack, "q"), []);
});

test("a saved question has no colon in its name, says it is unverified, and links its evidence", () => {
  assert.equal(questionName("What if: the Narrows/Strait closed?"), "What if the Narrows Strait closed");
  const md = questionNote({ question: "What if it closed?", answer: "It is long [E1].", model: "m:1", date: "2026-12-20", pack, checks: [{ kind: "uncited", text: "No citation: x" }], scenario: "closure" }, (p) => `[[${p}]]`);
  assert.match(md, /^---\ntags:\n  - Question\ntype: question\ntrust: unverified\nmodel: m:1\nasked: 2026-12-20\nscenario: closure\nflags: 1/);
  assert.ok(md.includes("## Answer") && md.includes("## Checks") && md.includes("- No citation: x") && md.includes("- E1: Narrows Strait carried"));
  assert.equal((md.match(/^# /gm) ?? []).length, 1);
});

test("the pack leads with how old the evidence is, and each line keeps its own age", () => {
  const pack = packOf(null, [{ text: "Hunterston is a terminal.", path: "a.md", age: "(as of Dec 2024)" }, { text: "Other." }], 6000, "Rests on data as of Dec 2024.");
  assert.equal(pack[0].text, "How old the evidence is: Rests on data as of Dec 2024.");
  assert.equal(pack[1].text, "Hunterston is a terminal. (as of Dec 2024)");
  assert.equal(pack[2].text, "Other.");
  assert.doesNotMatch(packOf(null, [{ text: "x" }])[0].text, /How old/);
});

test("the prompt asks for ages, and the checks flag an answer that ignores or overstates them", () => {
  assert.match(SYSTEM_PROMPT, /how old the evidence is/);
  const p: Evidence[] = [{ id: "E1", text: "How old the evidence is: data as of Dec 2024." }, { id: "E2", text: "Hunterston handles coal. (as of Dec 2024)" }];
  const age = { oldest: "2024-12-01", oldestMonths: 24, stale: 3 };
  const kinds = (a: string): string[] => checkAnswer(a, p, "q", age).map((c) => c.kind);
  assert.deepEqual(kinds("Hunterston handles coal [E2]. The data is as of Dec 2024 [E1]."), []);
  assert.deepEqual(kinds("Hunterston handles coal [E2]."), ["no-age"]);
  assert.deepEqual(kinds("Hunterston currently handles coal [E2], as of Dec 2024 [E1]."), ["age-claim"]);
  assert.deepEqual(checkAnswer("Hunterston currently handles coal [E2].", p, "q"), []);
  assert.deepEqual(checkAnswer("Hunterston currently handles coal [E2], as of 2023 [E1].", p, "q", { oldest: "2026-12-01", oldestMonths: 0, stale: 0 }).map((c) => c.kind), ["unlisted-figure"]);
});

test("a saved question records how old its evidence was", () => {
  const a = { question: "q", answer: "a", model: "m", date: "2026-12-20", pack: [], checks: [], evidence: { oldest: "2026-06", undated: 2, stale: 5 } };
  const text = questionNote(a as never, (p) => p);
  assert.match(text, /\nevidence-as-of: "2026-06"\nevidence-undated: 2\nevidence-stale: 5\n/);
  assert.doesNotMatch(questionNote({ ...a, evidence: undefined } as never, (p) => p), /evidence-/);
});

test("a typed question finds names without capitals, and short ones that are marked", () => {
  const typed = new Names([
    { path: "Chile.md", title: "Chile", kind: "country", short: true },
    { path: "Copper.md", title: "Copper", kind: "other", short: true },
    { path: "Glencore.md", title: "Glencore", kind: "organisation" },
    { path: "WHO.md", title: "WHO", kind: "organisation" },
    { path: "US.md", title: "US", kind: "country", short: true },
    { path: "Leith.md", title: "Leith", kind: "place" },
  ]);
  const found = (q: string, loose = true) => typed.in(q, loose).map((m) => m.named.title);
  assert.deepEqual(found("how many copper mines in chile?"), ["Copper", "Chile"]);
  assert.deepEqual(found("who told us about glencore"), ["Glencore"], "asking words are not names");
  assert.deepEqual(found("the WHO and the US"), ["WHO", "US"]);
  assert.deepEqual(found("near Leith"), [], "a short place not marked is still left out");
  assert.deepEqual(found("glencore in chile", false), [], "a headline still needs capitals");
});
