// Feed presets: a note says what to search for on a topic or a country, which feeds to read and which sites count as
// official. No Obsidian imports → unit-testable.
//
// The words end up on the fetch script's command line, so one that starts with "-" is refused: it would be read as
// an option.

export interface Feed {
  name: string;
  url: string;
}

export interface Preset {
  /** The note's name without " preset", which keeps it apart from the country or topic note of the same name. */
  title: string;
  kind: "topic" | "country" | "combined";
  /** Searches of GDELT headlines: all words are required, a phrase is in quotes. */
  queries: string[];
  /** Words an item from a feed or Current events must contain. */
  terms: string[];
  /** …and one of these as well, search results too: the country's words. */
  within: string[];
  feeds: Feed[];
  /** Sites whose own word counts as official. */
  official: string[];
  /** Notes the preset is about, as written. */
  entities: string[];
}

export const MOST_QUERIES = 4;
export const MOST_COMBINED = 6;

const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A list of words, trimmed; null when it is not one. Missing means empty. */
function words(v: unknown): string[] | null {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x.trim() && !x.trim().startsWith("-"))) return null;
  return (v as string[]).map((x) => x.trim());
}

const isHttps = (url: string): boolean => {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
};

/** A preset note's frontmatter; a string says what is wrong with it. */
export function parsePreset(title: string, fm: Record<string, unknown>): Preset | string {
  const kind = fm.preset;
  if (kind !== "topic" && kind !== "country") return "`preset` must be topic or country";
  const queries = words(fm.queries);
  if (!queries?.length || queries.length > MOST_QUERIES) return `give 1 to ${MOST_QUERIES} \`queries\`, none starting with "-"`;
  const terms = words(fm.terms);
  if (!terms) return '`terms` must be a list of words, none starting with "-"';
  const feeds: Feed[] = [];
  if (fm.feeds !== undefined && fm.feeds !== null) {
    if (!Array.isArray(fm.feeds)) return "`feeds` must be a list";
    for (const f of fm.feeds as unknown[]) {
      const name = isMap(f) && typeof f.name === "string" ? f.name.trim() : "";
      const url = isMap(f) && typeof f.url === "string" ? f.url.trim() : "";
      if (!name || name.includes("|") || !url) return "each feed needs a `name` (without \"|\") and a `url`";
      if (!isHttps(url)) return `the feed "${name}" is not an https address`;
      feeds.push({ name, url });
    }
  }
  const sites = words(fm.official)?.map((h) => h.toLowerCase().replace(/^www\./, ""));
  if (!sites || !sites.every((h) => HOST.test(h))) return "`official` must list site names only, such as gov.uk";
  const entities = words(fm.entities);
  if (!entities) return "`entities` must be a list of links";
  return { title: title.replace(/\s+preset$/i, ""), kind, queries, terms, within: kind === "country" ? terms : [], feeds, official: sites, entities };
}

const once = <T>(list: T[], key: (x: T) => string = String): T[] => [...new Map(list.map((x) => [key(x), x])).values()];

/**
 * A topic in one country: the topic's searches, then the country's. What any source finds must also name the country.
 */
export function combine(topic: Preset, country: Preset): Preset {
  return {
    title: `${topic.title} + ${country.title}`,
    kind: "combined",
    queries: once([...topic.queries, ...country.queries]).slice(0, MOST_COMBINED),
    terms: topic.terms,
    within: country.terms,
    feeds: once([...topic.feeds, ...country.feeds], (f) => f.url),
    official: once([...topic.official, ...country.official]),
    entities: once([...topic.entities, ...country.entities]),
  };
}

/** The preset for what is chosen: a topic, a country, both or neither. */
export function chosen(topic: Preset | null, country: Preset | null): Preset | null {
  return topic && country ? combine(topic, country) : (topic ?? country);
}

/** A run starts two days before the preset's last one, to catch late reports; a week back the first time. */
export function fromDate(last: string | undefined, today: string): string {
  const valid = !!last && /^\d{4}-\d{2}-\d{2}$/.test(last) && last <= today;
  const [y, m, d] = (valid ? last : today).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - (valid ? 2 : 7))).toISOString().slice(0, 10);
}
