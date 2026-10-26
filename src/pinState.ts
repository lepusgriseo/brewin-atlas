// Whether a place on the map exists, is still coming, or is not happening — and the few plain
// facts its card shows. No Obsidian imports → unit-testable.
//
// Wind farms brought planning records onto the map: a refused scheme is a real record of where wind
// was turned down, but it must not look like a turbine that turns. The status is read from the
// note's own `Status:` field, so any category can use it (a data centre marked Planned, too).

export type PinState = "built" | "planned" | "gone";

/** Not happening, or no longer there. Checked first: "Planning permission expired" is gone. */
const GONE = /refus|withdr[ae]wn|abandon|expir|decommission|dismantl|retired|closed|cancel|rejected|shelved|superseded|revised|demolish|disused|mothball|shut ?down/i;
/** Not built yet — anywhere from an idea to the cranes being on site. */
const PLANNED = /plan|propos|consent|permit|approv|awaiting|submitted|application|announced|construction|pre-?construction|development|appeal/i;

export function pinState(status: unknown): PinState {
  const s = typeof status === "string" ? status : "";
  if (!s.trim()) return "built";
  if (GONE.test(s)) return "gone";
  if (/operat|in service|active|commission/i.test(s)) return "built";
  if (PLANNED.test(s)) return "planned";
  return "built";
}

/**
 * Plain (non-link) frontmatter facts worth a line on the pin's card. Link fields already show as
 * facet rows; these are the numbers and words a link cannot carry.
 */
export const CARD_FIELDS: { key: string; label: string; suffix?: string }[] = [
  { key: "Status", label: "Status" },
  { key: "MW", label: "Capacity", suffix: " MW" },
  // A battery's other number: how much it holds, so how long it can keep that output up.
  { key: "MWh", label: "Storage", suffix: " MWh" },
  { key: "Turbines", label: "Turbines" },
  { key: "Opened", label: "Opened" },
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
    const text = typeof v === "number" ? NUMBER.format(v) : String(v);
    out.push([f.label, text + (f.suffix ?? "")]);
  }
  return out;
}
