// The list beside the time slider: what happened in the year shown, by month.

import { setIcon } from "obsidian";

import { byMonth, groupOf, KIND_GROUPS, placedLine, Spot, spotKey, TimedEvent } from "./timelineEvents";

/** Rows drawn at once; a year can hold hundreds. */
const PAGE = 100;

export interface EventListActions {
  onOpen: (path: string, newTab: boolean) => void;
  onFly: (spot: Spot) => void;
  onClose: () => void;
}

export class EventList {
  private events: TimedEvent[] = [];
  private period = "";
  /** Only the events at one marker, after it was tapped. */
  private only: string | null = null;
  private limit = PAGE;
  open = false;

  constructor(
    private el: HTMLElement,
    private actions: EventListActions
  ) {
    el.addClass("is-hidden");
  }

  show(only: string | null = null): void {
    this.open = true;
    this.only = only;
    this.limit = PAGE;
    this.draw();
  }

  hide(): void {
    this.open = false;
    this.only = null;
    this.el.empty();
    this.el.addClass("is-hidden");
  }

  /** The year's events; redrawn only while open. */
  set(events: TimedEvent[], period: string): void {
    if (period !== this.period) {
      this.only = null;
      this.limit = PAGE;
    }
    this.events = events;
    this.period = period;
    if (this.open) this.draw();
  }

  private draw(): void {
    const top = this.el.scrollTop;
    this.el.empty();
    this.el.removeClass("is-hidden");
    const shown = this.only ? this.events.filter((e) => e.spot && spotKey(e.spot) === this.only) : this.events;
    const head = this.el.createDiv({ cls: "brewin-atlas-events-head" });
    const title = head.createDiv({ cls: "brewin-atlas-events-title" });
    title.createDiv({ text: `${shown.length.toLocaleString("en-GB")} ${shown.length === 1 ? "event" : "events"} in ${this.period}` });
    title.createDiv({ cls: "brewin-atlas-events-sub", text: placedLine(shown) });
    const close = head.createEl("button", { cls: "brewin-atlas-events-btn", attr: { "aria-label": "Close the list of events" } });
    setIcon(close, "x");
    close.addEventListener("click", () => this.actions.onClose());

    if (this.only) {
      const all = this.el.createEl("button", { cls: "brewin-atlas-view-chip is-on", text: `Only ${shown[0]?.spot?.label ?? "this spot"} ×` });
      all.setAttr("aria-label", "Show every event of the year again");
      all.addEventListener("click", () => this.show());
    }
    if (!shown.length) this.el.createDiv({ cls: "brewin-atlas-events-sub", text: "Nothing on file for these years." });

    let left = this.limit;
    for (const month of byMonth(shown)) {
      if (left <= 0) break;
      this.el.createDiv({ cls: "brewin-atlas-events-month", text: month.label });
      for (const e of month.events.slice(0, left)) this.row(e);
      left -= month.events.length;
    }
    if (shown.length > this.limit) {
      const more = this.el.createEl("button", { cls: "brewin-atlas-view-chip", text: `Show more (${(shown.length - this.limit).toLocaleString("en-GB")} left)` });
      more.addEventListener("click", () => {
        this.limit += PAGE;
        this.draw();
      });
    }
    this.el.scrollTop = top;
  }

  private row(e: TimedEvent): void {
    const row = this.el.createDiv({ cls: "brewin-atlas-events-row" });
    const icon = row.createSpan({ cls: `brewin-atlas-events-icon is-${groupOf(e.kind)}` });
    setIcon(icon, KIND_GROUPS[groupOf(e.kind)].icon);
    const open = row.createEl("button", { cls: "brewin-atlas-events-text" });
    open.createDiv({ text: e.summary });
    open.createDiv({ cls: "brewin-atlas-events-sub", text: [e.date, e.kind.replace(/-/g, " "), e.confidence, e.spot?.how === "country" ? `placed at ${e.spot.label}` : e.spot ? "" : "no place recorded"].filter(Boolean).join(" · ") });
    open.addEventListener("click", (ev) => this.actions.onOpen(e.path, ev.ctrlKey || ev.metaKey));
    const spot = e.spot;
    if (spot) {
      const fly = row.createEl("button", { cls: "brewin-atlas-events-btn", attr: { "aria-label": `Show ${spot.label} on the map` } });
      setIcon(fly, "map-pin");
      fly.addEventListener("click", () => this.actions.onFly(spot));
    }
  }
}
