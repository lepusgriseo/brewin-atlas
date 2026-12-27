// Reading a question about a whole group ("if the UK lost its trans-Atlantic submarine cables"): which country, which
// network, which far side. Everything a word can mean is looked up in a table below or in the vault's own country list,
// so a word that means nothing is reported, never guessed. No Obsidian imports → unit-testable.

export type NetworkId = "cables" | "pipelines" | "power" | "railways" | "shipping" | "flights";

export interface NetworkInfo {
  /** As it reads in a sentence: "UK submarine cables". */
  label: string;
  /** The pin field that names the routes a place is on; flights have none (their routes name their two ends). */
  field?: string;
  words: RegExp;
}

// Tried in this order, so "power cable" is not taken for a submarine cable.
export const NETWORKS: Record<NetworkId, NetworkInfo> = {
  power: { label: "power cables", field: "Power cables", words: /\bpower (?:cables?|interconnectors?)\b|\binterconnectors?\b/i },
  cables: { label: "submarine cables", field: "Cables", words: /\bsubmarine\b|\bundersea\b|\bsubsea\b|\bsea cables?\b|\binternet cables?\b|\bfib(?:re|er)\b|\bcables?\b/i },
  pipelines: { label: "gas and oil pipelines", field: "Pipelines", words: /\bpipelines?\b/i },
  railways: { label: "railways", field: "Railways", words: /\brail(?:way|road)?s?\b|\btrains?\b/i },
  shipping: { label: "shipping routes", field: "Shipping routes", words: /\bshipping\b|\btrade routes?\b|\bsea lanes?\b|\bports?\b/i },
  flights: { label: "air routes", words: /\bflights?\b|\bairlines?\b|\bair routes?\b|\bairports?\b/i },
};

const NETWORK_ORDER: NetworkId[] = ["power", "cables", "pipelines", "railways", "shipping", "flights"];

/** Plain names, as the vault's country notes give them with any "(UK)" removed. A country can be in two regions. */
export const REGIONS: Record<string, string[]> = {
  "north america": ["United States", "Canada", "Mexico", "Greenland", "Bermuda"],
  "south america": ["Brazil", "Argentina", "Chile", "Peru", "Colombia", "Venezuela", "Ecuador", "Uruguay", "Paraguay", "Bolivia", "Guyana", "Suriname", "French Guiana"],
  caribbean: ["Cuba", "Jamaica", "Haiti", "Dominican Republic", "Puerto Rico", "Bahamas", "Barbados", "Trinidad and Tobago", "Martinique", "Guadeloupe", "Cayman Islands", "Antigua and Barbuda", "Saint Lucia", "Grenada", "Aruba", "Curaçao", "Saint Kitts and Nevis", "Saint Vincent and the Grenadines", "Dominica", "Turks and Caicos Islands", "British Virgin Islands", "US Virgin Islands", "Anguilla", "Montserrat", "Sint Maarten"],
  "central america": ["Panama", "Costa Rica", "Nicaragua", "Honduras", "El Salvador", "Guatemala", "Belize"],
  europe: ["United Kingdom", "Ireland", "France", "Spain", "Portugal", "Germany", "Netherlands", "Belgium", "Denmark", "Norway", "Sweden", "Finland", "Iceland", "Italy", "Greece", "Poland", "Malta", "Cyprus", "Estonia", "Latvia", "Lithuania", "Russia", "Ukraine", "Romania", "Bulgaria", "Croatia", "Turkey", "Faroe Islands", "Isle of Man", "Jersey", "Guernsey", "Gibraltar", "Austria", "Switzerland", "Czechia", "Slovakia", "Hungary", "Slovenia", "Luxembourg", "Albania", "Montenegro"],
  africa: ["Morocco", "Algeria", "Tunisia", "Libya", "Egypt", "Senegal", "Gambia", "Mauritania", "Cape Verde", "Cabo Verde", "Sierra Leone", "Liberia", "Ghana", "Nigeria", "Cameroon", "Gabon", "Angola", "South Africa", "Namibia", "Mozambique", "Kenya", "Tanzania", "Djibouti", "Sudan", "Madagascar", "Mauritius", "Côte d'Ivoire", "Ivory Coast", "Togo", "Benin", "Guinea", "Equatorial Guinea", "Republic of the Congo", "Democratic Republic of the Congo", "Somalia", "Eritrea", "Comoros", "Seychelles", "Senegal", "Guinea-Bissau", "São Tomé and Príncipe"],
  "middle east": ["Saudi Arabia", "United Arab Emirates", "Qatar", "Kuwait", "Bahrain", "Oman", "Iran", "Iraq", "Israel", "Jordan", "Lebanon", "Yemen", "Syria", "Turkey", "Egypt", "Cyprus"],
  asia: ["China", "Japan", "South Korea", "North Korea", "Taiwan", "Hong Kong", "Macau", "India", "Pakistan", "Bangladesh", "Sri Lanka", "Maldives", "Myanmar", "Thailand", "Vietnam", "Cambodia", "Malaysia", "Singapore", "Indonesia", "Philippines", "Brunei", "Mongolia", "Kazakhstan", "Uzbekistan", "Saudi Arabia", "United Arab Emirates", "Qatar", "Kuwait", "Bahrain", "Oman", "Iran", "Iraq", "Israel", "Jordan", "Lebanon", "Yemen"],
  oceania: ["Australia", "New Zealand", "Papua New Guinea", "Fiji", "Samoa", "Tonga", "Vanuatu", "New Caledonia", "French Polynesia", "Guam", "Solomon Islands", "Kiribati", "Palau", "Northern Mariana Islands", "American Samoa", "Cook Islands", "Tuvalu", "Nauru", "Marshall Islands", "Micronesia"],
};
REGIONS.americas = [...REGIONS["north america"], ...REGIONS["south america"], ...REGIONS.caribbean, ...REGIONS["central america"]];
REGIONS["asia-pacific"] = [...REGIONS.asia, ...REGIONS.oceania];
REGIONS["europe and africa"] = [...REGIONS.europe, ...REGIONS.africa];

/** Words that name a region, longest first. */
const REGION_WORDS: [RegExp, string][] = [
  [/\bnorth america(?:n)?\b/i, "north america"],
  [/\bsouth america(?:n)?\b/i, "south america"],
  [/\bcentral america(?:n)?\b/i, "central america"],
  [/\bcaribbean\b/i, "caribbean"],
  [/\bthe americas\b|\bamericas\b/i, "americas"],
  [/\bmiddle east(?:ern)?\b/i, "middle east"],
  [/\basia[- ]pacific\b/i, "asia-pacific"],
  [/\boceania\b|\bpacific islands?\b/i, "oceania"],
  [/\beurope(?:an)?\b/i, "europe"],
  [/\bafrica(?:n)?\b/i, "africa"],
  [/\basia(?:n)?\b/i, "asia"],
];

/** Another way of writing a country the vault writes one way. Plain names only, lower case. */
const ALIASES: Record<string, string> = {
  uk: "united kingdom", "u.k.": "united kingdom", britain: "united kingdom", "great britain": "united kingdom", "the uk": "united kingdom", england: "united kingdom",
  us: "united states", usa: "united states", "u.s.": "united states", "u.s.a.": "united states", "the us": "united states", "the usa": "united states", america: "united states", "the united states": "united states", "the states": "united states",
  uae: "united arab emirates", "the uae": "united arab emirates", "the netherlands": "netherlands", holland: "netherlands", "south korea": "south korea", korea: "south korea", russia: "russia", "ivory coast": "côte d'ivoire", czechia: "czechia", "czech republic": "czechia",
};

export const norm = (s: string): string => s.toLowerCase().replace(/\s*\([^)]*\)\s*$/, "").replace(/^the\s+/, "").replace(/\s+/g, " ").trim();

/** Whether a country (by any spelling) is in a region. */
export function inRegion(country: string, region: string): boolean {
  const c = norm(country);
  return (REGIONS[region] ?? []).some((r) => norm(r) === c);
}

/** The countries in the vault named in a sentence, in the order they are named. `countries` are the vault's own labels. */
export function countriesIn(question: string, countries: string[]): { label: string; at: number }[] {
  const byNorm = new Map<string, string>();
  for (const c of countries) if (!byNorm.has(norm(c))) byNorm.set(norm(c), c);
  const found: { label: string; at: number; len: number }[] = [];
  const consider = (phrase: string, label: string): void => {
    const re = new RegExp(`(?:^|[^\\p{L}.])(${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})(?=$|[^\\p{L}])`, "giu");
    for (const m of question.matchAll(re)) found.push({ label, at: m.index + m[0].length - m[1].length, len: m[1].length });
  };
  for (const [n, label] of byNorm) if (n.length >= 3) consider(n, label);
  for (const [alias, target] of Object.entries(ALIASES)) {
    const label = byNorm.get(norm(target));
    if (label) consider(alias, label);
  }
  // The longest reading of a stretch wins ("South Africa" over "Africa" is a region, not a country, but "United States"
  // must beat a short alias inside it).
  found.sort((a, b) => b.len - a.len || a.at - b.at);
  const kept: typeof found = [];
  for (const f of found) if (!kept.some((k) => f.at < k.at + k.len && k.at < f.at + f.len)) kept.push(f);
  kept.sort((a, b) => a.at - b.at);
  const seen = new Set<string>();
  return kept.filter((k) => (seen.has(k.label) ? false : (seen.add(k.label), true))).map(({ label, at }) => ({ label, at }));
}

const LOSS = /\b(lost|lose|loses|losing|loss|cut|cuts|severed|sever|severing|closed|close|closing|shut|shutdown|fail|fails|failed|failure|destroyed|sabotag\w*|knocked out|no longer|without|disconnect\w*|offline|disabled|attack\w*|damaged|taken out)\b/i;

/** How far a question reaches: another country, a region, or across an ocean. `null` means anywhere abroad. */
export type Far = { kind: "region"; region: string } | { kind: "country"; country: string } | { kind: "ocean"; ocean: "atlantic" | "pacific" } | null;

export interface GroupRead {
  /** Whether the question is a loss of a group at all (a loss word and a network word). */
  asked: boolean;
  home?: string;
  network?: NetworkId;
  far: Far;
  /** What could not be read, in words for the person asking. */
  missing: string[];
  /** What was understood, in words. */
  understood: string;
}

export function networkIn(question: string): NetworkId | undefined {
  return NETWORK_ORDER.find((id) => NETWORKS[id].words.test(question));
}

/** Read "what if the UK lost all its trans-Atlantic submarine cables" without a model. */
export function readGroup(question: string, countries: string[]): GroupRead {
  const network = networkIn(question);
  const loss = LOSS.test(question);
  const found = countriesIn(question, countries);
  const out: GroupRead = { asked: !!network && loss, far: null, missing: [], understood: "" };
  if (!out.asked) return out;
  out.network = network;
  const ocean = /\btrans-?atlantic\b|\bacross the atlantic\b/i.test(question) ? "atlantic" : /\btrans-?pacific\b|\bacross the pacific\b/i.test(question) ? "pacific" : null;
  const region = REGION_WORDS.find(([re]) => re.test(question));
  if (found[0]) out.home = found[0].label;
  if (ocean) out.far = { kind: "ocean", ocean };
  else if (region) out.far = { kind: "region", region: region[1] };
  else if (found[1]) out.far = { kind: "country", country: found[1].label };
  if (!out.home) out.missing.push("which country's network is lost (name a country in the vault, such as the UK)");
  const net = NETWORKS[network!].label;
  const far = !out.far ? "to anywhere abroad" : out.far.kind === "region" ? `to ${out.far.region}` : out.far.kind === "country" ? `to ${out.far.country}` : out.far.ocean === "atlantic" ? "across the Atlantic" : "across the Pacific";
  out.understood = `${out.home ?? "(no country)"} loses its ${net} ${far}`;
  return out;
}

/** A far side as words a saved block or a model can carry. */
export function farText(far: Far): string {
  if (!far) return "";
  return far.kind === "region" ? far.region : far.kind === "country" ? far.country : far.ocean;
}

/** The countries a far side means, given where the loss is: across the Atlantic from Europe is the Americas. */
export function farCountries(far: Far, home: string): { label: string; includes: (country: string) => boolean } | null {
  if (!far) return null;
  if (far.kind === "country") return { label: far.country, includes: (c) => norm(c) === norm(far.country) };
  if (far.kind === "region") return { label: far.region === "americas" ? "the Americas" : far.region.replace(/^./, (c) => c.toUpperCase()), includes: (c) => inRegion(c, far.region) };
  const west = inRegion(home, "americas");
  if (far.ocean === "atlantic") {
    return west
      ? { label: "Europe and Africa", includes: (c) => inRegion(c, "europe and africa") }
      : { label: "the Americas", includes: (c) => inRegion(c, "americas") };
  }
  return west
    ? { label: "Asia and Oceania", includes: (c) => inRegion(c, "asia-pacific") }
    : { label: "the Americas", includes: (c) => inRegion(c, "americas") };
}

/** A far side the model named, checked against the same tables. */
export function farFromWords(text: string, countries: string[]): Far | undefined {
  const t = text.trim();
  if (!t || /^(any|anywhere|abroad|everywhere|none|null|all)\b/i.test(t)) return null;
  if (/trans-?atlantic|atlantic/i.test(t)) return { kind: "ocean", ocean: "atlantic" };
  if (/trans-?pacific|pacific/i.test(t) && !/islands?/i.test(t)) return { kind: "ocean", ocean: "pacific" };
  const region = REGION_WORDS.find(([re]) => re.test(t));
  if (region) return { kind: "region", region: region[1] };
  const c = countriesIn(t, countries)[0];
  return c ? { kind: "country", country: c.label } : undefined;
}
