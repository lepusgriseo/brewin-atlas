import assert from "node:assert/strict";
import test from "node:test";

import { countLinks, pinsLinking } from "../src/pinLinks";
import { Pin } from "../src/types";

const v = (path: string | null) => ({ key: path ?? "x", label: path ?? "x", path });
const pin = (title: string, fields: [string, (string | null)[]][]): Pin => ({
  path: `${title}.md`, title, coord: { lat: 0, lon: 0 }, category: "mine", tags: [],
  fields: new Map(fields.map(([f, list]) => [f, list.map(v)])),
});
const pins = [pin("A", [["Owner", ["Co.md"]], ["Operators", ["Co.md", "Other.md"]]]), pin("B", [["Owner", ["Co.md", null]]])];

test("a place naming a company in two properties is one place", () => {
  assert.deepEqual([...countLinks(pins)], [["Co.md", 2], ["Other.md", 1]]);
  assert.deepEqual(pinsLinking(pins, "Co.md").map((p) => p.title), ["A", "B"]);
});
