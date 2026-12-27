import assert from "node:assert/strict";
import { test } from "node:test";

import { compose, countAnswer, holdsAnswer, nameFit, nearAnswer, ownerAnswer, parse, Query, Vocab } from "../src/question";
import { Pin } from "../src/types";

const v: Vocab = {
  kinds: [["mine", "Mine"], ["port", "Port"], ["windfarm", "Wind farm"], ["coalplant", "Coal power station"], ["railstation", "Railway station"], ["lng", "LNG terminal"], ["vineyard", "Vineyard"], ["country", "Country"]].map(([id, label]) => ({ id, label })),
  products: ["Copper", "Iron ore", "Rare earth elements", "Gold"],
  countries: ["Chile", "United Kingdom (UK)", "United States (US)", "South Africa", "Côte d'Ivoire"],
  nations: ["Scotland", "Northern Ireland", "England"],
};
const read = (q: string): Query | null => parse(q, v);
const fields = (q: string) => {
  const r = read(q);
  if (!r) return null;
  const { unused, ...rest } = r;
  return unused.length ? { ...rest, unused } : rest;
};

test("counts and lists are read, whatever the capitals", () => {
  const copper = { ask: "count", kind: "mine", product: "Copper", area: "Chile" };
  assert.deepEqual(fields("how many copper mines in chile?"), copper);
  assert.deepEqual(fields("How many copper mines are there in Chile"), copper);
  assert.deepEqual(fields("number of Copper Mines in CHILE"), copper);
  assert.deepEqual(fields("copper mines in Chile"), { ...copper, ask: "list" });
  assert.deepEqual(fields("where are the iron mines in the UK?"), { ask: "list", kind: "mine", product: "Iron ore", area: "United Kingdom (UK)" });
  assert.deepEqual(fields("operating wind farms in Scotland"), { ask: "list", kind: "windfarm", area: "Scotland", state: "built" });
  assert.deepEqual(fields("wind farms in England"), { ask: "list", kind: "windfarm", area: "England" }, "a nation is not the whole country");
  assert.deepEqual(fields("how many power stations in the united states"), { ask: "count", kind: "power", area: "United States (US)" });
  for (const us of ["USA", "the US", "America", "the United States"]) assert.deepEqual(fields(`ports in ${us}`), { ask: "list", kind: "port", area: "United States (US)" }, us);
  assert.deepEqual(fields("how many LNG terminals"), { ask: "count", kind: "lng" });
  assert.deepEqual(fields("vineyards in South Africa"), { ask: "list", kind: "vineyard", area: "South Africa" }, "a category of the user's own");
  assert.deepEqual(fields("show us ports"), { ask: "list", kind: "port" }, "us is not the US");
  assert.deepEqual(fields("how many ports in Côte d'Ivoire"), { ask: "count", kind: "port", area: "Côte d'Ivoire" });
});

test("a question that is something else is left alone, and unused words are admitted", () => {
  for (const q of ["", "tungsten", "why did the Brumadinho dam collapse", "mine safety", "how is copper mined in Chile", "who owns the most copper mines", "when did the mine open", "what is copper used for"]) assert.equal(read(q), null, q);
  assert.deepEqual(read("how many deep copper mines in Chile")?.unused, ["deep"]);
  assert.deepEqual(read("how many copper mines in Zorland")?.unused, ["zorland"]);
});

test("owners, holdings and what is near", () => {
  assert.deepEqual(fields("who owns Escondida?"), { ask: "owner", subject: "escondida" });
  assert.deepEqual(fields("Who owns or runs the Port of Leith"), { ask: "owner", subject: "port of leith" });
  assert.deepEqual(fields("who is Escondida owned by?"), { ask: "owner", subject: "escondida" });
  assert.deepEqual(fields("owner of escondida"), { ask: "owner", subject: "escondida" });
  assert.deepEqual(fields("What does Glencore own?"), { ask: "holds", subject: "glencore" });
  assert.deepEqual(fields("how many copper mines does Glencore own in Chile"), { ask: "holds", subject: "glencore", kind: "mine", product: "Copper", area: "Chile" });
  assert.deepEqual(fields("wind farms owned by RWE"), { ask: "holds", subject: "rwe", kind: "windfarm" });
  assert.deepEqual(fields("nearest port to Escondida"), { ask: "near", subject: "escondida", kind: "port" });
  assert.deepEqual(fields("what is near Escondida"), { ask: "near", subject: "escondida" });
  assert.deepEqual(fields("ports within 200 km of Escondida"), { ask: "near", subject: "escondida", kind: "port", within: 200 });
});

test("the sentence the dropdowns write is read back as the same fields", () => {
  const kinds = [undefined, "mine", "port", "coalplant", "lng", "power", "vineyard"], areas = [undefined, "Chile", "United Kingdom (UK)", "Scotland", "Côte d'Ivoire"];
  let n = 0;
  for (const kind of kinds) for (const area of areas) for (const product of kind === "mine" ? [undefined, "Copper", "Iron ore", "Rare earth elements"] : [undefined]) for (const state of [undefined, "built", "planned", "gone"] as const) {
    for (const ask of ["count", "list", "holds", "near"] as const) {
      if ((ask === "count" || ask === "list") && !kind) continue;
      if (!kind && state) continue;
      if (ask === "near" && area) continue;
      const q = { ask, ...(kind ? { kind } : {}), ...(product ? { product } : {}), ...(area ? { area } : {}), ...(state ? { state } : {}), ...(ask === "holds" || ask === "near" ? { subject: "glencore" } : {}) };
      assert.deepEqual(fields(compose(q, v)), q, compose(q, v));
      n++;
    }
  }
  assert.ok(n > 200);
  assert.deepEqual(fields(compose({ ask: "owner", subject: "escondida" }, v)), { ask: "owner", subject: "escondida" });
});

const pin = (title: string, category: string, country: string, lat: number, lon: number, fm: Record<string, unknown> = {}, products: string[] = []): Pin => ({
  path: `${title}.md`, title, category, tags: [], coord: { lat, lon }, frontmatter: fm,
  fields: new Map([["Country", [{ key: country, label: country, path: null }]], ["Products", products.map((p) => ({ key: p, label: p, path: null }))]]),
});
const pins = [
  pin("Pit A", "mine", "Chile", 0, 0, { Owner: "[[Big Co|Big]]", Status: "Active" }, ["Copper"]),
  pin("Pit B", "mine", "Chile", 0, 1, { Confidence: "Very Low" }, ["Copper", "Gold"]),
  pin("Pit C", "mine", "Chile", 0, 2, { Status: "Closed" }, ["Gold"]),
  pin("Quay", "port", "Chile", 0, 0.1, {}),
  pin("Halt", "railstation", "United Kingdom (UK)", 50, 0, { Nation: "Scotland" }),
];

test("none working is only said where every status is clear", () => {
  const shut = pin("Reactor A", "mine", "Chile", 0, 0, { Status: "Closed" });
  const silent = pin("Reactor B", "mine", "Chile", 0, 1, {});
  const ask = read("how many mines in chile")!;
  assert.match(countAnswer(ask, [shut, shut], v).headline, /none of them recorded as working/);
  assert.equal(countAnswer(ask, [shut, silent], v).headline, "Atlas lists 2 mines in Chile.");
});

test("a count says what is missing", () => {
  const a = countAnswer(read("how many copper mines in chile")!, pins, v);
  assert.equal(a.headline, "Atlas lists 2 copper mines in Chile.");
  assert.deepEqual(a.places.map((p) => p.pin.title), ["Pit A", "Pit B"]);
  assert.deepEqual(a.lines, ["Recorded as: 1 working."]);
  assert.match(a.unknown.join(" "), /1 of the 2 has no recorded owner or operator\. 1 of the 2 has no clear status, so some may be closed.*1 position is marked very low/);
  assert.equal(countAnswer(read("closed mines in chile")!, pins, v).headline, "Atlas lists 1 closed mine in Chile.");
  assert.equal(countAnswer(read("railway stations in Scotland")!, pins, v).places.length, 1);
  assert.match(countAnswer(read("how many mines")!, pins, v).headline, /lists 3 mines, 1 of them recorded as working\.$/);
});

test("none listed is told apart from not covered", () => {
  const stations = countAnswer(read("how many railway stations in Chile")!, pins, v);
  assert.equal(stations.headline, "Atlas lists no railway stations in Chile.");
  assert.match(stations.unknown.join(" "), /railway stations cover 1 country, and Chile isn't one of them/);
  assert.match(countAnswer(read("how many rare earth mines in Chile")!, pins, v).unknown.join(" "), /none is listed, not that there are none|rare/);
});

test("owners are named as recorded, and a missing one is a gap", () => {
  assert.equal(ownerAnswer("Pit A", pins[0].frontmatter, false).headline, "Atlas records Big as the owner of Pit A.");
  assert.equal(ownerAnswer("X", { Owner: ["[[a/One]]", "Two; Three"] }, false).headline, "Atlas records One, Two and Three as the owners of X.");
  assert.match(ownerAnswer("Pit B", {}, false).headline, /no owner or operator recorded for Pit B/);
  assert.match(ownerAnswer("Big", { Parents: ["[[Fund]]"] }, true).unknown[0], /not the same as control/);
  assert.match(ownerAnswer("X", { Operator: "Runner" }, false).headline, /X is run by Runner\. Atlas has no owner/);
});

test("holdings and distances", () => {
  assert.equal(holdsAnswer(read("which copper mines does Big own")!, "Big Co", pins.slice(0, 3), v).headline, "Atlas links 2 copper mines to Big Co, as owner or operator.");
  assert.equal(nearAnswer(read("nearest port to Pit A")!, "Pit A", pins[0], pins, v).headline, "The nearest port to Pit A is Quay, 11 km away.");
  const near = nearAnswer(read("what is within 120 km of Pit A")!, "Pit A", pins[0], pins, v);
  assert.deepEqual(near.places.map((p) => p.pin.title), ["Quay", "Pit B"]);
  assert.equal(nearAnswer(read("lng terminals near Pit A")!, "Pit A", pins[0], pins, v).places.length, 0);
});

test("a name fits with or without what kind of place it is", () => {
  assert.equal(nameFit("spence", "spence mine"), 1);
  assert.equal(nameFit("los bronces mine", "los bronces mine (chile)"), 2);
  assert.equal(nameFit("antofagasta", "port of antofagasta"), 1);
  assert.equal(nameFit("spence", "spencer mine"), 0);
  assert.equal(nameFit("heathrow", "london heathrow airport"), 0.4);
  assert.equal(nameFit("a", "ab"), 0);
});
