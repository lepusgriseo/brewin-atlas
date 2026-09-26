import assert from "node:assert/strict";
import test from "node:test";

import { danglingId, focusCandidates, reachable } from "../src/graph";
import { buildGraph } from "./fixtures/atlasGraph";
import { AtlasInput, LinkValue, NoteInput } from "../src/types";

const OPTS = { hierarchyField: "up", linkFields: ["Country", "Operators", "Partners"], useTagEdges: true };

function note(title: string, tags: string[], fields: Record<string, LinkValue[]>): NoteInput {
  return {
    path: `51_Atlas/${title}.md`,
    title,
    folder: "",
    rawLocation: "0,0",
    tags,
    rawTags: tags,
    fields: new Map(Object.entries(fields)),
    links: [],
    danglingLinks: [],
  };
}

/** A link to a note that does not exist — the normal case in this folder. */
const missing = (label: string): LinkValue => ({ key: label.toLowerCase(), label, path: null });
/** A link to a note that does exist, outside the atlas. */
const external = (label: string, path: string): LinkValue => ({
  key: label.toLowerCase(),
  label,
  path,
});

const P = (t: string) => `51_Atlas/${t}.md`;

const INPUT: AtlasInput = {
  notes: [
    note("Tengiz Field", ["OilField"], {
      Operators: [missing("Tengizchevroil")],
      Partners: [missing("Chevron Corporation"), missing("ExxonMobil")],
    }),
    note("Agbami Field", ["OilField"], { Operators: [missing("Chevron Corporation")] }),
    note("Prudhoe Bay", ["OilField"], { Partners: [missing("ExxonMobil")] }),
    // The one country in this vault that really has a note behind it.
    note("ADELAIDE", ["Port"], {
      Country: [external("Australia", "05_Resources/Geography/Countries/Oceania/Australia.md")],
    }),
    note("MELBOURNE", ["Port"], {
      Country: [external("Australia", "05_Resources/Geography/Countries/Oceania/Australia.md")],
    }),
    note("LA PLATA", ["Port"], { Country: [missing("Argentina")] }),
    note("ROSARIO", ["Port"], { Country: [missing("Argentina")] }),
  ],
};

test("notes citing the same missing target are two hops apart", () => {
  const g = buildGraph(INPUT, OPTS);
  const out = reachable(g, P("Tengiz Field"), 2, { hubCutoff: 15 });
  assert.ok(out.has(P("Agbami Field")), "shares Chevron");
  assert.ok(out.has(P("Prudhoe Bay")), "shares ExxonMobil");
});

test("one hop reaches no other place — which is why the default is two", () => {
  const g = buildGraph(INPUT, OPTS);
  const out = reachable(g, P("Tengiz Field"), 1, { hubCutoff: 15 });
  assert.deepEqual([...out], [P("Tengiz Field")]);
});

test("a country that DOES have a note bridges exactly like one that does not", () => {
  // The whole reason external targets are treated as bridges: otherwise Australia, alone among
  // the 149 country links, would fail to connect its ports.
  const g = buildGraph(INPUT, OPTS);
  const aus = reachable(g, P("ADELAIDE"), 2, { hubCutoff: 15 });
  const arg = reachable(g, P("LA PLATA"), 2, { hubCutoff: 15 });
  assert.ok(aus.has(P("MELBOURNE")));
  assert.ok(arg.has(P("ROSARIO")));
});

test("a bridging note outside the atlas is not itself a result", () => {
  const g = buildGraph(INPUT, OPTS);
  const out = reachable(g, P("ADELAIDE"), 2, { hubCutoff: 15 });
  assert.ok(!out.has("05_Resources/Geography/Countries/Oceania/Australia.md"));
});

test("the cutoff blocks the broad bridge while leaving the meaningful one", () => {
  // Degrees in this fixture: #Port joins 4 notes, the Australia note joins 2. A cutoff of 3
  // should stop the tag — which says only "these are both ports" — without stopping the
  // country, which is the connection the user actually asked about.
  const g = buildGraph(INPUT, OPTS);
  const tight = reachable(g, P("ADELAIDE"), 2, { hubCutoff: 3 });
  assert.ok(tight.has(P("MELBOURNE")), "same country, still connected");
  assert.ok(!tight.has(P("LA PLATA")), "merely also a port — should not be connected");
});

test("without the cutoff the filter degenerates to 'every port'", () => {
  // The check that the setting does real work rather than being decoration. The oil fields stay
  // out of reach either way: they share no bridge with the ports at all, which is the graph
  // being honest rather than the cutoff being clever.
  const g = buildGraph(INPUT, OPTS);
  const loose = reachable(g, P("ADELAIDE"), 4, { hubCutoff: 9999 });
  assert.equal(loose.size, 4, "all four ports — connected only by being ports");

  const tight = reachable(g, P("ADELAIDE"), 4, { hubCutoff: 3 });
  assert.equal(tight.size, 2, "just the two Australian ones");
});

test("the missing-note bridge is keyed by identity, not spelling", () => {
  const g = buildGraph(INPUT, OPTS);
  assert.ok(g.nodes.has(danglingId("Chevron Corporation")));
  assert.ok(g.nodes.has(danglingId("chevron corporation")));
  assert.equal(danglingId("Chevron Corporation"), danglingId("[[chevron corporation|Chevron]]".replace(/\[\[|\]\]/g, "")));
});

test("focus candidates offer the hubs, labelled as having no note", () => {
  const g = buildGraph(INPUT, OPTS);
  const candidates = focusCandidates(g, { hubCutoff: 15 });
  const chevron = candidates.find((c) => c.title === "Chevron Corporation");
  assert.ok(chevron, "Chevron is cited twice and should be offerable");
  assert.equal(chevron.real, false);
  assert.equal(chevron.cited, 2);
});

test("a target cited only once is not offered as a focus", () => {
  // Tengizchevroil operates one field; focusing on it would show that one field and nothing else.
  const g = buildGraph(INPUT, OPTS);
  const candidates = focusCandidates(g, { hubCutoff: 15 });
  assert.ok(!candidates.some((c) => c.title === "Tengizchevroil"));
});

test("the hierarchy field is ignored even if it is listed", () => {
  // Every note in the atlas has up: [[05_Resources]]; treating it as a link would join all 205.
  const withUp: AtlasInput = {
    notes: INPUT.notes.map((n) => ({
      ...n,
      fields: new Map([...n.fields, ["up", [missing("05_Resources")]]]),
    })),
  };
  const g = buildGraph(withUp, { ...OPTS, linkFields: [...OPTS.linkFields, "up"] });
  assert.ok(!g.nodes.has(danglingId("05_Resources")));
});

// ── Tags are not connections ──────────────────────────────────────────────────

test("with tag edges off, two ports in different countries are not connected", () => {
  // The default. Measured against the real folder: with tags on, `#Port` joined all 84 ports and
  // `#OilField` all 56 oil fields, so "connected to Tengiz Field" answered with every oil field
  // in the vault. Being the same kind of thing is what the tag facet is for.
  const g = buildGraph(INPUT, { ...OPTS, useTagEdges: false });
  const out = reachable(g, P("ADELAIDE"), 4, { hubCutoff: 9999 });
  assert.ok(out.has(P("MELBOURNE")), "same country — still connected");
  assert.ok(!out.has(P("LA PLATA")), "merely also a port — must not be connected");
});

test("with tag edges off, a big country still connects its places", () => {
  // The bug this replaced: to stop `#Port` bridging, the cutoff had to be low enough that it
  // also blocked Australia's 25 places, which then connected to nothing at all.
  const g = buildGraph(INPUT, { ...OPTS, useTagEdges: false });
  const out = reachable(g, P("ADELAIDE"), 2, { hubCutoff: 30 });
  assert.ok(out.has(P("MELBOURNE")));
});

test("oil fields still find each other through their operators", () => {
  const g = buildGraph(INPUT, { ...OPTS, useTagEdges: false });
  const out = reachable(g, P("Tengiz Field"), 2, { hubCutoff: 30 });
  assert.ok(out.has(P("Agbami Field")), "shared Chevron");
  assert.ok(out.has(P("Prudhoe Bay")), "shared ExxonMobil");
});
