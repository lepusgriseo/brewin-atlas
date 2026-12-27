// A scenario as a note records it: a `brewin-atlas` block that says what to work out, and a snapshot of the answer.
// No Obsidian imports → unit-testable.
//
//   ```brewin-atlas
//   scenario: acquisition
//   acquirer: [[Northwind]]
//   target: [[Southgate]]
//   ```

import { Prediction, predictionsOf, predictionsYaml, stampOf, stampYaml } from "./predictions";
import { NETWORKS, NetworkId } from "./regions";
import { Scenario, toMarkdown } from "./scenario";

/** A thing the scenario names: the link as written, and what to call it. */
export interface Named {
  link: string;
  label: string;
}

export type ScenarioSpec =
  | { type: "acquisition"; acquirer: Named; target: Named }
  | { type: "closure" | "supply"; subject: Named }
  /** A country loses a kind of route: where, which network, and the far side in words ("atlantic", "North America", "Brazil", or empty for anywhere abroad). */
  | { type: "group-loss"; where: string; network: NetworkId; far: string };

export const SCENARIO_TYPES = ["acquisition", "closure", "supply", "group-loss"] as const;

export const isScenarioSource = (source: string): boolean => /^\s*scenario\s*:/im.test(source);

function named(value: string): Named | null {
  const text = value.trim();
  const m = /^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]$/.exec(text);
  if (m) {
    const link = m[1].trim();
    return { link, label: (m[2] ?? link.slice(link.lastIndexOf("/") + 1)).trim() };
  }
  return text ? { link: text, label: text } : null;
}

/** The scenario a block asks for, or what is wrong with it. */
export function parseSpec(source: string): ScenarioSpec | string {
  const fields = new Map<string, string>();
  for (const raw of source.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z][\w -]*?)\s*:\s*(.*?)\s*$/.exec(raw);
    if (m && m[2]) fields.set(m[1].toLowerCase(), m[2]);
  }
  const type = fields.get("scenario");
  if (!type) return "no scenario given";
  if (type === "acquisition") {
    const acquirer = named(fields.get("acquirer") ?? ""), target = named(fields.get("target") ?? "");
    return acquirer && target ? { type, acquirer, target } : "an acquisition needs an acquirer and a target";
  }
  if (type === "group-loss") {
    const where = (fields.get("where") ?? "").replace(/^\[\[|\]\]$/g, "").trim();
    const network = (fields.get("network") ?? "").trim().toLowerCase() as NetworkId;
    if (!where || !(network in NETWORKS)) return `a group-loss needs where (a country) and network (${Object.keys(NETWORKS).join(", ")})`;
    return { type, where, network, far: (fields.get("far") ?? "").trim() };
  }
  if (type === "closure" || type === "supply") {
    const subject = named(fields.get("subject") ?? "");
    return subject ? { type, subject } : `a ${type} needs a subject`;
  }
  return `unknown scenario "${type}" (use ${SCENARIO_TYPES.join(", ")})`;
}

const wiki = (n: Named): string => (n.link === n.label ? `[[${n.link}]]` : `[[${n.link}|${n.label}]]`);

/** The block that makes the note work itself out again. */
export function specSource(spec: ScenarioSpec): string {
  if (spec.type === "group-loss") return `scenario: group-loss\nwhere: ${spec.where}\nnetwork: ${spec.network}${spec.far ? `\nfar: ${spec.far}` : ""}`;
  return spec.type === "acquisition"
    ? `scenario: acquisition\nacquirer: ${wiki(spec.acquirer)}\ntarget: ${wiki(spec.target)}`
    : `scenario: ${spec.type}\nsubject: ${wiki(spec.subject)}`;
}

/** A file name for the scenario: nothing a phone or Sync refuses (no colon, slash or similar). */
export function noteName(scenario: Scenario): string {
  return scenario.title.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Scenario";
}

/** The saved note: the block above a dated snapshot, so it reads on a phone without working anything out. */
export function noteText(
  spec: ScenarioSpec | null,
  scenario: Scenario,
  today: string,
  link: (path: string) => string,
  from?: { fromEvent: string; predictions: Prediction[] }
): string {
  const body = toMarkdown(scenario, link).split("\n").slice(2).join("\n");
  return [
    "---",
    "tags:",
    "  - Scenario",
    "type: scenario",
    ...(spec ? [`scenario: ${spec.type}`] : []),
    ...(from ? [`from-event: ${JSON.stringify(`[[${from.fromEvent}]]`)}`] : []),
    "trust: unverified",
    "source: Brewin Atlas scenario engine, from the vault's own notes and playbooks",
    `modified: ${today}`,
    ...stampYaml(stampOf(scenario.age)),
    ...predictionsYaml(from?.predictions ?? predictionsOf(scenario, today, stampOf(scenario.age))),
    "---",
    `# ${scenario.title}`,
    "",
    ...(spec ? ["```brewin-atlas", specSource(spec), "```", ""] : []),
    `> [!note] Worked out on ${today}`,
    `> A modelled answer from what the vault records, not a forecast.${spec ? " The block above works it out again from today's notes;" : ""} What follows is the answer as it stood on that day.`,
    "",
    body,
  ].join("\n");
}
