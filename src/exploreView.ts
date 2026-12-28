// "What would you like to know?": one box, and everything close to what is typed in it. The ranking is explore.ts;
// this draws it, and fetches each result's own words as it is shown.

import { ItemView, Platform, TFile, WorkspaceLeaf, setIcon } from "obsidian";

import { drawAnswer } from "./answerCard";
import { AskModal } from "./askModal";
import { Hit, HIT_KINDS, HitKind, Link, Place, Subject, excerpt, implied, keyTerms, placesFor, rank, subjectsIn, textHits } from "./explore";
import { renderNav } from "./shell";
import type BrewinAtlasPlugin from "./main";
import { AskKind, ASKS, compose, HAS_PRODUCT, kindChoices, plain, Query, Vocab } from "./question";
import type { Direct } from "./questionRunner";
import { FindIndex, FindItem, fold, remember } from "./search";
import { Pin } from "./types";

export const EXPLORE_VIEW_TYPE = "brewin-atlas-explore";

const RECENT_KEY = "brewin-atlas-recent-questions";
const FIRST = 5;
const MORE = 25;
const NAMED = 20;
const ALIKE = 60;

interface PinPlace extends Place {
  pin: Pin;
}

interface Sources {
  /** The items that are notes: a pin kept as data is found as a place, and is never what a question is about. */
  notes: FindItem[];
  places: PinPlace[];
  byPath: Map<string, FindItem>;
  find: FindIndex;
  pins: Pin[];
}

interface Results {
  question: string;
  terms: string[];
  subjects: Subject[];
  groups: { kind: HitKind; hits: Hit[] }[];
  /** Every place that answers, for the map. */
  places: Pin[];
  /** The plain answer, when the question is one that has one. */
  direct: Direct | null;
}

/** A question of each sort the box can answer outright, in the colour of what it is about. */
const IDEAS: [number, string, string][] = [
  [3, "pickaxe", "How many copper mines in Chile?"],
  [0, "zap", "Which nuclear power stations are in France?"],
  [2, "ship", "What is the nearest port to Escondida?"],
  [1, "globe", "How many data centres in the United Kingdom?"],
  [5, "building-2", "What does Glencore own?"],
  [4, "gem", "Which stone circles are in Scotland?"],
  [1, "users", "What was the population of France in 1900?"],
  [0, "trending-up", "What were the largest economies in 1970?"],
];

export class ExploreView extends ItemView {
  private question = "";
  private box!: HTMLInputElement;
  private clear!: HTMLButtonElement;
  private form!: HTMLElement;
  /** What the dropdowns say, which can be half a question. */
  private chosen: Partial<Query> = {};
  private vocab: Vocab | null = null;
  private status!: HTMLElement;
  private out!: HTMLElement;
  private sources: Sources | null = null;
  private results: Results | null = null;
  private only: HitKind | null = null;
  private expanded = new Map<HitKind, number>();
  private timer: number | null = null;
  /** Counts the searches, so that one overtaken by the next draws nothing. */
  private run = 0;
  /** The note text was not all read when the results on screen were found. */
  private partial = false;

  constructor(
    leaf: WorkspaceLeaf,
    private plugin: BrewinAtlasPlugin
  ) {
    super(leaf);
  }

  getViewType(): string {
    return EXPLORE_VIEW_TYPE;
  }

  getDisplayText(): string {
    return "Explore";
  }

  getIcon(): string {
    return "compass";
  }

  getState(): Record<string, unknown> {
    return { ...super.getState(), question: this.question };
  }

  async setState(state: unknown, result: Parameters<ItemView["setState"]>[1]): Promise<void> {
    const q = (state as { question?: unknown } | null)?.question;
    // A tab brought back at start-up is given its old question late: it must not wipe one asked in the meantime.
    if (typeof q === "string" && q !== "" && this.box.value.trim() === "") this.ask(q);
    await super.setState(state, result);
  }

  async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass("brewin-atlas-explore");
    renderNav(root, "explore", this.plugin);
    const head = root.createDiv({ cls: "brewin-atlas-explore-head" });
    const label = head.createEl("label", { cls: "brewin-atlas-explore-title", text: "What would you like to know?" });
    const bar = head.createDiv({ cls: "brewin-atlas-explore-bar" });
    setIcon(bar.createSpan({ cls: "brewin-atlas-explore-bar-icon" }), "search");
    this.box = bar.createEl("input", { type: "text", placeholder: "A word, a name or a whole question" });
    this.box.id = `brewin-atlas-explore-${Date.now()}`;
    label.htmlFor = this.box.id;
    this.box.setAttr("enterkeyhint", "search");
    this.box.setAttr("autocomplete", "off");
    this.clear = bar.createEl("button", { cls: "clickable-icon brewin-atlas-explore-clear", attr: { "aria-label": "Clear" } });
    setIcon(this.clear, "x");
    this.form = head.createDiv({ cls: "brewin-atlas-explore-form", attr: { role: "group", "aria-label": "Build a question" } });
    this.status = head.createDiv({ cls: "brewin-atlas-explore-status", attr: { "aria-live": "polite" } });
    this.out = root.createDiv({ cls: "brewin-atlas-explore-out" });

    this.registerDomEvent(this.box, "input", () => this.typed());
    this.registerDomEvent(this.box, "keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        this.keep();
        void this.search();
        if (Platform.isMobile) this.box.blur();
      } else if (e.key === "Escape" && this.box.value !== "") {
        e.preventDefault();
        this.ask("");
      }
    });
    this.registerDomEvent(this.clear, "click", () => {
      this.ask("");
      this.box.focus();
    });
    const progress = () => this.textProgress();
    this.plugin.connections.onTextProgress.add(progress);
    this.register(() => this.plugin.connections.onTextProgress.delete(progress));
    this.box.value = this.question;
    this.textProgress();
    await this.search();
    this.focusBox();
  }

  async onClose(): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.run++;
    // Every name in the vault: not worth keeping for a closed tab.
    this.sources = null;
  }

  focusBox(): void {
    // On a phone the keyboard would cover the recent questions before they were seen.
    if (!Platform.isMobile) window.setTimeout(() => this.box.focus(), 0);
  }

  /** Something in the vault changed: the next search reads the names again. What is on screen stays as it is. */
  forget(): void {
    this.sources = null;
  }

  /** Put a question in the box and answer it. */
  ask(question: string): void {
    this.question = question;
    if (!this.box) return;
    this.box.value = question;
    this.only = null;
    void this.search();
  }

  private typed(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.only = null;
      void this.search();
    }, 250);
  }

  // ── Finding ──────────────────────────────────────────────────────────────

  private async loadSources(): Promise<Sources> {
    if (this.sources) return this.sources;
    await this.plugin.store.prepare();
    const { pins } = this.plugin.store.snapshot();
    const items = this.plugin.findItems();
    const byPath = new Map(items.map((i) => [i.path, i]));
    const details = new Map<string, string>();
    const places: PinPlace[] = [];
    for (const pin of pins) {
      const item = byPath.get(pin.path);
      if (this.kindOf(item) !== "place") continue;
      const said = item?.detail ?? "";
      let detail = details.get(said);
      if (detail === undefined) details.set(said, (detail = fold(said)));
      places.push({ pin, path: pin.path, name: fold(pin.title), detail, fields: pin.fields, frontmatter: pin.frontmatter });
    }
    return (this.sources = { notes: items.filter((i) => !this.plugin.data.has(i.path)), places, byPath, find: new FindIndex(items), pins });
  }

  private async search(): Promise<void> {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
    const run = ++this.run;
    this.question = this.box.value.trim();
    this.clear.toggleClass("is-hidden", this.question === "");
    if (this.question === "") {
      this.results = null;
      this.chosen = {};
      this.drawForm();
      this.drawStart();
      return;
    }
    if (!this.sources) {
      this.status.setText("Reading your notes' names…");
      // Let the words be seen before the work begins.
      await new Promise((r) => window.setTimeout(r, 20));
    }
    const sources = await this.loadSources();
    if (run !== this.run) return;
    const text = this.plugin.connections.textStore;
    this.partial = !text.progress.ready;
    if (this.partial && !Platform.isMobile) this.plugin.connections.ensureTextIndex();
    const { vocab } = await this.plugin.questions.prepare(sources.find);
    const direct = await this.plugin.questions.answer(this.question, sources.find);
    if (run !== this.run) return;
    this.vocab = vocab;
    this.chosen = direct?.query ?? {};
    this.drawForm();
    this.results = this.answer(this.question, sources, direct);
    this.expanded.clear();
    this.draw();
    this.textProgress();
  }

  private answer(question: string, s: Sources, direct: Direct | null): Results {
    const graph = this.plugin.graph();
    const degree = (path: string): number => graph.degree.get(path) ?? 0;
    const index = this.plugin.connections.textStore.tfidf;
    const terms = keyTerms(question);
    const named = s.find.search(terms.join(" "), null, NAMED).items;
    let subjects = subjectsIn(question, s.notes, degree);
    if (subjects.length === 0) {
      const one = implied(named, terms);
      if (one) subjects = [one];
    }
    const links = subjects.map((x) => {
      const out: Link[] = [];
      for (const a of graph.adjacency.get(x.item.path) ?? []) {
        if (graph.nodes.get(a.to)?.real) out.push({ path: a.to, field: a.field, degree: degree(a.to) });
      }
      return out;
    });
    const hits = rank(
      { subjects, terms, named, links, text: textHits(index, terms), alike: subjects.map((x) => index.similar(x.item.path, ALIKE)) },
      (path) => s.byPath.get(path)
    );

    const places = direct ? direct.answer.places.map((p) => p.pin) : placesFor(s.places, subjects, terms).map((p) => p.pin);

    const byKind = new Map<HitKind, Hit[]>();
    for (const h of hits) {
      const kind = this.kindOf(h.item);
      byKind.set(kind, [...(byKind.get(kind) ?? []), h]);
    }
    // The places that answer the whole question, those the ranking also found first; else whatever it found.
    if (direct) {
      // The answer's own places in the answer's own order, so the list and the count agree.
      const listed = direct.answer.places.map(({ pin, why }): Hit => ({ item: s.byPath.get(pin.path)!, score: 0, why: why ? [why] : [] }));
      if (listed.length > 0) byKind.set("place", listed);
      else byKind.delete("place");
    } else if (places.length > 0) {
      const ranked = new Map(hits.map((h) => [h.item.path, h]));
      const all = places.map((p): Hit => ranked.get(p.path) ?? { item: s.byPath.get(p.path)!, score: 0, why: [] });
      const noted = (h: Hit): number => (this.plugin.data.has(h.item.path) ? 0 : 1);
      byKind.set("place", all.sort((a, b) => b.score - a.score || noted(b) - noted(a) || a.item.title.localeCompare(b.item.title)));
    }
    const groups = [...byKind].map(([kind, list]) => ({ kind, hits: list })).sort((a, b) => (direct ? Number(b.kind === "place") - Number(a.kind === "place") : 0) || b.hits[0].score - a.hits[0].score);
    return { question, terms, subjects, groups, places, direct };
  }

  private kindOf(item: FindItem | undefined): HitKind {
    if (!item) return "topic";
    const s = this.plugin.settings;
    const inside = (folder: string): boolean => folder !== "" && item.path.startsWith(folder) && item.path[folder.length] === "/";
    // Countries are on the map too, but a question about one is after its note.
    if (item.kind === "place") return inside(s.atlasFolder.replace(/\/+$/, "")) ? "place" : "topic";
    if (inside(s.eventsFolder.replace(/\/+$/, ""))) return "event";
    return item.kind;
  }

  // ── Building a question ──────────────────────────────────────────────────

  /** The dropdowns only write the question into the box; the box is what gets read. */
  private drawForm(): void {
    // Rebuilt after every answer, so the one in use keeps the keyboard's place.
    const active = this.form.contains(activeDocument.activeElement) ? activeDocument.activeElement?.getAttribute("aria-label") : null;
    this.form.empty();
    const c = this.chosen;
    const pick = (name: string, first: string, options: { id: string; label: string }[], value: string | undefined, set: (id: string) => void) => {
      const el = this.form.createEl("select", { cls: "dropdown brewin-atlas-explore-pick", attr: { "aria-label": name } });
      el.createEl("option", { text: first, value: "" });
      for (const o of options) el.createEl("option", { text: o.label, value: o.id });
      el.value = value ?? "";
      el.toggleClass("is-set", el.value !== "");
      el.addEventListener("change", () => set(el.value));
      if (name === active) el.focus();
    };
    pick("Kind of question", "Everything close to it", ASKS, c.ask, (id) => void this.choose({ ask: (id || undefined) as AskKind | undefined }));
    const v = this.vocab;
    if (!c.ask || !v || c.ask === "owner") return;
    const listing = c.ask === "count" || c.ask === "list";
    pick("Kind of place", listing ? "Choose a kind…" : "Any kind of place", kindChoices(v), c.kind, (id) => void this.choose({ kind: id || undefined, ...(HAS_PRODUCT.has(id) ? {} : { product: undefined }) }));
    if (c.kind && HAS_PRODUCT.has(c.kind)) pick("Mineral", "Any mineral", v.products.map((p) => ({ id: p, label: p })), c.product, (id) => void this.choose({ product: id || undefined }));
    if (c.ask !== "near") {
      const areas = [...v.countries, ...v.nations].map((a) => ({ id: a, label: plain(a) })).sort((a, b) => a.label.localeCompare(b.label));
      pick("Country", "Anywhere", areas, c.area, (id) => void this.choose({ area: id || undefined }));
    }
  }

  private async choose(change: Partial<Query>): Promise<void> {
    const next: Partial<Query> = { ...this.chosen, ...change, unused: [] };
    if (!next.ask) {
      this.chosen = {};
      this.drawForm();
      return;
    }
    if (!this.vocab) {
      this.status.setText("Reading your notes' names…");
      await new Promise((r) => window.setTimeout(r, 20));
      const sources = await this.loadSources();
      this.vocab = (await this.plugin.questions.prepare(sources.find)).vocab;
      this.status.empty();
    }
    this.chosen = next;
    const query = { ...next, ask: next.ask };
    const listing = query.ask === "count" || query.ask === "list";
    if (listing ? query.kind : query.subject) {
      this.ask(compose(query, this.vocab));
      return;
    }
    this.drawForm();
    if (listing) return;
    // The name is typed: the box starts the sentence, and waits for the rest.
    this.box.value = compose(query, this.vocab);
    this.run++;
    this.results = null;
    this.out.empty();
    this.out.createDiv({ cls: "brewin-atlas-explore-hint", text: `Now type the name of a ${query.ask === "holds" ? "company" : query.ask === "near" ? "place" : "place or company"}.` });
    this.box.focus();
    this.box.setSelectionRange(this.box.value.length, this.box.value.length);
  }

  /** The same question about another place or company of that name. */
  private askAbout(query: Query, item: FindItem): void {
    if (this.vocab) this.ask(compose({ ...query, subject: item.title }, this.vocab));
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  private textProgress(): void {
    const { ready, building, done, total } = this.plugin.connections.textStore.progress;
    this.status.empty();
    if (this.question === "") return;
    if (building) this.status.setText(`Names and links so far. Reading inside your notes: ${total ? Math.round((100 * done) / total) : 0}%`);
    else if (ready && this.partial) void this.search();
    else if (!ready) {
      this.status.createSpan({ text: "Names and links only. " });
      const b = this.status.createEl("button", { cls: "brewin-atlas-explore-link", text: "Read inside notes too" });
      b.addEventListener("click", () => this.plugin.connections.ensureTextIndex());
    }
  }

  private recent(): string[] {
    const saved: unknown = this.app.loadLocalStorage(RECENT_KEY);
    return Array.isArray(saved) ? saved.filter((q): q is string => typeof q === "string") : [];
  }

  /** A question is worth remembering once something is done with it, not while it is half typed. */
  private keep(): void {
    const q = this.box.value.trim();
    if (q !== "") this.app.saveLocalStorage(RECENT_KEY, remember(this.recent(), q));
  }

  private drawStart(): void {
    this.status.empty();
    this.out.empty();
    const recent = this.recent();
    const ideas = this.out.createDiv({ cls: "brewin-atlas-ideas" });
    for (const [family, icon, q] of IDEAS) {
      const b = ideas.createEl("button", { cls: `brewin-atlas-family brewin-atlas-fam-${family}` });
      setIcon(b.createSpan({ cls: "brewin-atlas-family-icon" }), icon);
      b.createSpan({ cls: "brewin-atlas-family-name", text: q });
      b.addEventListener("click", () => this.ask(q));
    }
    if (recent.length === 0) {
      this.out.createDiv({
        cls: "brewin-atlas-explore-hint",
        text: "Try one of these, type your own, or build one with the list above. Any subject works too, such as tungsten.",
      });
      return;
    }
    this.out.createDiv({ cls: "brewin-atlas-explore-hint", text: "You asked before" });
    const row = this.out.createDiv({ cls: "brewin-atlas-explore-chips" });
    for (const q of recent) {
      const chip = row.createEl("button", { cls: "brewin-atlas-explore-chip", text: q });
      chip.addEventListener("click", () => this.ask(q));
    }
  }

  private draw(): void {
    const r = this.results;
    this.out.empty();
    if (!r) return;
    if (r.direct) drawAnswer(this.out, r.direct, (o) => r.direct?.query && this.askAbout(r.direct.query, o));
    // The answer comes first, so the notes it is about are left to the lists below it.
    else for (const s of r.subjects) this.drawSubject(s);
    if (r.groups.length === 0) {
      if (r.subjects.length === 0 && !r.direct) {
        this.out.createDiv({
          cls: "brewin-atlas-explore-hint",
          text: this.partial ? "Nothing by that name yet. Still reading inside your notes." : "Nothing in your notes is close to that. Try fewer words, or another name for it.",
        });
      }
      this.drawAsk(r.question);
      return;
    }
    if (r.groups.length > 1) this.drawChips(r);
    for (const g of r.groups) if (!this.only || this.only === g.kind) this.drawGroup(r, g.kind, g.hits);
    this.drawAsk(r.question);
  }

  private drawSubject({ item }: Subject): void {
    const card = this.out.createDiv({ cls: "brewin-atlas-home-card brewin-atlas-explore-subject" });
    card.createDiv({ cls: "brewin-atlas-explore-subject-name", text: item.title });
    const meta = card.createDiv({ cls: "brewin-atlas-explore-why", text: item.detail });
    const trust = this.plugin.api.trustOf(item.path).line;
    if (trust) meta.appendText(`${item.detail ? " · " : ""}${trust}`);
    this.fill(card.createDiv({ cls: "brewin-atlas-explore-text" }), item.path, []);

    const actions = card.createDiv({ cls: "brewin-atlas-explore-chips" });
    const act = (icon: string, text: string, run: () => void) => {
      const b = actions.createEl("button", { cls: "brewin-atlas-explore-chip" });
      setIcon(b.createSpan(), icon);
      b.createSpan({ text });
      b.addEventListener("click", () => {
        this.keep();
        run();
      });
    };
    act("file-text", "Open the note", () => void this.plugin.openOrMake(item.path, true));
    act("git-fork", "Relations", () => void this.plugin.showRelationsFor(item.path));
    if (this.sources?.pins.some((p) => p.path === item.path)) act("map-pin", "On the map", () => void this.plugin.revealPlace(item.path));
  }

  private drawChips(r: Results): void {
    const row = this.out.createDiv({ cls: "brewin-atlas-explore-chips" });
    const chip = (text: string, kind: HitKind | null, count: number | null) => {
      const b = row.createEl("button", { cls: "brewin-atlas-explore-chip" + (this.only === kind ? " is-on" : "") });
      b.createSpan({ text });
      if (count !== null) b.createSpan({ cls: "brewin-atlas-find-count", text: count.toLocaleString("en-GB") });
      b.setAttr("aria-pressed", String(this.only === kind));
      b.addEventListener("click", () => {
        this.only = kind;
        this.draw();
      });
    };
    chip("All", null, null);
    for (const k of HIT_KINDS) {
      const g = r.groups.find((x) => x.kind === k.id);
      if (g) chip(k.label, k.id, g.hits.length);
    }
  }

  private drawGroup(r: Results, kind: HitKind, hits: Hit[]): void {
    const info = HIT_KINDS.find((k) => k.id === kind)!;
    const group = this.out.createDiv({ cls: "brewin-atlas-explore-group" });
    const head = group.createDiv({ cls: "brewin-atlas-explore-group-head" });
    setIcon(head.createSpan({ cls: "brewin-atlas-search-icon" }), info.icon);
    head.createSpan({ cls: "brewin-atlas-explore-group-name", text: info.label, attr: { role: "heading", "aria-level": "2" } });
    if (kind === "place" && r.places.length > 0) {
      const n = r.places.length;
      const b = head.createEl("button", { cls: "brewin-atlas-explore-link", text: n === 1 ? "Show it on the map" : `Show all ${n.toLocaleString("en-GB")} on the map` });
      b.addEventListener("click", () => {
        this.keep();
        void this.plugin.showOnlyOnMap(r.question, r.places);
      });
    }
    const list = group.createDiv({ cls: "brewin-atlas-explore-list" });
    const shown = this.expanded.get(kind) ?? (this.only ? MORE : FIRST);
    for (const h of hits.slice(0, shown)) this.drawHit(list, h, r.terms);
    if (hits.length > shown) {
      const b = group.createEl("button", { cls: "brewin-atlas-explore-link", text: `Show more (${(hits.length - shown).toLocaleString("en-GB")} left)` });
      b.addEventListener("click", () => {
        this.expanded.set(kind, shown + MORE);
        this.draw();
      });
    }
  }

  private drawHit(parent: HTMLElement, h: Hit, terms: string[]): void {
    const row = parent.createDiv({ cls: "brewin-atlas-explore-hit" });
    const main = row.createDiv({ cls: "brewin-atlas-explore-main", attr: { role: "button", tabindex: "0" } });
    main.createDiv({ cls: "brewin-atlas-explore-name", text: h.item.title });
    this.fill(main.createDiv({ cls: "brewin-atlas-explore-text" }), h.item.path, terms);
    main.createDiv({ cls: "brewin-atlas-explore-why", text: [h.item.detail, ...h.why.slice(0, 2)].filter((t) => t !== "").join(" · ") });
    const go = (): void => {
      this.keep();
      if (this.kindOf(h.item) === "place") void this.plugin.revealPlace(h.item.path);
      else void this.plugin.openOrMake(h.item.path, true);
    };
    main.addEventListener("click", go);
    main.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      go();
    });
    const next = row.createEl("button", { cls: "clickable-icon brewin-atlas-explore-next", attr: { "aria-label": `Explore ${h.item.title}` } });
    setIcon(next, "compass");
    next.addEventListener("click", () => {
      this.keep();
      this.ask(h.item.title);
      this.keep();
      this.contentEl.scrollTop = 0;
    });
  }

  /** A note's own words, once it has been read. A pin kept as data has none, and its line is dropped. */
  private fill(el: HTMLElement, path: string, terms: string[]): void {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      el.remove();
      return;
    }
    const summary: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.summary;
    void this.app.vault.cachedRead(file).then(
      (note) => {
        const text = excerpt(note, terms, 220, typeof summary === "string" ? summary : "");
        if (text === "") el.remove();
        else el.setText(text);
      },
      () => el.remove()
    );
  }

  /** The local model, where there is one: for a sentence rather than a list. */
  private drawAsk(question: string): void {
    if (!Platform.isDesktopApp || this.plugin.asker.unavailable() || !question.includes(" ")) return;
    const b = this.out.createEl("button", { cls: "brewin-atlas-explore-link", text: "Ask Atlas for an answer in words" });
    b.addEventListener("click", () => {
      this.keep();
      new AskModal(this.app, this.plugin, question).open();
    });
  }
}
