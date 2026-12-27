import assert from "node:assert/strict";
import test from "node:test";

import { checkAnswer, packOf } from "../src/ask";
import { isPassage, NewsItem, newPredictions, planFor, recentNews, withoutPassage } from "../src/newsCases";
import { Scenario, toMarkdown } from "../src/scenario";
import { noteText } from "../src/scenarioSpec";

const scenario: Scenario = {
  type: "supply", title: "Pit: supply stops", case: { kind: "outage", entities: ["Pit"] }, facts: [], consequences: [], unknowns: [], show: [], detours: [],
  expectations: [{ playbook: "Outage moves price", kind: "outage", fires: true, outcomes: [{ outcome: "price-moves", vault: "too few", ownDeals: null, research: [], within: 6 }] }],
};

test("each kind of event is worked out its own way", () => {
  const e = { kind: "event" as const, date: "2026-12-20", summary: "s" };
  assert.deepEqual(planFor({ ...e, event: "acquired", entities: ["a", "b"], acquirer: "b", target: "a" }), { run: "acquisition", acquirer: "b", target: "a" });
  assert.equal(planFor({ ...e, event: "acquired", entities: ["a"] }), null);
  assert.deepEqual(planFor({ ...e, event: "closed", entities: ["p"] }), { run: "closure", subject: "p" });
  assert.deepEqual(planFor({ ...e, event: "outage", entities: ["p"] }), { run: "supply", subject: "p" });
  assert.deepEqual(planFor({ ...e, event: "policy", entities: ["c"] }), { run: "patterns", kind: "policy" });
});

test("patterns about a closed passage are kept for passages only", () => {
  assert.ok(isPassage("Chokepoint"));
  assert.ok(!isPassage("Mine"));
  assert.equal(withoutPassage(scenario, ["Outage moves price"]).expectations.length, 0);
});

test("an event opens a call once, and no pattern means none", () => {
  const made = newPredictions(scenario, "2026-12-26", undefined, []);
  assert.deepEqual(made.map((p) => [p.made, p.due]), [["2026-12-26", "2027-06-26"]]);
  assert.equal(newPredictions(scenario, "2026-12-27", undefined, made).length, 0);
  assert.equal(newPredictions({ ...scenario, expectations: [] }, "2026-12-26", undefined, []).length, 0);
  const note = noteText(null, scenario, "2026-12-26", (p) => p, { fromEvent: "2026-12-20 Pit outage", predictions: made });
  assert.match(note, /from-event: "\[\[2026-12-20 Pit outage\]\]"/);
  assert.match(note, /predictions:/);
  assert.doesNotMatch(note, /```brewin-atlas/);
});

const item = (title: string, date: string, urls: string[] = [], publishers = ["a.example"]): NewsItem => ({ title, text: title, date, publishers, urls });
const chile = [{ path: "Chile.md", title: "Chile" }];

test("recent news names the subject, newest first, and says what is unconfirmed", () => {
  const got = recentNews(
    [item("Chile bans exports", "2026-12-20", ["u1"], ["a.example", "b.example"]), item("Chile may tax lithium", "2026-12-24"), item("Peru votes", "2026-12-25"), item("Chile long ago", "2026-10-01")],
    chile, "2026-12-26", new Set(["u1"])
  );
  assert.equal(got.length, 2);
  assert.match(got[0], /^Unconfirmed report, a\.example, 24 December 2026: Chile may/);
  assert.match(got[1], /^Reported by a\.example and b\.example, 20 December 2026/);
  assert.equal(recentNews(Array.from({ length: 9 }, () => item("Chile", "2026-12-20")), chile, "2026-12-26", new Set()).length, 5);
});

test("news reaches the saved answer and the model, and stating it as fact is flagged", () => {
  const withNews = { ...scenario, news: ["Unconfirmed report, a.example, 24 Dec 2026: Pit has closed"] };
  assert.match(toMarkdown(withNews), /## Recent news\n\n- Unconfirmed report/);
  const pack = packOf(withNews, []);
  const id = pack.find((e) => e.text.startsWith("Unconfirmed"))!.id;
  const flagged = (answer: string) => checkAnswer(answer, pack, "Pit?").some((c) => c.kind === "unconfirmed");
  assert.ok(flagged(`Pit has closed [${id}].`));
  assert.ok(!flagged(`An unconfirmed report says Pit has closed [${id}].`));
});
