// The time slider along the bottom of the map. Rendering and playing only; timeline.ts decides what a year shows.

import { setIcon } from "obsidian";

import { TimeFilter, TimeIndex, stopOf, yearLabel } from "./timeline";

export interface TimeBarEvents {
  /** The year or its options changed. `settled` is false while the slider is still moving or playing. */
  onChange: (time: TimeFilter, settled: boolean) => void;
  onClose: () => void;
}

/** Between one year and the next while playing. */
const STEP_MS = 450;

export class TimeBar {
  private index: TimeIndex | null = null;
  private time: TimeFilter | null = null;
  private timer: number | null = null;
  private els: { slider: HTMLInputElement; year: HTMLElement; count: HTMLElement; play: HTMLElement } | null = null;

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
    const rebuild = !this.els || this.index !== index || this.time?.mode !== time.mode || this.time?.undated !== time.undated;
    this.index = index;
    this.time = time;
    if (rebuild) this.build(index, time);
    this.sync();
  }

  setCount(n: number): void {
    this.els?.count.setText(`${n.toLocaleString("en-GB")} ${n === 1 ? "place" : "places"}`);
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
    const year = read.createDiv({ cls: "brewin-atlas-time-year" });
    const count = read.createDiv({ cls: "brewin-atlas-time-count" });

    const slider = row.createEl("input", { type: "range", cls: "brewin-atlas-time-slider" });
    slider.min = "0";
    slider.max = String(index.stops.length - 1);
    slider.step = "1";
    slider.setAttr("aria-label", "Year");
    slider.addEventListener("input", () => {
      this.pause();
      this.moveTo(Number(slider.value), false);
    });
    slider.addEventListener("change", () => this.moveTo(Number(slider.value), true));

    const close = row.createEl("button", { cls: "brewin-atlas-time-btn" });
    setIcon(close, "x");
    close.setAttr("aria-label", "Close the time slider");
    close.addEventListener("click", () => this.events.onClose());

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
    chip("Opened that year", "Only what began in that year", time.mode === "opened", { mode: "opened" });
    const undated = index.pins.length - index.dated;
    if (undated > 0) {
      chip("Undated too", `Also show the ${undated.toLocaleString("en-GB")} places with no date`, time.undated, { undated: !time.undated });
    }
    this.els = { slider, year, count, play };
    this.syncPlay();
  }

  private sync(): void {
    if (!this.els || !this.index || !this.time) return;
    this.els.slider.value = String(stopOf(this.index.stops, this.time.year));
    this.els.slider.setAttr("aria-valuetext", yearLabel(this.time.year));
    this.els.year.setText(yearLabel(this.time.year));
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
      const next = stopOf(this.index.stops, this.time.year) + 1;
      if (next > this.index.stops.length - 1) {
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
