import { Setting } from "obsidian";
import type { ConnectionsController } from "./controller";
import { CONNECTIONS_DEFAULTS } from "./settings";

const asList = (v: string): string[] =>
  v
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * The whole-vault link finder's settings, drawn inside Brewin Atlas's settings tab. `rerender`
 * redraws the whole tab, for the one control whose change reshapes the others.
 */
export class ConnectionsSettingsSection {
  constructor(
    private readonly plugin: ConnectionsController,
    private readonly rerender: () => void
  ) {}

  display(containerEl: HTMLElement): void {
    const s = this.plugin.settings;
    const save = async (): Promise<void> => {
      await this.plugin.saveSettings();
      this.plugin.refreshViews();
    };

    new Setting(containerEl).setName("Scope").setHeading();

    new Setting(containerEl)
      .setName("Excluded folders")
      .setDesc("Left out of the graph entirely. _Archive alone is two thirds of the vault.")
      .addTextArea((t) =>
        t.setValue(s.excludedFolders.join(", ")).onChange(async (v) => {
          s.excludedFolders = asList(v);
          await save();
        })
      );

    new Setting(containerEl)
      .setName("Hierarchy field")
      .setDesc("Frontmatter key holding the parent link.")
      .addText((t) =>
        t.setValue(s.hierarchyField).onChange(async (v) => {
          s.hierarchyField = v.trim() || CONNECTIONS_DEFAULTS.hierarchyField;
          await save();
        })
      );

    new Setting(containerEl)
      .setName("Other link fields")
      .setDesc("Frontmatter keys whose links also count as connections.")
      .addText((t) =>
        t.setValue(s.extraLinkFields.join(", ")).onChange(async (v) => {
          s.extraLinkFields = asList(v);
          await save();
        })
      );

    new Setting(containerEl).setName("Path finding").setHeading();

    new Setting(containerEl)
      .setName("Maximum hops")
      .setDesc("Beyond about five links, a connection stops meaning anything.")
      .addSlider((sl) =>
        sl
          .setLimits(2, 8, 1)
          .setValue(s.maxHops)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.maxHops = v;
            await save();
          })
      );

    new Setting(containerEl)
      .setName("Alternative routes")
      .setDesc("How many genuinely different explanations to offer.")
      .addSlider((sl) =>
        sl
          .setLimits(1, 10, 1)
          .setValue(s.maxPaths)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.maxPaths = v;
            await save();
          })
      );

    new Setting(containerEl)
      .setName("Penalise hub notes")
      .setDesc(
        "Without this, everything is two hops apart via Days or 05_Resources and no result means anything."
      )
      .addToggle((t) =>
        t.setValue(s.hubPenaltyEnabled).onChange(async (v) => {
          s.hubPenaltyEnabled = v;
          await save();
        })
      );

    new Setting(containerEl)
      .setName("Normal connectedness")
      .setDesc("Notes with fewer links than this are never penalised. Raise it if good routes are being avoided.")
      .addSlider((sl) =>
        sl
          .setLimits(4, 60, 1)
          .setValue(s.hubSoftDegree)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.hubSoftDegree = v;
            await save();
          })
      );

    new Setting(containerEl)
      .setName("Penalty sharpness")
      .setDesc("How hard the busiest notes are pushed out of routes.")
      .addSlider((sl) =>
        sl
          .setLimits(1, 4, 0.5)
          .setValue(s.hubExponent)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.hubExponent = v;
            await save();
          })
      );

    new Setting(containerEl)
      .setName("Never route through")
      .setDesc("Note names (or full paths) to keep out of the middle of a route.")
      .addTextArea((t) =>
        t.setValue(s.excludedHubNotes.join(", ")).onChange(async (v) => {
          s.excludedHubNotes = asList(v);
          await save();
        })
      );

    new Setting(containerEl).setName("Weaker connections").setHeading();

    new Setting(containerEl)
      .setName("Connect through missing notes")
      .setDesc("Two notes both linking a note that doesn't exist — like [[MAC]] — are related.")
      .addToggle((t) =>
        t.setValue(s.useDanglingEdges).onChange(async (v) => {
          s.useDanglingEdges = v;
          await save();
        })
      );

    new Setting(containerEl)
      .setName("Missing-note limit")
      .setDesc("A missing note linked from more notes than this connects nothing in particular.")
      .addSlider((sl) =>
        sl
          .setLimits(2, 60, 1)
          .setValue(s.danglingHubThreshold)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.danglingHubThreshold = v;
            await save();
          })
      );

    new Setting(containerEl)
      .setName("Connect through shared tags")
      .addToggle((t) =>
        t.setValue(s.useTagEdges).onChange(async (v) => {
          s.useTagEdges = v;
          await save();
        })
      );

    new Setting(containerEl)
      .setName("Tag limit")
      .setDesc("A tag on more notes than this is a category, not a connection.")
      .addSlider((sl) =>
        sl
          .setLimits(5, 150, 5)
          .setValue(s.tagHubThreshold)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.tagHubThreshold = v;
            await save();
          })
      );

    new Setting(containerEl).setName("Suggested links").setHeading();

    new Setting(containerEl)
      .setName("How many to suggest")
      .addSlider((sl) =>
        sl
          .setLimits(3, 30, 1)
          .setValue(s.maxSuggestions)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.maxSuggestions = v;
            await save();
          })
      );

    new Setting(containerEl)
      .setName("Confidence threshold")
      .setDesc("Raise this if suggestions feel like a stretch; lower it to see more.")
      .addSlider((sl) =>
        sl
          .setLimits(0.05, 0.6, 0.05)
          .setValue(s.minSuggestionScore)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.minSuggestionScore = v;
            await save();
          })
      );

    new Setting(containerEl)
      .setName("Where to insert a link")
      .setDesc("Under a heading, at the cursor, or into a related: frontmatter list.")
      .addDropdown((d) =>
        d
          .addOptions({ section: "Under a heading", cursor: "At the cursor", frontmatter: "In frontmatter" })
          .setValue(s.insertTarget)
          .onChange(async (v) => {
            s.insertTarget = v as typeof s.insertTarget;
            await save();
          })
      );

    new Setting(containerEl)
      .setName("Heading to insert under")
      .setDesc("Created at the end of the note if it isn't there already.")
      .addText((t) =>
        t.setValue(s.insertHeading).onChange(async (v) => {
          s.insertHeading = v.trim() || CONNECTIONS_DEFAULTS.insertHeading;
          await save();
        })
      );

    new Setting(containerEl).setName("Search").setHeading();

    new Setting(containerEl)
      .setName("Favour nearby notes")
      .setDesc("How much closeness to the open note reorders results. It never adds a result that doesn't match.")
      .addSlider((sl) =>
        sl
          .setLimits(0, 2, 0.1)
          .setValue(s.graphBoost)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.graphBoost = v;
            await save();
          })
      );

    new Setting(containerEl).setName("Text index").setHeading();

    new Setting(containerEl)
      .setName("Build on startup")
      .setDesc(
        "Needed for suggestions and for finding connections between notes that share no links. " +
          "Reads every note in the background; paths and the neighbourhood panel work without it."
      )
      .addToggle((t) =>
        t.setValue(s.indexOnStartup).onChange(async (v) => {
          s.indexOnStartup = v;
          await save();
        })
      );

    const progress = this.plugin.textStore.progress;
    new Setting(containerEl)
      .setName("Status")
      .setDesc(
        progress.ready
          ? `Indexed ${progress.total} notes.`
          : progress.building
            ? `Reading notes… ${progress.done} / ${progress.total}`
            : "Not built."
      )
      .addButton((btn) =>
        btn.setButtonText("Rebuild now").onClick(async () => {
          await this.plugin.textStore.build();
          this.rerender();
        })
      );
  }
}
