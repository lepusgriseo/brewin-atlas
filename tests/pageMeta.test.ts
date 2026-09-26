import assert from "node:assert/strict";
import test from "node:test";

import { articleFilename, parsePageMeta, publisherFromUrl } from "../src/pageMeta";

const PAGE = `<!doctype html><html><head>
<title>Congo tightens cobalt export quota | Reuters</title>
<meta property="og:title" content="Congo tightens cobalt export quota">
<meta property="og:description" content="Kinshasa said the cap would hold through 2027.">
<meta property="article:published_time" content="2026-08-07T09:14:00Z">
<meta property="og:site_name" content="Reuters">
</head><body>...</body></html>`;

test("prefers the curated Open Graph title over the tab title", () => {
  // The tab title usually carries the publisher and a separator; og:title is the headline.
  const m = parsePageMeta(PAGE);
  assert.equal(m.title, "Congo tightens cobalt export quota");
});

test("falls back to the title tag when there is no Open Graph", () => {
  const m = parsePageMeta("<html><head><title>Just a page</title></head></html>");
  assert.equal(m.title, "Just a page");
});

test("reads description, date and publisher", () => {
  const m = parsePageMeta(PAGE);
  assert.equal(m.description, "Kinshasa said the cap would hold through 2027.");
  assert.equal(m.published, "2026-08-07T09:14:00Z");
  assert.equal(m.siteName, "Reuters");
});

test("copes with the attributes appearing the other way round", () => {
  const html = `<meta content="Reversed headline" property="og:title">`;
  assert.equal(parsePageMeta(html).title, "Reversed headline");
});

test("decodes the entities publishers leave in titles", () => {
  const html = `<meta property="og:title" content="Glencore &amp; Kamoto&#39;s output">`;
  assert.equal(parsePageMeta(html).title, "Glencore & Kamoto's output");
});

test("a page that says nothing returns nulls rather than throwing", () => {
  const m = parsePageMeta("<html><body>no head at all</body></html>");
  assert.deepEqual(m, { title: null, description: null, published: null, siteName: null });
});

test("filenames are dated, trimmed, and stripped of what Obsidian refuses", () => {
  assert.equal(
    articleFilename('Congo: cobalt "quota" up 20% | Reuters', "2026-08-08"),
    "2026-08-08 Congo cobalt quota up 20% Reuters"
  );
  assert.ok(articleFilename("x".repeat(200), "2026-08-08").length < 100);
  assert.equal(articleFilename("///", "2026-08-08"), "2026-08-08 Untitled");
});

test("the publisher can be read off the host when the page does not say", () => {
  assert.equal(publisherFromUrl("https://www.reuters.com/world/x"), "Reuters");
  assert.equal(publisherFromUrl("https://mining.com/y"), "Mining");
  assert.equal(publisherFromUrl("not a url"), null);
});
