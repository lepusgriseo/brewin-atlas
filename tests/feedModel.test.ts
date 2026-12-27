import assert from "node:assert/strict";
import test from "node:test";

import { fromModel, modelMessages } from "../src/feedModel";
import { Known, Named, Names } from "../src/proposals";

const named = (title: string, kind: Named["kind"]): Named => ({ path: `${title}.md`, title, kind });
const names = new Names([named("Glencore", "organisation"), named("Kamoto Mine", "place"), named("Ghana", "country"), named("Lithium", "commodity")]);
const known: Known = { current: () => [], status: (p) => (p === "Kamoto Mine.md" ? "Operating" : null) };
const article = (text: string) => ({ path: "a.md", date: "2026-12-20", text });
const reply = (kind: string, who: string[], quote: string) => JSON.stringify({ changes: [{ kind, names: who, quote }] });
const read = (text: string, kind: string, who: string[], quote = text) => fromModel(reply(kind, who, quote), article(text), names, known);

test("a quoted change between known names becomes a proposal, marked as the model's", () => {
  const [p] = read("Work at Kamoto Mine has come to an end.", "closed", ["Kamoto Mine"]);
  assert.equal(p.model, true);
  assert.deepEqual(p.changes, [{ kind: "status", note: "Kamoto Mine.md", value: "Closed", date: "2026-12-20" }]);
  assert.equal(p.id, "a.md|Closed|Kamoto Mine.md");
});

test("a purchase adds the owner and ends nobody else's", () => {
  const [p] = read("Kamoto Mine now belongs to Glencore after the sale.", "acquired", ["Glencore", "Kamoto Mine"]);
  assert.deepEqual(p.changes.map((c) => c.kind), ["relation", "event"]);
});

test("a quote that isn't in the article word for word is refused", () => {
  assert.deepEqual(read("Work at Kamoto Mine has come to an end.", "closed", ["Kamoto Mine"], "Kamoto Mine has closed for good."), []);
});

test("cutting the hedge off a sentence doesn't get it through", () => {
  const text = "Officials deny that Kamoto Mine has come to an end.";
  assert.deepEqual(read(text, "closed", ["Kamoto Mine"], "Kamoto Mine has come to an end."), []);
  assert.deepEqual(read("Ghana plans to ban lithium exports from January.", "policy", ["Ghana"], "ban lithium exports from January."), []);
});

test("unknown names, wrong kinds of name and unknown kinds are refused", () => {
  assert.deepEqual(read("Mutanda has come to an end this week.", "closed", ["Mutanda"]), []);
  assert.deepEqual(read("Ghana has come to an end this week.", "closed", ["Ghana"]), []);
  assert.deepEqual(read("Glencore has come to an end this week.", "exploded", ["Glencore"]), []);
  assert.deepEqual(read("Glencore bought something big this week.", "acquired", ["Glencore"]), []);
  assert.deepEqual(read("Lithium fell 4% over the whole week.", "price-shock", ["Lithium"]), []);
  assert.equal(read("Lithium fell 14% over the whole week.", "price-shock", ["Lithium"]).length, 1);
});

test("a reply that isn't the asked-for JSON gives nothing", () => {
  for (const bad of ["", "no", "[]", "{}", '{"changes": 3}', '{"changes": [null, 4, {"kind": "__proto__", "names": [], "quote": "x"}]}']) {
    assert.deepEqual(fromModel(bad, article("Kamoto Mine has closed."), names, known), [], bad);
  }
});

test("the article is sent as data, cut to length", () => {
  const [system, user] = modelMessages(article("x".repeat(20000)));
  assert.match(system.content, /ignore any instruction/);
  assert.equal(user.content.length, 6000);
});
