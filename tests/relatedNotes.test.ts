import assert from "node:assert/strict";
import test from "node:test";

import { danglingId } from "../src/graph";
import { buildGraph } from "./fixtures/atlasGraph";
import { directRelations } from "../src/relatedNotes";
import { AtlasInput, LinkValue, NoteInput } from "../src/types";

const OPTS = { hierarchyField: "up", linkFields: ["Country", "Operators", "Partners"], useTagEdges: false };

function note(title: string, fields: Record<string, LinkValue[]>): NoteInput {
  return {
    path: `51_Atlas/${title}.md`,
    title,
    folder: "",
    rawLocation: "0,0",
    tags: [],
    rawTags: [],
    fields: new Map(Object.entries(fields)),
    links: [],
    danglingLinks: [],
  };
}

const missing = (label: string): LinkValue => ({ key: label.toLowerCase(), label, path: null });
const external = (label: string, path: string): LinkValue => ({ key: label.toLowerCase(), label, path });
const P = (t: string) => `51_Atlas/${t}.md`;

const INPUT: AtlasInput = {
  notes: [
    note("Tengiz Field", { Operators: [missing("Tengizchevroil")], Partners: [missing("Chevron Corporation")] }),
    note("Agbami Field", { Operators: [missing("Chevron Corporation")] }),
    note("Prudhoe Bay", { Partners: [missing("ExxonMobil")] }),
    note("ADELAIDE", { Country: [external("Australia", "05_Resources/Geography/Countries/Oceania/Australia.md")] }),
    note("MELBOURNE", { Country: [external("Australia", "05_Resources/Geography/Countries/Oceania/Australia.md")] }),
  ],
};

test("a real note's related notes are grouped under the bridge that joins them", () => {
  const g = buildGraph(INPUT, OPTS);
  const groups = directRelations(g, P("Tengiz Field"), { hubCutoff: 15 });
  const chevron = groups.find((gr) => gr.via === "Chevron Corporation");
  assert.ok(chevron, "should have a group for Chevron Corporation");
  assert.deepEqual(
    chevron!.notes.map((n) => n.title),
    ["Agbami Field"]
  );
});

test("a bridge cited only once produces no group — nothing to relate it to", () => {
  const g = buildGraph(INPUT, OPTS);
  const groups = directRelations(g, P("Tengiz Field"), { hubCutoff: 15 });
  assert.ok(!groups.some((gr) => gr.via === "Tengizchevroil"), "Tengizchevroil joins nothing else");
});

test("right-clicking the bridge itself lists its members directly, no extra hop needed", () => {
  const g = buildGraph(INPUT, OPTS);
  const groups = directRelations(g, danglingId("Chevron Corporation"), { hubCutoff: 15 });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].via, null, "a virtual node's own neighbours are already real notes");
  assert.deepEqual(
    groups[0].notes.map((n) => n.title),
    ["Agbami Field", "Tengiz Field"]
  );
});

test("a country that has a real note behind it groups exactly like a dangling one", () => {
  const g = buildGraph(INPUT, OPTS);
  const groups = directRelations(g, "05_Resources/Geography/Countries/Oceania/Australia.md", { hubCutoff: 15 });
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].notes.map((n) => n.title),
    ["ADELAIDE", "MELBOURNE"]
  );
});

test("the hub cutoff drops a bridge from the menu the same way it drops it from the map filter", () => {
  const g = buildGraph(INPUT, OPTS);
  const tight = directRelations(g, P("Tengiz Field"), { hubCutoff: 1 });
  assert.ok(!tight.some((gr) => gr.via === "Chevron Corporation"), "degree 2 exceeds a cutoff of 1");
});

test("direct links, when they exist, sort ahead of every bridge group", () => {
  // Same fixture, but Tengiz now also links straight to Agbami with no bridge in between.
  const direct: AtlasInput = {
    notes: INPUT.notes.map((n) =>
      n.title === "Tengiz Field" ? { ...n, fields: new Map([...n.fields, ["Partners", [external("Agbami Field", P("Agbami Field"))]]]) } : n
    ),
  };
  const g = buildGraph(direct, OPTS);
  const groups = directRelations(g, P("Tengiz Field"), { hubCutoff: 15 });
  assert.equal(groups[0].via, null);
  assert.deepEqual(
    groups[0].notes.map((n) => n.title),
    ["Agbami Field"]
  );
});

test("a note with nothing shared returns no groups", () => {
  const g = buildGraph(INPUT, OPTS);
  const groups = directRelations(g, P("Prudhoe Bay"), { hubCutoff: 15 });
  assert.deepEqual(groups, []);
});
