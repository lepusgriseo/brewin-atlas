// The home dashboard. A world of every place, six families to look at it through, and charts that all answer to the
// family chosen. Rendering only: the figures come from dashboard.ts, and every click asks the map view or the plugin.

import { Platform, setIcon } from "obsidian";
import { bars, columns, fillKey, Segment } from "./charts";
import { Dashboard, FAMILIES, inRuns, KindStat, leaders, NameStat, short, sum, treemap, watts } from "./dashboard";
import { CATEGORY_FIELD } from "./facets";
import { GuideActions, renderGuide } from "./guide";
import { LAYER_FAMILIES } from "./layers";
import { plain } from "./question";
import { dotsOf, WorldMap } from "./worldMap";

export interface HomeViewEvents {
  /** Select one facet value and switch to the map. */
  onSelectAndView: (field: string, key: string) => void;
  onViewMap: () => void;
  /** The map with only these kinds drawn. */
  onKindsAndView: (kinds: string[]) => void;
  /** The map at a place pointed at on the world. */
  onGoTo: (at: { lat: number; lon: number }) => void;
  /** The missing-coordinates notice — opens the same health report the status bar links to. */
  onViewHealth: () => void;
  onSearch: () => void;
  /** Explore, with the question asked. */
  onAsk: (question: string) => void;
  onOpenRelations: () => void;
  onOpenAnalytics: () => void;
  onOpenConnections: () => void;
  /** A saved map view's chip. */
  onOpenMapView: (name: string) => void;
  onAddPlace: () => void;
  /** The guide's Got it. */
  onGuideDone: () => void;
  /** "What each view is for". */
  onGuide: () => void;
}

/** Figures that are not about pins. */
export interface HomeExtras {
  /** Notes in the world graph. */
  notes: number;
  /** The note in front, which Connections is about. */
  activeNote: string | null;
  /** The saved map views' names. */
  mapViews: string[];
  /** The guide has not been dismissed yet. */
  guide: boolean;
  /** The figures on screen are last time's, and new ones are being counted. */
  counting: boolean;
}

const n = (x: number): string => Math.round(x).toLocaleString("en-GB");
const familyName = (i: number): string => LAYER_FAMILIES[i].label;

export class HomeView {
  /** The family everything is seen through, or null for all six. */
  private only: number | null = null;
  private world: WorldMap | null = null;
  private last: [Dashboard | null, number, HomeExtras] | null = null;

  constructor(
    private el: HTMLElement,
    private events: HomeViewEvents
  ) {}

  destroy(): void {
    this.world?.destroy();
    this.world = null;
  }

  retheme(): void {
    this.world?.retheme();
  }

  /** With no figures, they are still being read: everything that needs none of them is drawn at once. */
  render(d: Dashboard | null, rejectedCount: number, extras: HomeExtras): void {
    this.last = [d, rejectedCount, extras];
    const top = this.el.scrollTop;
    // The world is kept between redraws, or it would sweep itself on again at every change.
    const world = this.world;
    world?.canvas.remove();
    this.destroy();
    this.el.empty();
    const page = this.el.createDiv({ cls: "brewin-atlas-dash" });
    this.hero(page, d, extras, world === null);
    if (extras.guide) {
      const card = page.createDiv({ cls: "brewin-atlas-guide-card" });
      const head = card.createDiv({ cls: "brewin-atlas-guide-top" });
      head.createSpan({ cls: "brewin-atlas-guide-title", text: "New here? Five views, and what each is for" });
      const done = head.createEl("button", { cls: "brewin-atlas-guide-done", text: "Got it" });
      done.addEventListener("click", () => this.events.onGuideDone());
      renderGuide(card, d?.total ?? 1, this.guideActions());
    }
    if (d) {
      this.families(page, d);
      this.charts(page.createDiv({ cls: "brewin-atlas-dash-grid" }), d);
    }
    this.foot(page, rejectedCount, extras);
    this.el.scrollTop = top;
  }

  private redraw(): void {
    if (this.last) this.render(...this.last);
  }

  // ── The world ──────────────────────────────────────────────────────────────

  private hero(page: HTMLElement, d: Dashboard | null, extras: HomeExtras, first: boolean): void {
    const hero = page.createDiv({ cls: "brewin-atlas-hero" });
    const text = hero.createDiv({ cls: "brewin-atlas-hero-text" });
    const kinds = d?.kinds.filter((k) => this.only === null || k.family === this.only) ?? [];
    const places = kinds.reduce((a, k) => a + k.count, 0);
    text.createEl("h1", { cls: "brewin-atlas-hero-total", text: d ? n(places) : "Reading your places…" });
    if (d) {
      const what = this.only === null ? "places" : `places in ${familyName(this.only).toLowerCase()}`;
      const countries = d.countries.filter((c) => sum(c.by, this.only) > 0).length;
      text.createDiv({ cls: "brewin-atlas-hero-sub", text: `${what}, of ${n(kinds.length)} kinds, in ${n(countries)} countries and territories${extras.notes && this.only === null ? `, tied together by ${n(extras.notes)} notes` : ""}.` });
    }
    const ask = text.createEl("button", { cls: "brewin-atlas-hero-ask" });
    setIcon(ask.createSpan(), "search");
    ask.createSpan({ text: "What would you like to know?" });
    ask.addEventListener("click", () => this.events.onSearch());

    const map = hero.createDiv({ cls: "brewin-atlas-hero-map" });
    const under = hero.createDiv({ cls: "brewin-atlas-hero-read" });
    const rest = extras.counting ? "Last time's figures. Counting again…" : Platform.isMobile ? "Tap the world to go there." : "Point at the world to see what is there. Click to go there.";
    under.setText(d ? rest : "");
    this.world = new WorldMap(map, {
      reveal: first,
      onPick: (at) => this.events.onGoTo(at),
      onHover: (said) => {
        if (!d) return;
        under.empty();
        if (!said) return under.setText(rest);
        const by = JSON.parse(said) as number[];
        for (const [i, v] of by.map((v, i): [number, number] => [i, v]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])) {
          const item = under.createSpan({ cls: `brewin-atlas-hero-bit brewin-atlas-fam-${i}` });
          item.createSpan({ cls: "brewin-atlas-dot" });
          item.createSpan({ text: `${familyName(i)} ${n(v)}` });
        }
      },
    });
    const dots = d ? dotsOf(d.cells).filter((x) => this.only === null || x.family === this.only) : [];
    this.world.set(dots, d ? `World map of ${n(places)} places` : "World map");
  }

  private families(page: HTMLElement, d: Dashboard): void {
    const row = page.createDiv({ cls: "brewin-atlas-families", attr: { role: "group", "aria-label": "Look at one family of places" } });
    LAYER_FAMILIES.forEach((f, i) => {
      const kinds = d.kinds.filter((k) => k.family === i);
      if (!kinds.length) return;
      const on = this.only === i;
      const b = row.createEl("button", { cls: `brewin-atlas-family brewin-atlas-fam-${i}${on ? " is-on" : this.only !== null ? " is-off" : ""}`, attr: { "aria-pressed": String(on) } });
      setIcon(b.createSpan({ cls: "brewin-atlas-family-icon" }), f.icon);
      b.createSpan({ cls: "brewin-atlas-family-count", text: short(kinds.reduce((a, k) => a + k.count, 0)) });
      b.createSpan({ cls: "brewin-atlas-family-name", text: f.label });
      b.addEventListener("click", () => {
        this.only = on ? null : i;
        this.redraw();
      });
    });
  }

  // ── The charts ─────────────────────────────────────────────────────────────

  private card(grid: HTMLElement, size: "wide" | "narrow" | "third", title: string, note = ""): HTMLElement {
    const card = grid.createDiv({ cls: `brewin-atlas-card is-${size}` });
    const head = card.createDiv({ cls: "brewin-atlas-card-head" });
    head.createEl("h2", { cls: "brewin-atlas-card-title", text: title });
    if (note) head.createDiv({ cls: "brewin-atlas-card-note", text: note });
    return card;
  }

  private byFamily(s: NameStat): Segment[] {
    return this.only !== null
      ? [{ name: familyName(this.only), value: s.by[this.only], family: this.only }]
      : s.by.map((value, family) => ({ name: familyName(family), value, family }));
  }

  private charts(grid: HTMLElement, d: Dashboard): void {
    const kinds = d.kinds.filter((k) => this.only === null || k.family === this.only);
    this.kindMap(grid, kinds);

    const countries = leaders(d.countries, this.only, 10);
    if (countries.length) {
      const card = this.card(grid, "narrow", "Where they are", "The ten countries with the most places. Click one to see it on the map.");
      bars(card, countries.map((c) => ({ label: plain(c.label), segments: this.byFamily(c), hint: "Click for the map", onClick: () => this.events.onSelectAndView("Country", c.key) })));
    }

    const runs = inRuns(d.years, d.firstYear, 5);
    const dated = runs.reduce((a, r) => a + sum(r.by, this.only), 0);
    if (dated > 20) {
      const card = this.card(grid, "wide", "When they opened", `The ${n(dated)} not known to have closed and with an opening year since ${d.firstYear}, in five-year steps. The last step is not over yet.`);
      columns(
        card,
        runs.map((r) => ({ label: r.from === r.to ? `in ${r.from}` : `in ${r.from} to ${r.to}`, segments: this.byFamily({ key: "", label: "", by: r.by }) })),
        runs.map((r, at) => ({ at, text: String(r.from) })).filter((t) => Number(t.text) % 20 === 0)
      );
    }

    const known = kinds.filter((k) => k.built + k.planned + k.gone >= 20).slice(0, 9);
    if (known.length) {
      const card = this.card(grid, "narrow", "Working, planned or gone", "Each bar is one kind's own total, by the status its source gives.");
      fillKey(card, ["built", "planned", "gone", "unknown"]);
      bars(card, known.map((k) => ({
        label: k.label,
        family: k.family,
        value: `${Math.round((k.built / k.count) * 100)}% working`,
        // Shares, so that a small kind can be read beside a big one.
        segments: (["built", "planned", "gone", "unknown"] as const).map((f) => ({ name: f === "built" ? "working" : f === "gone" ? "closed or dropped" : f === "unknown" ? "not clear" : f, value: (k[f] / k.count) * 100, family: k.family, fill: f })),
      })), (x) => `${Math.round(x)}%`);
    }

    const all = (k: KindStat): number => k.mw + k.mwPlanned + k.mwUnknown;
    const power = kinds.filter((k) => all(k) > 100).sort((a, b) => all(b) - all(a)).slice(0, 9);
    if (power.length) {
      // What has no clear status is drawn too: most running nuclear stations carry none, and would vanish without it.
      const card = this.card(grid, "third", "Power they can make", "Capacity as recorded. Closed and dropped plants are left out, and some plants are listed twice.");
      fillKey(card, ["built", "planned", "unknown"]);
      bars(card, power.map((k) => ({
        label: k.label,
        family: k.family,
        segments: ([["working", k.mw, "built"], ["planned", k.mwPlanned, "planned"], ["not clear", k.mwUnknown, "unknown"]] as const).map(([name, value, fill]) => ({ name, value, fill, family: k.family })),
        hint: "Click for the map",
        onClick: () => this.events.onSelectAndView(CATEGORY_FIELD, k.id),
      })), watts);
    }

    const owners = leaders(d.owners, this.only, 9);
    if (owners.length) {
      const card = this.card(grid, "third", "Owners named most often", "Operators stand in where no owner is given. Spellings are not merged.");
      bars(card, owners.map((o) => ({ label: o.label, segments: this.byFamily(o), hint: "Click to ask about it", onClick: () => this.events.onAsk(`What does ${o.label} own?`) })));
    }

    const minerals = leaders(d.products, this.only, 9);
    if (minerals.length) {
      const card = this.card(grid, "third", "What is mined and made", "Mines, smelters, refineries and plants by what they produce.");
      bars(card, minerals.map((p) => ({ label: p.label, segments: this.byFamily(p), hint: "Click to ask about it", onClick: () => this.events.onAsk(`Which ${p.label.toLowerCase()} mines are there?`) })));
    }
  }

  /** Every kind as a block the size of its count. */
  private kindMap(grid: HTMLElement, kinds: KindStat[]): void {
    const card = this.card(grid, "wide", "What is in it", "Each block is a kind of place, sized by how many there are. Click one to see it on the map.");
    const box = card.createDiv({ cls: "brewin-atlas-tree" });
    // Laid out for a wide card and a phone's tall one: the stylesheet picks.
    for (const [shape, w, h] of [["wide", 640, 330], ["tall", 340, 380]] as const) {
      const map = box.createDiv({ cls: `brewin-atlas-tree-${shape}` });
      const shown = kinds.filter((k) => k.count > 0);
      const seen = FAMILIES.map(() => 0);
      treemap(shown.map((k) => k.count), w, h).forEach((b, i) => {
        const k = shown[i];
        const el = map.createEl("button", { cls: `brewin-atlas-tile brewin-atlas-fam-${k.family}`, attr: { "aria-label": `${k.label}: ${n(k.count)}. Click for the map` } });
        el.style.setProperty("--x", `${(b.x / w) * 100}%`);
        el.style.setProperty("--y", `${(b.y / h) * 100}%`);
        el.style.setProperty("--w", `${(b.w / w) * 100}%`);
        el.style.setProperty("--h", `${(b.h / h) * 100}%`);
        el.style.setProperty("--step", String(Math.min(5, seen[k.family]++)));
        if (b.w > 66 && b.h > 34) {
          el.addClass("has-text");
          el.createSpan({ cls: "brewin-atlas-tile-count" + (b.w > 110 && b.h > 70 ? " is-big" : ""), text: short(k.count) });
          el.createSpan({ cls: "brewin-atlas-tile-name", text: k.label });
        }
        el.addEventListener("click", () => this.events.onSelectAndView(CATEGORY_FIELD, k.id));
      });
    }
    if (this.only !== null) {
      const go = card.createEl("button", { cls: "brewin-atlas-card-go", text: `See all of ${familyName(this.only).toLowerCase()} on the map` });
      go.addEventListener("click", () => this.events.onKindsAndView(kinds.map((k) => k.id)));
    }
  }

  // ── The rest ───────────────────────────────────────────────────────────────

  private foot(page: HTMLElement, rejectedCount: number, extras: HomeExtras): void {
    const row = page.createDiv({ cls: "brewin-atlas-dash-foot" });
    const chip = (icon: string, text: string, run: () => void, label = ""): void => {
      const b = row.createEl("button", { cls: "brewin-atlas-foot-chip" });
      setIcon(b.createSpan(), icon);
      b.createSpan({ text });
      if (label) b.setAttr("aria-label", label);
      b.addEventListener("click", run);
    };
    for (const name of extras.mapViews) chip("bookmark", name, () => this.events.onOpenMapView(name), `Open the map at ${name}`);
    chip("plus", "Add a place", () => this.events.onAddPlace());
    chip("network", extras.activeNote ? `Connections of ${extras.activeNote}` : "Connections of the open note", () => this.events.onOpenConnections());
    if (rejectedCount > 0) chip("alert-triangle", `${n(rejectedCount)} ${rejectedCount === 1 ? "note has" : "notes have"} no usable position`, () => this.events.onViewHealth());
    if (!extras.guide) chip("circle-help", "What each view is for", () => this.events.onGuide());
  }

  private guideActions(): GuideActions {
    return {
      onAddPlace: () => this.events.onAddPlace(),
      onSearch: () => this.events.onSearch(),
      onMap: () => this.events.onViewMap(),
      onRelations: () => this.events.onOpenRelations(),
      onConnections: () => this.events.onOpenConnections(),
      onAnalytics: () => this.events.onOpenAnalytics(),
    };
  }
}
