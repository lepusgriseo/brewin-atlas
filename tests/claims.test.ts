import assert from "node:assert/strict";
import test from "node:test";

import { alsoReported, claimKey, gather, judge, officialBy, publisherOf, recordDate, Story, storyText } from "../src/claims";
import { Known, Named, Names } from "../src/proposals";

const named: Named[] = [
  { path: "Cobre Panama Mine.md", title: "Cobre Panama Mine", kind: "place" },
  { path: "Glencore.md", title: "Glencore", kind: "organisation" },
  { path: "Mount Isa Mine.md", title: "Mount Isa Mine", kind: "place" },
];
const names = new Names(named);
const known: Known = { current: () => [], status: () => "Operating" };

const story = (path: string, date: string, title: string, more: Partial<Story> = {}): Story => ({
  path,
  title,
  body: "",
  date,
  url: `https://www.${path}.example/x`,
  publisher: "",
  source: path,
  also: [],
  ...more,
});

const official = officialBy(["gov.uk"], (note) => (note === "Glencore.md" ? "https://www.glencore.com/en" : null));
const run = (stories: Story[]) => gather(stories, names, known, official);
const judged = (stories: Story[], held: string | null = "2026-01-01") => judge(run(stories), () => held);
const closed = "Cobre Panama Mine closed";

test("two articles telling the same closure are one claim with two reports", () => {
  const [claim, ...rest] = run([
    story("b", "2026-12-21", "Cobre Panama Mine closed after ruling"),
    story("a", "2026-12-20", "Cobre Panama Mine shut down"),
  ]);
  assert.equal(rest.length, 0);
  assert.equal(claim.key, "status|Cobre Panama Mine.md|closed");
  assert.deepEqual(claim.reports.map((r) => [r.article, r.publisher]), [["a", "a.example"], ["b", "b.example"]]);
});

test("a further publisher noted on an article is a report of its own, read from its headline", () => {
  const also = alsoReported([{ publisher: "gov.uk", title: "Cobre Panama Mine closed", url: "https://gov.uk/n", published: "2026-12-22" }]);
  const [claim] = run([story("a", "2026-12-20", "Cobre Panama Mine closed", { also })]);
  assert.deepEqual(claim.reports.map((r) => [r.publisher, r.date, r.official]), [["a.example", "2026-12-20", false], ["gov.uk", "2026-12-22", true]]);
});

test("reports more than 30 days after the first are a new claim, however they trickle in", () => {
  const claims = run(["2026-10-01", "2026-10-31", "2026-11-20"].map((d, i) => story(`s${i}`, d, "Cobre Panama Mine closed")));
  assert.deepEqual(claims.map((c) => c.reports.length), [2, 1]);
});

test("different changes stay apart, and hedged ones make none", () => {
  const claims = run([
    story("a", "2026-12-20", "Glencore acquires Mount Isa Mine"),
    story("b", "2026-12-20", "Cobre Panama Mine closed"),
    story("c", "2026-12-20", "Cobre Panama Mine may be closed"),
  ]);
  assert.deepEqual(claims.map((c) => c.key).sort(), ["owned-by|Mount Isa Mine.md|Glencore.md", "status|Cobre Panama Mine.md|closed"]);
});

test("the key of an event names what happened and who to, in any order", () => {
  const event = (entities: string[]) => claimKey([{ kind: "event", event: "outage", entities, date: "2026-01-01", summary: "" }]);
  assert.equal(event(["b.md", "a.md"]), event(["a.md", "b.md"]));
  assert.equal(event(["a.md"]), "outage|a.md");
});

test("the script's furniture is not part of the story", () => {
  const body = [
    "# Headline", "> Source: [x](https://x.example)", "## Summary", "_The source feed provided no description._",
    "> [!info] Only a headline.", "Output fell.", "## Key points", "- _Too short._", "- A real point.", "## Topics", "- [[Mining]]",
    "## Related entities", "- [[China]]", "## Source", "[Read](https://x.example)", "---", "*Generated.*",
  ].join("\n");
  assert.equal(storyText(body), "Output fell.\n- A real point.");
});

test("odd further reports are left out, and a missing publisher comes from the address", () => {
  assert.deepEqual(alsoReported("nonsense"), []);
  const [only, ...rest] = alsoReported([null, 3, { title: "No address" }, { url: "https://www.a.example/1", title: "T", published: "soon" }]);
  assert.equal(rest.length, 0);
  assert.deepEqual([only.publisher, only.source, only.published], ["a.example", "a.example", ""]);
  assert.equal(publisherOf("not a url"), "");
});

const states = (claims: { state: string }[]) => claims.map((c) => c.state);
const two = (a: Partial<Story>, b: Partial<Story>, titles = [closed, "Cobre Panama Mine shut down"]) =>
  judged([story("a", "2026-12-20", titles[0], a), story("b", "2026-12-20", titles[1], b)])[0];

test("two independent publishers confirm, one does not", () => {
  const both = two({}, {});
  assert.deepEqual([both.state, both.why], ["confirmed", "Two independent publishers: a.example and b.example."]);
  const [one] = judged([story("a", "2026-12-20", closed)]);
  assert.deepEqual([one.state, one.why], ["waiting", "One report so far, from a.example."]);
});

test("one official site is enough, and a look-alike is not official", () => {
  const from = (url: string) => judged([story("a", "2026-12-20", closed, { url })])[0].state;
  assert.equal(from("https://www.gov.uk/n"), "confirmed");
  assert.equal(from("https://press.gov.uk/n"), "confirmed");
  assert.equal(from("https://gov.uk.example.com/n"), "waiting");
});

test("a company is official about itself only", () => {
  const url = "https://media.glencore.com/n";
  assert.equal(judged([story("a", "2026-12-20", "Glencore acquires Mount Isa Mine", { url })])[0].state, "confirmed");
  assert.equal(judged([story("a", "2026-12-20", closed, { url })])[0].state, "waiting");
});

test("reports that are one voice count as one", () => {
  const same = (a: Partial<Story>, b: Partial<Story>, because: string, titles?: string[]) => {
    const claim = two(a, b, titles);
    assert.equal(claim.state, "waiting", because);
    assert.ok(claim.why.includes(because), claim.why);
  };
  same({ publisher: "p.example" }, { publisher: "p.example" }, "one publisher");
  same({ url: null }, {}, "not named");
  same({}, {}, "the same headline", [closed, "Cobre Panama Mine CLOSED!"]);
  const wording = "The mine was shut after the court ruled its contract unlawful last month.";
  same({ body: wording }, { body: `Officials said little. ${wording}` }, "much the same wording");
  same({ body: "Source: Reuters" }, { body: "(Reuters) Work has stopped." }, "both from Reuters");
  same({ body: "The Associated Press reported it." }, { url: "https://apnews.com/x" }, "both from AP");
});

test("a note written by a model confirms nothing and disputes nothing", () => {
  const model = { source: "model-generated 2026-08-08", url: "https://gov.uk/n" };
  assert.equal(judged([story("a", "2026-12-20", closed, model)])[0].state, "waiting");
  assert.equal(two(model, {}).state, "waiting");
  const claims = judged([story("a", "2026-12-20", closed, model), story("b", "2026-12-20", "Cobre Panama Mine cancelled")]);
  assert.deepEqual(claims.map((c) => [c.key.split("|")[2], c.why.startsWith("Another report")]), [["closed", true], ["cancelled", false]]);
});

test("a claim no newer than the record is older, and a record without a date says so", () => {
  const stories = [story("a", "2026-12-20", closed)];
  assert.equal(judged(stories, "2026-12-20")[0].state, "older");
  assert.equal(judged(stories, "2026-12-19")[0].state, "waiting");
  assert.match(judged(stories, null)[0].why, /no date to compare/);
  assert.equal(recordDate({ asOf: "2026-09", checked: "2026-11-02" }), "2026-11-02");
  assert.equal(recordDate({ asOf: null, checked: null }), null);
});

test("another value for the same property at about the same time is a conflict", () => {
  const stories = (later: string) => [story("a", "2026-12-01", closed), story("b", later, "Cobre Panama Mine cancelled")];
  assert.deepEqual(states(judged(stories("2026-12-20"))), ["conflict", "conflict"]);
  assert.deepEqual(states(judged(stories("2027-02-20"))), ["waiting", "waiting"]);
});

test("part-owners who fit within the whole do not conflict", () => {
  const more: Named = { path: "Vale.md", title: "Vale", kind: "organisation" };
  const owners = (a: string, b: string) =>
    states(judge(gather([story("a", "2026-12-20", `Glencore acquires ${a}Mount Isa Mine`), story("b", "2026-12-20", `Vale acquires ${b}Mount Isa Mine`)], new Names([...named, more]), known, official), () => null));
  assert.deepEqual(owners("a 40% stake in ", "a 60% stake in "), ["waiting", "waiting"]);
  assert.deepEqual(owners("a 60% stake in ", "a 60% stake in "), ["conflict", "conflict"]);
  assert.deepEqual(owners("", "a 10% stake in "), ["conflict", "conflict"]);
});

test("what the model reads joins the claim the rules make, and is labelled where it is alone", () => {
  const change = { kind: "status" as const, note: "Cobre Panama Mine.md", value: "Closed", date: "2026-12-20" };
  const model = [{ id: "m", article: "a", evidence: "Work has ended.", changes: [change], model: true }];
  const [alone] = judged([story("a", "2026-12-20", "Work has ended there", { model })]);
  assert.match(alone.why, /Read by the local model/);
  const [both] = judged([story("a", "2026-12-20", "Work has ended there", { model }), story("b", "2026-12-20", closed)]);
  assert.deepEqual([both.state, both.reports.length], ["confirmed", 2]);
  assert.doesNotMatch(both.why, /local model/);
  const [twice] = judged([story("a", "2026-12-20", closed, { model })]);
  assert.equal(twice.reports.length, 1);
});
