// The pieces the country charts are drawn from: the axes, a country's line, and the credits its sources ask for.

import { breaks, Country, Figures, onAxis, Point, stretches, ticks, yearTicks } from "./countryFigures";

export const HEIGHT = 190;
export const TOP = 10;
const BOTTOM = 24;
export const LEFT = 52;
export const RIGHT = 12;

export const yearName = (y: number): string => (y <= 0 ? "year 1" : String(y));

export interface Axes {
  svg: SVGSVGElement;
  px: (year: number) => number;
  py: (value: number) => number;
  floor: number;
}

export function axes(plot: HTMLElement, w: number, room: number, [from, to]: [number, number], max: number, money: boolean, height = HEIGHT): Axes {
  const right = w - room;
  const floor = height - BOTTOM;
  const up = ticks(max);
  const top = up[up.length - 1];
  const px = (year: number): number => (to > from ? LEFT + ((year - from) / (to - from)) * (right - LEFT) : (LEFT + right) / 2);
  const py = (v: number): number => floor - (v / top) * (floor - TOP);
  const svg = plot.createSvg("svg", { attr: { viewBox: `0 0 ${w} ${height}`, width: w, height, "aria-hidden": "true" } });
  for (const v of up) {
    svg.createSvg("line", { cls: "brewin-atlas-country-grid", attr: { x1: LEFT, x2: right, y1: py(v), y2: py(v) } });
    svg.createSvg("text", { cls: ["brewin-atlas-country-tick", "is-value"], attr: { x: LEFT - 6, y: py(v) + 4 } }).textContent = onAxis(v, money);
  }
  for (const y of yearTicks(from, to, Math.floor((right - LEFT) / 58)))
    svg.createSvg("text", { cls: "brewin-atlas-country-tick", attr: { x: px(y), y: height - 6 } }).textContent = y === 0 ? "1" : String(y);
  return { svg, px, py, floor };
}

/** One country's figures, cut at gaps, dashed where estimated, with an upright at each break unless they would crowd. */
export function drawLine(svg: SVGElement, line: Point[], f: Figures, px: Axes["px"], py: Axes["py"], uprights = true): void {
  if (uprights) for (const p of breaks(line)) svg.createSvg("line", { cls: "brewin-atlas-country-break", attr: { x1: px(p.year), x2: px(p.year), y1: TOP, y2: py(0) } });
  for (const s of stretches(line, f.sources)) {
    if (s.points.length === 1) svg.createSvg("circle", { cls: "brewin-atlas-country-lone", attr: { cx: px(s.points[0].year), cy: py(s.points[0].value), r: 2.5 } });
    else
      svg.createSvg("path", {
        cls: s.dashed ? ["brewin-atlas-country-line", "is-guess"] : ["brewin-atlas-country-line"],
        attr: { d: s.points.map((p, i) => `${i ? "L" : "M"}${px(p.year).toFixed(1)} ${py(p.value).toFixed(1)}`).join("") },
      });
  }
}

export function credits(parent: HTMLElement, f: Figures, countries: Country[], used: Point[], papers: boolean): void {
  const el = parent.createDiv({ cls: "brewin-atlas-country-credits" });
  el.appendText("Sources: ");
  [...new Set(used.map((p) => p.source))].forEach((id, i) => {
    const s = f.sources.get(id);
    if (i) el.appendText("; ");
    if (s?.url) el.createEl("a", { text: s.name, href: s.url });
    else el.appendText(s?.name ?? id);
    if (s?.licence) el.appendText(` (${s.licence})`);
  });
  el.appendText(countries.every((c) => c.former) || !used.some((p) => p.year < 1950) ? "." : ". Population before 1950 is for the land inside today's borders.");
  if (!papers) return;
  // Maddison's terms: whoever draws the figures names the work they came from.
  const more = parent.createEl("details", { cls: "brewin-atlas-country-credits" });
  more.createEl("summary", { text: "Original papers behind the long-run GDP" });
  const list = more.createEl("ul");
  for (const c of countries) {
    const who = countries.length > 1 ? `${c.name}, ` : "";
    for (const [when, paper] of c.papers) list.createEl("li", { text: when ? `${who}${when}: ${paper}` : who + paper });
    if (!c.papers.length) list.createEl("li", { text: `The Maddison workbook names no paper for ${countries.length > 1 ? c.name : "this country"}.` });
  }
  list.createEl("li", { text: "2008 to 2022: The Conference Board, Total Economy Database, or UN national accounts where that has none." });
  list.createEl("li", { text: "Bolt, J. and van Zanden, J. L. (2024), Maddison style estimates of the evolution of the world economy: a new 2023 update." });
}
