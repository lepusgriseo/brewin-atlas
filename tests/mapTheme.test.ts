import { strict as assert } from "node:assert";
import { test } from "node:test";

import { isDarkMap, mapThemeIcon, mapThemeLabel, nextMapTheme, parseMapTheme, themeClass } from "../src/mapTheme";

test("a tap goes follow, light, dark and round again", () => {
  assert.deepEqual(["follow", "light", "dark", "follow"].slice(0, 3).map((t) => nextMapTheme(t as never)), ["light", "dark", "follow"]);
});

test("only follow depends on Obsidian, and only a fixed look adds a class", () => {
  assert.equal(isDarkMap("follow", true), true);
  assert.equal(isDarkMap("follow", false), false);
  assert.equal(isDarkMap("light", true), false);
  assert.equal(isDarkMap("dark", false), true);
  assert.deepEqual(["follow", "light", "dark"].map((t) => themeClass(t as never)), [null, "theme-light", "theme-dark"]);
});

test("anything unknown reads as follow, and each mode has a label and an icon", () => {
  assert.equal(parseMapTheme("sepia"), "follow");
  assert.equal(parseMapTheme(undefined), "follow");
  assert.equal(parseMapTheme("dark"), "dark");
  assert.deepEqual(["follow", "light", "dark"].map((t) => mapThemeIcon(t as never)), ["monitor", "sun", "moon"]);
  assert.equal(mapThemeLabel("follow"), "Follow Obsidian");
});
