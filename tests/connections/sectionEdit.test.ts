import { strict as assert } from "node:assert";
import { test } from "node:test";
import { appendToSection, containsLink } from "../../src/connections/sectionEdit";

const LINK = "- [[Border Gateway Protocol (BGP)]]";

test("the section is created when it does not exist", () => {
  assert.equal(appendToSection("Some prose.", "Related", LINK), `Some prose.\n\n## Related\n${LINK}\n`);
});

test("an empty note gets a section without a leading blank line", () => {
  assert.equal(appendToSection("", "Related", LINK), `## Related\n${LINK}\n`);
  assert.equal(appendToSection("\n\n  \n", "Related", LINK), `## Related\n${LINK}\n`);
});

test("a note that is only frontmatter keeps it intact", () => {
  const out = appendToSection("---\nup: \"[[Networking]]\"\n---\n", "Related", LINK);
  assert.match(out, /^---\nup: "\[\[Networking\]\]"\n---\n\n## Related\n/);
});

test("appending to an existing section leaves later sections alone", () => {
  const content = ["# Note", "", "## Related", "- [[A]]", "", "## Notes", "trailing prose"].join("\n");
  const out = appendToSection(content, "Related", LINK);
  assert.equal(
    out,
    ["# Note", "", "## Related", "- [[A]]", LINK, "", "## Notes", "trailing prose"].join("\n"),
    "the link lands at the end of Related, above the blank line before the next heading"
  );
});

test("a subheading does not truncate the section", () => {
  const content = ["## Related", "- [[A]]", "### Sub", "- [[B]]", "## Other", "x"].join("\n");
  const out = appendToSection(content, "Related", LINK);
  assert.equal(out, ["## Related", "- [[A]]", "### Sub", "- [[B]]", LINK, "## Other", "x"].join("\n"));
});

test("a section at the end of the file appends at the end", () => {
  const content = ["# Note", "", "## Related", "- [[A]]"].join("\n");
  assert.equal(appendToSection(content, "Related", LINK), ["# Note", "", "## Related", "- [[A]]", LINK].join("\n"));
});

test("an empty section is filled rather than skipped", () => {
  const content = ["## Related", "", "## Other", "x"].join("\n");
  assert.equal(appendToSection(content, "Related", LINK), ["## Related", LINK, "", "## Other", "x"].join("\n"));
});

test("two headings in a row do not swallow the link", () => {
  const content = ["## Related", "## Other", "x"].join("\n");
  assert.equal(appendToSection(content, "Related", LINK), ["## Related", LINK, "## Other", "x"].join("\n"));
});

test("a heading inside a code fence is not a heading", () => {
  const content = ["# Note", "", "```sh", "## Related", "echo hi", "```", "", "prose"].join("\n");
  const out = appendToSection(content, "Related", LINK);
  assert.match(out, /```sh\n## Related\necho hi\n```/, "the fenced text is untouched");
  assert.match(out, /\n## Related\n- \[\[Border Gateway Protocol \(BGP\)\]\]\n$/, "a real section was appended");
});

test("a fenced block inside the section does not end it early", () => {
  const content = ["## Related", "- [[A]]", "```", "## not a heading", "```", "## Other"].join("\n");
  const out = appendToSection(content, "Related", LINK);
  assert.equal(out, ["## Related", "- [[A]]", "```", "## not a heading", "```", LINK, "## Other"].join("\n"));
});

test("heading matching ignores case and surrounding whitespace", () => {
  const content = ["##   related  ", "- [[A]]"].join("\n");
  assert.match(appendToSection(content, "Related", LINK), /- \[\[A\]\]\n- \[\[Border/);
});

test("an existing link is detected in every spelling", () => {
  assert.equal(containsLink("see [[BGP]]", "BGP"), true);
  assert.equal(containsLink("see [[bgp]]", "BGP"), true, "Obsidian links are case-insensitive");
  assert.equal(containsLink("see [[02_Notes/x/BGP|BGP]]", "BGP"), true, "path form");
  assert.equal(containsLink("see [[BGP#Attributes]]", "BGP"), true, "with a subpath");
  assert.equal(containsLink("see [[BGP Peering]]", "BGP"), false, "a different note that starts the same");
  assert.equal(containsLink("BGP is unlinked here", "BGP"), false);
  assert.equal(containsLink("see [[Local Area Networks (LANs)]]", "Local Area Networks (LANs)"), true);
});
