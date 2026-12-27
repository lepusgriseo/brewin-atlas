import assert from "node:assert/strict";
import test from "node:test";

import { TfIdfIndex } from "../src/connections/tfidf";
import { noteTerms } from "../src/connections/tokenize";
import { Evidence, Subject, excerpt, implied, keyTerms, placesFor, rank, subjectsIn, textHits } from "../src/explore";
import { FindItem } from "../src/search";

const item = (kind: FindItem["kind"], title: string, detail = "", aliases?: string[]): FindItem => ({ kind, path: `${title}.md`, title, detail, aliases });
const items = [
  item("topic", "Copperite"),
  item("topic", "Norland"),
  item("topic", "Rare dust elements"),
  item("place", "Strait of Quell", "Chokepoint"),
  item("company", "Amber Mining (AMB)"),
  item("company", "Amber"),
  item("topic", "Wind"),
  item("topic", "Wind Farms"),
  item("topic", "1999-01-01 Quell dam collapse"),
];
const names = (q: string, weight: (p: string) => number = () => 0) => subjectsIn(q, items, weight).map((s) => s.item.title);

test("the asking words are taken away, unless there is nothing else", () => {
  assert.deepEqual(keyTerms("What is copperite used for?"), ["copperite"]);
  assert.deepEqual(keyTerms("Tell me about mines in Norland"), ["mine", "norland"]);
  assert.deepEqual(keyTerms("biggest world"), ["biggest", "world"]);
  assert.deepEqual(keyTerms("  "), []);
});

test("the notes a question names are its subjects, in the order asked", () => {
  assert.deepEqual(names("copperite mines in Norland"), ["Copperite", "Norland"]);
  assert.deepEqual(names("NORLAND's copperite"), ["Norland", "Copperite"]);
  assert.deepEqual(names("nothing here"), []);
});

test("the longest name wins, and plurals, initials and short names count", () => {
  assert.deepEqual(names("wind farm in Norland"), ["Wind Farms", "Norland"]);
  assert.deepEqual(names("who runs AMB"), ["Amber Mining (AMB)"]);
  assert.deepEqual(names("amber mining"), ["Amber Mining (AMB)"]);
  assert.deepEqual(names("what if Quell closes"), ["Strait of Quell"]);
  assert.deepEqual(names("rare dust"), ["Rare dust elements"]);
});

test("of two notes with one name, the better connected is meant", () => {
  const two = [{ ...item("topic", "Steam"), path: "a/Steam.md" }, { ...item("topic", "Steam"), path: "b/Steam.md" }];
  assert.equal(subjectsIn("steam", two, (p) => (p.startsWith("b") ? 9 : 1))[0].item.path, "b/Steam.md");
  const alias = [item("topic", "Data Halls"), item("topic", "Norland Data Halls", "", ["Data halls"])];
  assert.equal(subjectsIn("data halls", alias, (p) => (p.startsWith("Norland") ? 99 : 1))[0].item.title, "Data Halls", "a title beats an alias");
});

test("with none named, a title holding every word is what was meant", () => {
  assert.equal(implied(items, keyTerms("why did the Quell dam collapse"))?.item.title, "1999-01-01 Quell dam collapse");
  assert.equal(implied(items, ["quell"]), null);
  assert.equal(implied(items, ["quell", "zebra"]), null);
});

const corpus = (docs: Record<string, string>): TfIdfIndex => {
  const index = new TfIdfIndex();
  for (const [title, body] of Object.entries(docs)) index.setDoc(`${title}.md`, noteTerms({ title, aliases: [], headings: [], tags: [], body }, { minTokenLength: 2 }), 1000);
  return index;
};
const filler = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Filler ${i}`, `unrelated text number${i} padding`]));

test("a note using every word comes before one repeating a single word", () => {
  const index = corpus({ ...filler, Both: "copperite dug in norland", One: "copperite copperite copperite copperite" });
  assert.deepEqual(textHits(index, ["copperite", "norland"]).map((h) => h.path), ["Both.md", "One.md"]);
});

test("another form of the word is found, a different word is not", () => {
  const index = corpus({ ...filler, Said: "the dam collapsed at dawn", Other: "a collar and a colony" });
  assert.deepEqual(textHits(index, ["collapse"]).map((h) => h.path), ["Said.md"]);
  assert.deepEqual(textHits(index, ["zebra"]), []);
  const accents = corpus({ ...filler, Mine: "the Copiapó cave-in", Port: "Damêrdjôg terminus" });
  assert.deepEqual(textHits(accents, keyTerms("Copiapó")).map((h) => h.path), ["Mine.md"]);
  assert.deepEqual(textHits(accents, ["dam"]), [], "an accent does not end a word");
});

const about = (title: string, phrase: string): Subject => ({ item: items.find((i) => i.title === title)!, phrase });
const found = [item("topic", "Tied to both"), item("topic", "Tied to one"), item("topic", "Says it"), ...items];
const itemOf = (path: string) => found.find((i) => i.path === path);
const none: Evidence = { subjects: [], terms: [], named: [], links: [], text: [], alike: [] };

test("asked about two things, a note tied to both comes first, and each says why", () => {
  const link = (path: string, field = "link") => ({ path: `${path}.md`, field, degree: 3 });
  const hits = rank(
    {
      ...none,
      subjects: [about("Copperite", "copperite"), about("Norland", "norland")],
      terms: ["copperite", "norland"],
      links: [[link("Tied to one"), link("Tied to both", "Products"), link("Norland")], [link("Tied to both", "Country")]],
      text: [{ path: "Says it.md", score: 1, terms: ["copperite"] }],
      alike: [[], []],
    },
    itemOf
  );
  assert.equal(hits[0].item.title, "Tied to both");
  assert.deepEqual(hits[0].why, ["Products: Copperite", "Country: Norland"]);
  assert.ok(!hits.some((h) => h.item.title === "Norland"), "the subjects head the page, not the list");
});

test("letters inside another word are not a match, but a misspelling is let through", () => {
  const named = [item("topic", "Zcopy"), item("topic", "Copper")];
  const of = (path: string) => named.find((i) => i.path === path);
  assert.deepEqual(rank({ ...none, terms: ["copy"], named: [named[0]] }, of), []);
  assert.equal(rank({ ...none, terms: ["coper"], named: [named[1]] }, of).length, 1);
});

test("places answer every part of the question they can", () => {
  const place = (title: string, detail: string, frontmatter: Record<string, unknown>, ...links: string[]) => ({
    path: `${title}.md`, name: title.toLowerCase(), detail, frontmatter, fields: new Map([["x", links.map((l) => ({ path: `${l}.md` }))]]),
  });
  const places = [
    place("Pit A", "mine · norland", { Region: "Highmoor" }, "Copperite", "Norland"),
    place("Copperite Works", "smelter · norland", { Region: "Lowmoor" }, "Copperite", "Norland"),
    place("Pit B", "mine · sudland", { note: "near Highmoor" }, "Copperite"),
  ];
  const ask = (subjects: Subject[], terms: string[]) => placesFor(places, subjects, terms).map((p) => p.name);
  const both = [about("Copperite", "copperite"), about("Norland", "norland")];
  assert.deepEqual(ask(both, ["copperite", "mine", "norland"]), ["pit a"]);
  assert.deepEqual(ask(both, ["copperite", "zebra", "norland"]), ["pit a", "copperite works"], "a word no place answers to is passed over");
  assert.deepEqual(ask([], ["highmoor"]), ["pit a"], "a property that says exactly that");
  assert.deepEqual(ask([], ["mine", "works"]), ["pit a", "pit b"], "once the kind is known, a name need not say the rest");
  assert.deepEqual(ask([], ["works"]), ["copperite works"]);
  assert.deepEqual(ask([about("Norland", "norland")], ["norland", "defence", "spending"]), [], "everywhere in Norland is no answer to that");
  assert.deepEqual(ask([], ["zebra"]), []);
});

test("an excerpt is the sentence that answers, in plain words", () => {
  const note = "---\nup: x\n---\n# Copperite\n\nA soft metal found in hills. It is **used** in [[Lamps|lamp]] making by many.\n\n| a | b |\n- [ ] A list line about lamp oil and more";
  assert.equal(excerpt(note, ["lamp", "making"]), "It is used in lamp making by many.");
  assert.equal(excerpt(note, []), "A soft metal found in hills.");
  assert.equal(excerpt("---\nsummary: x\n---\n", ["x"], 220, "The dam gave way"), "The dam gave way");
  assert.equal(excerpt("# Only a heading", ["x"]), "");
  const long = `${"padding words here ".repeat(20)}and then copperite appears ${"with more after it ".repeat(20)}`;
  const cut = excerpt(long, ["copperite"]);
  assert.ok(cut.includes("copperite") && cut.length <= 224 && cut.startsWith("…") && cut.endsWith("…"), cut);
});
