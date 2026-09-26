// Pulling the little a web page will tell you about itself. No Obsidian imports, so testable.
//
// This reads meta tags, not article text. Extracting body copy properly is a readability
// problem with a long tail of per-site special cases, and it is not worth solving here because
// Claude reads the page properly anyway. The job is to turn a URL into a stub worth enriching.

export interface PageMeta {
  title: string | null;
  description: string | null;
  published: string | null;
  siteName: string | null;
}

function decodeEntities(text: string): string {
  const named: Record<string, string> = {
    amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", "#x27": "'",
  };
  return text
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
      const key = code.toLowerCase();
      if (named[key]) return named[key];
      if (key.startsWith("#x")) return String.fromCodePoint(parseInt(key.slice(2), 16));
      if (key.startsWith("#")) return String.fromCodePoint(parseInt(key.slice(1), 10));
      return whole;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** Value of the first meta tag matching any of these property or name attributes. */
function meta(html: string, keys: string[]): string | null {
  for (const key of keys) {
    // Attribute order varies by site, so both orderings are tried rather than assumed.
    const patterns = [
      new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']`, "i"),
      new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${key}["']`, "i"),
    ];
    for (const re of patterns) {
      const m = html.match(re);
      if (m?.[1]?.trim()) return decodeEntities(m[1]);
    }
  }
  return null;
}

export function parsePageMeta(html: string): PageMeta {
  // Open Graph first: it is what publishers actually curate, where <title> often carries the
  // site name and a separator as well as the headline.
  const tagTitle = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title =
    meta(html, ["og:title", "twitter:title"]) ?? (tagTitle ? decodeEntities(tagTitle) : null);

  return {
    title,
    description: meta(html, ["og:description", "twitter:description", "description"]),
    published: meta(html, [
      "article:published_time",
      "og:article:published_time",
      "datePublished",
      "publish-date",
      "date",
    ]),
    siteName: meta(html, ["og:site_name", "twitter:site"]),
  };
}

/** A filename that will not upset Obsidian, prefixed with the date for natural ordering. */
export function articleFilename(title: string, today: string): string {
  const clean = title
    .replace(/[\\/:*?"<>|#^[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
  return `${today} ${clean || "Untitled"}`;
}

/** Publisher from a URL host, for the `Source/...` tag when the page does not say. */
export function publisherFromUrl(url: string): string | null {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    const parts = host.split(".");
    if (parts.length < 2) return null;
    // `mining.com` keeps its suffix because it is part of the name; `reuters.co.uk` does not.
    const name = parts[0];
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return null;
  }
}
