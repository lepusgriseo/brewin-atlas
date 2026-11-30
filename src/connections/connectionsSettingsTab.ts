import { Defs, heading, note, settingRow } from "../settingDefs";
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

  addDefinitions(defs: Defs): void {
    const s = this.plugin.settings;
    const save = async (): Promise<void> => {
      await this.plugin.saveSettings();
      this.plugin.refreshViews();
    };

    defs.push(heading("Scope"));

    defs.push(settingRow("Excluded folders", "Left out of the graph entirely: archives, templates, attachments.", (sr) => sr.addTextArea((t) =>
        t.setValue(s.excludedFolders.join(", ")).onChange(async (v) => {
          s.excludedFolders = asList(v);
          await save();
        })
      )));

    defs.push(settingRow("Hierarchy field", "Frontmatter key holding the parent link.", (sr) => sr.addText((t) =>
        t.setValue(s.hierarchyField).onChange(async (v) => {
          s.hierarchyField = v.trim() || CONNECTIONS_DEFAULTS.hierarchyField;
          await save();
        })
      )));

    defs.push(settingRow("Other link fields", "Frontmatter keys whose links also count as connections.", (sr) => sr.addText((t) =>
        t.setValue(s.extraLinkFields.join(", ")).onChange(async (v) => {
          s.extraLinkFields = asList(v);
          await save();
        })
      )));

    defs.push(heading("Path finding"));

    defs.push(settingRow("Maximum hops", "Beyond about five links, a connection stops meaning anything.", (sr) => sr.addSlider((sl) =>
        sl
          .setLimits(2, 8, 1)
          .setValue(s.maxHops)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.maxHops = v;
            await save();
          })
      )));

    defs.push(settingRow("Alternative routes", "How many genuinely different explanations to offer.", (sr) => sr.addSlider((sl) =>
        sl
          .setLimits(1, 10, 1)
          .setValue(s.maxPaths)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.maxPaths = v;
            await save();
          })
      )));

    defs.push(settingRow("Penalise hub notes", "Without this, everything is two hops apart via Days or 05_Resources and no result means anything.", (sr) => sr.addToggle((t) =>
        t.setValue(s.hubPenaltyEnabled).onChange(async (v) => {
          s.hubPenaltyEnabled = v;
          await save();
        })
      )));

    defs.push(settingRow("Normal connectedness", "Notes with fewer links than this are never penalised. Raise it if good routes are being avoided.", (sr) => sr.addSlider((sl) =>
        sl
          .setLimits(4, 60, 1)
          .setValue(s.hubSoftDegree)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.hubSoftDegree = v;
            await save();
          })
      )));

    defs.push(settingRow("Penalty sharpness", "How hard the busiest notes are pushed out of routes.", (sr) => sr.addSlider((sl) =>
        sl
          .setLimits(1, 4, 0.5)
          .setValue(s.hubExponent)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.hubExponent = v;
            await save();
          })
      )));

    defs.push(settingRow("Never route through", "Note names (or full paths) to keep out of the middle of a route.", (sr) => sr.addTextArea((t) =>
        t.setValue(s.excludedHubNotes.join(", ")).onChange(async (v) => {
          s.excludedHubNotes = asList(v);
          await save();
        })
      )));

    defs.push(heading("Weaker connections"));

    defs.push(settingRow("Connect through missing notes", "Two notes both linking a note that doesn't exist — like [[MAC]] — are related.", (sr) => sr.addToggle((t) =>
        t.setValue(s.useDanglingEdges).onChange(async (v) => {
          s.useDanglingEdges = v;
          await save();
        })
      )));

    defs.push(settingRow("Missing-note limit", "A missing note linked from more notes than this connects nothing in particular.", (sr) => sr.addSlider((sl) =>
        sl
          .setLimits(2, 60, 1)
          .setValue(s.danglingHubThreshold)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.danglingHubThreshold = v;
            await save();
          })
      )));

    defs.push(settingRow("Connect through shared tags", undefined, (sr) => sr.addToggle((t) =>
        t.setValue(s.useTagEdges).onChange(async (v) => {
          s.useTagEdges = v;
          await save();
        })
      )));

    defs.push(settingRow("Tag limit", "A tag on more notes than this is a category, not a connection.", (sr) => sr.addSlider((sl) =>
        sl
          .setLimits(5, 150, 5)
          .setValue(s.tagHubThreshold)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.tagHubThreshold = v;
            await save();
          })
      )));

    defs.push(heading("Suggested links"));

    defs.push(settingRow("How many to suggest", undefined, (sr) => sr.addSlider((sl) =>
        sl
          .setLimits(3, 30, 1)
          .setValue(s.maxSuggestions)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.maxSuggestions = v;
            await save();
          })
      )));

    defs.push(settingRow("Confidence threshold", "Raise this if suggestions feel like a stretch; lower it to see more.", (sr) => sr.addSlider((sl) =>
        sl
          .setLimits(0.05, 0.6, 0.05)
          .setValue(s.minSuggestionScore)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.minSuggestionScore = v;
            await save();
          })
      )));

    defs.push(settingRow("Where to insert a link", "Under a heading, at the cursor, or into a related: frontmatter list.", (sr) => sr.addDropdown((d) =>
        d
          .addOptions({ section: "Under a heading", cursor: "At the cursor", frontmatter: "In frontmatter" })
          .setValue(s.insertTarget)
          .onChange(async (v) => {
            s.insertTarget = v as typeof s.insertTarget;
            await save();
          })
      )));

    defs.push(settingRow("Heading to insert under", "Created at the end of the note if it isn't there already.", (sr) => sr.addText((t) =>
        t.setValue(s.insertHeading).onChange(async (v) => {
          s.insertHeading = v.trim() || CONNECTIONS_DEFAULTS.insertHeading;
          await save();
        })
      )));

    defs.push(heading("Search"));

    defs.push(settingRow("Favour nearby notes", "How much closeness to the open note reorders results. It never adds a result that doesn't match.", (sr) => sr.addSlider((sl) =>
        sl
          .setLimits(0, 2, 0.1)
          .setValue(s.graphBoost)
          .setDynamicTooltip()
          .onChange(async (v) => {
            s.graphBoost = v;
            await save();
          })
      )));

    defs.push(heading("Text index"));

    defs.push(settingRow("Build on startup", "Needed for suggestions and for finding connections between notes that share no links. " +
          "Reads every note in the background; paths and the neighbourhood panel work without it.", (sr) => sr.addToggle((t) =>
        t.setValue(s.indexOnStartup).onChange(async (v) => {
          s.indexOnStartup = v;
          await save();
        })
      )));

    const progress = this.plugin.textStore.progress;
    defs.push(settingRow("Status", progress.ready
          ? `Indexed ${progress.total} notes.`
          : progress.building
            ? `Reading notes… ${progress.done} / ${progress.total}`
            : "Not built.", (sr) => sr.addButton((btn) =>
        btn.setButtonText("Rebuild now").onClick(async () => {
          await this.plugin.textStore.build();
          this.rerender();
        })
      )));
  }
}
