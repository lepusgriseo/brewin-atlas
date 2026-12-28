// Analytics → Countries: everybody ranked by one measure in one year, and up to five of them on one chart.

import { TFile } from "obsidian";

import { bars } from "./charts";
import {
  bordersMoved, Country, Figures, inSpan, inWords, isMoney, lineOf, Measure, MEASURES, measureOf, Point, ranking, shortName, Span,
} from "./countryFigures";
import { axes, credits, drawLine, LEFT, TOP, yearName } from "./countryChart";
import type BrewinAtlasPlugin from "./main";

const MOST = 5;
const FIRST = 15;
const OLDEST = 1800;
const TALL = 280;
/** Between two names at the ends of their lines. */
const LINE = 13;
const SPANS: { id: Span; label: string }[] = [
  { id: "1800", label: "Since 1800" },
  { id: "1950", label: "Since 1950" },
  { id: "all", label: "All years" },
];

export class CountriesScreen {
  private measure: Measure = "pop";
  private year = new Date().getFullYear();
  private span: Span = "1950";
  private all = false;
  private table = false;
  /** Country codes, each in the place that gives it its colour: taking one off must not repaint the others. */
  private picked: (string | null)[] | null = null;
  private run = 0;
  private full = false;

  constructor(
    private plugin: BrewinAtlasPlugin,
    private open: (path: string, newTab: boolean) => void
  ) {}

  /** Bring a country in, from its card on the map. */
  show(code?: string, year?: number): void {
    if (year !== undefined) this.year = Math.max(1, year);
    if (!code) return;
    this.picked ??= Array.from({ length: MOST }, () => null);
    if (this.picked.includes(code)) return;
    const free = this.picked.indexOf(null);
    this.picked[free < 0 ? MOST - 1 : free] = code;
  }

  async render(root: HTMLElement): Promise<void> {
    const run = ++this.run;
    if (!this.plugin.countries.ready) root.createDiv({ cls: "brewin-atlas-intel-empty", text: "Reading the figures…" });
    const f = await this.plugin.countries.get();
    // The tab may have been left, or drawn again, while the files were read.
    if (run !== this.run || !root.isConnected) return;
    root.empty();
    if (!f) {
      root.createDiv({ cls: "brewin-atlas-intel-empty", text: "No population and GDP files were found. Their folder is set in Brewin Atlas's settings." });
      return;
    }
    if (!this.picked) {
      const top = ranking(f, "pop", this.year).rows.slice(0, 3).map((r) => r.country.code);
      this.picked = Array.from({ length: MOST }, (_, i) => top[i] ?? null);
    }
    root.addClass("brewin-atlas-country");
    const bar = root.createDiv({ cls: "brewin-atlas-country-bar brewin-atlas-countries-bar" });
    const grid = root.createDiv({ cls: "brewin-atlas-countries-grid" });
    const section = (): HTMLElement => grid.createDiv({ cls: "brewin-atlas-intel-section" });
    const rank = section(), compare = section();
    const foot = root.createDiv();
    const drawRank = (): void => {
      this.rank(rank, f, () => drawAll());
      this.follow?.(this.year);
      this.foot(foot, f);
    };
    const drawAll = (): void => {
      drawRank();
      this.compare(compare, f, drawAll);
    };
    this.controls(bar, drawAll, drawRank);
    drawAll();
  }

  private controls(bar: HTMLElement, drawAll: () => void, drawRank: () => void): void {
    const now = new Date().getFullYear();
    const pick = bar.createEl("select", { cls: ["dropdown", "brewin-atlas-country-pick"], attr: { "aria-label": "What to rank and compare" } });
    for (const m of MEASURES) pick.createEl("option", { value: m.id, text: m.unit ? `${m.label}, ${m.unit}` : m.label });
    pick.value = this.measure;
    pick.addEventListener("change", () => {
      this.measure = pick.value as Measure;
      drawAll();
    });
    const box = bar.createDiv({ cls: "brewin-atlas-countries-year" });
    const slider = box.createEl("input", { type: "range", attr: { min: String(OLDEST), max: String(now), step: "1", "aria-label": "Year to rank by" } });
    const typed = box.createEl("input", { type: "number", attr: { min: "1", max: String(now), "aria-label": "Type a year" } });
    const set = (y: number): void => {
      if (!Number.isFinite(y)) return;
      this.year = Math.max(1, Math.min(now, Math.round(y)));
      slider.value = String(Math.max(OLDEST, this.year));
      drawRank();
    };
    slider.value = String(Math.max(OLDEST, this.year));
    typed.value = String(this.year);
    slider.addEventListener("input", () => {
      set(Number(slider.value));
      typed.value = String(this.year);
    });
    typed.addEventListener("change", () => {
      if (typed.value.trim() !== "") set(Number(typed.value));
      typed.value = String(this.year);
    });
  }

  private head(el: HTMLElement, title: string, sub: string): HTMLElement {
    const head = el.createDiv({ cls: "brewin-atlas-intel-section-head" });
    head.createDiv({ cls: "brewin-atlas-intel-section-title", text: title });
    if (sub) head.createDiv({ cls: "brewin-atlas-intel-section-sub", text: sub });
    return el.createDiv({ cls: "brewin-atlas-intel-section-body" });
  }

  private toggle(code: string): void {
    const picked = this.picked!;
    const at = picked.indexOf(code);
    const free = picked.indexOf(null);
    this.full = at < 0 && free < 0;
    if (at >= 0) picked[at] = null;
    else if (free >= 0) picked[free] = code;
  }

  private rank(el: HTMLElement, f: Figures, redraw: () => void): void {
    el.empty();
    const m = measureOf(this.measure);
    const money = isMoney(this.measure);
    const { rows, missing, apart } = ranking(f, this.measure, this.year);
    const body = this.head(el, `${m.label} in ${this.year}`, m.unit ? `In ${m.unit}` : "");
    if (!rows.length) body.createDiv({ cls: "brewin-atlas-intel-empty", text: "No country has a figure for this year." });
    const shown = this.all ? rows : rows.slice(0, FIRST);
    // One scale for both lists, or a small state that is gone would look as large as the largest of today.
    const longest = Math.max(1, ...[...shown, ...apart].map((r) => r.point?.value ?? 0));
    const row = (c: Country, p: Point, rank?: number) => {
      const on = this.picked!.includes(c.code);
      return {
        label: `${rank ? `${rank}. ` : ""}${shortName(c)}${p.year === this.year ? "" : ` (${yearName(p.year)})`}`,
        value: inWords(p.value, money),
        segments: [{ name: "", value: p.value, family: money ? 0 : 2 }],
        hint: on ? "Take it off the chart" : "Add it to the chart",
        onClick: () => {
          this.toggle(c.code);
          redraw();
        },
      };
    };
    const list = (parent: HTMLElement, rows: { country: Country; point: Point; rank?: number }[]): void => {
      bars(parent, rows.map((r) => row(r.country, r.point, r.rank)), (x) => inWords(x, money), longest);
      parent.querySelectorAll(".brewin-atlas-bar").forEach((b, i) => {
        const on = this.picked!.indexOf(rows[i].country.code);
        b.setAttribute("aria-pressed", String(on >= 0));
        if (on >= 0) b.classList.add("is-picked", `is-line-${on}`);
      });
    };
    if (shown.length) list(body.createDiv(), shown);
    if (rows.length > FIRST) {
      const more = body.createEl("button", { cls: "brewin-atlas-country-btn", text: this.all ? `Show the first ${FIRST}` : `Show all ${rows.length}` });
      more.addEventListener("click", () => {
        this.all = !this.all;
        this.rank(el, f, redraw);
      });
    }
    const note = (text: string): HTMLElement => body.createDiv({ cls: "brewin-atlas-country-note", text });
    if (rows.some((r) => r.point.year !== this.year)) note("A year in brackets is the nearest earlier figure, where there is none for the year itself.");
    if (rows.length && missing.length) {
      const lost = body.createEl("details", { cls: "brewin-atlas-country-credits" });
      lost.createEl("summary", { text: `${missing.length} ${missing.length === 1 ? "country has" : "countries have"} no figure, so ${missing.length === 1 ? "it isn't" : "they aren't"} ranked` });
      lost.createDiv({ text: `${missing.map(shortName).join(", ")}.` });
    }
    const beside = apart.filter((a): a is { country: Country; point: Point } => !!a.point);
    if (beside.length) {
      body.createDiv({ cls: "brewin-atlas-country-label", text: "Not ranked, because their land belongs to today's countries" });
      list(body.createDiv(), beside.sort((a, b) => b.point.value - a.point.value));
    }
    if (rows.length && bordersMoved(this.year)) note(money ? "Borders were different then, and a GDP source may not follow today's." : `Figures for ${this.year} are for the land inside today's borders, not the states and empires of the time.`);
  }

  private compare(el: HTMLElement, f: Figures, redraw: () => void): void {
    el.empty();
    const m = measureOf(this.measure);
    const money = isMoney(this.measure);
    const body = this.head(el, `${m.label}, side by side`, `Up to ${MOST} countries${m.unit ? `, in ${m.unit}` : ""}`);
    const bar = body.createDiv({ cls: "brewin-atlas-country-bar" });
    const years = bar.createDiv({ cls: "brewin-atlas-country-group", attr: { role: "group", "aria-label": "Years shown" } });
    const btn = (parent: HTMLElement, text: string, on: boolean, run: () => void): void => {
      const b = parent.createEl("button", { cls: `brewin-atlas-country-btn${on ? " is-on" : ""}`, text, attr: { "aria-pressed": String(on) } });
      b.addEventListener("click", () => {
        run();
        this.compare(el, f, redraw);
      });
    };
    for (const s of SPANS) btn(years, s.label, this.span === s.id, () => (this.span = s.id));
    btn(bar, "Table", this.table, () => (this.table = !this.table));

    const add = bar.createEl("select", { cls: ["dropdown", "brewin-atlas-country-pick"], attr: { "aria-label": "Add a country to the chart" } });
    add.createEl("option", { value: "", text: "Add a country…" });
    const named = [...f.countries].sort((a, b) => shortName(a).localeCompare(shortName(b)));
    const now = named.filter((c) => !c.former), gone = named.filter((c) => c.former);
    for (const [label, list] of [["Today", now], ["No longer exist", gone]] as [string, Country[]][]) {
      const group = add.createEl("optgroup", { attr: { label } });
      for (const c of list) if (!this.picked!.includes(c.code)) group.createEl("option", { value: c.code, text: shortName(c) });
    }
    add.addEventListener("change", () => {
      if (add.value) this.toggle(add.value);
      redraw();
    });
    if (this.full) body.createDiv({ cls: "brewin-atlas-country-note", text: `${MOST} is the most that can be told apart. Take one off first.` });
    this.full = false;
    this.follow = null;

    const chosen = this.chosen(f);
    if (!chosen.length) {
      body.createDiv({ cls: "brewin-atlas-country-note", text: "Tap a country in the list, or add one above." });
      return;
    }
    const lines = chosen.map(({ c, slot }) => ({ c, slot, line: inSpan(lineOf(c, this.measure), this.span) }));
    const read = body.createDiv({ cls: "brewin-atlas-country-read" });
    const key = body.createDiv({ cls: "brewin-atlas-countries-key" });
    const said = new Map<string, HTMLElement>();
    for (const { c, slot, line } of lines) {
      const item = key.createDiv({ cls: `brewin-atlas-countries-key-item is-line-${slot}` });
      item.createSpan({ cls: "brewin-atlas-countries-swatch" });
      const file = this.plugin.app.metadataCache.getFirstLinkpathDest(c.name, "");
      if (file instanceof TFile) {
        const a = item.createEl("a", { text: shortName(c) });
        a.addEventListener("click", (e) => {
          e.preventDefault();
          this.open(file.path, e.ctrlKey || e.metaKey);
        });
      } else item.createSpan({ text: shortName(c) });
      said.set(c.code, item.createSpan({ cls: "brewin-atlas-countries-value", text: line.length ? "" : "no figures in these years" }));
      const off = item.createEl("button", { cls: "brewin-atlas-countries-off", text: "×", attr: { "aria-label": `Take ${shortName(c)} off the chart` } });
      off.addEventListener("click", () => {
        this.toggle(c.code);
        redraw();
      });
    }
    const drawn = lines.filter((l) => l.line.length);
    if (!drawn.length) return;
    const stops = [...new Set(drawn.flatMap((l) => l.line.map((p) => p.year)))].sort((a, b) => a - b);
    const range: [number, number] = [stops[0], stops[stops.length - 1]];
    const max = Math.max(...drawn.flatMap((l) => l.line.map((p) => p.value)));
    const plot = body.createDiv({
      cls: "brewin-atlas-country-plot",
      attr: { tabindex: "0", role: "slider", "aria-label": `${m.label}, ${drawn.map((l) => shortName(l.c)).join(", ")}`, "aria-valuemin": String(range[0]), "aria-valuemax": String(range[1]) },
    });
    const closest = (year: number): number => stops.reduce((best, y, i) => (Math.abs(y - year) < Math.abs(stops[best] - year) ? i : best), 0);
    let at = closest(this.year);
    let w = 0, room = 0;
    let cursor: SVGElement | null = null;
    let px: (year: number) => number = () => 0;
    const say = (i: number): void => {
      at = Math.max(0, Math.min(stops.length - 1, i));
      const year = stops[at];
      read.setText(yearName(year));
      const words: string[] = [];
      for (const { c, line } of drawn) {
        // Its own figure for the year or the last before it, and the year that is from when it is another.
        const p = line.filter((q) => q.year <= year).at(-1);
        const text = p && year - p.year <= 10 ? inWords(p.value, money) + (p.year === year ? "" : ` (${yearName(p.year)})`) + (f.sources.get(p.source)?.estimate ? ", estimate" : "") : "no figure";
        said.get(c.code)?.setText(text);
        words.push(`${shortName(c)} ${text}`);
      }
      plot.setAttr("aria-valuenow", String(year));
      plot.setAttr("aria-valuetext", `${yearName(year)}: ${words.join("; ")}`);
      cursor?.setAttribute("x1", String(px(year)));
      cursor?.setAttribute("x2", String(px(year)));
    };
    const paint = (): void => {
      plot.empty();
      w = Math.max(240, plot.clientWidth);
      room = w >= 520 ? 120 : 44;
      const a = axes(plot, w, room, range, max, money, TALL);
      px = a.px;
      // Names at the ends, so that no line is told by its colour alone; pushed apart where they would touch.
      const ends = drawn.map((l) => ({ ...l, last: l.line[l.line.length - 1], y: a.py(l.line[l.line.length - 1].value) })).sort((x, y) => x.y - y.y);
      // A state that is gone is named where its line stops, not beside today's.
      const early = (e: { last: Point }): boolean => range[1] - e.last.year > (range[1] - range[0]) * 0.05;
      const there = ends.filter((e) => !early(e));
      there.forEach((e, i) => (e.y = Math.max(e.y, i ? there[i - 1].y + LINE : TOP + 4)));
      for (let i = there.length - 1, low = a.floor; i >= 0; i--, low -= LINE) there[i].y = Math.min(there[i].y, low);
      for (const e of ends) {
        const g = a.svg.createSvg("g", { cls: `is-line-${e.slot}` });
        drawLine(g, e.line, f, a.px, a.py, false);
        const name = shortName(e.c);
        const text = g.createSvg("text", { cls: "brewin-atlas-countries-end", attr: early(e) ? { x: Math.min(a.px(e.last.year) + 6, w - room), y: Math.max(TOP + 4, e.y - 6) } : { x: w - room + 6, y: e.y + 4 } });
        text.textContent = w >= 520 ? (name.length > 16 ? `${name.slice(0, 15)}…` : name) : e.c.code.replace(/^X-/, "");
      }
      cursor = a.svg.createSvg("line", { cls: "brewin-atlas-country-cursor", attr: { y1: TOP, y2: a.floor } });
      say(at);
    };
    const point = (e: PointerEvent): void => {
      const box = plot.getBoundingClientRect();
      const year = range[0] + ((((e.clientX - box.left) / Math.max(1, box.width)) * w - LEFT) / (w - room - LEFT)) * (range[1] - range[0]);
      say(closest(year));
    };
    plot.addEventListener("pointerdown", point);
    plot.addEventListener("pointermove", point);
    plot.addEventListener("keydown", (e) => {
      const step: Record<string, number> = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, PageDown: at - 10, PageUp: at + 10, Home: 0, End: stops.length - 1 };
      if (!(e.key in step)) return;
      e.preventDefault();
      say(step[e.key]);
    });
    this.seen?.disconnect();
    this.seen = new ResizeObserver(() => {
      if (plot.isConnected && plot.clientWidth && Math.max(240, plot.clientWidth) !== w) paint();
    });
    this.seen.observe(plot);
    paint();
    this.follow = (year) => say(closest(year));
    const guess = drawn.some((l) => l.line.some((p) => f.sources.get(p.source)?.estimate));
    if (guess) body.createDiv({ cls: "brewin-atlas-country-note", text: "Dashed where the figures are estimates." });
    if (this.table) this.rows(body, drawn, stops, money);
  }

  private seen: ResizeObserver | null = null;
  /** Moves the chart's reading to a year, as the slider above does. */
  private follow: ((year: number) => void) | null = null;

  /** Nothing to watch once the view is closed. */
  close(): void {
    this.run++;
    this.seen?.disconnect();
    this.seen = null;
  }

  private chosen(f: Figures): { c: Country; slot: number }[] {
    return this.picked!.flatMap((code, slot) => {
      const c = code && f.countries.find((x) => x.code === code);
      return c ? [{ c, slot }] : [];
    });
  }

  private rows(parent: HTMLElement, drawn: { c: Country; line: Point[] }[], stops: number[], money: boolean): void {
    const box = parent.createDiv({ cls: "brewin-atlas-country-table", attr: { tabindex: "0", role: "region", "aria-label": "The chart as a table" } });
    const table = box.createEl("table");
    const head = table.createEl("thead").createEl("tr");
    for (const t of ["Year", ...drawn.map((l) => shortName(l.c))]) head.createEl("th", { text: t });
    const by = drawn.map((l) => new Map(l.line.map((p) => [p.year, p.value])));
    const body = table.createEl("tbody");
    for (const y of [...stops].reverse()) {
      const tr = body.createEl("tr");
      tr.createEl("td", { text: y <= 0 ? "1" : String(y) });
      for (const m of by) {
        const v = m.get(y);
        tr.createEl("td", { cls: "brewin-atlas-block-num", text: v === undefined ? "–" : (money ? "$" : "") + Math.round(v).toLocaleString("en-GB") });
      }
    }
  }

  private foot(el: HTMLElement, f: Figures): void {
    el.empty();
    const { rows, apart } = ranking(f, this.measure, this.year);
    const listed = [...(this.all ? rows : rows.slice(0, FIRST)), ...apart].flatMap((r) => (r.point ? [{ c: r.country, p: r.point }] : []));
    const chosen = this.chosen(f).map(({ c }) => c);
    const used = [...listed.map((r) => r.p), ...chosen.flatMap((c) => inSpan(lineOf(c, this.measure), this.span))];
    if (used.length) credits(el, f, [...new Set([...chosen, ...listed.map((r) => r.c)])], used, this.measure.startsWith("gdp_long"));
  }
}
