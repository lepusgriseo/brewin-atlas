import { App, Notice, PluginSettingTab, SettingDefinitionItem, SettingDefinitionPage } from "obsidian";
import { Defs, Heading, grouped, heading, note, settingRow } from "./settingDefs";

import { DEFAULT_CATEGORIES } from "./categories";
import type BrewinAtlasPlugin from "./main";
import { ConnectionsSettingsSection } from "./connections/connectionsSettingsTab";
import { LAYER_FAMILIES, familyOfKind, familyOfRoute } from "./layers";
import { DEFAULT_SETTINGS, ROUTE_LAYERS } from "./settings";
import { TIME_FIELD_DEFAULTS } from "./timeline";

const FAMILY_EMOJI: Record<string, string> = { energy: "⚡", internet: "🛰️", transport: "🚢", industry: "⛏️", megaliths: "🗿", places: "🏳️" };

/** Comma-separated text ⇄ string[], trimming and dropping blanks. */
function parseList(text: string): string[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export class BrewinAtlasSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private plugin: BrewinAtlasPlugin
  ) {
    super(app, plugin);
  }

  private async save(): Promise<void> {
    await this.plugin.saveSettings();
    this.plugin.invalidate();
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    const s = this.plugin.settings;
    const page = (name: string, desc: string, items: Defs, displayValue?: () => string): SettingDefinitionPage => ({
      type: "page",
      name,
      desc,
      ...(displayValue ? { displayValue } : {}),
      items: grouped(items),
    });
    const onlyWhen = (items: Defs, on: () => boolean): Defs => items.map((d) => (d instanceof Heading ? d : { ...d, visible: on }));
    // A page with a switch on top, and the rest shown only while it is on.
    const switched = (title: string, desc: string, switchName: string, switchDesc: string, on: () => boolean, set: (v: boolean) => void, rest: Defs): SettingDefinitionPage => {
      const sw = settingRow(switchName, switchDesc, (sr) => sr.addToggle((t) =>
        t.setValue(on()).onChange(async (v) => {
          set(v);
          await this.save();
          this.update();
        })
      ));
      return page(title, desc, [sw, ...onlyWhen(rest, on)], () => (on() ? "On" : "Off"));
    };
    const feature = (key: "timeSlider" | "mapViewChips" | "tileCache", title: string, desc: string, switchDesc: string, rest: Defs): SettingDefinitionPage =>
      switched(title, desc, title.replace(/^\S+\s/, ""), switchDesc, () => s[key], (v) => (s[key] = v), rest);

    const general = [
      page("📁 Notes", "Which notes are places, companies and topics.", [
        note("A place is a note with coordinates in its properties. The plugin reads your notes and writes to one only when you add or move a place, or insert a link."),
        settingRow("Atlas folder", "Notes in this folder and below appear on the map.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(DEFAULT_SETTINGS.atlasFolder)
            .setValue(s.atlasFolder)
            .onChange(async (v) => {
              s.atlasFolder = v.trim() || DEFAULT_SETTINGS.atlasFolder;
              await this.save();
            })
      )),
        settingRow("Coordinate field", "The property holding a place's latitude and longitude, as in 51.5, -0.12.", (sr) => sr.addText((t) =>
          t.setValue(s.locationField).onChange(async (v) => {
            s.locationField = v.trim() || DEFAULT_SETTINGS.locationField;
            await this.save();
          })
      )),
        settingRow("Pin folders", "Other folders whose notes become pins when they have coordinates: countries pinned at their capitals, say. Notes there without any are left alone.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(DEFAULT_SETTINGS.pinFolders.join(", "))
            .setValue(s.pinFolders.join(", "))
            .onChange(async (v) => {
              s.pinFolders = parseList(v);
              await this.save();
            })
      )),
        settingRow("Company folders", "Company notes, followed to say who owns whom but never drawn as pins. Empty turns this off.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(DEFAULT_SETTINGS.entityFolders.join(", "))
            .setValue(s.entityFolders.join(", "))
            .onChange(async (v) => {
              s.entityFolders = parseList(v);
              await this.save();
            })
      )),
        settingRow("World folders", "Comma-separated. Every note in these is in search, Relations and Analytics, and counts for the map's connection filter.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(DEFAULT_SETTINGS.worldFolders.join(", "))
            .setValue(s.worldFolders.join(", "))
            .onChange(async (v) => {
              const list = parseList(v);
              s.worldFolders = list.length > 0 ? list : [...DEFAULT_SETTINGS.worldFolders];
              await this.save();
            })
      )),
        settingRow("Relation types note", "The note whose yaml blocks list the relation types. Rebuild the relation index after editing it.", (sr) => sr.addText((t) =>
          t.setValue(s.relationsNote).onChange(async (v) => {
            s.relationsNote = v.trim();
            await this.plugin.saveSettings();
          }))),
        settingRow("Trust rules note", "The note whose yaml blocks say how long each kind of fact stays fresh.", (sr) => sr.addText((t) =>
          t.setValue(s.trustNote).onChange(async (v) => {
            s.trustNote = v.trim();
            await this.plugin.saveSettings();
          }))),
        settingRow("Sources note", "The note whose yaml block lists every source, with the date its facts were true and how often to look at it again. Cards and the Trust tab use it to say how old a record is.", (sr) => sr.addText((t) =>
          t.setValue(s.sourcesNote).onChange(async (v) => {
            s.sourcesNote = v.trim();
            await this.plugin.saveSettings();
          }))),
        settingRow("Country figures folder", "Holds population.json, gdp.json and former.json, which a country note's charts are drawn from. Empty: none are drawn.", (sr) => sr.addText((t) =>
          t.setValue(s.countryFiguresFolder).onChange(async (v) => {
            s.countryFiguresFolder = v.trim();
            this.plugin.countries.drop();
            await this.plugin.saveSettings();
          }))),
        settingRow("Events folder", "Where events approved from the feed are written, in a folder for each year. Empty: Events, inside the feed folder.", (sr) => sr.addText((t) =>
          t.setValue(s.eventsFolder).onChange(async (v) => {
            s.eventsFolder = v.trim();
            await this.plugin.saveSettings();
          }))),
        settingRow("Playbooks folder", "The notes that say what tends to follow an event. 'What if…' checks them and counts how often each held in your events. Empty: none are used.", (sr) => sr.addText((t) =>
          t.setValue(s.playbooksFolder).onChange(async (v) => {
            s.playbooksFolder = v.trim();
            await this.plugin.saveSettings();
          }))),
        settingRow("Feed presets folder", "The notes that say what to fetch for a topic or a country. Empty: none are offered.", (sr) => sr.addText((t) =>
          t.setValue(s.presetsFolder).onChange(async (v) => {
            s.presetsFolder = v.trim();
            await this.plugin.saveSettings();
          }))),
        settingRow("Scenarios folder", "Where 'Save as note' writes a 'What if…' answer. Empty: saving is off.", (sr) => sr.addText((t) =>
          t.setValue(s.scenariosFolder).onChange(async (v) => {
            s.scenariosFolder = v.trim();
            await this.plugin.saveSettings();
          }))),
        settingRow("Ollama model", "The local model 'Ask Atlas' writes its answers with, as Ollama names it (qwen3.5:9b). Empty: asking is off. Computer only.", (sr) => sr.addText((t) =>
          t.setValue(s.ollamaModel).onChange(async (v) => {
            s.ollamaModel = v.trim();
            await this.plugin.saveSettings();
          }))),
        settingRow("Read the feed with the model", "Feed: review proposed changes also has the Ollama model read the newest 40 articles, one at a time, which takes a minute or two. Off by default.", (sr) => sr.addToggle((t) =>
          t.setValue(s.feedUseModel).onChange(async (v) => {
            s.feedUseModel = v;
            await this.plugin.saveSettings();
          }))),
        settingRow("Ollama address", "Where Ollama listens. Only this computer is accepted (localhost or 127.0.0.1); the question and the evidence never leave it.", (sr) => sr.addText((t) =>
          t.setValue(s.ollamaUrl).onChange(async (v) => {
            s.ollamaUrl = v.trim();
            await this.plugin.saveSettings();
          }))),
        settingRow("Questions folder", "Where 'Ask Atlas' saves an answer, as an unverified note with the evidence it was given. Empty: saving is off.", (sr) => sr.addText((t) =>
          t.setValue(s.questionsFolder).onChange(async (v) => {
            s.questionsFolder = v.trim();
            await this.plugin.saveSettings();
          }))),
        settingRow("Lifecycle note", "The note whose yaml lists which status spellings mean which lifecycle state.", (sr) => sr.addText((t) =>
          t.setValue(s.lifecycleNote).onChange(async (v) => {
            s.lifecycleNote = v.trim();
            await this.plugin.saveSettings();
          }))),
        settingRow("Template folder", "Searched for a note named after the kind, as in Port Template, when you add a place.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(DEFAULT_SETTINGS.templateFolder)
            .setValue(s.templateFolder)
            .onChange(async (v) => {
              s.templateFolder = v.trim() || DEFAULT_SETTINGS.templateFolder;
              await this.save();
            })
      )),
        settingRow("Check the data", "List notes with missing, blank or impossible coordinates, broken tags, or no category.", (sr) => sr.addButton((b) =>
          b.setButtonText("Health report").onClick(() => this.plugin.showHealthReport())
      )),
      ], () => s.atlasFolder),
      page("🗺️ Map", "What it opens on, and what is under the pins.", [
        settingRow("Show homepage on open", "Open on the home screen rather than straight on the map. The home button always gets you back to it.", (sr) => sr.addToggle((t) =>
          t.setValue(s.showHomeOnOpen).onChange(async (v) => {
            s.showHomeOnOpen = v;
            await this.save();
          })
      )),
        settingRow("Start with no pins", "Open the map empty and draw pins once you switch a layer on or choose a filter: quicker with a great many places.", (sr) => sr.addToggle((t) =>
          t.setValue(s.startEmpty).onChange(async (v) => {
            s.startEmpty = v;
            await this.save();
          })
      )),
        settingRow("Group nearby pins", "Merge pins that would overlap into a numbered badge.", (sr) => sr.addToggle((t) =>
          t.setValue(s.clusterEnabled).onChange(async (v) => {
            s.clusterEnabled = v;
            await this.save();
          })
      )),
        settingRow("Load map tiles", "Fetch street-level tiles when online. Turn off to use only the offline world map.", (sr) => sr.addToggle((t) =>
          t.setValue(s.tilesEnabled).onChange(async (v) => {
            s.tilesEnabled = v;
            await this.save();
          })
      )),
        settingRow("Darken tiles on a dark map", "A dark map darkens the street tiles to match. Turn off if your tile server already serves dark tiles.", (sr) => sr.addToggle((t) =>
          t.setValue(s.darkenTiles).onChange(async (v) => {
            s.darkenTiles = v;
            await this.save();
          })
      )),
        settingRow("Tile server", "Tiles are fetched one viewport at a time with a named User-Agent, as OpenStreetMap's usage policy requires. Do not point this at a server that forbids it.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(DEFAULT_SETTINGS.tileUrl)
            .setValue(s.tileUrl)
            .onChange(async (v) => {
              s.tileUrl = v.trim() || DEFAULT_SETTINGS.tileUrl;
              await this.save();
            })
      )),
        settingRow("Offline world map", "Draw coastlines and borders underneath the tiles, so the map still works with no network.", (sr) => sr.addToggle((t) =>
          t.setValue(s.skeletonEnabled).onChange(async (v) => {
            s.skeletonEnabled = v;
            await this.save();
          })
      )),
      ], () => (s.showHomeOnOpen ? "Opens on home" : "Opens on the map")),
      page("🎚️ Filters", "What the map can be narrowed by.", [
        settingRow("Filterable fields", "Properties that link to other notes, offered in the panel in this order.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(DEFAULT_SETTINGS.facetFields.join(", "))
            .setValue(s.facetFields.join(", "))
            .onChange(async (v) => {
              s.facetFields = parseList(v);
              await this.save();
            })
      )),
        settingRow("Restore the built-in kinds", `Now: ${s.categories.map((c) => c.label).join(", ")}. Replaces the whole list of kinds with the plugin's own.`, (sr) => sr.addButton((b) =>
          b.setButtonText("Restore").onClick(async () => {
            s.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c, tags: [...c.tags], folders: [...c.folders] }));
            await this.save();
            new Notice(`Brewin Atlas: ${s.categories.length} kinds restored`);
            this.update();
          })
      )),
      ], () => `${s.facetFields.length} properties`),
      page("🔗 Connections on the map", "The lines between places that share an owner or an operator.", [
        settingRow("Show all connections", "Draw every group of places sharing a value: a hub at its centre, a line to each. Off, a tapped pin shows its own and a narrowed map shows those within it.", (sr) => sr.addToggle((t) =>
          t.setValue(s.edgesEnabled).onChange(async (v) => {
            s.edgesEnabled = v;
            await this.save();
          })
      )),
        settingRow("Connection fields", "Which properties draw them. Country is best left out: it would cover the map to say what each pin's position already does.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(DEFAULT_SETTINGS.edgeFields.join(", "))
            .setValue(s.edgeFields.join(", "))
            .onChange(async (v) => {
              s.edgeFields = parseList(v);
              await this.save();
            })
      )),
        settingRow("Connection reach", "How many steps the Connected to filter travels. Two is the useful minimum: places connect through a shared operator or country.", (sr) => sr.addSlider((sl) =>
          sl
            .setLimits(1, 4, 1)
            .setValue(s.defaultHops)
            .onChange(async (v) => {
              s.defaultHops = v;
              await this.save();
            })
      )),
        settingRow("Shared-value cutoff", "A value shared by more places than this is a category, not a connection, for that filter.", (sr) => sr.addSlider((sl) =>
          sl
            .setLimits(2, 60, 1)
            .setValue(s.hubCutoff)
            .onChange(async (v) => {
              s.hubCutoff = v;
              await this.save();
            })
      )),
        settingRow("Treat shared tags as connections", "A tag says two places are the same kind of thing, not that they are related, so this is best left off.", (sr) => sr.addToggle((t) =>
          t.setValue(s.useTagEdges).onChange(async (v) => {
            s.useTagEdges = v;
            await this.save();
          })
      )),
      ], () => (s.edgesEnabled ? "All" : "When tapped")),
    ];

    // A family of layers: one switch for all of its pins and routes, and its routes' files.
    const layers = LAYER_FAMILIES.map((family) => {
      const kinds = s.categories.filter((c) => familyOfKind(c.id) === family.id).map((c) => c.label);
      const routes = ROUTE_LAYERS.filter((l) => familyOfRoute(l.id) === family.id);
      const names = [...kinds, ...routes.map((l) => l.label)];
      return switched(
        `${FAMILY_EMOJI[family.id] ?? "📍"} ${family.label}`,
        names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : ""),
        `Show ${family.label.toLowerCase()}`,
        `${names.join(", ")}. Off, none of them is read, drawn, counted or found as a place, which makes a large map quicker. Their notes stay as they are.`,
        () => s.layerFamilies[family.id] !== false,
        (v) => (s.layerFamilies = { ...s.layerFamilies, [family.id]: v }),
        routes.flatMap((layer) => {
          const own = s.routeLayers[layer.id];
          const extra = layer.id !== "flights" ? [] : [
            settingRow("Every airline route", "Off, a tapped airport draws its own routes. On, all of them are drawn at once, which is slow.", (sr) => sr.addToggle((t) =>
              t.setValue(s.allAirRoutes).onChange(async (v) => {
                s.allAirRoutes = v;
                await this.save();
              }))),
          ];
          return [settingRow(layer.label, "Draw these routes under the pins. The file is GeoJSON in your vault, one feature to a route, with the path of its note as properties.note.", (sr) =>
            sr
              .addToggle((t) =>
                t.setValue(own.enabled).onChange(async (v) => {
                  own.enabled = v;
                  await this.save();
                })
              )
              .addText((t) =>
                t
                  .setPlaceholder(layer.path)
                  .setValue(own.path)
                  .onChange(async (v) => {
                    own.path = v.trim() || layer.path;
                    this.plugin.dropRoutes();
                    await this.save();
                  })
              )
          ), ...extra];
        })
      );
    });

    const connections: Defs = [];
    new ConnectionsSettingsSection(this.plugin.connections, () => this.update()).addDefinitions(connections);

    const features = [
      feature("timeSlider", "⏳ Time slider", "The map as it was in any year.", "The clock button on the map, and the slider it opens.", [
        settingRow("Dates it began", "Properties whose year says when a place opened, the first a note has winning.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(TIME_FIELD_DEFAULTS.start.join(", "))
            .setValue(s.timeFields.start.join(", "))
            .onChange(async (v) => {
              const list = parseList(v);
              s.timeFields = { ...s.timeFields, start: list.length > 0 ? list : [...TIME_FIELD_DEFAULTS.start] };
              await this.save();
            })
        )),
        settingRow("Dates it ended", "Properties whose year says when it closed.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(TIME_FIELD_DEFAULTS.end.join(", "))
            .setValue(s.timeFields.end.join(", "))
            .onChange(async (v) => {
              const list = parseList(v);
              s.timeFields = { ...s.timeFields, end: list.length > 0 ? list : [...TIME_FIELD_DEFAULTS.end] };
              await this.save();
            })
        )),
      ]),
      feature("mapViewChips", "🔖 Saved views", "A layer set and an area under a name.", "A row of them along the top of the map. Off, they are still under the bookmark button and on the home screen.", [
      ]),
      feature("tileCache", "📴 Offline", "The map without a connection.", "Tiles you have seen stay on this device, so they load at once and show without a connection. OpenStreetMap asks apps to do this.", [
        settingRow("Space for it", "Megabytes. The parts you haven't looked at for longest go first; saved areas don't count.", (sr) => sr.addSlider((sl) =>
          sl
            .setLimits(20, 1000, 20)
            .setValue(s.tileCacheMb)
            .onChange(async (v) => {
              s.tileCacheMb = v;
              await this.save();
            })
      )),
        settingRow("My tile server allows saving areas", "Turn on only if the terms of your tile server (under Map) allow downloading for offline use, as your own server's do. OpenStreetMap's don't, so with its server this does nothing.", (sr) => sr.addToggle((t) =>
          t.setValue(s.tileSaving).onChange(async (v) => {
            s.tileSaving = v;
            await this.save();
          })
      )),
      ]),
      page("📰 News", "The feed of articles, its weekly digest, and what it is watched for.", [
        settingRow("Feed folder", "Where articles are kept. Analytics' News tab reads it, and Add article from URL writes there.", (sr) => sr.addText((t) =>
          t.setPlaceholder(DEFAULT_SETTINGS.feedFolder).setValue(s.feedFolder).onChange(async (v) => {
            s.feedFolder = v.trim() || DEFAULT_SETTINGS.feedFolder;
            await this.save();
          })
      )),
        settingRow("Entity field", "The property on an article listing what it is about.", (sr) => sr.addText((t) =>
          t.setValue(s.entityField).onChange(async (v) => {
            s.entityField = v.trim() || DEFAULT_SETTINGS.entityField;
            await this.save();
          })
      )),
        settingRow("What articles are about", "Folders of things an article can be about, narrowest first. One per line, as folder = kind. Kinds: country, commodity, place, organisation, other.", (sr) => sr.addTextArea((t) => {
          t.inputEl.rows = 5;
          t.inputEl.addClass("brewin-atlas-full-width");
          t.setValue(s.entitySources.map((e) => `${e.folder} = ${e.kind}`).join("\n"));
          t.onChange(async (v) => {
            const parsed = v
              .split("\n")
              .map((line) => line.split("="))
              .filter((p) => p.length === 2 && p[0].trim())
              .map((p) => ({ folder: p[0].trim(), kind: p[1].trim() as never }));
            if (parsed.length === 0) return;
            s.entitySources = parsed;
            await this.save();
          });
      })),
        heading("Weekly digest"),
        settingRow("Digest folder", "Where a week's digest is saved as a note. Blank means a Digests folder inside the feed folder.", (sr) => sr.addText((t) =>
          t.setPlaceholder(`${s.feedFolder}/Digests`).setValue(s.digestFolder).onChange(async (v) => {
            s.digestFolder = v.trim();
            await this.save();
          })
      )),
        settingRow("Write the digest each week", "When Obsidian opens, save last week's digest as a note if that week had articles.", (sr) => sr.addToggle((t) =>
          t.setValue(s.digestAuto).onChange(async (v) => {
            s.digestAuto = v;
            await this.save();
          })
      )),
        heading("What is moving"),
        settingRow("Watch tag", "A note carrying this tag is followed in Quiet watches.", (sr) => sr.addText((t) =>
          t.setPlaceholder(DEFAULT_SETTINGS.watchTag).setValue(s.watchTag).onChange(async (v) => {
            s.watchTag = v.trim().replace(/^#/, "") || DEFAULT_SETTINGS.watchTag;
            await this.save();
          })
      )),
        settingRow("Recent window", "Days treated as 'lately' when working out what is moving.", (sr) => sr.addSlider((sl) =>
          sl.setLimits(3, 30, 1).setValue(s.trends.recentDays).onChange(async (v) => {
            s.trends.recentDays = v;
            await this.save();
          })
      )),
        settingRow("Minimum to count as a trend", "Articles needed in the recent window before a rise is reported. Below two, every one-off appears.", (sr) => sr.addSlider((sl) =>
          sl.setLimits(1, 5, 1).setValue(s.trends.minRecent).onChange(async (v) => {
            s.trends.minRecent = v;
            await this.save();
          })
      )),
        settingRow("Quiet after", "Days of silence before a watched subject is listed as quiet.", (sr) => sr.addSlider((sl) =>
          sl.setLimits(3, 90, 1).setValue(s.quietAfterDays).onChange(async (v) => {
            s.quietAfterDays = v;
            await this.save();
          })
      )),
        settingRow("Briefing window", "How far back a copied briefing prompt asks Claude to look.", (sr) => sr.addSlider((sl) =>
          sl.setLimits(3, 90, 1).setValue(s.briefingDays).onChange(async (v) => {
            s.briefingDays = v;
            await this.save();
          })
      )),
        heading("Suggested connections"),
        settingRow("Shared articles needed", "How often two subjects must appear together before the pair is proposed.", (sr) => sr.addSlider((sl) =>
          sl.setLimits(2, 10, 1).setValue(s.cooccurrence.minShared).onChange(async (v) => {
            s.cooccurrence.minShared = v;
            await this.save();
          })
      )),
        settingRow("Background threshold", "A subject in more than this share of the feed describes the feed rather than a connection within it, and pairs with nothing.", (sr) => sr.addSlider((sl) =>
          sl
            .setLimits(10, 100, 5)
            .setValue(Math.round(s.cooccurrence.maxUbiquity * 100))
            .onChange(async (v) => {
              s.cooccurrence.maxUbiquity = v / 100;
              await this.save();
            })
      )),
        heading("Fetch script"),
        settingRow("Show the Fetch articles button", "Runs article_digest.py in a subprocess and writes into the feed folder. Desktop only: the mobile app cannot start a process, and the button explains that rather than failing.", (sr) => sr.addToggle((t) =>
          t.setValue(s.script.enabled).onChange(async (v) => {
            s.script.enabled = v;
            await this.save();
          })
      )),
        settingRow("Script folder", "Vault-relative folder containing article_digest.py.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(DEFAULT_SETTINGS.script.folder)
            .setValue(s.script.folder)
            .onChange(async (v) => {
              s.script.folder = v.trim().replace(/\/+$/, "") || DEFAULT_SETTINGS.script.folder;
              await this.save();
            })
      )),
        settingRow("Python interpreter", "Leave blank to use the script's own .venv, which is almost always what you want. An absolute path or one relative to the script folder also works.", (sr) => sr.addText((t) =>
          t.setPlaceholder("(find .venv)").setValue(s.script.python).onChange(async (v) => {
            s.script.python = v.trim();
            await this.save();
          })
      )),
        settingRow("Articles per topic", "Passed to the script as --max-articles.", (sr) => sr.addSlider((sl) =>
          sl.setLimits(1, 50, 1).setValue(s.script.maxArticles).onChange(async (v) => {
            s.script.maxArticles = v;
            await this.save();
          })
      )),
        settingRow("Default range", "How many days back the Fetch-articles dialog opens on.", (sr) => sr.addSlider((sl) =>
          sl.setLimits(1, 60, 1).setValue(s.script.defaultDays).onChange(async (v) => {
            s.script.defaultDays = v;
            await this.save();
          })
      )),
        settingRow("Extra arguments", "Appended to the command line, space separated. For example: --structure flat --verbose", (sr) => sr.addText((t) =>
          t.setValue(s.script.extraArgs.join(" ")).onChange(async (v) => {
            s.script.extraArgs = v.split(/\s+/).filter(Boolean);
            await this.save();
          })
      )),
      ], () => s.feedFolder),
      page("🌐 Relations", "How far it follows links, and how Compare finds a route.", [
        settingRow("Bridge limit", "A missing or outside note cited by more world notes than this connects nothing — " +
            "it would otherwise make everything two hops from everything.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(String(DEFAULT_SETTINGS.worldDanglingHubThreshold))
            .setValue(String(s.worldDanglingHubThreshold))
            .onChange(async (v) => {
              const n = Number.parseInt(v, 10);
              s.worldDanglingHubThreshold = Number.isFinite(n) && n > 1 ? n : DEFAULT_SETTINGS.worldDanglingHubThreshold;
              await this.save();
            })
      )),
        settingRow("Compare: longest route", "How many hops the relations view's Compare will follow. Past six a search slows " +
            "noticeably and the extra routes tend to wander rather than explain.", (sr) => sr.addSlider((sl) =>
          sl
            .setLimits(2, 8, 1)
            .setValue(s.worldPath.maxHops)
            .onChange(async (v) => {
              s.worldPath.maxHops = v;
              await this.save();
            })
      )),
        settingRow("Compare: routes shown", "How many genuinely different routes Compare offers. Near-identical ones are dropped either way.", (sr) => sr.addSlider((sl) =>
          sl
            .setLimits(1, 8, 1)
            .setValue(s.worldPath.maxPaths)
            .onChange(async (v) => {
              s.worldPath.maxPaths = v;
              await this.save();
            })
      )),
        settingRow("Compare: never route through", "Comma-separated note names — the folder indexes that link everything beneath them. A " +
            "route through one says only that both notes are filed in this vault. Compare offers to " +
            "allow them when nothing else connects two notes.", (sr) => sr.addTextArea((t) =>
          t
            .setPlaceholder(DEFAULT_SETTINGS.worldPath.excludedHubNotes.join(", "))
            .setValue(s.worldPath.excludedHubNotes.join(", "))
            .onChange(async (v) => {
              s.worldPath.excludedHubNotes = parseList(v);
              await this.save();
            })
      )),
      ], () => `Up to ${s.worldPath.maxHops} steps`),
      page("📊 Analytics", "What counts as thin, stale or alone.", [
        settingRow("Ignore the hierarchy", "Leave `up:` links out when measuring structure. On, because nearly every note has a " +
            "parent: counted, the vault is one island, nothing is isolated and every cluster is a folder.", (sr) => sr.addToggle((t) =>
          t.setValue(s.analytics.ignoreHierarchy).onChange(async (v) => {
            s.analytics.ignoreHierarchy = v;
            await this.save();
          })
      )),
        settingRow("Never call these isolated", "Comma-separated folders whose notes stand alone by design — a dictionary of single words " +
            "is not a set of orphans.", (sr) => sr.addTextArea((t) =>
          t
            .setPlaceholder(DEFAULT_SETTINGS.analytics.isolationIgnoreFolders.join(", "))
            .setValue(s.analytics.isolationIgnoreFolders.join(", "))
            .onChange(async (v) => {
              s.analytics.isolationIgnoreFolders = parseList(v);
              await this.save();
            })
      )),
        settingRow("Rows per list", undefined, (sr) => sr.addSlider((sl) =>
          sl
            .setLimits(5, 40, 1)
            .setValue(s.analytics.rows)
            .onChange(async (v) => {
              s.analytics.rows = v;
              await this.save();
            })
      )),
        settingRow("A stub is smaller than", "Bytes. Frontmatter and a heading come to roughly 300.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(String(DEFAULT_SETTINGS.analytics.thinBytes))
            .setValue(String(s.analytics.thinBytes))
            .onChange(async (v) => {
              const n = Number.parseInt(v, 10);
              s.analytics.thinBytes = Number.isFinite(n) && n > 0 ? n : DEFAULT_SETTINGS.analytics.thinBytes;
              await this.save();
            })
      )),
        settingRow("Untouched after", "Days without an edit before a note is listed as stale.", (sr) => sr.addText((t) =>
          t
            .setPlaceholder(String(DEFAULT_SETTINGS.analytics.staleDays))
            .setValue(String(s.analytics.staleDays))
            .onChange(async (v) => {
              const n = Number.parseInt(v, 10);
              s.analytics.staleDays = Number.isFinite(n) && n > 0 ? n : DEFAULT_SETTINGS.analytics.staleDays;
              await this.save();
            })
      )),
        settingRow("Suggest a link after", "How many neighbours two unlinked notes must share before the omission is worth showing.", (sr) => sr.addSlider((sl) =>
          sl
            .setLimits(2, 8, 1)
            .setValue(s.analytics.suggestMinShared)
            .onChange(async (v) => {
              s.analytics.suggestMinShared = v;
              await this.save();
            })
      )),
      ], () => `${s.analytics.rows} rows`),
      page("🧭 Connections pane", "The side pane about the note in front, over the whole vault.", connections),
    ];

    return [
      { type: "group", heading: "General", items: general },
      { type: "group", heading: "Layers", items: layers },
      { type: "group", heading: "Features", items: features },
    ];
  }
}
