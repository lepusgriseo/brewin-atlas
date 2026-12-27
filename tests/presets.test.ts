import assert from "node:assert/strict";
import test from "node:test";

import { chosen, combine, fromDate, parsePreset, Preset } from "../src/presets";

const good = {
  preset: "topic",
  queries: ["export controls", "interest rates"],
  terms: ["tariff", "inflation"],
  feeds: [{ name: "Example Bank", url: "https://bank.example/rss" }],
  official: ["www.Bank.example"],
  entities: [],
};

const read = (title: string, fm: Record<string, unknown>): Preset => {
  const p = parsePreset(title, fm);
  assert.equal(typeof p, "object", String(p));
  return p as Preset;
};

test("a good note is read, without the word that keeps its name apart", () => {
  const p = read("Economics preset", good);
  assert.equal(p.title, "Economics");
  assert.deepEqual(p.official, ["bank.example"]);
  assert.equal(p.feeds[0].url, "https://bank.example/rss");
});

test("lists that are left out are empty", () => {
  const p = read("Trade preset", { preset: "topic", queries: ["tariffs"] });
  assert.deepEqual([p.terms, p.within, p.feeds, p.official, p.entities], [[], [], [], [], []]);
});

test("each kind of bad note says what is wrong", () => {
  const bad: [Record<string, unknown>, RegExp][] = [
    [{ preset: "other" }, /topic or country/],
    [{ queries: [] }, /queries/],
    [{ queries: ["a", "b", "c", "d", "e"] }, /queries/],
    [{ queries: "tariffs" }, /queries/],
    [{ queries: ["--force"] }, /queries/],
    [{ terms: [3] }, /terms/],
    [{ terms: ["-x"] }, /terms/],
    [{ feeds: "https://a.example" }, /must be a list/],
    [{ feeds: [{ url: "https://a.example" }] }, /name/],
    [{ feeds: [{ name: "A|B", url: "https://a.example" }] }, /name/],
    [{ official: ["https://gov.uk/"] }, /official/],
    [{ entities: "[[China]]" }, /entities/],
  ];
  for (const [change, wrong] of bad) assert.match(String(parsePreset("X preset", { ...good, ...change })), wrong, JSON.stringify(change));
});

test("a feed must be an https address", () => {
  for (const url of ["http://a.example/rss", "file:///etc/passwd", "not a url"]) {
    assert.match(String(parsePreset("X preset", { ...good, feeds: [{ name: "A", url }] })), /https/);
  }
});

const china = (): Preset =>
  read("China preset", {
    preset: "country",
    queries: ["China economy", "China policy", "China trade", "China industry"],
    terms: ["China", "Beijing"],
    feeds: [
      { name: "Example Bank again", url: "https://bank.example/rss" },
      { name: "Other", url: "https://other.example/rss" },
    ],
    official: ["gov.cn", "bank.example"],
    entities: ["[[China]]"],
  });

test("a topic in a country has both sets of searches, must name the country and repeats no feed", () => {
  const c = combine(read("Economics preset", good), china());
  assert.equal(c.title, "Economics + China");
  assert.equal(c.kind, "combined");
  assert.deepEqual(c.queries.slice(0, 2), ["export controls", "interest rates"]);
  assert.equal(c.queries.length, 6);
  assert.deepEqual(c.feeds.map((f) => f.url), ["https://bank.example/rss", "https://other.example/rss"]);
  assert.deepEqual(c.official, ["bank.example", "gov.cn"]);
  assert.deepEqual(c.terms, ["tariff", "inflation"]);
  assert.deepEqual(c.entities, ["[[China]]"]);
  assert.deepEqual(c.within, ["China", "Beijing"]);
});

test("a country on its own must be named in what is found; a topic need not name one", () => {
  assert.deepEqual(china().within, ["China", "Beijing"]);
  assert.deepEqual(read("Economics preset", good).within, []);
});

test("one choice is used as it is, two are combined", () => {
  const topic = read("Economics preset", good);
  assert.equal(chosen(null, null), null);
  assert.equal(chosen(topic, null), topic);
  assert.equal(chosen(null, china())?.title, "China");
  assert.equal(chosen(topic, china())?.title, "Economics + China");
});

test("a run starts two days before the last, and a week back the first time", () => {
  assert.equal(fromDate(undefined, "2026-12-26"), "2026-12-19");
  assert.equal(fromDate("2027-01-01", "2027-01-03"), "2026-12-30");
  assert.equal(fromDate("not a date", "2026-12-26"), "2026-12-19");
  assert.equal(fromDate("2027-05-05", "2026-12-26"), "2026-12-19");
});
