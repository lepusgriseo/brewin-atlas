import { strict as assert } from "node:assert";
import { test } from "node:test";

import { AtlasEvent, describeCount, parseEvent, parsePlaybook, Playbook, span, tally } from "../src/playbooks";

const bought = (id: string, date: string, acquirer: string, target: string, seller?: string): AtlasEvent =>
  parseEvent(id, { kind: "acquired", date, acquirer: `[[${acquirer}]]`, target, ...(seller ? { seller } : {}), Entities: [] })!;

const book = (extra: Record<string, unknown> = {}): Playbook =>
  parsePlaybook("p", { when: { kind: "acquired", if: [] }, expect: [{ id: "sells", kind: "divested", by: "acquirer", of: "target", within: 24 }], ...extra }) as Playbook;

const options = { today: "2026-12-16", holds: () => null };

test("a sale by the buyer inside the window follows, with or without a recorded buyer", () => {
  const events = [
    bought("a", "2010-01-01", "A", "X"),
    bought("b", "2011-06-01", "B", "X", "A"),
    bought("c", "2010-01-01", "A", "Y"),
    parseEvent("d", { kind: "divested", date: "2015", seller: "A", target: "Y" })!,
  ];
  const [t] = tally(book(), events, options);
  // b is a case too (B bought X); only a was followed: Y was sold after the window.
  assert.deepEqual([t.all.followed, t.all.cases], [1, 3]);
});

test("a running window is left out, and a kind never recorded is not counted as zero", () => {
  const [open] = tally(book(), [bought("a", "2026-01", "A", "X"), bought("b", "2009", "B", "Z", "C")], options);
  assert.equal(open.open, 1);
  const closes = parsePlaybook("q", { when: { kind: "acquired" }, expect: [{ id: "shut", kind: "closed", of: "target", within: 12 }] }) as Playbook;
  const [t] = tally(closes, [bought("a", "2010", "A", "X")], options);
  assert.equal(t.recordable, false);
  assert.equal(describeCount(t.all, t.recordable), "not recorded in the vault");
});

test("a condition the vault can't judge sets the case aside; acquirer-is is exact", () => {
  const events = [bought("a", "2010", "A", "X"), bought("b", "2011", "B", "Z", "A")];
  const [unsure] = tally(book({ when: { kind: "acquired", if: ["overlap"] } }), events, options);
  assert.deepEqual([unsure.unknown, unsure.all.cases], [2, 0]);
  const [only] = tally(book({ when: { kind: "acquired", if: [{ "acquirer-is": ["A"] }] } }), events, { ...options, actor: "A" });
  assert.deepEqual([only.all.cases, only.own?.cases, only.all.followed], [1, 1, 0]);
});

test("dates of any precision, and playbooks that say nothing are refused", () => {
  assert.deepEqual(span("2024-02"), ["2024-02-01", "2024-02-29"]);
  assert.equal(typeof parsePlaybook("p", { when: { kind: "closed", if: ["weather"] }, expect: [] }), "string");
  assert.equal(typeof parsePlaybook("p", { when: { kind: "closed" }, expect: [{ id: "x", kind: "rerouted", within: 1 }] }), "string");
  assert.equal(describeCount({ followed: 2, cases: 4 }, true), "too few cases (4)");
});
