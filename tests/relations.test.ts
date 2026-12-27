import { strict as assert } from "node:assert";
import { test } from "node:test";

import { edgesOf, Edge, Resolver, titleOf } from "../src/relations/extract";
import { IndexFiles, PAGE, RelationIndex } from "../src/relations/relationIndex";
import { parseVocabulary, yamlBlocks, Vocabulary } from "../src/relations/vocabulary";

const vocab = parseVocabulary([
  { types: { "part-of": "has-part", "operated-by": "operates", owns: "owned-by", connects: "connects" } },
  { derived: { Operators: "operated-by", Owner: "owned-by", Railways: "part-of", Points: "connects" }, only_on_tags: { Railways: ["RailStation"] } },
  { plain_text_names: { properties: ["Operators"], split_on: ";", organisation_folders: ["Orgs"] } },
]) as Vocabulary;

const resolve: Resolver = {
  link: (t) => (t === "Missing" ? null : `W/${t}.md`),
  organisation: (n) => (n.toLowerCase() === "acme" ? "Orgs/Acme.md" : null),
};

const meta = { types: vocab.types, inverses: vocab.inverses, built: "2026-01-01" };

function memory(): IndexFiles & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    read: async (p) => files.get(p) ?? null,
    write: async (p, t) => void files.set(p, t),
    remove: async (p) => void files.delete(p),
  };
}

const statedBy = (path: string, fm: Record<string, unknown>): Edge[] => edgesOf(path, fm, vocab, resolve).edges;

async function lines(index: RelationIndex, id: string): Promise<string[]> {
  return (await index.groups(id, 99)).flatMap((g) =>
    g.items.map((e) => `${g.dir ? vocab.inverses[g.type] : vocab.types[g.type]} ${titleOf(e.other)}`)
  );
}

test("vocabulary comes from the note's yaml blocks, and needs types", () => {
  assert.equal(yamlBlocks("a\n```yaml\nx: 1\n```\n```js\n```\n").length, 1);
  assert.equal(parseVocabulary([{ derived: {} }]), null);
  assert.deepEqual(vocab.derived.get("Owner"), { type: 2, dir: 1 });
});

test("flat fields: links, split plain names, organisation matching, tag condition", () => {
  const got = edgesOf("W/A.md", { Operators: "acme; Other Co", Owner: "Not listed", Railways: "[[Line]]", tags: ["Mine"] }, vocab, resolve);
  assert.deepEqual(got.edges.map((e) => [e.type, e.dir, titleOf(e.other)]), [[1, 0, "Acme"], [1, 0, "Other Co"]]);
  assert.equal(got.warnings.length, 1);
});

test("hand-written relations carry their dates, and unknown types are reported", () => {
  const got = edgesOf("W/A.md", { relations: [{ type: "owns", target: "[[B]]", from: 2020, stake: 0.2 }, { type: "likes", target: "[[B]]" }] }, vocab, resolve);
  assert.deepEqual(got.edges, [{ type: 2, dir: 0, other: "W/B.md", meta: { from: "2020", stake: 0.2 } }]);
  assert.match(got.warnings[0], /unknown relation type/);
});

test("both ends see an edge, stated twice it shows once, and the dated entry wins", async () => {
  const index = new RelationIndex(memory());
  await index.build(
    new Map([
      ["W/P.md", statedBy("W/P.md", { Points: "[[T]]" })],
      ["W/T.md", statedBy("W/T.md", { Points: "[[P]]" })],
      ["W/A.md", statedBy("W/A.md", { Owner: "[[B]]", relations: [{ type: "owned-by", target: "[[B]]", from: "2022" }] })],
    ]),
    meta
  );
  assert.deepEqual(await lines(index, "W/T.md"), ["connects P"]);
  assert.deepEqual(await lines(index, "W/B.md"), ["owns A"]);
  assert.equal((await index.groups("W/A.md", 9))[0].items[0].meta?.from, "2022");
});

test("updating one record leaves what others state", async () => {
  const index = new RelationIndex(memory());
  await index.build(
    new Map([
      ["W/A.md", statedBy("W/A.md", { Owner: "[[B]]" })],
      ["W/C.md", statedBy("W/C.md", { Owner: "[[B]]" })],
    ]),
    meta
  );
  await index.update(new Map([["W/A.md", statedBy("W/A.md", { Owner: "[[D]]" })]]));
  assert.deepEqual(await lines(index, "W/B.md"), ["owns C"]);
  assert.deepEqual(await lines(index, "W/D.md"), ["owns A"]);
  await index.update(new Map([["W/C.md", []]]));
  assert.deepEqual(await lines(index, "W/B.md"), []);
  assert.equal((await index.meta())?.edges, 1);
});

test("a record with many relations is paged, and shrinks back", async () => {
  const files = memory();
  const index = new RelationIndex(files);
  const n = PAGE * 2 + 5;
  const records = new Map(Array.from({ length: n }, (_, i) => [`W/${i}.md`, statedBy(`W/${i}.md`, { Owner: "[[Big]]" })] as const));
  await index.build(records, meta);
  const [group] = await index.groups("W/Big.md", 3);
  assert.equal(group.total, n);
  assert.equal(group.items.length, 3);
  assert.equal([...files.files.keys()].filter((k) => k.startsWith("big/")).length, 3);
  await index.update(new Map(Array.from({ length: n - 2 }, (_, i) => [`W/${i}.md`, [] as Edge[]] as const)));
  assert.deepEqual((await lines(index, "W/Big.md")).length, 2);
  assert.equal([...files.files.keys()].filter((k) => k.startsWith("big/")).length, 0);
});

test("no index reads as none, and an update then does nothing", async () => {
  const files = memory();
  const index = new RelationIndex(files);
  await index.update(new Map([["W/A.md", []]]));
  assert.equal(await index.meta(), null);
  assert.equal(files.files.size, 0);
});
