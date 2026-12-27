import { test } from "node:test";
import assert from "node:assert/strict";

import { bodyOf, frontmatterLinks, isIndexFile, notesFileOf, parseDataIndex, parseNotesFile, tagsOf } from "../src/dataPins";
import { groupPins, parseQuery, selectPins, sortPins } from "../src/atlasQuery";
import { dataPinPage, pagesWithData } from "../src/dataviewApi";
import { Pin } from "../src/types";

test("an index file parses; anything else is not one", () => {
  const idx = parseDataIndex(JSON.stringify({ version: 1, folder: "Atlas/Wind Farm/Wales/", pins: [{ name: "A", fm: { MW: 3 }, links: ["Hub"] }, { name: 2 }, { name: "B", fm: [] }] }));
  assert.deepEqual(idx, { folder: "Atlas/Wind Farm/Wales", pins: [{ name: "A", fm: { MW: 3 }, links: ["Hub"] }] });
  assert.equal(parseDataIndex("not json"), null);
  assert.equal(parseDataIndex(JSON.stringify({ version: 2, folder: "x", pins: [] })), null);
  assert.equal(parseDataIndex(JSON.stringify({ version: 1, folder: "x", notes: {} })), null);
  assert.deepEqual(parseNotesFile(JSON.stringify({ version: 1, notes: { A: "---\nx: 1\n---\nBody" } })), { A: "---\nx: 1\n---\nBody" });
  assert.deepEqual(parseNotesFile("{"), {});
});

test("data file names", () => {
  assert.equal(notesFileOf("A/_data/Wind Farm/Wales.json"), "A/_data/Wind Farm/Wales.notes.json");
  assert.ok(isIndexFile("A/_data/Wind Farm/Wales.json", "A/_data"));
  assert.ok(!isIndexFile("A/_data/Wind Farm/Wales.notes.json", "A/_data"));
  assert.ok(!isIndexFile("A/Other/Wales.json", "A/_data"));
});

test("frontmatter links come out the way Obsidian lists them", () => {
  const links = frontmatterLinks({ up: "[[Wind Farms]]", Country: ["[[Wales]]", "[[United Kingdom (UK)|UK]]"], Operator: "Some Co", Note: "see [[X]] too" });
  assert.deepEqual(links, [
    { key: "up", link: "Wind Farms", original: "[[Wind Farms]]" },
    { key: "Country.0", link: "Wales", original: "[[Wales]]" },
    { key: "Country.1", link: "United Kingdom (UK)", original: "[[United Kingdom (UK)|UK]]", displayText: "UK" },
  ]);
});

test("tags: lists or strings, without the hash", () => {
  assert.deepEqual(tagsOf({ tags: ["WindFarm/Onshore", "#X"] }), ["WindFarm/Onshore", "X"]);
  assert.deepEqual(tagsOf({ tags: "A, #B C" }), ["A", "B", "C"]);
  assert.deepEqual(tagsOf({}), []);
});

test("the body is everything after the frontmatter", () => {
  assert.equal(bodyOf("---\na: 1\n---\n**Body**\n"), "**Body**\n");
  assert.equal(bodyOf("No frontmatter"), "No frontmatter");
});

const pin = (title: string, category: string, fields: Record<string, { label: string; path: string | null }[]>, fm: Record<string, unknown> = {}, folder = "Wind Farm/Wales"): Pin => ({
  path: `Atlas/${folder}/${title}.md`,
  title,
  coord: { lat: 52, lon: -3 },
  category,
  tags: [],
  fields: new Map(Object.entries(fields).map(([k, v]) => [k, v.map((x) => ({ key: x.label.toLowerCase(), ...x }))])),
  frontmatter: fm,
});
const WALES = { label: "Wales", path: "Countries/Wales.md" };
const PINS = [
  pin("Alpha", "windfarm", { Country: [WALES], Operators: [{ label: "RWE", path: "Co/RWE.md" }] }, { MW: 30, Status: "Operational" }),
  pin("Beta", "windfarm", { Country: [WALES] }, { MW: 120, Status: "Refused" }),
  pin("Gamma", "solarfarm", { Country: [WALES], Operators: [{ label: "RWE", path: "Co/RWE.md" }] }, { MW: 5 }, "Solar Farm/Wales"),
  pin("Delta", "solarfarm", { Country: [{ label: "England", path: "Countries/England.md" }] }, {}, "Solar Farm/England"),
];
const folderOf = (p: Pin) => p.path.slice("Atlas/".length, p.path.lastIndexOf("/"));

test("the block selects by link, folder, kind and filled field", () => {
  const q = (s: string) => parseQuery(s).query;
  assert.deepEqual(selectPins(PINS, q("link: Country"), "Countries/Wales.md", folderOf).map((p) => p.title), ["Alpha", "Beta", "Gamma"]);
  assert.deepEqual(selectPins(PINS, q("link: any"), "Co/RWE.md", folderOf).map((p) => p.title), ["Alpha", "Gamma"]);
  assert.deepEqual(selectPins(PINS, q("from: Solar Farm"), "x.md", folderOf).map((p) => p.title), ["Gamma", "Delta"]);
  assert.deepEqual(selectPins(PINS, q("kinds: windfarm\nwhere: Status"), "x.md", folderOf).map((p) => p.title), ["Alpha", "Beta"]);
  // A link that resolves nowhere still matches the note of that name.
  const dangling = pin("Eps", "windfarm", { Country: [{ label: "Wales", path: null }] });
  assert.equal(selectPins([dangling], q("link: Country"), "Somewhere/Wales.md", folderOf).length, 1);
});

test("the block groups (biggest first unless sorted), sums and sorts", () => {
  const { query, errors } = parseQuery("group: kind\nsum: MW");
  assert.deepEqual(errors, []);
  const rows = groupPins(PINS, query);
  assert.deepEqual(rows.map((r) => [r.label, r.count, r.sum]), [["solarfarm", 2, 5], ["windfarm", 2, 150]]);
  const bySum = groupPins(PINS, parseQuery("group: kind\nsum: MW\nsort: MW desc").query);
  assert.equal(bySum[0].label, "windfarm");
  assert.deepEqual(sortPins(PINS, parseQuery("sort: MW desc").query).map((p) => p.title), ["Beta", "Alpha", "Gamma", "Delta"]);
  assert.deepEqual(sortPins(PINS, parseQuery("").query).map((p) => p.title), ["Alpha", "Beta", "Delta", "Gamma"]);
  assert.deepEqual(parseQuery("bogus: 1\nlimit: x").errors.length, 2);
});

const fakeDv = {
  pages: (_s: string) => ({ array: () => [{ file: { path: "Atlas/Wind Farm/Wales/Note.md" } }] }),
  array: (v: unknown[]) => v,
  fileLink: (path: string, _e?: boolean, display?: string) => ({ path, display }),
  luxon: { DateTime: { fromMillis: (ms: number) => ({ ms }) } },
};

test("a data pin looks like a Dataview page", () => {
  const p = { ...pin("Alpha", "windfarm", {}, { MW: 30, Country: ["[[Wales]]"], "Antenna height": 12 }), tags: ["WindFarm/Onshore"], data: true };
  const page = dataPinPage(fakeDv, { pin: p, resolve: (l) => (l === "Wales" ? "Countries/Wales.md" : null), mtime: 5 }) as Record<string, any>;
  assert.equal(page.MW, 30);
  assert.deepEqual(page.Country, [{ path: "Countries/Wales.md", display: undefined }]);
  assert.equal(page["antenna-height"], 12);
  assert.equal(page.file.name, "Alpha");
  assert.deepEqual(page.file.link, { path: "Atlas/Wind Farm/Wales/Alpha.md", display: undefined });
  assert.deepEqual(page.file.tags, ["#WindFarm", "#WindFarm/Onshore"]);
  assert.deepEqual(page.file.etags, ["#WindFarm/Onshore"]);
});

test("pages() is the folder's notes plus its data pins, and nothing from elsewhere", () => {
  const data = PINS.map((p) => ({ ...p, data: true }));
  const out = pagesWithData(fakeDv, "Atlas/Wind Farm", [...data, { ...PINS[0], path: "Atlas/Wind Farm/Wales/AsNote.md" }], { resolve: () => null, mtime: () => 0 }) as any[];
  assert.deepEqual(out.map((p) => p.file.path), ["Atlas/Wind Farm/Wales/Note.md", "Atlas/Wind Farm/Wales/Alpha.md", "Atlas/Wind Farm/Wales/Beta.md"]);
});

test("a route without a note carries its own facts", async () => {
  const { parseRoutes, isGoneRoute } = await import("../src/routes");
  const [r] = parseRoutes(JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", properties: { id: "w-1", name: "Old line", status: "Dismantled", type: "Dismantled", facts: [["Kind", "Dismantled"], ["Length", "3.2 km"], ["bad"]] }, geometry: { type: "LineString", coordinates: [[0, 51], [0.1, 51.1]] } }] }));
  assert.deepEqual(r.facts, [["Kind", "Dismantled"], ["Length", "3.2 km"]]);
  assert.ok(isGoneRoute(r));
});

test("railways draw by zoom: main lines always, the rest as you zoom in", async () => {
  const { railMinZoom } = await import("../src/routes");
  assert.equal(railMinZoom("National network"), 0);
  assert.equal(railMinZoom(null), 0);
  assert.equal(railMinZoom("Freight only"), 7);
  assert.equal(railMinZoom("Heritage"), 8);
  assert.equal(railMinZoom("Metro"), 9);
  assert.equal(railMinZoom("Dismantled"), 10);
});
