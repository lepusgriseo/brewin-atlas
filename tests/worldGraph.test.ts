import { test } from "node:test";
import assert from "node:assert/strict";

import { buildWorldGraph } from "../src/worldGraph";
import { FrontmatterLinkInput, NoteInput } from "../src/connections/types";

function note(
  path: string,
  extra: { fm?: FrontmatterLinkInput[]; links?: string[]; dangling?: string[] } = {}
): NoteInput {
  const slash = path.lastIndexOf("/");
  return {
    path,
    title: path.slice(slash + 1).replace(/\.md$/, ""),
    aliases: [],
    tags: [],
    frontmatterLinks: extra.fm ?? [],
    links: extra.links ?? [],
    danglingLinks: extra.dangling ?? [],
  };
}

const fm = (key: string, target: string | null, raw?: string): FrontmatterLinkInput => ({
  key,
  target,
  raw: raw ?? (target ? target.replace(/^.*\//, "").replace(/\.md$/, "") : "missing"),
});

const OPTS = { folders: ["05_Resources", "07_Feed"], hierarchyField: "up", danglingHubThreshold: 60 };

const FASCISM = "05_Resources/Politics/Political Ideologies/Fascism.md";
const STRASSERISM = "05_Resources/Politics/Political Ideologies/Strasserism.md";
const ITALY = "05_Resources/Geography/Countries/Europe/Italy.md";
const BOOK_A = "04_Areas/Leisure/Books/The Doctrine of Fascism - Benito Mussolini.md";

function edgesFrom(graph: ReturnType<typeof buildWorldGraph>, id: string) {
  return graph.adjacency.get(id) ?? [];
}

test("world graph: only notes inside the allow-listed folders are real nodes", () => {
  const graph = buildWorldGraph({ notes: [note(FASCISM), note(ITALY), note(BOOK_A)] }, OPTS);
  assert.ok(graph.nodes.get(FASCISM)?.real);
  assert.ok(graph.nodes.get(ITALY)?.real);
  assert.equal(graph.nodes.has(BOOK_A), false);
});

test("world graph: every frontmatter link field becomes an edge labelled with its key", () => {
  const graph = buildWorldGraph(
    { notes: [note(FASCISM, { fm: [fm("Country", ITALY)], links: [ITALY] }), note(ITALY)] },
    OPTS
  );
  const edge = edgesFrom(graph, FASCISM).find((a) => a.to === ITALY);
  assert.equal(edge?.type, "fm");
  assert.equal(edge?.field, "Country");
});

test("world graph: up: is its own edge type, body links are labelled link", () => {
  const graph = buildWorldGraph(
    {
      notes: [
        note(STRASSERISM, { fm: [fm("up", FASCISM)], links: [FASCISM, ITALY] }),
        note(FASCISM),
        note(ITALY),
      ],
    },
    OPTS
  );
  const up = edgesFrom(graph, STRASSERISM).find((a) => a.to === FASCISM);
  assert.equal(up?.type, "up");
  assert.equal(up?.field, "up");
  const body = edgesFrom(graph, STRASSERISM).find((a) => a.to === ITALY);
  assert.equal(body?.type, "link");
  assert.equal(body?.field, "link");
});

test("world graph: two notes citing the same out-of-scope note are bridged through it", () => {
  const graph = buildWorldGraph(
    { notes: [note(FASCISM, { links: [BOOK_A] }), note(ITALY, { fm: [fm("related", BOOK_A)], links: [BOOK_A] }), note(BOOK_A)] },
    OPTS
  );
  const bridge = "?the doctrine of fascism - benito mussolini";
  assert.equal(graph.nodes.get(bridge)?.real, false);
  assert.equal(edgesFrom(graph, FASCISM).find((a) => a.to === bridge)?.field, "link");
  // The frontmatter pass sees the link first, so its field wins over the body-link copy.
  assert.equal(edgesFrom(graph, ITALY).find((a) => a.to === bridge)?.field, "related");
});

test("world graph: an out-of-scope note cited once bridges nothing", () => {
  const graph = buildWorldGraph({ notes: [note(FASCISM, { links: [BOOK_A] }), note(BOOK_A)] }, OPTS);
  assert.deepEqual(edgesFrom(graph, FASCISM), []);
});

test("world graph: a shared parent outside the scope does not bridge its children", () => {
  const parent = "04_Areas/Leisure/Leisure.md";
  const graph = buildWorldGraph(
    { notes: [note(FASCISM, { fm: [fm("up", parent)] }), note(ITALY, { fm: [fm("up", parent)] }), note(parent)] },
    OPTS
  );
  assert.deepEqual(edgesFrom(graph, FASCISM), []);
});

test("world graph: a dangling frontmatter link keeps its field name", () => {
  const graph = buildWorldGraph(
    {
      notes: [
        note(FASCISM, { fm: [fm("Founder", null, "Benito Mussolini")], dangling: ["Benito Mussolini"] }),
        note(ITALY, { dangling: ["Benito Mussolini"] }),
      ],
    },
    OPTS
  );
  assert.equal(edgesFrom(graph, FASCISM).find((a) => a.to === "?benito mussolini")?.field, "Founder");
  assert.equal(edgesFrom(graph, ITALY).find((a) => a.to === "?benito mussolini")?.field, "link");
});

test("world graph: a bridge cited by more notes than the threshold is dropped", () => {
  const notes = Array.from({ length: 4 }, (_, i) => note(`05_Resources/N${i}.md`, { dangling: ["Busy"] }));
  const graph = buildWorldGraph({ notes }, { ...OPTS, danglingHubThreshold: 3 });
  assert.equal(graph.nodes.has("?busy"), false);
});

test("world graph: a note with no links is still a node the relations view can open on", () => {
  const graph = buildWorldGraph({ notes: [note(FASCISM)] }, OPTS);
  assert.deepEqual(graph.adjacency.get(FASCISM), []);
  assert.equal(graph.degree.get(FASCISM) ?? 0, 0);
});
