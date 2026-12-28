// Settings shape and defaults. No Obsidian imports → the tests use the real defaults rather
// than a parallel set of magic numbers that drifts out of step. The setting *tab* is in
// settingsTab.ts.

import { CategoryRule, DEFAULT_CATEGORIES } from "./categories";
import { CoOptions } from "./cooccurrence";
import { EntityKind } from "./feedTypes";
import { TrendOptions } from "./trends";
import { CONNECTIONS_DEFAULTS, ConnectionsSettings } from "./connections/settings";
import { PathOptions } from "./connections/types";
import { TIME_FIELD_DEFAULTS, TimeFields } from "./timeline";
import { SavedMapView, cleanViews } from "./mapViews";

/** A bookmarked relations-view state: focus + hop count + spacing + hidden fields, named. */
export interface SavedRelationsView {
  name: string;
  focus: string;
  hops: number;
  ringSpacing: number;
  hiddenFields: string[];
}

/** Folded in from Brewin Intel: one folder the world feed can consider an article's subject. */
export interface EntitySource {
  folder: string;
  kind: EntityKind;
}

/** What the analytics view measures, and how much of each list it shows. */
export interface AnalyticsOptions {
  /**
   * Whether the hierarchy is ignored when measuring structure. On by default, and it is the
   * difference between a real answer and a useless one: `up:` is on nearly every note, so with
   * it counted the vault is one island, nothing is isolated, and every cluster is a folder.
   */
  ignoreHierarchy: boolean;
  /** Folders whose notes are never reported as isolated — standalone by design, like the Dictionary. */
  isolationIgnoreFolders: string[];
  /** Rows per list. */
  rows: number;
  /** A note smaller than this is a stub: frontmatter, a heading, and nothing under it. */
  thinBytes: number;
  /** Untouched for longer than this many days counts as stale. */
  staleDays: number;
  /** Neighbours two notes must share before a missing link between them is worth suggesting. */
  suggestMinShared: number;
  /** Which tab the view opens on — remembered, not user-facing. */
  lastTab: AnalyticsTab;
}

export type AnalyticsTab = "countries" | "structure" | "coverage" | "trust" | "chokepoints" | "links" | "predictions" | "updates" | "news";

/** Folded in from Brewin Intel: the article-fetch subprocess. */
export interface ScriptConfig {
  /** Whether the Fetch articles button appears at all. */
  enabled: boolean;
  /** Vault-relative folder holding the script. */
  folder: string;
  /** Entry point inside that folder. */
  entry: string;
  /** Interpreter, relative to the folder or absolute. Blank finds the venv. */
  python: string;
  maxArticles: number;
  /** How many days back the dialog opens on. */
  defaultDays: number;
  /** Appended verbatim to the command line. */
  extraArgs: string[];
}

export interface BrewinAtlasSettings {
  // ── Scope ──────────────────────────────────────────────────────────────────
  /** Folder scanned for pins. Everything is relative to this. */
  atlasFolder: string;
  /** Frontmatter key holding the coordinates. */
  locationField: string;
  /**
   * Folders scanned for the graph but never for pins — the company register, not places. A
   * note here contributes its own outgoing links as edges (see `buildGraph`'s entity-notes pass),
   * letting the graph follow an ownership chain past the one hop an atlas site's own `Owner:`
   * field reaches. Empty turns the whole behaviour off.
   */
  entityFolders: string[];
  /**
   * Extra folders whose notes also become pins, on top of `atlasFolder`. Same pin rules — a
   * note needs a valid `location:` to draw — but a note here with *no* `location:` field at all
   * is silently ignored rather than flagged, because these folders (countries, filed under
   * their continent) also hold non-place notes: the continent MOCs, sub-region pages, and so
   * on. A malformed coordinate is still reported; only an absent one is tolerated.
   */
  pinFolders: string[];

  // ── Categories ─────────────────────────────────────────────────────────────
  categories: CategoryRule[];

  // ── Facets ─────────────────────────────────────────────────────────────────
  /** Link-valued frontmatter keys offered as filters, in the order the panel shows them. */
  facetFields: string[];

  // ── Graph ──────────────────────────────────────────────────────────────────
  /**
   * How far the hop filter reaches. Two, not one, because a shared operator is two hops:
   * `Tengiz Field → ?chevron → Agbami Field`. At one hop the filter would find nothing.
   */
  defaultHops: number;
  /**
   * A safety valve, not a tuning knob.
   *
   * Bridges are meant to be relationships — a shared country, operator, partner or owner. The
   * largest in this atlas is Australia at 25 places, so at 30 nothing real is currently blocked
   * and the setting exists only to stop a future runaway (a country that accumulates 200 ports)
   * from making the filter answer "everything".
   *
   * It used to do much more work, because tags were bridges too. They are not, any more — see
   * `useTagEdges`. That change is what let this become a guard rather than a compromise.
   */
  hubCutoff: number;
  /** Whether `up:` is followed at all. It points at 05_Resources from all 205 notes, so: no. */
  hierarchyField: string;
  /**
   * Whether two notes sharing a tag count as connected. Off, and it matters.
   *
   * A tag says "these are the same kind of thing"; a `Country` or `Operators` link says "these
   * are about the same thing". Only the second is a connection. With tags on, `#Port` joined all
   * 84 ports and `#OilField` all 56 oil fields, so "connected to Tengiz Field" answered with
   * every oil field in the vault — and the only defence was a cutoff low enough that it also
   * blocked Australia, leaving the 25 Australian places connected to nothing at all.
   *
   * Tags remain a filter in the panel, which is where they were always the right tool.
   */
  useTagEdges: boolean;

  // ── Edges ──────────────────────────────────────────────────────────────────
  edgesEnabled: boolean;
  /**
   * Open the map with no pins: they are drawn once a kind, a country or a focus is chosen (or "Show all pins").
   * On a vault of a quarter of a million pins this saves grouping and drawing them all on every open.
   */
  startEmpty: boolean;
  /**
   * Fields that draw hub-and-spoke edges. Deliberately excludes `Country`: at 149 notes it
   * would cover the map in spokes while telling the user what the pin's position already does.
   */
  edgeFields: string[];
  /** Groups larger than this are a category, not a connection, and are not drawn. */
  edgeMaxGroup: number;

  // ── Map ────────────────────────────────────────────────────────────────────
  tilesEnabled: boolean;
  tileUrl: string;
  /** On a dark map, darken the street tiles to match. Off for a tile server whose tiles are already dark. */
  darkenTiles: boolean;
  tileAttribution: string;
  /**
   * Sent with every tile request. The OSM tile policy requires "a clear, unique User-Agent
   * string that names your app" and blocks generic library defaults, which is why tiles are
   * fetched through `requestUrl` rather than a plain <img> that cannot set headers.
   */
  tileUserAgent: string;
  /** Keep the tiles looked at on this device, up to this many megabytes. */
  tileCache: boolean;
  tileCacheMb: number;
  /** The user says their tile server allows saving whole areas. Never enough for OpenStreetMap's own (tiles.ts). */
  tileSaving: boolean;
  skeletonEnabled: boolean;
  /**
   * Each kind of route drawn under the pins, by kind id (see ROUTE_LAYER_DEFAULTS): shown or not, and the GeoJSON
   * file it comes from — one feature per route, naming its note in `properties.note`, built by a script outside
   * the plugin. Switched from the filter panel too.
   */
  routeLayers: Record<string, RouteLayerSetting>;
  /** Draw every airline route, not only the tapped airport's. */
  allAirRoutes: boolean;
  clusterEnabled: boolean;
  /** Pixel radius within which pins merge into a count badge. */
  clusterRadius: number;

  // ── Writes ─────────────────────────────────────────────────────────────────
  // Pins can't be dragged (there used to be a `dragToMove` switch): moving one is "Move pin…" on
  // its right-click menu, which writes nothing until Save.
  /** Searched for `<Kind> Template.md` when a new place is created. */
  templateFolder: string;

  // ── Housekeeping ───────────────────────────────────────────────────────────
  /**
   * Set when the user chose to keep Brewin Links and Brewin Intel running alongside Atlas, so the
   * offer to switch them off is not repeated. (The map's position is per device, in local
   * storage: written here it rode along with every sync and clobbered settings changed elsewhere.)
   */
  legacyPluginsKept: boolean;

  // ── Home ───────────────────────────────────────────────────────────────────
  /** Land on the stats homepage when the view opens, rather than straight on the map. */
  showHomeOnOpen: boolean;

  // ── Saved map views ────────────────────────────────────────────────────────
  /** Named layer sets and areas, in the order their chips are shown. */
  mapViews: SavedMapView[];
  /** Show the saved views' chips over the map; the home screen always lists them. */
  mapViewChips: boolean;

  // ── Time slider ────────────────────────────────────────────────────────────
  timeSlider: boolean;
  /** Families of layers (layers.ts) switched off altogether: false leaves their pins and routes out. */
  layerFamilies: Record<string, boolean>;
  /** The properties that say when a place began and ended, first match wins. */
  timeFields: TimeFields;

  // ── Relations view ─────────────────────────────────────────────────────────
  /** Last-used ring count, remembered independently of the map's own hop filter. */
  relationsHops: number;
  /** Whether the relations view re-centres on whatever note is open, like the map's own toggle. */
  relationsFollowActive: boolean;
  /**
   * World units between one ring and the next. Zooming scales node *and* label together, so it
   * cannot relieve a crowded ring — the labels are exactly as cramped relative to each other at
   * any zoom level. This is the actual "give me more room" lever: it changes the layout itself.
   */
  relationsRingSpacing: number;
  /** "Hide bridge nodes" — collapse shared operators/fields/tags into a direct line between the
   *  real notes they join, rather than drawing them as their own dot on the ring. */
  relationsDeclutter: boolean;
  /** Draw a bounding box behind every field present, in that field's own colour. */
  relationsShowGroups: boolean;
  /** Bookmarked focus + hop count + spacing + hidden-field combinations, named by the user. */
  relationsSavedViews: SavedRelationsView[];

  // ── World feed (folded in from Brewin Intel) ────────────────────────────────
  /** Where Claude writes articles, and where the dashboard reads them from. */
  feedFolder: string;
  /** Folders whose notes can be the subject of an article, narrowest first. */
  entitySources: EntitySource[];
  /** A note carrying this tag is on the watchlist. */
  watchTag: string;
  /** Frontmatter key on an article listing what it is about. */
  entityField: string;
  /** Tag prefix identifying the publisher, as in `Source/Reuters`. */
  sourceTagPrefix: string;
  trends: TrendOptions;
  cooccurrence: CoOptions;
  /** Silence longer than this puts a watched entity in the quiet list. */
  quietAfterDays: number;
  /** How far back a briefing request asks Claude to look. */
  briefingDays: number;
  /** How many articles the feed section shows before asking. */
  feedRows: number;
  /** Where feed digests are written. Blank means a Digests folder inside the feed folder. */
  digestFolder: string;
  /** Write last week's digest when Obsidian opens, if the week had articles and it isn't written yet. */
  digestAuto: boolean;
  /** The guide to the five views has been dismissed. */
  guideSeen: boolean;
  script: ScriptConfig;

  /**
   * Folders whose notes make up the world graph the relations view, map filter and analytics
   * read. Every link out of them to a note elsewhere becomes a bridge rather than a node.
   */
  worldFolders: string[];
  /** The note whose yaml blocks list the relation types, by name. */
  relationsNote: string;
  /** The note whose yaml blocks give the half-lives, by name. */
  trustNote: string;
  /** The note whose yaml block lists every source, by name. */
  sourcesNote: string;
  /** The folder of population.json, gdp.json and former.json, read by a country note's charts. Empty: none are drawn. */
  countryFiguresFolder: string;
  /** Where approved events are written; empty for an Events folder inside the feed folder. */
  eventsFolder: string;
  /** The folder of playbook notes, which say what tends to follow an event. Empty: none are used. */
  playbooksFolder: string;
  /** Where "Save as note" writes a scenario. Empty: saving is off. */
  scenariosFolder: string;
  /** The folder of feed preset notes: what to fetch for a topic or a country. Empty: none are offered. */
  presetsFolder: string;
  /** The end date of each feed preset's last good run, by preset title. */
  presetRuns: Record<string, string>;
  /** The Ollama model "Ask Atlas" uses, such as qwen3.5:9b. Empty: asking is off. */
  ollamaModel: string;
  /** Also have the Ollama model read articles for changes the rules miss. */
  feedUseModel: boolean;
  /** Where Ollama listens. Only this computer is accepted. */
  ollamaUrl: string;
  /** Where "Ask Atlas" saves an answer. Empty: saving is off. */
  questionsFolder: string;
  /** Proposals already approved or rejected, so they are not offered again. */
  proposalDecisions: Record<string, "approved" | "rejected">;
  /** Claims applied or rejected: claim key → the newest report's date then. */
  claimDecisions: Record<string, string>;
  /** The note whose yaml lists each lifecycle state's spellings, by name. */
  lifecycleNote: string;
  /** A bridge (missing or out-of-scope note) cited by more world notes than this joins nothing. */
  worldDanglingHubThreshold: number;
  /**
   * How the relations view's "Compare with…" weighs routes across the world graph. A separate
   * block from the whole-vault finder's because the hubs are different notes: `Days` and
   * `Books` are not in the world, while the folder indexes of 05_Resources are.
   */
  worldPath: PathOptions;
  analytics: AnalyticsOptions;
  /** The whole-vault link finder, formerly the Brewin Links plugin's own settings. */
  connections: ConnectionsSettings;
  /** Bumped when a release needs `migrateSettings` to reshape an older `data.json`. */
  settingsVersion: number;
}

export const SETTINGS_VERSION = 6;

/**
 * Compare's defaults, tuned on the real world graph (1,991 notes, 2026-09-21).
 *
 * The blocklist holds the folder indexes, the notes that link everything under them. The graded
 * hub penalty does not stop them on its own: `05_Resources` has degree 386, and a 3-hop route
 * through it (`Era VIII ↑ World History ↑ 05_Resources ↓ Artificial Intelligence`) still cost
 * less than any route through real content. Six hops keeps a search quick: on five sample pairs
 * it took ≤ 0.2 s, against 1.4 s at 8 hops. The extra routes found at 8 were meanders through
 * Commodities and Inflation that nobody would read as a relation.
 */
export const WORLD_PATH_DEFAULTS: PathOptions = {
  maxHops: 6,
  maxPaths: 5,
  hubPenaltyEnabled: CONNECTIONS_DEFAULTS.hubPenaltyEnabled,
  hubSoftDegree: CONNECTIONS_DEFAULTS.hubSoftDegree,
  hubExponent: CONNECTIONS_DEFAULTS.hubExponent,
  excludedHubNotes: [],
  costUp: CONNECTIONS_DEFAULTS.costUp,
  costLink: CONNECTIONS_DEFAULTS.costLink,
  costFrontmatter: CONNECTIONS_DEFAULTS.costFrontmatter,
  costDanglingHalfEdge: CONNECTIONS_DEFAULTS.costDanglingHalfEdge,
  costTagHalfEdge: CONNECTIONS_DEFAULTS.costTagHalfEdge,
};

/**
 * Analytics defaults, measured on the real vault (2026-09-23).
 *
 * The Dictionary is ignored for isolation because its 138 word notes are standalone by design —
 * they are the single largest group of "isolated" notes and reporting them would bury the 62
 * company stubs in the Entities folder, which really are a gap.
 */
export const ANALYTICS_DEFAULTS: AnalyticsOptions = {
  ignoreHierarchy: true,
  isolationIgnoreFolders: [],
  rows: 12,
  thinBytes: 400,
  staleDays: 365,
  suggestMinShared: 3,
  lastTab: "structure",
};

/** One kind of route drawn under the pins: shown or not, and its route file. */
export interface RouteLayerSetting {
  enabled: boolean;
  path: string;
}

/** Route files are not shipped with the plugin: each kind is off until you point it at a GeoJSON file. */
const ROUTES = "Atlas/Routes";

/**
 * The kinds of route, in drawing order (the first lies lowest), with their switch labels and default files. How each
 * is drawn and what its card says live in routeLayer.ts, keyed by the same ids.
 */
export const ROUTE_LAYERS: { id: string; label: string; path: string }[] = [
  { id: "sealanes", label: "Shipping lanes", path: `${ROUTES}/Shipping lanes.geojson` },
  { id: "shipping", label: "Shipping routes", path: `${ROUTES}/Trade routes.geojson` },
  { id: "flights", label: "Airline routes", path: `${ROUTES}/Airline routes` },
  { id: "railnet", label: "Railways", path: `${ROUTES}/Railways` },
  { id: "rail", label: "Resource railways", path: `${ROUTES}/Railway routes.geojson` },
  { id: "power", label: "Subsea power cables", path: `${ROUTES}/Power cable routes.geojson` },
  { id: "oil", label: "Oil pipelines", path: `${ROUTES}/Oil pipeline routes.geojson` },
  { id: "gas", label: "Gas pipelines", path: `${ROUTES}/Gas pipeline routes.geojson` },
  { id: "cables", label: "Submarine cable routes", path: `${ROUTES}/Cable routes.geojson` },
];

export function routeLayerDefaults(): Record<string, RouteLayerSetting> {
  return Object.fromEntries(ROUTE_LAYERS.map((l) => [l.id, { enabled: false, path: l.path }]));
}

export const DEFAULT_SETTINGS: BrewinAtlasSettings = {
  atlasFolder: "Atlas",
  locationField: "location",
  entityFolders: [],
  pinFolders: [],

  categories: DEFAULT_CATEGORIES,

  // `Products` is what a place yields — copper, cobalt, coking coal. It belongs near the front:
  // for half the atlas it is the most interesting thing about the note.
  facetFields: ["Country", "Products", "Operators", "Partners", "Owner", "Currency", "Networks now", "Networks 2012", "Served by"],

  defaultHops: 2,
  hubCutoff: 60,
  hierarchyField: "up",
  useTagEdges: false,

  edgesEnabled: false,
  startEmpty: false,
  edgeFields: ["Operators", "Partners", "Owner"],
  edgeMaxGroup: 25,

  tilesEnabled: true,
  tileUrl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  darkenTiles: true,
  tileAttribution: "© OpenStreetMap contributors",
  tileUserAgent: "BrewinAtlas (Obsidian plugin; +https://github.com/lepusgriseo/brewin-atlas)",
  tileCache: true,
  tileCacheMb: 100,
  tileSaving: false,
  skeletonEnabled: true,
  routeLayers: routeLayerDefaults(),
  allAirRoutes: false,
  clusterEnabled: true,
  clusterRadius: 44,

  templateFolder: "Templates",

  legacyPluginsKept: false,

  showHomeOnOpen: true,

  mapViews: [],
  mapViewChips: true,

  timeSlider: true,
  layerFamilies: {},
  timeFields: { start: [...TIME_FIELD_DEFAULTS.start], end: [...TIME_FIELD_DEFAULTS.end] },

  relationsHops: 2,
  relationsFollowActive: false,
  relationsRingSpacing: 110,
  relationsDeclutter: false,
  relationsShowGroups: true,
  relationsSavedViews: [],

  feedFolder: "Feed",
  entitySources: [{ folder: "Atlas", kind: "place" }],
  watchTag: "Watch",
  entityField: "Entities",
  sourceTagPrefix: "Source",

  trends: {
    // A week is what "since I last looked" usually means, measured against the month before it.
    recentDays: 7,
    baselineDays: 30,
    // Two, not one: a single article is an event, and calling it a trend would fill the panel
    // with every entity that appeared once.
    minRecent: 2,
  },

  cooccurrence: {
    minShared: 2,
    // A subject in more than half the feed describes the feed, not a connection within it.
    maxUbiquity: 0.5,
    // ...but only once there is enough feed for a share to be a share at all.
    minTotalForUbiquity: 10,
    maxArity: 12,
    maxPairs: 8,
  },

  quietAfterDays: 21,
  briefingDays: 14,
  feedRows: 12,
  digestFolder: "",
  digestAuto: false,
  guideSeen: false,

  // Your own article-digest script, run on the desktop app. Not shipped with the plugin, so off by default.
  script: {
    enabled: false,
    folder: "Scripts/article_digest",
    entry: "article_digest.py",
    // Blank means "find the virtualenv", which is right on every platform.
    python: "",
    maxArticles: 10,
    defaultDays: 7,
    extraArgs: [],
  },

  worldFolders: ["Atlas", "Feed"],
  relationsNote: "Schema Relations",
  trustNote: "Schema Trust",
  sourcesNote: "Sources",
  countryFiguresFolder: "05_Resources/Geography/Countries/_data",
  eventsFolder: "",
  playbooksFolder: "",
  scenariosFolder: "",
  presetsFolder: "00_Systems/Feed Presets",
  presetRuns: {},
  ollamaModel: "",
  feedUseModel: false,
  ollamaUrl: "http://localhost:11434",
  questionsFolder: "",
  proposalDecisions: {},
  claimDecisions: {},
  lifecycleNote: "Schema Lifecycle",
  worldDanglingHubThreshold: 60,
  worldPath: { ...WORLD_PATH_DEFAULTS, excludedHubNotes: [...WORLD_PATH_DEFAULTS.excludedHubNotes] },
  analytics: { ...ANALYTICS_DEFAULTS, isolationIgnoreFolders: [...ANALYTICS_DEFAULTS.isolationIgnoreFolders] },
  connections: { ...CONNECTIONS_DEFAULTS },
  settingsVersion: SETTINGS_VERSION,
};

/**
 * Bring a loaded `data.json` up to date. Pure, so it can be tested against a copy of the real file.
 *
 * `legacyConnections` is the old Brewin Links plugin's own `data.json`, read by the caller when
 * this vault has never stored a `connections` block — so the link finder keeps its hub list,
 * excluded folders and weights instead of silently reverting to defaults.
 */
export function migrateSettings(
  loaded: Partial<BrewinAtlasSettings> | null,
  legacyConnections: Partial<ConnectionsSettings> | null
): BrewinAtlasSettings {
  const merged: BrewinAtlasSettings = Object.assign({}, DEFAULT_SETTINGS, loaded ?? {});
  const fromVersion = loaded?.settingsVersion ?? 1;
  // Version 2 widened the graph from ~960 places and companies to every note in 05_Resources,
  // where section hubs carry hundreds of links. A cutoff of 30 — the old default, so never chosen
  // by hand — would now stop the relations view at ordinary topic hubs; 60 stops only the real ones.
  if (fromVersion < 2 && merged.hubCutoff === 30) merged.hubCutoff = 60;
  const connections = loaded?.connections ?? legacyConnections ?? {};
  merged.connections = { ...CONNECTIONS_DEFAULTS, ...connections };
  merged.presetRuns = { ...(loaded?.presetRuns ?? {}) };
  // Version 6 searches inside notes: forty words was enough to compare two notes, and too few to find one by.
  if (fromVersion < 6 && merged.connections.maxTermsPerNote === 40) merged.connections.maxTermsPerNote = CONNECTIONS_DEFAULTS.maxTermsPerNote;
  // "AI Prompts" moved into 00_Systems in the 2026-09 vault restructure.
  merged.connections.excludedFolders = merged.connections.excludedFolders.map((f) =>
    f === "AI Prompts" ? "00_Systems/AI Prompts" : f
  );
  // Merged key by key, so a file saved before a new route setting existed still gets its default.
  merged.worldPath = {
    ...WORLD_PATH_DEFAULTS,
    excludedHubNotes: [...WORLD_PATH_DEFAULTS.excludedHubNotes],
    ...(loaded?.worldPath ?? {}),
  };
  // Route layers merge by kind, so a file saved before a kind existed still gets it. Before 1.10 the two kinds
  // there were had their own keys; carry the user's choices across and drop the keys.
  const legacyRoutes = (loaded ?? {}) as Partial<Record<"cablesEnabled" | "cableRoutesPath" | "gasEnabled" | "gasRoutesPath", unknown>>;
  merged.routeLayers = routeLayerDefaults();
  for (const [id, saved] of Object.entries(loaded?.routeLayers ?? {})) {
    if (merged.routeLayers[id] && saved) merged.routeLayers[id] = { ...merged.routeLayers[id], ...saved };
  }
  if (typeof legacyRoutes.cablesEnabled === "boolean") merged.routeLayers.cables.enabled = legacyRoutes.cablesEnabled;
  if (typeof legacyRoutes.cableRoutesPath === "string" && legacyRoutes.cableRoutesPath) merged.routeLayers.cables.path = legacyRoutes.cableRoutesPath;
  if (typeof legacyRoutes.gasEnabled === "boolean") merged.routeLayers.gas.enabled = legacyRoutes.gasEnabled;
  if (typeof legacyRoutes.gasRoutesPath === "string" && legacyRoutes.gasRoutesPath) merged.routeLayers.gas.path = legacyRoutes.gasRoutesPath;
  for (const k of ["cablesEnabled", "cableRoutesPath", "gasEnabled", "gasRoutesPath"]) delete (merged as unknown as Record<string, unknown>)[k];
  // Categories are stored in data.json, so a list saved before a category existed keeps the map
  // from ever seeing it — the live file still held nine when Logistics and Country had been in the
  // code for months, which quietly greyed out every pin of both. Merge by id: anything the user
  // changed is kept exactly, anything new is added in its default position.
  const savedCategories = loaded?.categories;
  if (savedCategories && savedCategories.length > 0) {
    const byId = new Map(savedCategories.map((c) => [c.id, c]));
    merged.categories = DEFAULT_CATEGORIES.map((d) => {
      const saved = byId.get(d.id);
      if (!saved) return d;
      // Colour and icon are presentation, and there is no editor for either — they exist only in
      // the code. So a saved category keeps what the user can actually change (its label, tags and
      // folders) and always takes the current palette, which is how a re-stepped colour reaches an
      // installed plugin at all.
      return { ...saved, colour: d.colour, icon: d.icon };
    }).concat(savedCategories.filter((c) => !DEFAULT_CATEGORIES.some((d) => d.id === c.id)));
  }
  merged.analytics = {
    ...ANALYTICS_DEFAULTS,
    isolationIgnoreFolders: [...ANALYTICS_DEFAULTS.isolationIgnoreFolders],
    ...(loaded?.analytics ?? {}),
  };
  // Version 3: "connections" became "all connections". The map now lights up a tapped pin's own
  // connections and keeps the rest clean, so a switch left on under the old meaning would bring
  // back the cobweb the change exists to remove.
  if (fromVersion < 3) merged.edgesEnabled = false;
  // Version 4: mobile masts filter by network. The facet list is saved whole, so a file from before them would never
  // offer the two fields; add them once, at the end, and leave the rest of the user's list as it was.
  const savedFacets = loaded?.facetFields;
  if (fromVersion < 4 && Array.isArray(savedFacets)) {
    merged.facetFields = [...savedFacets];
    for (const f of ["Networks now", "Networks 2012"]) if (!merged.facetFields.includes(f)) merged.facetFields.push(f);
  }
  // Version 5: stations filter by the operators whose trains call there.
  if (fromVersion < 5 && fromVersion >= 1) {
    const facets = Array.isArray(merged.facetFields) ? [...merged.facetFields] : [];
    if (!facets.includes("Served by")) facets.push("Served by");
    merged.facetFields = facets;
  }
  // The viewport moved to per-device local storage (main.ts copies it across before this runs).
  const legacy = merged as Partial<Record<"lastCentre" | "lastZoom" | "dragToMove", unknown>>;
  delete legacy.lastCentre;
  delete legacy.lastZoom;
  // Dragging pins was removed outright after pans that clipped a pin moved two data centres.
  delete legacy.dragToMove;
  merged.mapViews = cleanViews(loaded?.mapViews);
  merged.mapViewChips = loaded?.mapViewChips !== false;
  // Someone who already has settings already knows the views.
  merged.guideSeen = loaded ? loaded.guideSeen !== false : false;
  merged.digestAuto = loaded?.digestAuto === true;
  merged.digestFolder = typeof loaded?.digestFolder === "string" ? loaded.digestFolder : "";
  merged.tileCache = loaded?.tileCache !== false;
  merged.tileCacheMb = Number.isFinite(loaded?.tileCacheMb) ? Math.max(10, Math.min(2000, loaded!.tileCacheMb!)) : DEFAULT_SETTINGS.tileCacheMb;
  merged.tileSaving = loaded?.tileSaving === true;
  // Only the ones that are off are worth keeping.
  merged.layerFamilies = Object.fromEntries(Object.entries(loaded?.layerFamilies ?? {}).filter(([, on]) => on === false));
  merged.timeSlider = loaded?.timeSlider !== false;
  const list = (v: unknown, fallback: string[]) => {
    const names = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];
    return names.length > 0 ? names : [...fallback];
  };
  merged.timeFields = {
    start: list(loaded?.timeFields?.start, TIME_FIELD_DEFAULTS.start),
    end: list(loaded?.timeFields?.end, TIME_FIELD_DEFAULTS.end),
  };
  merged.settingsVersion = SETTINGS_VERSION;
  return merged;
}
