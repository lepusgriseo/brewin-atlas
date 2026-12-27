import { strict as assert } from "node:assert";
import { test } from "node:test";

import { eventNote, Named, Names, propose } from "../src/proposals";
import { organisationNames } from "../src/relations/extract";

const named = (title: string, kind: Named["kind"]): Named => ({ path: `${title}.md`, title, kind });
const names = new Names([named("Glencore", "organisation"), named("Kamoto Mine", "place")]);
const title = (p: string) => p.replace(/\.md$/, "");
const link = (p: string) => `[[${title(p)}]]`;

test("an approved purchase names who bought what, in the year's folder", () => {
  const [p] = propose({ path: "a.md", date: "2026-11-12", text: "Glencore acquires a 40% stake in Kamoto Mine." }, names, { current: () => [], status: () => null });
  const event = p.changes.find((c) => c.kind === "event");
  assert.ok(event?.kind === "event");
  const note = eventNote(event, { source: "https://example.org/a", trust: "sourced" }, link, title);
  assert.equal(note.year, "2026");
  assert.equal(note.name, "2026-11-12 Kamoto Mine acquired");
  for (const line of ['acquirer: "[[Glencore]]"', 'target: "[[Kamoto Mine]]"', "stake: 0.4", "kind: acquired", "tags: [Event]"]) assert.ok(note.text.includes(line), line);
});

test("a title wins over an alias, and an alias two claim counts for neither", () => {
  const got = organisationNames([
    { path: "o/Ørsted.md", name: "Ørsted", aliases: ["Orsted (formerly Dong Energy)", "Shared"] },
    { path: "o/RWE.md", name: "RWE", aliases: ["Shared", "ørsted"] },
  ]);
  assert.equal(got.get("orsted (formerly dong energy)"), "o/Ørsted.md");
  assert.equal(got.get("ørsted"), "o/Ørsted.md");
  assert.equal(got.has("shared"), false);
});
