// Draws a direct answer: what the vault says, what it does not, and how old that is. Used by Explore and Ask Atlas.

import { ageLine, sourcesLine } from "./evidenceAge";
import { bars, Fill, fillKey, stack } from "./charts";
import { familyIndex } from "./dashboard";
import { recordedState } from "./pinState";
import { Answer, operatorsOf, ownersOf } from "./question";
import type { Direct } from "./questionRunner";
import { WorldMap } from "./worldMap";
import type { FindItem } from "./search";

export function drawAnswer(parent: HTMLElement, d: Direct, onOther: (item: FindItem) => void): HTMLElement {
  const { answer: a, age, others } = d;
  const card = parent.createDiv({ cls: "brewin-atlas-home-card brewin-atlas-answer" });
  card.createDiv({ cls: "brewin-atlas-answer-headline", text: a.headline, attr: { role: "heading", "aria-level": "2" } });
  for (const line of a.lines) card.createDiv({ cls: "brewin-atlas-answer-line", text: line });
  if (a.places.length > 1) drawPicture(card, a, d.query?.ask === "near");
  else if (a.table) drawTable(card, a.table);
  if (a.unknown.length) {
    const gap = card.createDiv({ cls: "brewin-atlas-answer-gap" });
    gap.createDiv({ cls: "brewin-atlas-answer-label", text: "What Atlas doesn't know" });
    const list = gap.createEl("ul");
    for (const u of a.unknown) list.createEl("li", { text: u });
  }
  if (age) {
    const from = card.createDiv({ cls: "brewin-atlas-answer-from" });
    from.createDiv({ text: ageLine(age) });
    const sources = sourcesLine(age);
    if (sources) from.createDiv({ text: sources });
  }
  if (others.length) {
    const row = card.createDiv({ cls: "brewin-atlas-explore-chips brewin-atlas-answer-others" });
    row.createSpan({ cls: "brewin-atlas-explore-why", text: "Did you mean" });
    for (const o of others) {
      const b = row.createEl("button", { cls: "brewin-atlas-explore-chip", text: o.detail ? `${o.title} · ${o.detail}` : o.title });
      b.addEventListener("click", () => onOther(o));
    }
  }
  return card;
}

function drawTable(parent: HTMLElement, t: NonNullable<Answer["table"]>): void {
  parent.createDiv({ cls: "brewin-atlas-insight-label", text: t.head[0] });
  bars(parent, t.rows.map(([label, v], i) => ({ label, value: v, segments: [{ name: t.head[1], value: t.values?.[i] ?? (Number(v.replace(/,/g, "")) || 0) }] })));
}

/** Where the places are, how many of them work, and how they divide up. */
function drawPicture(card: HTMLElement, a: Answer, near: boolean): void {
  const pins = a.places.map((p) => p.pin);
  const row = card.createDiv({ cls: "brewin-atlas-answer-picture" });
  const frame = row.createDiv({ cls: "brewin-atlas-answer-map" });
  const map = new WorldMap(frame, { fit: true });
  map.set(pins.map((p) => ({ ...p.coord, family: familyIndex(p.category), count: 1 })), `Map of ${pins.length.toLocaleString("en-GB")} places`);
  const side = row.createDiv({ cls: "brewin-atlas-answer-side" });
  const by: Record<Fill, number> = { built: 0, planned: 0, gone: 0, unknown: 0 };
  for (const p of pins) {
    by[recordedState(p.frontmatter?.Status ?? p.frontmatter?.status)]++;
  }
  const used = (Object.keys(by) as Fill[]).filter((f) => by[f] > 0);
  const family = familyIndex(pins[0].category);
  if (used.length > 1 && !near) {
    side.createDiv({ cls: "brewin-atlas-insight-label", text: "By recorded status" });
    stack(side, used.map((f) => ({ name: f, value: by[f], family, fill: f }))).addClass("is-tall");
    fillKey(side.createDiv({ cls: `brewin-atlas-fam-${family}` }), used);
  }
  if (a.table) drawTable(side, a.table);
  const owners = new Map<string, number>();
  for (const p of pins) {
    const named = ownersOf(p.frontmatter);
    for (const o of named.length ? named : operatorsOf(p.frontmatter)) owners.set(o, (owners.get(o) ?? 0) + 1);
  }
  if (!near && owners.size > 1) {
    side.createDiv({ cls: "brewin-atlas-insight-label", text: "Named most often as owner or operator" });
    bars(side, [...owners].sort((x, y) => y[1] - x[1]).slice(0, a.table ? 4 : 6).map(([label, value]) => ({ label, family, segments: [{ name: "", value, family }] })));
  }
}
