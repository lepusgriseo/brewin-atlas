import { test } from "node:test";
import assert from "node:assert/strict";

import { betweenness, betweennessIsEstimated, communities, components, cutPoints, degreeRanking, formatShare, routeShare, suggestedLinks } from "../src/analytics";
import { FrontmatterLinkInput, NoteInput } from "../src/connections/types";
import { buildWorldGraph } from "../src/worldGraph";

const P = (title: string) => `05_Resources/${title}.md`;

function note(
  title: string,
  extra: { up?: string; links?: string[]; dangling?: string[]; folder?: string } = {}
): NoteInput {
  const fm: FrontmatterLinkInput[] = extra.up ? [{ key: "up", target: P(extra.up), raw: extra.up }] : [];
  return {
    path: extra.folder ? `05_Resources/${extra.folder}/${title}.md` : P(title),
    title,
    aliases: [],
    tags: [],
    frontmatterLinks: fm,
    links: (extra.links ?? []).map(P),
    danglingLinks: extra.dangling ?? [],
  };
}

const world = (notes: NoteInput[]) =>
  buildWorldGraph({ notes }, { folders: ["05_Resources"], hierarchyField: "up", danglingHubThreshold: 60 });

/** A path of three notes: Fascism — Italy — Rome. */
const CHAIN = world([
  note("Fascism", { links: ["Italy"] }),
  note("Italy", { links: ["Rome"] }),
  note("Rome"),
]);

test("degree: the most-connected notes come first, bridges left out", () => {
  const g = world([
    note("Italy", { links: ["Rome", "Fascism"], dangling: ["Mussolini"] }),
    note("Rome"),
    note("Fascism", { dangling: ["Mussolini"] }),
  ]);
  const ranked = degreeRanking(g, { limit: 5 });
  assert.deepEqual(
    ranked.map((r) => [r.title, r.score]),
    [
      ["Italy", 3],
      ["Fascism", 2],
      ["Rome", 1],
    ]
  );
  // The bridge through the missing note is traversable but never listed.
  assert.ok(!ranked.some((r) => !r.real));
});

test("degree: ignoring the hierarchy answers 'related to' rather than 'filed under'", () => {
  const g = world([
    note("05_Resources"),
    note("Fascism", { up: "05_Resources", links: ["Italy"] }),
    note("Italy", { up: "05_Resources" }),
  ]);
  assert.equal(degreeRanking(g, { limit: 5 })[0].title, "05_Resources");
  assert.deepEqual(
    degreeRanking(g, { limit: 5, ignoreTypes: ["up"] }).map((r) => r.title),
    ["Fascism", "Italy"]
  );
});

test("components: a note held on only by its parent is isolated once the hierarchy is ignored", () => {
  // 05_Resources is the parent of the other three, so ignoring `up` must not call the index an orphan.
  const g = world([
    note("05_Resources"),
    note("Fascism", { up: "05_Resources", links: ["Italy"] }),
    note("Italy", { up: "05_Resources" }),
    note("Ennui", { up: "05_Resources" }),
  ]);
  assert.deepEqual(components(g).isolated, []);
  assert.deepEqual(components(g, { ignoreTypes: ["up"] }).isolated, [P("Ennui")]);
});

test("components: folders that are standalone by design are never called isolated", () => {
  const g = world([
    note("Fascism", { links: ["Italy"] }),
    note("Italy"),
    note("Ennui", { folder: "Dictionary" }),
  ]);
  assert.deepEqual(components(g).isolated, ["05_Resources/Dictionary/Ennui.md"]);
  assert.deepEqual(components(g, { ignoreFolders: ["05_Resources/Dictionary"] }).isolated, []);
});

test("components: separate islands are reported largest first, named after their busiest note", () => {
  const g = world([
    note("Italy", { links: ["Rome", "Fascism"] }),
    note("Rome"),
    note("Fascism"),
    note("Copper", { links: ["Zinc"] }),
    note("Zinc"),
  ]);
  const result = components(g);
  assert.deepEqual(
    result.components.map((c) => [c.label, c.nodes.length]),
    [
      ["Italy", 3],
      ["Copper", 2],
    ]
  );
  assert.equal(result.largest, 3);
});

test("communities: two clusters joined by a single link stay two communities", () => {
  const g = world([
    note("Italy", { links: ["Rome", "Fascism", "Venice"] }),
    note("Rome", { links: ["Fascism", "Venice"] }),
    note("Fascism", { links: ["Venice"] }),
    note("Venice", { links: ["Copper"] }), // the one link between the clusters
    note("Copper", { links: ["Zinc", "Nickel", "Cobalt"] }),
    note("Zinc", { links: ["Nickel", "Cobalt"] }),
    note("Nickel", { links: ["Cobalt"] }),
    note("Cobalt"),
  ]);
  const found = communities(g, { minSize: 3 });
  assert.equal(found.length, 2);
  // Each is named after its most-connected member — Venice, which carries the link across, for
  // the Italian cluster.
  assert.deepEqual(found.map((c) => c.nodes.length), [4, 4]);
  assert.ok(found.some((c) => c.nodes.includes(P("Italy")) && c.nodes.includes(P("Venice"))));
  assert.ok(found.some((c) => c.nodes.includes(P("Copper")) && c.nodes.includes(P("Cobalt"))));
});

test("communities: the same graph gives the same answer every time", () => {
  const g = world([
    note("Italy", { links: ["Rome", "Fascism"] }),
    note("Rome", { links: ["Fascism"] }),
    note("Fascism"),
  ]);
  assert.deepEqual(communities(g), communities(g));
});

test("cut points: the middle of a chain is what holds it together", () => {
  const { articulation, bridges } = cutPoints(CHAIN, { limit: 10 });
  assert.deepEqual(
    articulation.map((a) => a.title),
    ["Italy"]
  );
  // Both links are cut edges in the strict sense, but each only cuts off a note with one link —
  // true of every leaf in the vault, and not worth a row.
  assert.deepEqual(bridges, []);
});

test("cut points: the one link joining two clusters is reported as a cut edge", () => {
  const g = world([
    note("Italy", { links: ["Rome", "Venice"] }),
    note("Rome", { links: ["Venice"] }),
    note("Venice", { links: ["Copper"] }), // the only way across
    note("Copper", { links: ["Zinc", "Nickel"] }),
    note("Zinc", { links: ["Nickel"] }),
    note("Nickel"),
  ]);
  const { articulation, bridges } = cutPoints(g, { limit: 10 });
  assert.deepEqual(
    bridges.map((b) => [b.fromTitle, b.toTitle]),
    [["Copper", "Venice"]]
  );
  assert.deepEqual(articulation.map((a) => a.title).sort(), ["Copper", "Venice"]);
});

test("cut points: a triangle has none — every note has a way round", () => {
  const g = world([
    note("Italy", { links: ["Rome", "Fascism"] }),
    note("Rome", { links: ["Fascism"] }),
    note("Fascism"),
  ]);
  const { articulation, bridges } = cutPoints(g, { limit: 10 });
  assert.deepEqual(articulation, []);
  assert.deepEqual(bridges, []);
});

test("betweenness: the note in the middle carries the one route across", () => {
  const ranked = betweenness(CHAIN, { limit: 10 });
  assert.deepEqual(
    ranked.map((r) => [r.title, r.score]),
    [["Italy", 1]]
  );
});

test("betweenness: a hub carries every route between its spokes", () => {
  const g = world([
    note("Italy", { links: ["Rome", "Venice", "Naples"] }),
    note("Rome"),
    note("Venice"),
    note("Naples"),
  ]);
  // Three pairs of spokes, every one routed through the hub.
  assert.deepEqual(
    betweenness(g, { limit: 10 }).map((r) => [r.title, r.score]),
    [["Italy", 3]]
  );
});

test("suggestions: two notes sharing three neighbours but no link between them", () => {
  const g = world([
    note("Rome", { links: ["Italy", "Latin", "Catholicism"] }),
    note("Venice", { links: ["Italy", "Latin", "Catholicism"] }),
    note("Italy"),
    note("Latin"),
    note("Catholicism"),
  ]);
  const [top] = suggestedLinks(g, { limit: 5, minShared: 3 });
  assert.deepEqual([top.aTitle, top.bTitle], ["Rome", "Venice"]);
  assert.deepEqual(top.shared.map((s) => s.title).sort(), ["Catholicism", "Italy", "Latin"]);
  // Identical neighbourhoods, so the overlap is total.
  assert.equal(top.overlap, 1);
});

test("suggestions: notes that already link each other are not suggested", () => {
  const g = world([
    note("Rome", { links: ["Italy", "Latin", "Catholicism", "Venice"] }),
    note("Venice", { links: ["Italy", "Latin", "Catholicism"] }),
    note("Italy"),
    note("Latin"),
    note("Catholicism"),
  ]);
  assert.deepEqual(suggestedLinks(g, { limit: 5, minShared: 3 }), []);
});

test("suggestions: a small note sharing most of its links outranks a big one sharing a few", () => {
  const g = world([
    // Rome and Venice have nothing else; Copper and Bronze share the same three out of eight.
    note("Rome", { links: ["Italy", "Latin", "Catholicism"] }),
    note("Venice", { links: ["Italy", "Latin", "Catholicism"] }),
    note("Copper", { links: ["Italy", "Latin", "Catholicism", "Zinc", "Nickel", "Cobalt", "Tin", "Lead"] }),
    note("Bronze", { links: ["Italy", "Latin", "Catholicism", "Silver", "Gold", "Iron", "Steel", "Brass"] }),
    // The targets have to exist: a link to a note nobody else cites builds no edge at all, which
    // would leave Copper and Bronze looking as small as Rome and Venice.
    ...["Italy", "Latin", "Catholicism", "Zinc", "Nickel", "Cobalt", "Tin", "Lead", "Silver", "Gold", "Iron", "Steel", "Brass"].map(
      (t) => note(t)
    ),
  ]);
  const found = suggestedLinks(g, { limit: 20, minShared: 3 });
  const pair = (a: string, b: string) =>
    found.find((f) => [f.aTitle, f.bTitle].sort().join("|") === [a, b].sort().join("|"));
  // Rome and Venice share everything they have; Copper and Bronze share three links out of eight.
  assert.equal(pair("Rome", "Venice")?.overlap, 1);
  assert.equal(pair("Copper", "Bronze")?.overlap, 3 / 8);
  assert.ok(found.indexOf(pair("Rome", "Venice") as never) < found.indexOf(pair("Copper", "Bronze") as never));
});

test("suggestions: a note everything touches proves nothing, so it is not counted as shared", () => {
  const busy = note("Commodities", { links: ["Rome", "Venice", "Copper", "Zinc"] });
  const g = world([
    busy,
    note("Rome", { links: ["Italy", "Latin"] }),
    note("Venice", { links: ["Italy", "Latin"] }),
    note("Copper"),
    note("Zinc"),
    note("Italy"),
    note("Latin"),
  ]);
  // Rome and Venice share Italy, Latin and Commodities — but only two that mean anything.
  assert.deepEqual(suggestedLinks(g, { limit: 5, minShared: 3, hubCutoff: 3 }), []);
  assert.equal(suggestedLinks(g, { limit: 5, minShared: 3, hubCutoff: 10 }).length, 1);
});

test("a betweenness score reads as a share of all routes", () => {
  // The UK in the real vault: 695,506 of the 2,864,421 pairs among 2,395 notes.
  assert.equal(formatShare(routeShare(695_506, 2_395)), "24%");
  assert.equal(formatShare(routeShare(97_035, 2_395)), "3.4%");
  assert.equal(formatShare(routeShare(10, 2_395)), "<0.1%");
  assert.equal(formatShare(routeShare(0, 2_395)), "0%");
  assert.equal(routeShare(5, 2), 0, "no pairs, no share — never a division by zero");
});

test("betweenness: a large graph is estimated from a sample, and still finds its bridge", () => {
  // Two stars of 40 joined through one bridge note: every cross-star route runs through it.
  const spokes = (hub: string) => Array.from({ length: 40 }, (_, i) => `${hub} ${i}`);
  const g = world([
    note("Left", { links: [...spokes("Left"), "Bridge"] }),
    note("Right", { links: [...spokes("Right"), "Bridge"] }),
    note("Bridge"),
    ...spokes("Left").map((t) => note(t)),
    ...spokes("Right").map((t) => note(t)),
  ]);
  const exact = betweenness(g, { limit: 3 });
  const sampled = betweenness(g, { limit: 3, maxSources: 20 });
  // Left and Right tie exactly, so only the set of the top three is stable, not their order.
  assert.deepEqual(sampled.map((r) => r.title).sort(), exact.map((r) => r.title).sort());
  for (const e of exact) {
    const s = sampled.find((r) => r.title === e.title)!;
    const rel = Math.abs(s.score - e.score) / e.score;
    assert.ok(rel < 0.25, `${e.title}: estimate within 25% (was ${(rel * 100).toFixed(1)}%)`);
  }
  assert.equal(betweennessIsEstimated(1500), false);
  assert.equal(betweennessIsEstimated(1501), true);
});
