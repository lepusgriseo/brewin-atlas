// The charts, in plain elements so that they take the theme, wrap on a phone and can be read aloud. Every mark carries
// its figure in words (Obsidian shows an aria-label as a tooltip), and every bar prints its value beside it.

import { short } from "./dashboard";

/** How sure a record is that a place stands: drawn solid, striped, faded and hollow, as the map's pins are. */
export type Fill = "built" | "planned" | "gone" | "unknown";
export const FILLS: { id: Fill; label: string }[] = [
  { id: "built", label: "Working" },
  { id: "planned", label: "Planned" },
  { id: "gone", label: "Closed or dropped" },
  { id: "unknown", label: "Not clear" },
];

export interface Segment {
  name: string;
  value: number;
  /** A family's number, for its colour. */
  family?: number;
  fill?: Fill;
}

export interface BarRow {
  label: string;
  segments: Segment[];
  /** Printed at the end; the segments' sum when left out. */
  value?: string;
  family?: number;
  onClick?: () => void;
  /** What the click does, for the tooltip. */
  hint?: string;
}

const n = (x: number): string => Math.round(x).toLocaleString("en-GB");
const total = (r: BarRow): number => r.segments.reduce((a, s) => a + s.value, 0);
export const familyClass = (f: number | undefined): string => (f === undefined ? "" : ` brewin-atlas-fam-${f}`);

/** One bar of parts, filling its width by `share`. */
export function stack(parent: HTMLElement, segments: Segment[], share = 1): HTMLElement {
  const bar = parent.createDiv({ cls: "brewin-atlas-stack" });
  bar.style.setProperty("--share", `${Math.max(0.6, share * 100)}%`);
  for (const s of segments) {
    if (s.value <= 0) continue;
    const el = bar.createSpan({ cls: `brewin-atlas-seg${familyClass(s.family)}${s.fill ? ` is-${s.fill}` : ""}` });
    el.style.setProperty("--n", String(s.value));
  }
  return bar;
}

/** Bars side by side on one scale, the longest filling the track, unless a list beside it has a longer one: `least`. */
export function bars(parent: HTMLElement, rows: BarRow[], format: (x: number) => string = short, least = 1): void {
  const list = parent.createDiv({ cls: "brewin-atlas-bars" });
  const max = Math.max(...rows.map(total), least);
  for (const r of rows) {
    const row = r.onClick ? list.createEl("button", { cls: "brewin-atlas-bar" }) : list.createDiv({ cls: "brewin-atlas-bar" });
    if (r.family !== undefined) row.addClass(familyClass(r.family).trim());
    row.createSpan({ cls: "brewin-atlas-bar-label", text: r.label });
    row.createSpan({ cls: "brewin-atlas-bar-value", text: r.value ?? format(total(r)) });
    stack(row.createDiv({ cls: "brewin-atlas-bar-track" }), r.segments, total(r) / max);
    const parts = r.segments.filter((s) => s.value > 0);
    const said = parts.length > 1 ? `: ${parts.map((s) => `${s.name} ${format(s.value)}`).join(", ")}` : `: ${format(total(r))}`;
    row.setAttr("aria-label", `${r.label}${said}${r.hint ? `. ${r.hint}` : ""}`);
    if (r.onClick) row.addEventListener("click", r.onClick);
  }
}

/** A figure at the front of its text, with nothing but a unit after it: "1,234 links", "24% of routes", "9 of 10", "812 (4%)". */
const FIGURE = /^([\d,.]+)(?:%? (?:links?|notes?|bytes|days|of routes)|%| of ([\d,.]+)| \(\d+%\))?$/;

/** Bars behind the rows of each section where every row's figure counts the same thing. */
export function drawShares(root: HTMLElement): void {
  for (const body of Array.from(root.querySelectorAll<HTMLElement>(".brewin-atlas-intel-section-body"))) {
    const rows = Array.from(body.children).filter((r): r is HTMLElement => r.matches(".brewin-atlas-intel-row, .brewin-atlas-trust-row"));
    const read = rows.map((r) => FIGURE.exec(r.querySelector(".brewin-atlas-intel-row-meta, .brewin-atlas-trust-value")?.textContent?.trim() ?? ""));
    if (rows.length < 3 || read.some((m) => !m)) continue;
    const num = (s: string): number => Number(s.replace(/,/g, ""));
    const values = read.map((m) => (m![2] ? num(m![1]) / Math.max(1, num(m![2])) : num(m![1])));
    const max = read.every((m) => m![2]) ? 1 : Math.max(...values, 1);
    rows.forEach((r, i) => {
      r.addClass("has-share");
      r.style.setProperty("--share", `${(values[i] / max) * 100}%`);
    });
  }
}

/** What the solid, striped, faded and hollow fills mean. */
export function fillKey(parent: HTMLElement, used: Fill[]): void {
  const key = parent.createDiv({ cls: "brewin-atlas-key" });
  for (const f of FILLS.filter((x) => used.includes(x.id))) {
    const item = key.createSpan({ cls: "brewin-atlas-key-item" });
    item.createSpan({ cls: `brewin-atlas-seg is-${f.id}` });
    item.createSpan({ text: f.label });
  }
}

export interface Column {
  label: string;
  segments: Segment[];
}

/** Columns through time, with the figure for the one pointed at written above them. */
export function columns(parent: HTMLElement, cols: Column[], ticks: { at: number; text: string }[]): void {
  const box = parent.createDiv({ cls: "brewin-atlas-cols" });
  const max = Math.max(...cols.map((c) => c.segments.reduce((a, s) => a + s.value, 0)), 1);
  const peak = cols.reduce((best, c, i) => (sumOf(c) > sumOf(cols[best]) ? i : best), 0);
  const read = box.createDiv({ cls: "brewin-atlas-cols-read" });
  const plot = box.createDiv({ cls: "brewin-atlas-cols-plot" });
  const els: HTMLElement[] = [];
  const say = (i: number): void => {
    read.empty();
    const c = cols[i];
    read.createSpan({ cls: "brewin-atlas-cols-big", text: n(sumOf(c)) });
    read.createSpan({ text: ` opened ${c.label}` });
    const parts = c.segments.filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
    if (parts.length > 1) read.createSpan({ cls: "brewin-atlas-cols-parts", text: parts.slice(0, 3).map((s) => `${s.name} ${short(s.value)}`).join(" · ") });
    els.forEach((el, j) => el.toggleClass("is-on", i === j));
  };
  cols.forEach((c, i) => {
    const col = plot.createDiv({ cls: "brewin-atlas-col", attr: { tabindex: "0", role: "img", "aria-label": `${n(sumOf(c))} opened ${c.label}` } });
    const inner = col.createDiv({ cls: "brewin-atlas-col-bar" });
    inner.style.setProperty("--share", `${(sumOf(c) / max) * 100}%`);
    for (const s of c.segments) {
      if (s.value <= 0) continue;
      inner.createDiv({ cls: `brewin-atlas-seg${familyClass(s.family)}` }).style.setProperty("--n", String(s.value));
    }
    els.push(col);
    for (const on of ["pointerenter", "focus", "click"] as const) col.addEventListener(on, () => say(i));
  });
  plot.addEventListener("pointerleave", () => say(peak));
  const axis = box.createDiv({ cls: "brewin-atlas-cols-axis" });
  for (const t of ticks) axis.createSpan({ text: t.text }).style.setProperty("--at", `${((t.at + 0.5) / cols.length) * 100}%`);
  say(peak);
}

const sumOf = (c: Column): number => c.segments.reduce((a, s) => a + s.value, 0);
