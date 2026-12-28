// The `brewin-atlas-country` code block: a country's population and GDP through time, in its own note.

import { MarkdownRenderChild } from "obsidian";

import {
  Country,
  defaultMoney,
  Figures,
  findCountry,
  growth,
  inSpan,
  inWords,
  latestPopulation,
  Money,
  MONEY,
  moneyId,
  nearest,
  Per,
  Point,
  Span,
} from "./countryFigures";
import { axes, credits, drawLine, LEFT, RIGHT, TOP, yearName } from "./countryChart";
import type BrewinAtlasPlugin from "./main";

const SPANS: { id: Span; label: string }[] = [
  { id: "1800", label: "Since 1800" },
  { id: "1950", label: "Since 1950" },
  { id: "all", label: "All years" },
];

export class CountryBlock extends MarkdownRenderChild {
  private per: Per = "total";
  private span: Span = "1800";
  /** Chosen by hand; until then the measure follows the years on show. */
  private money: Money | null = null;
  private table = false;
  private width = 0;
  private body: HTMLElement | null = null;
  private charts: (() => void)[] = [];

  constructor(
    el: HTMLElement,
    private plugin: BrewinAtlasPlugin,
    private source: string,
    private here: string
  ) {
    super(el);
  }

  onload(): void {
    this.containerEl.addClass("brewin-atlas-country");
    this.containerEl.setText("Reading the figures…");
    void this.start();
  }

  private async start(): Promise<void> {
    const el = this.containerEl;
    const figures = await this.plugin.countries.get();
    el.empty();
    const asked = this.source.trim() || this.here.split("/").pop()!.replace(/\.md$/, "");
    const country = figures && findCountry(figures, asked);
    if (!figures || !country) {
      el.createDiv({
        cls: "brewin-atlas-country-note",
        text: figures ? `There is no reliable series for ${asked}.` : "No population and GDP files were found. Their folder is set in Brewin Atlas's settings.",
      });
      return;
    }
    this.headline(el, country);
    if (country.note) el.createDiv({ cls: "brewin-atlas-country-note", text: country.note });
    this.controls(el, figures, country);
    this.body = el.createDiv({ cls: "brewin-atlas-country-body" });
    const seen = new ResizeObserver(() => {
      const now = Math.round(this.body?.clientWidth ?? 0);
      if (!now || now === this.width) return;
      this.width = now;
      this.charts.forEach((draw) => draw());
    });
    seen.observe(this.body);
    this.register(() => seen.disconnect());
    this.draw(figures, country);
  }

  /** The latest of each, every one with its own year. */
  private headline(el: HTMLElement, c: Country): void {
    const row = el.createDiv({ cls: "brewin-atlas-country-head" });
    const say = (label: string, p: Point | null | undefined, money: boolean, extra = ""): void => {
      if (!p) return;
      const one = row.createDiv({ cls: "brewin-atlas-country-stat" });
      one.createDiv({ cls: "brewin-atlas-country-label", text: `${label}, ${p.year}` });
      one.createDiv({ cls: "brewin-atlas-country-big", text: inWords(p.value, money) });
      if (extra) one.createDiv({ cls: "brewin-atlas-country-label", text: extra });
    };
    const rate = (id: string, from: number): string => {
      const s = c.series.get(id) ?? [];
      const last = s.at(-1);
      const g = last ? growth(s, from, last.year) : null;
      return g === null ? "" : `${g < 0 ? "−" : "+"}${Math.abs(g).toFixed(1)}% a year since ${from}`;
    };
    // The rate comes from the same series as the figure above it: the two sources count different people.
    const people = latestPopulation(c);
    say("Population", people, false, people && people === c.series.get("pop_wb")?.at(-1) ? rate("pop_wb", 1960) : rate("pop", 1950));
    say("GDP", c.series.get("gdp_current")?.at(-1), true, rate("gdp_constant", 2000) && `${rate("gdp_constant", 2000)}, inflation removed`);
    say("GDP per person", c.series.get("gdp_pc_current")?.at(-1), true, rate("gdp_pc_constant", 2000) && `${rate("gdp_pc_constant", 2000)}, inflation removed`);
    if (!c.series.get("gdp_current")?.length) say("GDP per person, long run", c.series.get("gdp_long_pc")?.at(-1), true, "2011 international dollars");
  }

  private controls(el: HTMLElement, f: Figures, c: Country): void {
    const bar = el.createDiv({ cls: "brewin-atlas-country-bar" });
    const redraw = (): void => {
      mark();
      this.draw(f, c);
    };
    const marks: (() => void)[] = [];
    const mark = (): void => marks.forEach((m) => m());
    const group = <T extends string>(name: string, items: { id: T; label: string }[], now: () => T, pick: (id: T) => void): void => {
      const box = bar.createDiv({ cls: "brewin-atlas-country-group", attr: { role: "group", "aria-label": name } });
      for (const it of items) {
        const b = box.createEl("button", { cls: "brewin-atlas-country-btn", text: it.label });
        marks.push(() => {
          b.toggleClass("is-on", now() === it.id);
          b.setAttr("aria-pressed", String(now() === it.id));
        });
        this.registerDomEvent(b, "click", () => {
          pick(it.id);
          redraw();
        });
      }
    };
    group("Years shown", SPANS, () => this.span, (id) => (this.span = id));
    const has = (p: Per): boolean => MONEY.some((m) => (c.series.get(moneyId(m.id, p)) ?? []).length > 0);
    if (has("total") && has("person"))
      group<Per>("GDP as", [{ id: "total", label: "Total GDP" }, { id: "person", label: "Per person" }], () => this.per, (id) => (this.per = id));
    const offered = MONEY.filter((m) => (["total", "person"] as Per[]).some((p) => (c.series.get(moneyId(m.id, p)) ?? []).length > 0));
    if (offered.length > 1) {
      const pick = bar.createEl("select", { cls: ["dropdown", "brewin-atlas-country-pick"], attr: { "aria-label": "Which GDP measure" } });
      for (const m of offered) pick.createEl("option", { text: m.label, value: m.id });
      marks.push(() => (pick.value = this.shown(c) ?? offered[0].id));
      this.registerDomEvent(pick, "change", () => {
        this.money = pick.value as Money;
        redraw();
      });
    }
    const table = bar.createEl("button", { cls: "brewin-atlas-country-btn", text: "Table" });
    marks.push(() => {
      table.toggleClass("is-on", this.table);
      table.setAttr("aria-pressed", String(this.table));
    });
    this.registerDomEvent(table, "click", () => {
      this.table = !this.table;
      redraw();
    });
    mark();
  }

  private shown(c: Country): Money | null {
    const held = this.money && (c.series.get(moneyId(this.money, this.per)) ?? []).length > 0;
    return held ? this.money : defaultMoney(c, this.span, this.per);
  }

  private draw(f: Figures, c: Country): void {
    const body = this.body;
    if (!body) return;
    body.empty();
    this.charts = [];
    this.width = Math.round(body.clientWidth) || 600;
    const pop = inSpan(c.series.get("pop") ?? [], this.span);
    const last = pop.at(-1)?.year ?? 0;
    // Drawn apart from the line, never joined to it: the two sources count differently.
    const beside = pop.length ? inSpan(c.series.get("pop_wb") ?? [], this.span).filter((p) => p.year > last) : [];
    const money = this.shown(c);
    const unit = MONEY.find((m) => m.id === money);
    const gdp = money ? inSpan(c.series.get(moneyId(money, this.per)) ?? [], this.span) : [];
    // One range of years for both charts, so that they can be read against each other.
    const years = [...pop, ...beside, ...gdp].map((p) => p.year);
    if (!years.length) {
      body.createDiv({ cls: "brewin-atlas-country-note", text: "No figures in these years." });
      return;
    }
    const range: [number, number] = [Math.min(...years), Math.max(...years)];
    const pair = body.createDiv({ cls: "brewin-atlas-country-pair" });
    this.chart(pair, f, "Population", "is-people", pop, beside, false, range);
    const title = `GDP${this.per === "person" ? " per person" : ""}`;
    if (gdp.length && unit) this.chart(pair, f, `${title}, ${unit.unit}`, "is-money", gdp, [], true, range);
    else body.createDiv({ cls: "brewin-atlas-country-note", text: c.series.get("gdp_long_pc")?.length || c.series.get("gdp_current")?.length ? "No GDP figures in these years." : "No source gives a GDP for this country." });
    const used = [...pop, ...beside, ...gdp];
    this.key(body, f, used, beside.length > 0);
    if (this.table) this.rows(body, f, [...pop, ...beside], gdp, unit ? `${title}, ${unit.unit}` : title);
    credits(body, f, [c], used, money === "long" && gdp.length > 0);
  }

  private chart(parent: HTMLElement, f: Figures, title: string, tone: string, line: Point[], beside: Point[], money: boolean, range: [number, number]): void {
    const all = [...line, ...beside];
    if (!all.length) return;
    const box = parent.createDiv({ cls: ["brewin-atlas-country-chart", tone] });
    box.createDiv({ cls: "brewin-atlas-country-title", text: title });
    const read = box.createDiv({ cls: "brewin-atlas-country-read" });
    const words = (p: Point): string => `${yearName(p.year)}: ${inWords(p.value, money)}`;
    const more = (p: Point): string => {
      const s = f.sources.get(p.source);
      return `${s?.name ?? p.source}${s?.estimate ? " · estimate" : ""}${p.isBreak ? " · does not carry on from the figure before" : ""}`;
    };
    const plot = box.createDiv({
      cls: "brewin-atlas-country-plot",
      attr: { tabindex: "0", role: "slider", "aria-label": title, "aria-valuemin": String(all[0].year), "aria-valuemax": String(all[all.length - 1].year) },
    });
    let at = all.length - 1;
    let w = this.width;
    let cursor: SVGElement | null = null;
    let dot: SVGElement | null = null;
    let place: (p: Point) => [number, number] = () => [0, 0];
    const say = (i: number): void => {
      at = Math.max(0, Math.min(all.length - 1, i));
      const p = all[at];
      read.empty();
      read.createSpan({ cls: "brewin-atlas-country-now", text: words(p) });
      read.createSpan({ cls: "brewin-atlas-country-from", text: more(p) });
      plot.setAttr("aria-valuenow", String(p.year));
      plot.setAttr("aria-valuetext", `${words(p)}, ${more(p)}`);
      const [x, y] = place(p);
      cursor?.setAttribute("x1", String(x));
      cursor?.setAttribute("x2", String(x));
      dot?.setAttribute("cx", String(x));
      dot?.setAttribute("cy", String(y));
    };
    const paint = (): void => {
      plot.empty();
      w = Math.max(220, plot.clientWidth || this.width);
      const { svg, px, py, floor } = axes(plot, w, RIGHT, range, Math.max(...all.map((p) => p.value)), money);
      place = (p) => [px(p.year), py(p.value)];
      drawLine(svg, line, f, px, py);
      for (const p of beside) svg.createSvg("circle", { cls: "brewin-atlas-country-beside", attr: { cx: px(p.year), cy: py(p.value), r: 3 } });
      cursor = svg.createSvg("line", { cls: "brewin-atlas-country-cursor", attr: { y1: TOP, y2: floor } });
      dot = svg.createSvg("circle", { cls: "brewin-atlas-country-dot", attr: { r: 5 } });
      say(at);
    };
    const point = (e: PointerEvent): void => {
      const rect = plot.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * w;
      const [from, to] = range;
      say(nearest(all, from + ((x - LEFT) / (w - RIGHT - LEFT)) * (to - from)));
    };
    // The charts are drawn afresh on every choice, so their listeners go with their elements.
    plot.addEventListener("pointerdown", point);
    plot.addEventListener("pointermove", point);
    plot.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse") say(all.length - 1);
    });
    plot.addEventListener("keydown", (e) => {
      const step: Record<string, number> = { ArrowLeft: at - 1, ArrowDown: at - 1, ArrowRight: at + 1, ArrowUp: at + 1, PageDown: at - 10, PageUp: at + 10, Home: 0, End: all.length - 1 };
      if (!(e.key in step)) return;
      e.preventDefault();
      say(step[e.key]);
    });
    this.charts.push(paint);
    paint();
  }

  /** Only what is on the charts, and only when there is something to tell apart. */
  private key(parent: HTMLElement, f: Figures, used: Point[], beside: boolean): void {
    const guess = used.some((p) => f.sources.get(p.source)?.estimate);
    const items: [string, string][] = [];
    if (guess) items.push(["is-solid", "Reported"], ["is-guess", "Estimate"]);
    if (used.some((p) => p.isBreak)) items.push(["is-break", "Does not carry on from the figure before"]);
    if (beside) items.push(["is-beside", "World Bank, which counts differently from the line"]);
    if (!items.length) return;
    const key = parent.createDiv({ cls: "brewin-atlas-country-key" });
    for (const [cls, text] of items) {
      const item = key.createSpan({ cls: "brewin-atlas-country-key-item" });
      item.createSpan({ cls: ["brewin-atlas-country-swatch", cls] });
      item.createSpan({ text });
    }
  }

  private rows(parent: HTMLElement, f: Figures, pop: Point[], gdp: Point[], title: string): void {
    const box = parent.createDiv({ cls: "brewin-atlas-country-table", attr: { tabindex: "0", role: "region", "aria-label": "The figures as a table" } });
    const table = box.createEl("table");
    const head = table.createEl("thead").createEl("tr");
    for (const t of ["Year", "Population", "Source", ...(gdp.length ? [title, "Source"] : [])]) head.createEl("th", { text: t });
    const people = new Map(pop.map((p) => [p.year, p]));
    const cash = new Map(gdp.map((p) => [p.year, p]));
    const body = table.createEl("tbody");
    const short = (p: Point | undefined): string => (p ? (f.sources.get(p.source)?.name.split(/,| \(/)[0] ?? p.source) + (f.sources.get(p.source)?.estimate ? ", estimate" : "") : "");
    for (const y of [...new Set([...people.keys(), ...cash.keys()])].sort((a, b) => b - a)) {
      const tr = body.createEl("tr");
      const [p, g] = [people.get(y), cash.get(y)];
      tr.createEl("td", { text: y <= 0 ? "1" : String(y) });
      tr.createEl("td", { cls: "brewin-atlas-block-num", text: p ? Math.round(p.value).toLocaleString("en-GB") : "–" });
      tr.createEl("td", { text: short(p) });
      if (!gdp.length) continue;
      tr.createEl("td", { cls: "brewin-atlas-block-num", text: g ? `$${Math.round(g.value).toLocaleString("en-GB")}` : "–" });
      tr.createEl("td", { text: short(g) });
    }
  }
}
