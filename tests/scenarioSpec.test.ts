import { strict as assert } from "node:assert";
import { test } from "node:test";

import { Scenario } from "../src/scenario";
import { isScenarioSource, noteName, noteText, parseSpec, specSource } from "../src/scenarioSpec";

test("a block names the scenario and what it is about", () => {
  assert.equal(isScenarioSource("scenario: closure\nsubject: [[X]]"), true);
  assert.equal(isScenarioSource("kind: Port\ncountry: Chile"), false);
  const a = parseSpec("scenario: acquisition\nacquirer: [[Companies/Northwind|Northwind]]\ntarget: [[Southgate]]");
  assert.deepEqual(a, { type: "acquisition", acquirer: { link: "Companies/Northwind", label: "Northwind" }, target: { link: "Southgate", label: "Southgate" } });
  assert.deepEqual(parseSpec("scenario: closure\nsubject: Suez Canal"), { type: "closure", subject: { link: "Suez Canal", label: "Suez Canal" } });
});

test("a block with something missing says what", () => {
  assert.equal(parseSpec("scenario: acquisition\nacquirer: [[A]]"), "an acquisition needs an acquirer and a target");
  assert.equal(parseSpec("scenario: supply"), "a supply needs a subject");
  assert.match(parseSpec("scenario: merger") as string, /unknown scenario "merger"/);
  assert.equal(parseSpec("acquirer: [[A]]"), "no scenario given");
});

test("a spec written out reads back the same", () => {
  for (const source of ["scenario: acquisition\nacquirer: [[A|Alpha]]\ntarget: [[B]]", "scenario: supply\nsubject: [[Mines/Deep|Deep Mine]]"]) {
    const spec = parseSpec(source);
    assert.ok(typeof spec !== "string");
    assert.equal(specSource(spec as never), source);
  }
});

const scenario: Scenario = {
  type: "closure", title: "Suez Canal: is closed or lost", detours: [], show: [],
  facts: [{ text: "A fact.", refs: ["a/B.md"] }], consequences: [], expectations: [], unknowns: ["Something unknown."],
};

test("a saved note has no colon in its name and says it is unverified and modelled", () => {
  assert.equal(noteName(scenario), "Suez Canal is closed or lost");
  const spec = parseSpec("scenario: closure\nsubject: [[Suez Canal]]");
  const md = noteText(spec as never, scenario, "2026-12-20", (p) => `[[${p}]]`);
  assert.match(md, /^---\ntags:\n  - Scenario\ntype: scenario\nscenario: closure\ntrust: unverified/);
  assert.ok(md.includes("```brewin-atlas\nscenario: closure\nsubject: [[Suez Canal]]\n```"));
  assert.ok(md.includes("## Facts") && md.includes("## Unknowns") && md.includes("Worked out on 2026-12-20"));
  assert.equal((md.match(/^# /gm) ?? []).length, 1);
});
