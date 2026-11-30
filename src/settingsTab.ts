import { App, Notice, PluginSettingTab, Setting } from "obsidian";

import { DEFAULT_CATEGORIES } from "./categories";
import type BrewinAtlasPlugin from "./main";
import { ConnectionsSettingsSection } from "./connections/connectionsSettingsTab";
import { DEFAULT_SETTINGS, ROUTE_LAYERS } from "./settings";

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

  display(): void {
    const { containerEl } = this;
    const s = this.plugin.settings;
    containerEl.empty();

    new Setting(containerEl).setName("Scope").setHeading();

    new Setting(containerEl)
      .setName("Atlas folder")
      .setDesc("Notes in this folder and below appear on the map.")
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.atlasFolder)
          .setValue(s.atlasFolder)
          .onChange(async (v) => {
            s.atlasFolder = v.trim() || DEFAULT_SETTINGS.atlasFolder;
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Coordinate field")
      .setDesc("Frontmatter key holding `lat,lon`.")
      .addText((t) =>
        t.setValue(s.locationField).onChange(async (v) => {
          s.locationField = v.trim() || DEFAULT_SETTINGS.locationField;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Entity folders")
      .setDesc(
        "Company-register folders scanned for the graph only, never for pins. A note here contributes its own outgoing links as edges, so the relations view can follow an ownership chain — site → operator → that operator's parent, and on — past the one hop a site's own Owner or Operators field reaches. Empty turns this off."
      )
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.entityFolders.join(", "))
          .setValue(s.entityFolders.join(", "))
          .onChange(async (v) => {
            s.entityFolders = parseList(v);
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Pin folders")
      .setDesc(
        "Folders outside the atlas whose notes also draw pins — the world's countries, filed under their continent, each pinned at its capital. Same rule as the atlas folder: a valid `location:` draws a pin, a malformed one is flagged. Unlike the atlas folder, a note here with no `location:` at all is ignored rather than reported, since these folders also hold continent pages and other non-places."
      )
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.pinFolders.join(", "))
          .setValue(s.pinFolders.join(", "))
          .onChange(async (v) => {
            s.pinFolders = parseList(v);
            await this.save();
          })
      );

    new Setting(containerEl).setName("Filters").setHeading();

    new Setting(containerEl)
      .setName("Filterable fields")
      .setDesc("Link-valued frontmatter keys offered in the panel, in order.")
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.facetFields.join(", "))
          .setValue(s.facetFields.join(", "))
          .onChange(async (v) => {
            s.facetFields = parseList(v);
            await this.save();
          })
      );

    new Setting(containerEl).setName("Categories").setHeading();

    // Categories decide a pin's colour and which folder a new place is filed in, and there is no
    // editor for them — they are only ever written by the defaults in the code. But settings are
    // saved on every map pan, so once data.json exists it shadows those defaults forever and a
    // newly added category can never reach an installed plugin. This button is the way through.
    const current = s.categories.map((c) => c.label).join(", ");
    new Setting(containerEl)
      .setName("Restore default categories")
      .setDesc(
        `Currently: ${current}. Categories are set in code rather than here, so this is how a newly added one arrives. It replaces the whole list — press it only if you have not hand-edited data.json.`
      )
      .addButton((b) =>
        b.setButtonText("Restore").onClick(async () => {
          s.categories = DEFAULT_CATEGORIES.map((c) => ({ ...c, tags: [...c.tags], folders: [...c.folders] }));
          await this.save();
          new Notice(`Brewin Atlas: ${s.categories.length} categories restored`);
          this.display();
        })
      );

    new Setting(containerEl).setName("Connections").setHeading();

    new Setting(containerEl)
      .setName("Connection reach")
      .setDesc("How many hops the 'connected to' filter travels. Two is the useful minimum — places connect through a shared operator or country, which costs two hops.")
      .addSlider((sl) =>
        sl
          .setLimits(1, 4, 1)
          .setValue(s.defaultHops)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.defaultHops = v;
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Shared-value cutoff")
      .setDesc(
        "A safety valve. A value shared by more places than this stops being treated as a connection. Nothing in the atlas currently reaches 30, so lowering it is what would change behaviour — at 20, Australia's 25 places would stop connecting to each other."
      )
      .addSlider((sl) =>
        sl
          .setLimits(2, 60, 1)
          .setValue(s.hubCutoff)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.hubCutoff = v;
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Treat shared tags as connections")
      .setDesc(
        "Off by default. A tag says two places are the same kind of thing, not that they are related — with this on, every one of the 84 ports counts as connected to every other, and the connection filter stops meaning anything."
      )
      .addToggle((t) =>
        t.setValue(s.useTagEdges).onChange(async (v) => {
          s.useTagEdges = v;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Show all connections")
      .setDesc("Draw every group of places sharing a value — a hub at its centre, a line to each. Off, the map stays clean: tap a pin to see its own connections, and a filtered map shows the ones within it.")
      .addToggle((t) =>
        t.setValue(s.edgesEnabled).onChange(async (v) => {
          s.edgesEnabled = v;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Connection fields")
      .setDesc("Which fields draw hubs. `Country` is left out by default — it would cover the map while saying what each pin's position already shows.")
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.edgeFields.join(", "))
          .setValue(s.edgeFields.join(", "))
          .onChange(async (v) => {
            s.edgeFields = parseList(v);
            await this.save();
          })
      );

    new Setting(containerEl).setName("Home").setHeading();

    new Setting(containerEl)
      .setName("Show homepage on open")
      .setDesc("Land on the stats overview when the view opens, rather than straight on the map. A home icon in the header always gets you back to it.")
      .addToggle((t) =>
        t.setValue(s.showHomeOnOpen).onChange(async (v) => {
          s.showHomeOnOpen = v;
          await this.save();
        })
      );

    new Setting(containerEl).setName("Map").setHeading();

    new Setting(containerEl)
      .setName("Start with no pins")
      .setDesc("Open the map empty and draw pins only once you choose a kind, a country or a focus in the filter panel — faster on a large vault. \"Show all pins\" in the panel draws everything for that session.")
      .addToggle((t) =>
        t.setValue(s.startEmpty).onChange(async (v) => {
          s.startEmpty = v;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Load map tiles")
      .setDesc("Fetch street-level tiles when online. Turn off to use only the offline world map.")
      .addToggle((t) =>
        t.setValue(s.tilesEnabled).onChange(async (v) => {
          s.tilesEnabled = v;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Tile server")
      .setDesc("Tiles are fetched one viewport at a time with a named User-Agent, as OpenStreetMap's usage policy requires. Do not point this at a server that forbids it.")
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.tileUrl)
          .setValue(s.tileUrl)
          .onChange(async (v) => {
            s.tileUrl = v.trim() || DEFAULT_SETTINGS.tileUrl;
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Offline world map")
      .setDesc("Draw coastlines and borders underneath the tiles, so the map still works with no network.")
      .addToggle((t) =>
        t.setValue(s.skeletonEnabled).onChange(async (v) => {
          s.skeletonEnabled = v;
          await this.save();
        })
      );

    // Each kind of route: a switch, and the file it is read from.
    for (const layer of ROUTE_LAYERS) {
      const own = s.routeLayers[layer.id];
      new Setting(containerEl)
        .setName(layer.label)
        .setDesc("Draw these routes under the pins. Also switchable from the filter panel. Route file: a GeoJSON file in the vault, one feature per route, naming its note in `properties.note`.")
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
        );
    }

    new Setting(containerEl)
      .setName("Group nearby pins")
      .setDesc("Merge pins that would overlap into a numbered badge.")
      .addToggle((t) =>
        t.setValue(s.clusterEnabled).onChange(async (v) => {
          s.clusterEnabled = v;
          await this.save();
        })
      );

    new Setting(containerEl).setName("Editing").setHeading();

    new Setting(containerEl)
      .setName("Template folder")
      .setDesc("Searched for `<Kind> Template.md` when a new place is created.")
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.templateFolder)
          .setValue(s.templateFolder)
          .onChange(async (v) => {
            s.templateFolder = v.trim() || DEFAULT_SETTINGS.templateFolder;
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Check the data")
      .setDesc("List notes with missing, blank or impossible coordinates, broken tags, or no category.")
      .addButton((b) =>
        b.setButtonText("Health report").onClick(() => this.plugin.showHealthReport())
      );

    // ── World feed (folded in from Brewin Intel) ────────────────────────────

    new Setting(containerEl).setName("Feed").setHeading();

    new Setting(containerEl)
      .setName("Feed folder")
      .setDesc("Where articles live. Claude writes here; the analytics view's News tab reads from it.")
      .addText((t) =>
        t.setPlaceholder(DEFAULT_SETTINGS.feedFolder).setValue(s.feedFolder).onChange(async (v) => {
          s.feedFolder = v.trim() || DEFAULT_SETTINGS.feedFolder;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Watch tag")
      .setDesc("A note carrying this tag is followed in Quiet watches.")
      .addText((t) =>
        t.setPlaceholder(DEFAULT_SETTINGS.watchTag).setValue(s.watchTag).onChange(async (v) => {
          s.watchTag = v.trim().replace(/^#/, "") || DEFAULT_SETTINGS.watchTag;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Entity field")
      .setDesc("Frontmatter key on an article listing what it is about.")
      .addText((t) =>
        t.setValue(s.entityField).onChange(async (v) => {
          s.entityField = v.trim() || DEFAULT_SETTINGS.entityField;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Entity folders")
      .setDesc(
        "Which folders hold things an article can be about, narrowest first. Format: folder = kind, one per line. Kinds: country, commodity, place, organisation, other."
      )
      .addTextArea((t) => {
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
      });

    new Setting(containerEl).setName("Feed activity").setHeading();

    new Setting(containerEl)
      .setName("Recent window")
      .setDesc("Days treated as 'lately' when working out what is moving.")
      .addSlider((sl) =>
        sl.setLimits(3, 30, 1).setValue(s.trends.recentDays).setDynamicTooltip().onChange(async (v) => {
          s.trends.recentDays = v;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Minimum to count as a trend")
      .setDesc("Articles needed in the recent window before a rise is reported. Below two, every one-off appears.")
      .addSlider((sl) =>
        sl.setLimits(1, 5, 1).setValue(s.trends.minRecent).setDynamicTooltip().onChange(async (v) => {
          s.trends.minRecent = v;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Quiet after")
      .setDesc("Days of silence before a watched subject is listed as quiet.")
      .addSlider((sl) =>
        sl.setLimits(3, 90, 1).setValue(s.quietAfterDays).setDynamicTooltip().onChange(async (v) => {
          s.quietAfterDays = v;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Briefing window")
      .setDesc("How far back a copied briefing prompt asks Claude to look.")
      .addSlider((sl) =>
        sl.setLimits(3, 90, 1).setValue(s.briefingDays).setDynamicTooltip().onChange(async (v) => {
          s.briefingDays = v;
          await this.save();
        })
      );

    new Setting(containerEl).setName("Suggested connections").setHeading();

    new Setting(containerEl)
      .setName("Shared articles needed")
      .setDesc("How often two subjects must appear together before the pair is proposed.")
      .addSlider((sl) =>
        sl.setLimits(2, 10, 1).setValue(s.cooccurrence.minShared).setDynamicTooltip().onChange(async (v) => {
          s.cooccurrence.minShared = v;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Background threshold")
      .setDesc(
        "A subject in more than this share of the feed describes the feed rather than a connection within it, and pairs with nothing."
      )
      .addSlider((sl) =>
        sl
          .setLimits(10, 100, 5)
          .setValue(Math.round(s.cooccurrence.maxUbiquity * 100))
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.cooccurrence.maxUbiquity = v / 100;
            await this.save();
          })
      );

    new Setting(containerEl).setName("Fetch script").setHeading();

    new Setting(containerEl)
      .setName("Show the Fetch articles button")
      .setDesc(
        "Runs article_digest.py in a subprocess and writes into the feed folder. Desktop only: the mobile app cannot start a process, and the button explains that rather than failing."
      )
      .addToggle((t) =>
        t.setValue(s.script.enabled).onChange(async (v) => {
          s.script.enabled = v;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Script folder")
      .setDesc("Vault-relative folder containing article_digest.py.")
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.script.folder)
          .setValue(s.script.folder)
          .onChange(async (v) => {
            s.script.folder = v.trim().replace(/\/+$/, "") || DEFAULT_SETTINGS.script.folder;
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Python interpreter")
      .setDesc(
        "Leave blank to use the script's own .venv, which is almost always what you want. An absolute path or one relative to the script folder also works."
      )
      .addText((t) =>
        t.setPlaceholder("(find .venv)").setValue(s.script.python).onChange(async (v) => {
          s.script.python = v.trim();
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Articles per topic")
      .setDesc("Passed to the script as --max-articles.")
      .addSlider((sl) =>
        sl.setLimits(1, 50, 1).setValue(s.script.maxArticles).setDynamicTooltip().onChange(async (v) => {
          s.script.maxArticles = v;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Default range")
      .setDesc("How many days back the Fetch-articles dialog opens on.")
      .addSlider((sl) =>
        sl.setLimits(1, 60, 1).setValue(s.script.defaultDays).setDynamicTooltip().onChange(async (v) => {
          s.script.defaultDays = v;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Extra arguments")
      .setDesc("Appended to the command line, space separated. For example: --structure flat --verbose")
      .addText((t) =>
        t.setValue(s.script.extraArgs.join(" ")).onChange(async (v) => {
          s.script.extraArgs = v.split(/\s+/).filter(Boolean);
          await this.save();
        })
      );

    new Setting(containerEl).setName("World graph").setHeading();

    new Setting(containerEl)
      .setName("World folders")
      .setDesc(
        "Comma-separated. Every note inside these folders is in the relations view, the map's " +
          "connection filter and analytics; links out of them become bridges."
      )
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.worldFolders.join(", "))
          .setValue(s.worldFolders.join(", "))
          .onChange(async (v) => {
            const list = parseList(v);
            s.worldFolders = list.length > 0 ? list : [...DEFAULT_SETTINGS.worldFolders];
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Bridge limit")
      .setDesc(
        "A missing or outside note cited by more world notes than this connects nothing — " +
          "it would otherwise make everything two hops from everything."
      )
      .addText((t) =>
        t
          .setPlaceholder(String(DEFAULT_SETTINGS.worldDanglingHubThreshold))
          .setValue(String(s.worldDanglingHubThreshold))
          .onChange(async (v) => {
            const n = Number.parseInt(v, 10);
            s.worldDanglingHubThreshold = Number.isFinite(n) && n > 1 ? n : DEFAULT_SETTINGS.worldDanglingHubThreshold;
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Compare: longest route")
      .setDesc(
        "How many hops the relations view's Compare will follow. Past six a search slows " +
          "noticeably and the extra routes tend to wander rather than explain."
      )
      .addSlider((sl) =>
        sl
          .setLimits(2, 8, 1)
          .setValue(s.worldPath.maxHops)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.worldPath.maxHops = v;
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Compare: routes shown")
      .setDesc("How many genuinely different routes Compare offers. Near-identical ones are dropped either way.")
      .addSlider((sl) =>
        sl
          .setLimits(1, 8, 1)
          .setValue(s.worldPath.maxPaths)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.worldPath.maxPaths = v;
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Compare: never route through")
      .setDesc(
        "Comma-separated note names — the folder indexes that link everything beneath them. A " +
          "route through one says only that both notes are filed in this vault. Compare offers to " +
          "allow them when nothing else connects two notes."
      )
      .addTextArea((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.worldPath.excludedHubNotes.join(", "))
          .setValue(s.worldPath.excludedHubNotes.join(", "))
          .onChange(async (v) => {
            s.worldPath.excludedHubNotes = parseList(v);
            await this.save();
          })
      );

    new Setting(containerEl).setName("Analytics").setHeading();

    new Setting(containerEl)
      .setName("Ignore the hierarchy")
      .setDesc(
        "Leave `up:` links out when measuring structure. On, because nearly every note has a " +
          "parent: counted, the vault is one island, nothing is isolated and every cluster is a folder."
      )
      .addToggle((t) =>
        t.setValue(s.analytics.ignoreHierarchy).onChange(async (v) => {
          s.analytics.ignoreHierarchy = v;
          await this.save();
        })
      );

    new Setting(containerEl)
      .setName("Never call these isolated")
      .setDesc(
        "Comma-separated folders whose notes stand alone by design — a dictionary of single words " +
          "is not a set of orphans."
      )
      .addTextArea((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.analytics.isolationIgnoreFolders.join(", "))
          .setValue(s.analytics.isolationIgnoreFolders.join(", "))
          .onChange(async (v) => {
            s.analytics.isolationIgnoreFolders = parseList(v);
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Rows per list")
      .addSlider((sl) =>
        sl
          .setLimits(5, 40, 1)
          .setValue(s.analytics.rows)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.analytics.rows = v;
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("A stub is smaller than")
      .setDesc("Bytes. Frontmatter and a heading come to roughly 300.")
      .addText((t) =>
        t
          .setPlaceholder(String(DEFAULT_SETTINGS.analytics.thinBytes))
          .setValue(String(s.analytics.thinBytes))
          .onChange(async (v) => {
            const n = Number.parseInt(v, 10);
            s.analytics.thinBytes = Number.isFinite(n) && n > 0 ? n : DEFAULT_SETTINGS.analytics.thinBytes;
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Untouched after")
      .setDesc("Days without an edit before a note is listed as stale.")
      .addText((t) =>
        t
          .setPlaceholder(String(DEFAULT_SETTINGS.analytics.staleDays))
          .setValue(String(s.analytics.staleDays))
          .onChange(async (v) => {
            const n = Number.parseInt(v, 10);
            s.analytics.staleDays = Number.isFinite(n) && n > 0 ? n : DEFAULT_SETTINGS.analytics.staleDays;
            await this.save();
          })
      );

    new Setting(containerEl)
      .setName("Suggest a link after")
      .setDesc("How many neighbours two unlinked notes must share before the omission is worth showing.")
      .addSlider((sl) =>
        sl
          .setLimits(2, 8, 1)
          .setValue(s.analytics.suggestMinShared)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.analytics.suggestMinShared = v;
            await this.save();
          })
      );

    new Setting(containerEl).setName("Connections (whole vault)").setHeading();
    new ConnectionsSettingsSection(this.plugin.connections, () => this.display()).display(containerEl);
  }
}
