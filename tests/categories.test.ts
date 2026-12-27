import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_CATEGORIES, categoryIcon, deriveCategory, tagMatches } from "../src/categories";
import { NoteInput } from "../src/types";

function note(partial: Partial<NoteInput>): NoteInput {
  return {
    path: "51_Atlas/x.md",
    title: "x",
    folder: "",
    rawLocation: "0,0",
    tags: [],
    rawTags: undefined,
    fields: new Map(),
    links: [],
    danglingLinks: [],
    ...partial,
  };
}

test("a nested tag belongs to its parent's category", () => {
  // Three mines are tagged Mine/Diamond rather than Mine.
  assert.ok(tagMatches("Mine", "Mine/Diamond"));
  assert.ok(tagMatches("Mine", "Mine"));
});

test("a tag is not matched by mere prefix", () => {
  assert.equal(tagMatches("Mine", "Minehead"), false);
  assert.equal(tagMatches("Port", "Portugal"), false);
});

test("each energy layer's tags, nested sub-types included, land in its own kind", () => {
  const cases: [string, string][] = [
    ["Hydropower/PumpedStorage", "hydro"],
    ["Hydropower", "hydro"],
    ["Geothermal", "geothermal"],
    ["Bioenergy/LandfillGas", "bioenergy"],
    ["MarineEnergy/Tidal", "marine"],
    ["NuclearStation", "nuclear"],
    ["BatteryStorage", "battery"],
    ["EnergyStorage/LiquidAir", "battery"],
    ["HydrogenPlant", "hydrogen"],
    ["GasPipelinePoint/Landfall", "pipelinepoint"],
    ["GasPipelinePoint/Endpoint", "pipelinepoint"],
    ["LNGTerminal/Export", "lng"],
    ["LNGTerminal/Floating", "lng"],
    ["OilPipelinePoint/Landfall", "pipelinepoint"],
    ["PowerCablePoint/Landfall", "powercablepoint"],
    ["PowerCablePoint/Terminus", "powercablepoint"],
    ["Chokepoint", "chokepoint"],
    ["MobileMast/Macro", "mobilemast"],
    ["MobileMast/Emergency", "mobilemast"],
    ["RailStation/National", "railstation"],
    ["RailStation/Tram", "railstation"],
    ["CoalPlant/CHP", "coalplant"],
    ["GasPlant/MultiFuel", "gasplant"],
    ["MethanePlume/Landfill", "methaneplume"],
    ["OilField/Gas", "oilfield"],
    ["SolarFarm/Floating", "solarfarm"],
  ];
  for (const [tag, id] of cases) assert.equal(deriveCategory(note({ tags: [tag], folder: "Germany" }), DEFAULT_CATEGORIES), id, tag);
  // `Hydrogen` alone is a commodity, not a plant: Acorn's pin stays Processing by its own tag.
  assert.equal(deriveCategory(note({ tags: ["Processing"], folder: "Processing" }), DEFAULT_CATEGORIES), "processing");
  assert.equal(deriveCategory(note({ tags: ["Hydrogen"], folder: "Germany" }), DEFAULT_CATEGORIES), "other");
});

test("every kind has its own colour variable and an icon", () => {
  const colours = DEFAULT_CATEGORIES.filter((c) => c.id !== "country").map((c) => c.colour);
  assert.equal(new Set(colours).size, colours.length);
  for (const c of DEFAULT_CATEGORIES) assert.ok(c.icon, c.id);
});

test("the tag decides, even against the folder", () => {
  const misfiled = note({ tags: ["CentralBank"], folder: "Port" });
  assert.equal(deriveCategory(misfiled, DEFAULT_CATEGORIES), "bank");
});

test("the folder decides when there is no tag", () => {
  // All five shops carry no tag at all — without this they would be uncategorised.
  assert.equal(deriveCategory(note({ folder: "Shops" }), DEFAULT_CATEGORIES), "shop");
  assert.equal(deriveCategory(note({ folder: "Oil Field" }), DEFAULT_CATEGORIES), "oilfield");
});

test("a country note is categorised by its `Countries` tag", () => {
  // Country notes live under a continent subfolder in a pin folder, not the atlas root, so the
  // folder ("Africa", "Asia") tells deriveCategory nothing — the tag has to carry it.
  const algeria = note({ tags: ["Countries"], folder: "Africa" });
  assert.equal(deriveCategory(algeria, DEFAULT_CATEGORIES), "country");
});

test("the country category never folder-matches", () => {
  const rule = DEFAULT_CATEGORIES.find((c) => c.id === "country");
  assert.deepEqual(rule?.folders, []);
  // A note with an empty folder and no tag is `personal` (atlas root), not `country`.
  assert.equal(deriveCategory(note({ folder: "" }), DEFAULT_CATEGORIES), "personal");
});

test("country pins take the muted anchor tone, not a shared theme colour", () => {
  const rule = DEFAULT_CATEGORIES.find((c) => c.id === "country");
  assert.equal(rule?.colour, "--text-muted");
});

test("notes loose at the atlas root are personal places", () => {
  // The homes, hotels, café and the three Virgin Media O2 sites live here untagged.
  assert.equal(deriveCategory(note({ folder: "" }), DEFAULT_CATEGORIES), "personal");
});

test("an unknown folder with no tag falls back rather than throwing", () => {
  assert.equal(deriveCategory(note({ folder: "Lighthouses" }), DEFAULT_CATEGORIES), "other");
});

test("every default category has a distinct id", () => {
  const ids = DEFAULT_CATEGORIES.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("every category has its own colour, and they all come from the plugin palette", () => {
  // Three pairs used to share a theme colour because Obsidian supplies eight hues and there are
  // eleven categories. The palette in atlas.css replaced them, so a repeat now means two kinds of
  // place are indistinguishable on the map.
  const colours = DEFAULT_CATEGORIES.map((c) => c.colour);
  assert.equal(new Set(colours).size, colours.length, `duplicate colours: ${colours.join(", ")}`);

  for (const c of DEFAULT_CATEGORIES) {
    // Country is deliberately the muted anchor tone rather than a palette hue — see categories.ts.
    const expected = c.id === "country" ? "--text-muted" : `--brewin-atlas-cat-${c.id}`;
    assert.equal(c.colour, expected, `${c.id} should use ${expected}`);
  }
});

test("every category has an icon, because colour alone cannot carry eleven identities", () => {
  for (const c of DEFAULT_CATEGORIES) {
    assert.ok(c.icon && c.icon.length > 0, `${c.id} has no icon`);
  }
  const icons = DEFAULT_CATEGORIES.map((c) => c.icon);
  assert.equal(new Set(icons).size, icons.length, `duplicate icons: ${icons.join(", ")}`);
});

test("a category saved before icons existed still resolves to something drawable", () => {
  const legacy = DEFAULT_CATEGORIES.map(({ icon, ...rest }) => rest) as typeof DEFAULT_CATEGORIES;
  assert.equal(categoryIcon("port", legacy), "circle-dot");
  assert.equal(categoryIcon("nonsense", DEFAULT_CATEGORIES), "circle-dot");
  assert.equal(categoryIcon("military", DEFAULT_CATEGORIES), "shield");
});

test("the military category matches by tag and by folder", () => {
  const military = DEFAULT_CATEGORIES.find((c) => c.id === "military");
  assert.ok(military, "military category is defined");
  assert.equal(deriveCategory(note({ tags: ["Military"], folder: "" }), DEFAULT_CATEGORIES), "military");
  assert.equal(deriveCategory(note({ tags: [], folder: "Military" }), DEFAULT_CATEGORIES), "military");
  // Nested tags work here as they do for mines: `Military/Airbase` belongs to `Military`.
  assert.equal(deriveCategory(note({ tags: ["Military/Airbase"], folder: "" }), DEFAULT_CATEGORIES), "military");
});

test("robotics is its own category, matched by tag and by folder", () => {
  const rule = DEFAULT_CATEGORIES.find((c) => c.id === "robotics");
  assert.ok(rule, "robotics category is missing");
  assert.equal(rule?.colour, "--brewin-atlas-cat-robotics");
  assert.equal(rule?.icon, "bot");
  // Robot *makers*, not factories that use robots — so it must not be a nested Manufacturing tag.
  assert.deepEqual(rule?.tags, ["Robotics"]);
  assert.deepEqual(rule?.folders, ["Robotics"]);
  const manufacturing = DEFAULT_CATEGORIES.find((c) => c.id === "manufacturing");
  assert.notEqual(rule?.colour, manufacturing?.colour);
});

test("the data centre category matches by tag and by folder", () => {
  const dc = DEFAULT_CATEGORIES.find((c) => c.id === "datacentre");
  assert.ok(dc, "datacentre category is missing");
  assert.equal(dc?.colour, "--brewin-atlas-cat-datacentre");
  assert.equal(dc?.icon, "server");
  assert.equal(deriveCategory(note({ tags: ["DataCentre"], folder: "" }), DEFAULT_CATEGORIES), "datacentre");
  assert.equal(deriveCategory(note({ tags: [], folder: "Data Centre" }), DEFAULT_CATEGORIES), "datacentre");
  // Sub-types: a hyperscale campus and a planned site are both data centres.
  assert.equal(deriveCategory(note({ tags: ["DataCentre/Hyperscale"], folder: "" }), DEFAULT_CATEGORIES), "datacentre");
  assert.equal(deriveCategory(note({ tags: ["DataCentre/Planned"], folder: "" }), DEFAULT_CATEGORIES), "datacentre");
  // And it must not swallow a tag that merely starts with the same letters.
  assert.notEqual(deriveCategory(note({ tags: ["DataCentreAdjacent"], folder: "" }), DEFAULT_CATEGORIES), "datacentre");
});

test("the internet layer is three categories, each matched by its tag and its folder", () => {
  for (const [id, tag, folder] of [
    ["cablelanding", "Internet/CableLanding", "Cable Landing"],
    ["ixp", "Internet/IXP", "Internet Exchange"],
    ["network", "NetworkIndustry/HQ", "Network Industry"],
  ]) {
    const rule = DEFAULT_CATEGORIES.find((c) => c.id === id);
    assert.ok(rule, `${id} category is missing`);
    assert.equal(rule?.colour, `--brewin-atlas-cat-${id}`);
    assert.equal(deriveCategory(note({ tags: [tag], folder: "" }), DEFAULT_CATEGORIES), id);
    assert.equal(deriveCategory(note({ tags: [], folder }), DEFAULT_CATEGORIES), id);
  }
  // Siblings under Internet/ never claim each other's pins, and factories sit with HQs.
  assert.equal(deriveCategory(note({ tags: ["Internet/IXP"], folder: "Cable Landing" }), DEFAULT_CATEGORIES), "ixp");
  assert.equal(deriveCategory(note({ tags: ["NetworkIndustry/Factory"], folder: "" }), DEFAULT_CATEGORIES), "network");
  // Brewin LAN's home-network tags are not the industry's.
  assert.equal(deriveCategory(note({ tags: ["Network/Device"], folder: "Elsewhere" }), DEFAULT_CATEGORIES), "other");
});

test("wind farms are their own category, onshore and offshore alike", () => {
  const rule = DEFAULT_CATEGORIES.find((c) => c.id === "windfarm");
  assert.ok(rule, "windfarm category is missing");
  assert.equal(rule?.icon, "wind");
  assert.equal(deriveCategory(note({ tags: ["WindFarm/Offshore"], folder: "" }), DEFAULT_CATEGORIES), "windfarm");
  assert.equal(deriveCategory(note({ tags: [], folder: "Wind Farm" }), DEFAULT_CATEGORIES), "windfarm");
});

test("solar farms are their own category, and never claim wind farms", () => {
  const rule = DEFAULT_CATEGORIES.find((c) => c.id === "solarfarm");
  assert.ok(rule, "solarfarm category is missing");
  assert.equal(rule?.icon, "sun");
  assert.equal(deriveCategory(note({ tags: ["SolarFarm/Floating"], folder: "" }), DEFAULT_CATEGORIES), "solarfarm");
  assert.equal(deriveCategory(note({ tags: [], folder: "Solar Farm" }), DEFAULT_CATEGORIES), "solarfarm");
  assert.equal(deriveCategory(note({ tags: ["WindFarm/Onshore"], folder: "Wind Farm" }), DEFAULT_CATEGORIES), "windfarm");
});
