// Whether a place on the map exists, is still coming, or is not happening — and the few plain
// facts its card shows. No Obsidian imports → unit-testable.
//
// Wind farms brought planning records onto the map: a refused scheme is a real record of where wind
// was turned down, but it must not look like a turbine that turns. The status is read from the
// note's own `Status:` field, so any category can use it (a data centre marked Planned, too).

export type PinState = "built" | "planned" | "gone";

/** Not happening, or no longer there. Checked first: "Planning permission expired" is gone. */
const GONE = /refus|withdr[ae]wn|abandon|expir|decommission|dismantl|retired|closed|cancel|rejected|shelved|superseded|revised|demolish|disused|mothball|shut ?down|\bidled?\b/i;
/** Not built yet — anywhere from an idea to the cranes being on site. */
const PLANNED = /plan|propos|consent|permit|approv|awaiting|submitted|application|announced|construction|pre-?construction|development|appeal/i;

/** Words for something that was there and has stopped, as against one that never happened or is only paused. */
const CLOSED = /retired|closed|decommission|dismantl|demolish|disused|shut ?down/i;

/** True when a status says it closed and no property says when. */
export function closedUnknown(fm: Record<string, unknown>, endFields: string[] = ["Closed", "Decommissioned", "Retired", "Demolished"]): boolean {
  const status = fm.Status ?? fm.status;
  return typeof status === "string" && CLOSED.test(status) && endFields.every((f) => !(fm[f] ?? fm[f.toLowerCase()]));
}

export function pinState(status: unknown): PinState {
  const s = typeof status === "string" ? status : "";
  if (!s.trim()) return "built";
  if (GONE.test(s)) return "gone";
  if (/operat|in service|active|commission/i.test(s)) return "built";
  if (PLANNED.test(s)) return "planned";
  return "built";
}

/**
 * What a note's status says outright, for counting. A pin with a status nobody can read is drawn as standing, but a
 * figure must not claim it: "Unknown", "Discovered" and "Listed in 2012; not confirmed since" are none of the three.
 */
export function recordedState(status: unknown): PinState | "unknown" {
  const s = typeof status === "string" ? status : "";
  if (!s.trim() || /unknown|not confirmed|unconfirmed/i.test(s)) return "unknown";
  if (GONE.test(s) || /\binactive\b/i.test(s)) return "gone";
  if (/operat|in service|\bactive\b|commission|in use|\bopen\b|working|running|completed/i.test(s)) return "built";
  return PLANNED.test(s) ? "planned" : "unknown";
}

/**
 * Plain (non-link) frontmatter facts worth a line on the pin's card. Link fields already show as
 * facet rows; these are the numbers and words a link cannot carry.
 */
export const CARD_FIELDS: { key: string; label: string; suffix?: string; year?: boolean }[] = [
  { key: "Status", label: "Status" },
  { key: "MW", label: "Capacity", suffix: " MW" },
  // A battery's other number: how much it holds, so how long it can keep that output up.
  { key: "MWh", label: "Storage", suffix: " MWh" },
  // An LNG terminal's two numbers, kept apart: importing and exporting capacity are not the same thing.
  { key: "Export capacity", label: "Export", suffix: " Mt a year" },
  { key: "Import capacity", label: "Import", suffix: " Mt a year" },
  // A shipping chokepoint's traffic, and the oil through it where EIA counts it.
  { key: "Ships a year", label: "Ships a year" },
  { key: "Tankers a year", label: "Tankers a year" },
  { key: "Oil million bpd", label: "Oil", suffix: " million barrels a day" },
  { key: "Turbines", label: "Turbines" },
  // A mobile mast's height, and how sure the map is that it is still there (2012 register, live link licences, or both).
  { key: "Antenna height", label: "Antenna height", suffix: " m" },
  { key: "Evidence", label: "Evidence" },
  // A station's kind and network, and its three-letter code where it has one.
  { key: "Network", label: "Network" },
  { key: "CRS", label: "Code" },
  { key: "Opened", label: "Opened", year: true },
  { key: "Closed", label: "Closed", year: true },
  // Proof that it existed by then, where nothing says when it began.
  { key: "Known by", label: "There by", year: true },
  // A year worked out from something linked to the place, not recorded for it.
  { key: "Date from", label: "Year from" },
  // A gas or oil power station's fuel: gas, oil, or both.
  { key: "Fuel", label: "Fuel" },
  // A mine's or terminal's tonnage, a field's reserves, a methane plume's rate and date.
  { key: "Production Mt", label: "Production", suffix: " Mt a year" },
  { key: "Capacity Mt", label: "Capacity", suffix: " Mt a year" },
  { key: "Reserves Mboe", label: "Reserves", suffix: " million boe" },
  { key: "Methane kg per hour", label: "Methane", suffix: " kg an hour" },
  { key: "Observed", label: "Seen", year: true },
  { key: "Operator", label: "Operator" },
];

/**
 * One formatter for every card. `toLocaleString` with options builds a new one per call, and with
 * 59,000 pins that was 1.6 of the 2.4 seconds the whole pin build took.
 */
const NUMBER = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 1 });

export function cardDetails(fm: Record<string, unknown> | undefined): [string, string][] {
  const out: [string, string][] = [];
  if (!fm) return out;
  for (const f of CARD_FIELDS) {
    const v = fm[f.key];
    if (v == null || v === "" || typeof v === "object") continue;
    // A year is a name, not a quantity: 1971, never 1,971.
    const text = typeof v === "number" && !f.year ? NUMBER.format(v) : String(v);
    out.push([f.label, text + (f.suffix ?? "")]);
  }
  if (closedUnknown(fm)) out.push(["Closed", "year unknown"]);
  return out;
}
