// The time slider along the bottom of the map. Rendering and playing only; timeline.ts decides what a year shows.

import { Platform, setIcon } from "obsidian";

import { barHeight, columnsOf } from "./timeBars";
import { coverageLine, coverageOf, coverageSummary, nextStop, parseYear, periodLabel, spanStart, TimeFilter, TimeIndex, stopOf, yearLabel } from "./timeline";

export interface TimeBarEvents {
  /** The year or its options changed. `settled` is false while the slider is still moving or playing. */
  onChange: (time: TimeFilter, settled: boolean) => void;
  onClose: () => void;
  /** The button that counts the year's events. */
  onList: () => void;
  /** The bar grew or shrank. */
  onResize: () => void;
}

/** Between one year and the next while playing. */
const STEP_MS = 450;

/** The most bars there is room for. */
const MOST_BARS = Platform.isPhone ? 40 : 120;
/** The drawing's own units: it is stretched to the slider's width. */
const WIDTH = 1000;
/** Each half of it: places opened stand above the middle, events hang below. */
const HALF = 14;

export class TimeBar {
  private index: TimeIndex | null = null;
  private time: TimeFilter | null = null;
  private timer: number | null = null;
  private els: {
    slider: HTMLInputElement;
    year: HTMLButtonElement;
    count: HTMLElement;
    play: HTMLElement;
    list: HTMLElement | null;
    columns: { g: SVGElement; lo: number; hi: number }[];
    coverage: HTMLButtonElement;
    kinds: HTMLElement;
  } | null = null;
  private coverage: { of: ReturnType<typeof coverageOf>; nameOf: (kind: string) => string } | null = null;
  private byKind = false;

  constructor(
    private el: HTMLElement,
    private events: TimeBarEvents
  ) {
    el.addClass("is-hidden");
  }

  /** Show the bar at a year, or hide it (null). */
  set(index: TimeIndex | null, time: TimeFilter | undefined): void {
    if (!index || !time) {
      this.stop();
      this.els = null;
      this.time = null;
      this.el.empty();
      this.el.addClass("is-hidden");
      return;
    }
    // While it is already up for these pins, only its readings change: rebuilding would drop a drag in progress.
    const rebuild = !this.els || this.index !== index || this.time?.mode !== time.mode || this.time?.undated !== time.undated || this.time?.span !== time.span || this.time?.events !== time.events;
    this.index = index;
    this.time = time;
    if (rebuild) this.build(index, time);
    this.sync();
  }

  setCount(n: number): void {
    this.els?.count.setText(`${n.toLocaleString("en-GB")} ${n === 1 ? "place" : "places"}`);
  }

  /** How many events the year has; null when they are switched off or there are none on file. */
  setEvents(n: number | null): void {
    const b = this.els?.list;
    if (!b) return;
    b.toggleClass("is-hidden", n === null);
    if (n !== null) b.setText(`${n.toLocaleString("en-GB")} ${n === 1 ? "event" : "events"}`);
  }

  /** How tall it stands, for what has to sit clear of it. */
  height(): number {
    return this.el.offsetHeight;
  }

  /** How much of what is chosen is dated, so an empty year is not read as nothing having been there. */
  setCoverage(of: ReturnType<typeof coverageOf> | null, nameOf: (kind: string) => string): void {
    this.coverage = of && of.total ? { of, nameOf } : null;
    this.showCoverage();
  }

  private showCoverage(): void {
    if (!this.els) return;
    const { coverage: line, kinds } = this.els;
    line.toggleClass("is-hidden", !this.coverage);
    kinds.toggleClass("is-hidden", !this.coverage || !this.byKind);
    kinds.empty();
    if (!this.coverage) return;
    const { of, nameOf } = this.coverage;
    line.setText(coverageSummary(of));
    line.setAttr("aria-label", `${coverageSummary(of)}. ${this.byKind ? "Hide" : "Show"} it by kind`);
    line.setAttr("aria-expanded", String(this.byKind));
    if (this.byKind) for (const k of of.kinds) kinds.createDiv({ text: `${nameOf(k.kind)}: ${coverageLine(k.dated, k.total)}` });
  }

  destroy(): void {
    this.stop();
  }

  private build(index: TimeIndex, time: TimeFilter): void {
    this.el.empty();
    this.el.removeClass("is-hidden");
    const row = this.el.createDiv({ cls: "brewin-atlas-time-row" });

    const play = row.createEl("button", { cls: "brewin-atlas-time-btn" });
    play.addEventListener("click", () => (this.timer === null ? this.play() : this.pause()));

    const read = row.createDiv({ cls: "brewin-atlas-time-read" });
    const year = read.createEl("button", { cls: "brewin-atlas-time-year" });
    year.addEventListener("click", () => this.typeYear(year));
    const count = read.createDiv({ cls: "brewin-atlas-time-count" });

    const step = (by: number, icon: string, label: string) => {
      const b = row.createEl("button", { cls: `brewin-atlas-time-btn brewin-atlas-time-step ${by < 0 ? "is-back" : "is-on-ward"}` });
      setIcon(b, icon);
      b.setAttr("aria-label", label);
      b.addEventListener("click", () => this.stepBy(by));
    };
    step(-1, "chevron-left", "The year before with something in it");
    const track = row.createDiv({ cls: "brewin-atlas-time-track" });
    const columns = this.drawBars(track, index, time);
    const slider = track.createEl("input", { type: "range", cls: "brewin-atlas-time-slider" });
    slider.min = "0";
    slider.max = String(index.stops.length - 1);
    slider.step = "1";
    slider.setAttr("aria-label", "Year");
    slider.addEventListener("input", () => {
      this.pause();
      this.moveTo(Number(slider.value), false);
    });
    slider.addEventListener("change", () => this.moveTo(Number(slider.value), true));
    step(1, "chevron-right", "The year after with something in it");

    const close = row.createEl("button", { cls: "brewin-atlas-time-btn" });
    setIcon(close, "x");
    close.setAttr("aria-label", "Close the time slider");
    close.addEventListener("click", () => this.events.onClose());

    const coverage = this.el.createEl("button", { cls: "brewin-atlas-time-coverage is-hidden" });
    const kinds = this.el.createDiv({ cls: "brewin-atlas-time-kinds is-hidden" });
    coverage.addEventListener("click", () => {
      this.byKind = !this.byKind;
      this.showCoverage();
      this.events.onResize();
    });
    const chips = this.el.createDiv({ cls: "brewin-atlas-time-chips" });
    const chip = (text: string, label: string, on: boolean, change: Partial<TimeFilter>) => {
      const c = chips.createEl("button", { cls: "brewin-atlas-view-chip" + (on ? " is-on" : ""), text });
      c.setAttr("aria-pressed", String(on));
      c.setAttr("aria-label", label);
      c.addEventListener("click", () => {
        if (this.time) this.events.onChange({ ...this.time, ...change }, true);
      });
    };
    chip("Standing then", "Everything begun by that year and not yet ended", time.mode === "standing", { mode: "standing" });
    chip("Opened then", "Only what began in the years shown", time.mode === "opened", { mode: "opened" });
    const span = time.span ?? 1;
    const next = span === 1 ? 5 : span === 5 ? 10 : undefined;
    const spanChip = chips.createEl("button", { cls: "brewin-atlas-view-chip", text: span === 1 ? "1 year" : `${span} years` });
    spanChip.setAttr("aria-label", `Years covered by "Opened then" and events: ${span}, ending at the chosen year. Change to ${next ?? 1}`);
    spanChip.addEventListener("click", () => {
      if (this.time) this.events.onChange({ ...this.time, span: next }, true);
    });
    const undated = index.undatedCount;
    if (undated > 0) {
      chip("Undated too", `Also show the ${undated.toLocaleString("en-GB")} places with no date`, time.undated, { undated: !time.undated });
    }
    const on = time.events !== false;
    chip("Events", "Show what happened that year", on, { events: !on });
    let list: HTMLElement | null = null;
    if (on) {
      list = chips.createEl("button", { cls: "brewin-atlas-view-chip brewin-atlas-time-list is-hidden" });
      list.setAttr("aria-label", "List the year's events");
      list.addEventListener("click", () => this.events.onList());
    }
    this.els = { slider, year, count, play, list, columns, coverage, kinds };
    this.showCoverage();
    this.syncPlay();
  }

  private sync(): void {
    if (!this.els || !this.index || !this.time) return;
    this.els.slider.value = String(stopOf(this.index.stops, this.time.year));
    this.els.slider.setAttr("aria-valuetext", yearLabel(this.time.year));
    this.els.year.setText(periodLabel(this.time));
    this.els.year.setAttr("aria-label", `${periodLabel(this.time)}. Type a year`);
    // The columns the years shown fall in.
    const here = stopOf(this.index.stops, this.time.year);
    const from = this.index.stops.findIndex((y) => y >= spanStart(this.time!));
    for (const c of this.els.columns) c.g.classList.toggle("is-on", from >= 0 && c.hi >= Math.min(from, here) && c.lo <= here);
  }

  /** Places opened above the line, events below it, both lined up with the slider's thumb. */
  private drawBars(track: HTMLElement, index: TimeIndex, time: TimeFilter): { g: SVGElement; lo: number; hi: number }[] {
    const { stops } = index;
    const withEvents = time.events !== false;
    const columns = columnsOf(stops, index.from, withEvents ? (index.eventYears ?? []) : [], MOST_BARS);
    const most = { places: Math.max(1, ...columns.map((c) => c.places)), events: Math.max(1, ...columns.map((c) => c.events)) };
    const svg = track.createSvg("svg", {
      cls: "brewin-atlas-time-bars",
      attr: { viewBox: `0 0 ${WIDTH} ${HALF * 2}`, preserveAspectRatio: "none", role: "img", "aria-label": "Places opened in each year, above, and events, below" },
    });
    // Stop i sits at this fraction of the way along, as the thumb does.
    const x = (i: number): number => (stops.length > 1 ? (i / (stops.length - 1)) * WIDTH : WIDTH / 2);
    return columns.map((c) => {
      const g = svg.createSvg("g");
      const left = x(c.lo - 0.5);
      const wide = x(c.hi + 0.5) - left;
      const years = c.lo === c.hi ? yearLabel(stops[c.lo]) : `${yearLabel(stops[c.lo])} to ${yearLabel(stops[c.hi])}`;
      const n = (v: number, word: string): string => `${v.toLocaleString("en-GB")} ${word}${v === 1 ? "" : "s"}`;
      g.createSvg("title").textContent = `${years}: ${n(c.places, "place")} opened${withEvents ? `, ${n(c.events, "event")}` : ""}`;
      // The whole column takes the tap, however short its bars.
      g.createSvg("rect", { cls: "brewin-atlas-time-hit", attr: { x: left, y: 0, width: wide, height: HALF * 2 } });
      const up = barHeight(c.places, most.places, HALF - 1);
      if (up) g.createSvg("rect", { cls: "brewin-atlas-time-bar", attr: { x: left + wide * 0.1, y: HALF - up, width: wide * 0.8, height: up } });
      const down = barHeight(c.events, most.events, HALF - 1);
      if (down) g.createSvg("rect", { cls: ["brewin-atlas-time-bar", "is-event"], attr: { x: left + wide * 0.1, y: HALF + 1, width: wide * 0.8, height: down } });
      g.addEventListener("click", () => {
        this.pause();
        this.moveTo(c.hi, true);
      });
      return { g, lo: c.lo, hi: c.hi };
    });
  }

  /** The year becomes a box to type one in. */
  private typeYear(year: HTMLButtonElement): void {
    if (!this.time) return;
    this.pause();
    const input = createEl("input", { type: "text", cls: "brewin-atlas-time-type", attr: { "aria-label": "Type a year, such as 1999 or 2500 BC", placeholder: "Year" } });
    input.value = yearLabel(this.time.year);
    year.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (value: number | null) => {
      if (done) return;
      done = true;
      input.replaceWith(year);
      if (value !== null && this.time) this.events.onChange({ ...this.time, year: value }, true);
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(parseYear(input.value));
      else if (e.key === "Escape") finish(null);
      else return;
      e.preventDefault();
      year.focus();
    });
    input.addEventListener("blur", () => finish(parseYear(input.value)));
  }

  private stepBy(by: number): void {
    if (!this.index || !this.time) return;
    this.pause();
    const { stops } = this.index;
    const here = stopOf(stops, this.time.year);
    // From a typed year between two stops, stepping back goes to the one before it.
    const to = by < 0 && stops[here] < this.time.year ? here : here + by;
    if (to >= 0 && to < stops.length) this.moveTo(to, true);
  }

  private syncPlay(): void {
    if (!this.els) return;
    const playing = this.timer !== null;
    this.els.play.empty();
    setIcon(this.els.play, playing ? "pause" : "play");
    this.els.play.setAttr("aria-label", playing ? "Pause" : "Play through the years");
  }

  private moveTo(stop: number, settled: boolean): void {
    if (!this.index || !this.time) return;
    this.events.onChange({ ...this.time, year: this.index.stops[stop] }, settled);
  }

  private play(): void {
    if (!this.index || !this.time) return;
    const last = this.index.stops.length - 1;
    // Played to the end: start again.
    if (stopOf(this.index.stops, this.time.year) >= last) this.moveTo(0, false);
    const step = () => {
      if (!this.index || !this.time) return;
      const next = nextStop(this.index.stops, this.time.year, this.time.span);
      if (next === null) {
        this.pause();
        return;
      }
      this.moveTo(next, false);
      // Timed from the end of the last drawing, so a slow device plays slower instead of falling behind.
      this.timer = window.setTimeout(step, STEP_MS);
    };
    this.timer = window.setTimeout(step, STEP_MS);
    this.syncPlay();
  }

  /** Stop playing without telling the map: for when the bar is going away. */
  private stop(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
  }

  private pause(): void {
    if (this.timer === null) return;
    this.stop();
    this.syncPlay();
    if (this.time) this.events.onChange(this.time, true);
  }
}
