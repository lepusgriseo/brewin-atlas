// Only the command line is covered here. Everything else in runner.ts touches
// `child_process` or Obsidian.s Platform, and testing those tests Node, not us.

import assert from "node:assert/strict";
import test from "node:test";

import { buildArgs } from "../src/command";

const BASE = {
  start: "2026-08-15",
  end: "2026-08-22",
  topics: ["cobalt mining"],
  maxArticles: 10,
  outputDir: "/vault/07_Feed",
  extraArgs: [] as string[],
  preset: "",
  feeds: [] as { name: string; url: string }[],
  terms: [] as string[],
  within: [] as string[],
};

test("the command line carries the range, output and cap", () => {
  const args = buildArgs("/s/article_digest.py", BASE);
  assert.equal(args[0], "/s/article_digest.py");
  assert.deepEqual(args.slice(1, 5), ["--start", "2026-08-15", "--end", "2026-08-22"]);
  assert.ok(args.includes("--output-dir") && args.includes("/vault/07_Feed"));
  assert.deepEqual(args.slice(args.indexOf("--max-articles"), args.indexOf("--max-articles") + 2), [
    "--max-articles",
    "10",
  ]);
});

test("each topic is its own argument, never one joined string", () => {
  // argparse's nargs="+" needs them separate, and joining would also be the first
  // step towards building a shell string.
  const args = buildArgs("x.py", { ...BASE, topics: ["cobalt mining", "copper prices"] });
  const at = args.indexOf("--topics");
  assert.deepEqual(args.slice(at + 1, at + 3), ["cobalt mining", "copper prices"]);
});

test("shell metacharacters in a topic stay inert data", () => {
  // The reason this is spawned with an argv array rather than a shell string: as a
  // string, this topic would be a command. As an argument, it is a search term that
  // finds nothing.
  const nasty = '"; rm -rf ~; echo "';
  const args = buildArgs("x.py", { ...BASE, topics: [nasty] });
  assert.ok(args.includes(nasty), "passed through verbatim, unquoted and unsplit");
  assert.equal(args.filter((a) => a === nasty).length, 1);
  assert.ok(!args.some((a) => a.includes("&&") || a.includes("|")), "nothing was concatenated");
});

test("no --topics flag is sent when the list is empty", () => {
  // The script then falls back to config.yaml, which is the documented behaviour.
  assert.ok(!buildArgs("x.py", { ...BASE, topics: [] }).includes("--topics"));
});

test("extra arguments are appended after the topics", () => {
  const args = buildArgs("x.py", { ...BASE, extraArgs: ["--verbose", "--dry-run"] });
  assert.deepEqual(args.slice(-2), ["--verbose", "--dry-run"]);
  assert.ok(args.indexOf("--verbose") > args.indexOf("--topics"));
});

test("a preset's feeds and words are each their own argument", () => {
  const args = buildArgs("x.py", {
    ...BASE,
    preset: "Economics + China",
    feeds: [{ name: "-odd name", url: "https://a.example/rss" }],
    terms: ["interest rate", "--force"],
    within: ["China"],
  });
  assert.ok(args.includes("--preset=Economics + China"));
  assert.ok(args.includes("--feed=-odd name|https://a.example/rss"));
  assert.deepEqual(args.slice(args.indexOf("--terms"), args.indexOf("--terms") + 2), ["--terms", "interest rate"]);
  assert.deepEqual(args.slice(args.indexOf("--also")), ["--also", "China"]);
  assert.ok(!args.includes("--force"));
});

test("without a preset no preset flags are sent", () => {
  assert.ok(!buildArgs("x.py", BASE).some((a) => /^--(preset|feed|terms|also)/.test(a)));
});
