// Working out what kind of place a note is. No Obsidian imports → unit-testable.
//
// Tag first, folder second. The folder fallback is not a nicety: 18 of the 205 notes carry no
// tag at all — the five shops and the thirteen personal pins — and without it they would all
// land in one grey "other" bucket and the map would be less useful than the folder tree.

import { NoteInput } from "./types";

export interface CategoryRule {
  id: string;
  label: string;
  /**
   * A CSS custom property holding this category's colour, defined in atlas.css. Plugin-owned
   * rather than an Obsidian theme variable: the theme supplies eight hues and there are eleven
   * categories, so three pairs used to share a colour. The palette has light and dark steps and
   * was validated for colour-vision separation — see the note above `DEFAULT_CATEGORIES`.
   */
  colour: string;
  /**
   * A Lucide icon name, drawn beside the category in the filter panel. Identity must not rest on
   * colour alone: eleven hues cannot all clear the separation floors, so the icon is what tells
   * two similar colours apart, and the colour is reinforcement.
   */
  icon: string;
  /** Matched against the note's tags, including nested children: `Mine` matches `Mine/Diamond`. */
  tags: string[];
  /** Matched against the note's folder relative to the atlas root. `""` means the root itself. */
  folders: string[];
}

export const FALLBACK_CATEGORY = "other";

/**
 * The categories, in the order the legend shows them.
 *
 * **Colour.** Each takes a plugin-owned CSS variable from the palette in `atlas.css`, with
 * separate light and dark steps. That palette was validated rather than chosen by eye: every
 * adjacent pair clears the colour-vision separation floor in both modes, with one stated
 * exception — Shop and Personal in dark mode sit at ΔE 13 against a 15 target. They are the two
 * smallest categories and both mean "somewhere I go", so the confusion is cheap; the icon is what
 * distinguishes them.
 *
 * **Icons.** Eleven hues cannot all be told apart by colour alone, so every category also carries
 * a Lucide icon, shown beside it in the filter panel. Colour is the fast cue, the icon is the
 * reliable one.
 *
 * **Country is deliberately not in the palette.** It keeps `--text-muted`: a country pin sits at
 * the capital as an anchor, and grey capitals read as a background layer with the coloured
 * industry on top, which is the right visual order.
 */
export const DEFAULT_CATEGORIES: CategoryRule[] = [
  { id: "port", label: "Port", colour: "--brewin-atlas-cat-port", icon: "anchor", tags: ["Port"], folders: ["Port"] },
  // Freight infrastructure that moves goods but isn't itself a port: cargo airports, rail freight
  // terminals/Strategic Rail Freight Interchanges, and post-Brexit Border Control Posts. It takes
  // a lighter blue than Port deliberately — the two are neighbours in the supply chain, so a
  // neighbouring hue reads as kinship, and the lightness gap is what keeps them apart. Sub-typed by
  // nested tag (`Logistics/Airport`, `Logistics/RailFreight`, `Logistics/BCP`), the same pattern
  // Freeports already use (`Port/Freeport`) — which is also why existing Freeport notes stay in
  // Port rather than moving here: they already render/filter distinctly as-is.
  { id: "logistics", label: "Logistics", colour: "--brewin-atlas-cat-logistics", icon: "truck", tags: ["Logistics"], folders: ["Logistics"] },
  { id: "oilfield", label: "Oil and gas field", colour: "--brewin-atlas-cat-oilfield", icon: "fuel", tags: ["OilField"], folders: ["Oil Field", "Oil and Gas Field"] },
  { id: "bank", label: "Bank", colour: "--brewin-atlas-cat-bank", icon: "landmark", tags: ["CentralBank"], folders: ["Bank"] },
  // `Mine` owns every nested tag beneath it — `Mine/Copper`, `Mine/Lithium`, `Mine/Diamond` —
  // so a hundred resources cost one colour and still get a row each in the tag filter.
  { id: "mine", label: "Mine", colour: "--brewin-atlas-cat-mine", icon: "pickaxe", tags: ["Mine"], folders: ["Mine"] },
  // Refineries and smelters. Not extraction: these are places a resource is turned into
  // something else, often a continent away from where it came out of the ground, and putting
  // them in the same colour as the mine would hide exactly that.
  { id: "processing", label: "Processing", colour: "--brewin-atlas-cat-processing", icon: "flame", tags: ["Processing"], folders: ["Processing"] },
  // Factories building finished equipment (turbine blades, battery cells, electrolysers) rather
  // than refining a material. Takes the darker green to Processing's lighter one: same family,
  // because the two sit next to each other in the same supply chain, separated by lightness.
  { id: "manufacturing", label: "Manufacturing", colour: "--brewin-atlas-cat-manufacturing", icon: "factory", tags: ["Manufacturing"], folders: ["Manufacturing"] },
  { id: "megalithic", label: "Megalithic", colour: "--brewin-atlas-cat-megalithic", icon: "gem", tags: ["Megalithic"], folders: ["Megalithic"] },
  // Bases, dockyards, air stations and the nuclear estate — the sites the defence notes describe.
  // Deep red, the furthest hue from the industrial greens and blues it sits among, because a
  // submarine base and a factory are exactly the pair worth never confusing (Barrow builds
  // submarines, Faslane operates them).
  { id: "military", label: "Military", colour: "--brewin-atlas-cat-military", icon: "shield", tags: ["Military"], folders: ["Military"] },
  // Robot makers: the factories that build the machines, not the factories that use them — which is
  // why it is its own category rather than a nested Manufacturing tag. It takes a bronze because the
  // palette's twelve hues were already at the separation floor; a thirteenth cannot be told apart by
  // colour in every pairing, so the `bot` icon is what carries identity here and the colour is only
  // reinforcement. Pins are HQ-level, not plant-level — stated in the Robotics hub note.
  { id: "robotics", label: "Robotics", colour: "--brewin-atlas-cat-robotics", icon: "bot", tags: ["Robotics"], folders: ["Robotics"] },
  // A country pin sits at the capital and is an anchor, not a place of interest — you go to a
  // mine, you do not "go to" France. So it takes the muted fallback tone deliberately: grey
  // capitals read as a background layer, and the coloured industry sits on top of them in the
  // right visual order. Matched by the `Countries` tag the country notes already carry (plural,
  // and distinct from the singular `Country:` link field the place-notes use). `folders` stays
  // empty so a continent subfolder name never accidentally categorises something.
  // Data centres: colocation halls, hyperscale campuses, and the national AI compute sites. Its own
  // category rather than a Manufacturing or Logistics tag because the thing that matters about a
  // data centre is neither what it makes nor what it moves — it is who owns the building, who
  // operates it, and how many megawatts the grid will give it, which is what the notes record.
  // Cyan sits a long way off Bank's darker teal (ΔE 31 light, 19 dark) and clears the palette's
  // worst existing pair by double in both modes, including simulated deuteranopia and protanopia.
  // Sub-typed by nested tag — `DataCentre/Hyperscale`, `DataCentre/Colocation`, `DataCentre/AI`,
  // `DataCentre/Planned` — the pattern Mine and Logistics already use.
  { id: "datacentre", label: "Data Centre", colour: "--brewin-atlas-cat-datacentre", icon: "server", tags: ["DataCentre"], folders: ["Data Centre"] },
  // The internet's physical layer, in three categories so each can be switched off on its own —
  // together they are thousands of pins, far more than everything else on the map.
  // Where a submarine cable comes ashore. TeleGeography's landing points mark the town, not the
  // station building, which each note says. Coral: hue 20°, ΔE 22 light / 24 dark from every
  // existing colour at worst, including simulated deuteranopia and protanopia.
  { id: "cablelanding", label: "Cable landing", colour: "--brewin-atlas-cat-cablelanding", icon: "cable", tags: ["Internet/CableLanding"], folders: ["Cable Landing"] },
  // Internet exchange points, pinned at the building where most of their networks connect.
  // Violet: ΔE 38 light / 17 dark.
  { id: "ixp", label: "Internet exchange", colour: "--brewin-atlas-cat-ixp", icon: "network", tags: ["Internet/IXP"], folders: ["Internet Exchange"] },
  // The companies and bodies behind the network: headquarters (`NetworkIndustry/HQ`) and the
  // factories that make the equipment, fibre and cable (`NetworkIndustry/Factory`). Not `Network/`:
  // Brewin LAN already owns `Network/Device` and `Network/VLAN` for the home network's own notes.
  // Magenta: ΔE 17 in both modes — past sixteen hues the icon carries identity, colour the fast cue.
  // Wind farms: OpenStreetMap's worldwide, and the UK government's planning database for Britain,
  // refused schemes included (drawn faded — see pinState). Peach: hue 45°, ΔE 16.8 from every other
  // colour in both modes, the best a seventeenth hue can do; the `wind` icon carries identity.
  // Sub-typed by nested tag: `WindFarm/Onshore`, `WindFarm/Offshore`.
  { id: "windfarm", label: "Wind farm", colour: "--brewin-atlas-cat-windfarm", icon: "wind", tags: ["WindFarm"], folders: ["Wind Farm"] },
  // Solar farms, sourced the same way: OpenStreetMap for the world (only plants it names or sizes at
  // 1 MW or more — most of its 111,000 are unnamed rooftop arrays), the planning database for Britain.
  // Periwinkle: hue 290°, ΔE 18.6 light / 15.1 dark from every other colour. Sun-yellow would be the
  // obvious pick but is muddy olive on white (ΔE 10.8) and sits on Mine's gold; the `sun` icon says solar.
  // Sub-typed by nested tag: `SolarFarm/Photovoltaic`, `SolarFarm/Thermal`, `SolarFarm/Floating`, `SolarFarm/Rooftop`.
  { id: "solarfarm", label: "Solar farm", colour: "--brewin-atlas-cat-solarfarm", icon: "sun", tags: ["SolarFarm"], folders: ["Solar Farm"] },
  // The rest of the power system, sourced like wind and solar: OpenStreetMap's plants worldwide
  // (named, or 1 MW or more), the planning database for Britain, refused schemes included. Seven
  // more hues take the palette to twenty-five, past anything colour alone can separate — each pin
  // draws its kind's icon in its head, and that is what identity rests on now. The seven were
  // computed together at one hue per kind across both modes; the worst pair is ΔE 12.1 light /
  // 12.4 dark (normal vision, deuteranopia, protanopia), against the palette's old worst of 7.0.
  // Hydro, nuclear, geothermal and bioenergy were held to their customary hues at no cost to that.
  // Hydropower — run-of-river, reservoir and pumped storage. Indigo blue, hue 296°.
  // Sub-typed: `Hydropower/RunOfRiver`, `Hydropower/Reservoir`, `Hydropower/PumpedStorage`.
  { id: "hydro", label: "Hydropower", colour: "--brewin-atlas-cat-hydro", icon: "droplet", tags: ["Hydropower"], folders: ["Hydropower"] },
  // Geothermal power stations. Crimson, hue 16° — the hot-rock end of the wheel.
  { id: "geothermal", label: "Geothermal", colour: "--brewin-atlas-cat-geothermal", icon: "thermometer", tags: ["Geothermal"], folders: ["Geothermal"] },
  // Anything burning or digesting organic matter: dedicated biomass, biogas and anaerobic
  // digestion, landfill gas, energy from waste. Sage green, hue 148°. Sub-typed: `Bioenergy/Biomass`,
  // `Bioenergy/Biogas`, `Bioenergy/LandfillGas`, `Bioenergy/Waste`, `Bioenergy/CoFiring`.
  { id: "bioenergy", label: "Bioenergy", colour: "--brewin-atlas-cat-bioenergy", icon: "leaf", tags: ["Bioenergy"], folders: ["Bioenergy"] },
  // Tidal stream, tidal range and wave. Violet, hue 308°. Sub-typed: `MarineEnergy/Tidal`, `MarineEnergy/Wave`.
  { id: "marine", label: "Tidal and wave", colour: "--brewin-atlas-cat-marine", icon: "waves", tags: ["MarineEnergy"], folders: ["Tidal and Wave"] },
  // Nuclear power stations — low-carbon, not renewable. Amber, hue 84°. `NuclearStation`, not
  // `Nuclear`: the defence notes already talk about the nuclear estate.
  { id: "nuclear", label: "Nuclear", colour: "--brewin-atlas-cat-nuclear", icon: "atom", tags: ["NuclearStation"], folders: ["Nuclear"] },
  // Grid batteries, plus the few other stores that are neither batteries nor pumped hydro
  // (`EnergyStorage/LiquidAir`, `/CompressedAir`, `/Flywheel`). Lilac, hue 316°.
  { id: "battery", label: "Battery storage", colour: "--brewin-atlas-cat-battery", icon: "battery-charging", tags: ["BatteryStorage", "EnergyStorage"], folders: ["Battery Storage"] },
  // Electrolysers making hydrogen — almost all from the UK planning database. Orchid, hue 340°.
  { id: "hydrogen", label: "Hydrogen", colour: "--brewin-atlas-cat-hydrogen", icon: "flask-conical", tags: ["HydrogenPlant"], folders: ["Hydrogen"] },
  // Gas infrastructure, from Global Energy Monitor's tracker. Pipelines themselves are routes (routeLayer.ts),
  // not pins; their pins are where a route ends and where it comes ashore, merged where several meet
  // (`GasPipelinePoint/Endpoint`, `GasPipelinePoint/Landfall`). Red-orange, hue 28°, ΔE 12.2 light / 12.0 dark.
  // Fossil power stations from GEM's Global Integrated Power Tracker: one pin per site and fuel, every status from
  // announced to retired (`CoalPlant`, `GasPlant/Gas|Oil|MultiFuel`, `/CHP`, `/Captive`). Coal brown (hue 64°, ΔE 10.3
  // light / 14.3 dark), oil and gas plum (hue 332°, ΔE 11.4 / 10.0) — kept out of the renewables' greens.
  { id: "coalplant", label: "Coal power station", colour: "--brewin-atlas-cat-coalplant", icon: "cloud-fog", tags: ["CoalPlant"], folders: ["Coal Plant"] },
  { id: "gasplant", label: "Oil and gas power station", colour: "--brewin-atlas-cat-gasplant", icon: "flame-kindling", tags: ["GasPlant"], folders: ["Oil and Gas Plant"] },
  // Methane plumes seen from aircraft and satellites (GEM & Carbon Mapper; CC BY-NC-SA): one observation each, tagged by
  // what leaked (`MethanePlume/CoalMine`, `/Landfill`, `/OilAndGas`, `/Agriculture`). Rose, hue 8°, ΔE 11.0 / 13.0.
  { id: "methaneplume", label: "Methane plume", colour: "--brewin-atlas-cat-methaneplume", icon: "cloudy", tags: ["MethanePlume"], folders: ["Methane Plume"] },
  { id: "pipelinepoint", label: "Pipeline point", colour: "--brewin-atlas-cat-pipelinepoint", icon: "waypoints", tags: ["GasPipelinePoint", "OilPipelinePoint"], folders: ["Gas Pipeline Point", "Oil Pipeline Point"] },
  // LNG import and export terminals, floating ones included (`LNGTerminal/Import`, `/Export`, `/Floating`).
  // Cold blue, hue 260°, ΔE 12.2 light / 10.9 dark; the ship carries identity.
  { id: "lng", label: "LNG terminal", colour: "--brewin-atlas-cat-lng", icon: "ship", tags: ["LNGTerminal"], folders: ["LNG Terminal"] },
  // Subsea power cables' landfalls and land ends (`PowerCablePoint/Landfall`, `/Terminus`), from OpenStreetMap. Violet,
  // hue 308°, ΔE 11.6 light / 11.8 dark — near the magenta of the cable lines without being mistaken for them.
  { id: "powercablepoint", label: "Power cable point", colour: "--brewin-atlas-cat-powercablepoint", icon: "plug-zap", tags: ["PowerCablePoint"], folders: ["Power Cable Point"] },
  // Shipping chokepoints: the straits and canals world trade squeezes through (IMF PortWatch's 28). Sea green,
  // hue 188°, ΔE 12.7 light / 9.3 dark; the ship's wheel carries identity.
  // Railway stations, halts and tram stops (UK first), kept as data pins: the national network, metros, trams and
  // heritage lines (`RailStation/National`, `/Metro`, `/LightRail`, `/Tram`, `/Heritage`, `/Disused`). Their `Railways:`
  // field lights the lines through them. Green, hue 140°, ΔE 10.0 light / 11.1 dark from every other colour; the train carries identity.
  { id: "railstation", label: "Railway station", colour: "--brewin-atlas-cat-railstation", icon: "train-front", tags: ["RailStation"], folders: ["Railway Station"] },
  { id: "chokepoint", label: "Shipping chokepoint", colour: "--brewin-atlas-cat-chokepoint", icon: "ship-wheel", tags: ["Chokepoint"], folders: ["Chokepoint"] },
  // Large and medium airports (`Airport/Large`, `/Medium`), from OurAirports, kept as data pins.
  { id: "airport", label: "Airport", colour: "--brewin-atlas-cat-airport", icon: "plane", tags: ["Airport"], folders: ["Airport"] },
  { id: "network", label: "Network industry", colour: "--brewin-atlas-cat-network", icon: "router", tags: ["NetworkIndustry"], folders: ["Network Industry"] },
  // UK mobile masts: Ofcom's 2012 Sitefinder register merged with the live Wireless Telegraphy Register's microwave
  // links, one pin per site (`MobileMast/Macro`, `/SmallCell`, `/Emergency` for Airwave, `/Rail` for GSM-R). Some
  // 48,000 pins, more than any other kind in Britain, so they get a family switch of their own to hide them.
  // Cornflower, hue 280°, ΔE 10.1 light / 10.3 dark from every other colour (the palette's worst pairs are ~9–10);
  // the radio tower carries identity.
  { id: "mobilemast", label: "Mobile mast", colour: "--brewin-atlas-cat-mobilemast", icon: "radio-tower", tags: ["MobileMast"], folders: ["Mobile Mast"] },
  { id: "country", label: "Country", colour: "--text-muted", icon: "flag", tags: ["Countries"], folders: [] },
  { id: "shop", label: "Shop", colour: "--brewin-atlas-cat-shop", icon: "shopping-bag", tags: ["Shop"], folders: ["Shops"] },
  // Everything loose at the atlas root is somewhere the user personally goes — homes, hotels,
  // the café, the three work sites. They earn their own colour rather than the fallback grey.
  { id: "personal", label: "Personal", colour: "--brewin-atlas-cat-personal", icon: "house", tags: [], folders: [""] },
];

/** Does `tag` sit at or below `rule`? `Mine` owns `Mine/Diamond`, but not `Minehead`. */
export function tagMatches(rule: string, tag: string): boolean {
  if (tag === rule) return true;
  return tag.startsWith(rule + "/");
}

export function deriveCategory(note: NoteInput, rules: CategoryRule[]): string {
  for (const rule of rules) {
    if (note.tags.some((t) => rule.tags.some((r) => tagMatches(r, t)))) return rule.id;
  }
  // Only once no tag has claimed the note, so a mis-filed note keeps the category it declares.
  for (const rule of rules) {
    if (rule.folders.includes(note.folder)) return rule.id;
  }
  return FALLBACK_CATEGORY;
}

export function categoryLabel(id: string, rules: CategoryRule[]): string {
  return rules.find((r) => r.id === id)?.label ?? "Other";
}

export function categoryColour(id: string, rules: CategoryRule[]): string {
  return rules.find((r) => r.id === id)?.colour ?? "--text-muted";
}

/**
 * The category's Lucide icon name. `circle-dot` for anything uncategorised, and for a category
 * saved by a version of the plugin that had no icons — a settings file older than the palette
 * would otherwise ask `setIcon` for `undefined` and render nothing at all.
 */
export function categoryIcon(id: string, rules: CategoryRule[]): string {
  return rules.find((r) => r.id === id)?.icon || "circle-dot";
}
