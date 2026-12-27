// Gathers what a scenario needs from the vault and runs the engine. The reasoning is in scenario.ts; this only reads
// notes, so a scenario is worked out from exactly what the vault says today.

import { Notice, TFile, normalizePath } from "obsidian";

import { categoryLabel } from "./categories";
import type BrewinAtlasPlugin from "./main";
import { notesIn } from "./notesIn";
import { describeRow, judge, Mark, Prediction, readPredictions, scorecard, Verdict } from "./predictions";
import { AtlasEvent, parseEvent, parsePlaybook, Playbook } from "./playbooks";
import { netOf, deadRoutes, Net } from "./chokepoints";
import { countriesIn, farCountries, farFromWords, NETWORKS as GROUP_NETWORKS, norm } from "./regions";
import { groupLoss } from "./scenarioGroup";
import { acquisition, closure, holdingsText, Detour, Holding, parseDetours, Party, Ref, Scenario, supply, expectations } from "./scenario";
import { groupKey, HoldingsIndex, holdingOf, linkedTo, passing, plainCountry } from "./scenarioData";
import { withAges } from "./scenarioAge";
import { Named, ScenarioSpec } from "./scenarioSpec";
import type { Pin } from "./types";
import { alsoReported, publisherOf, storyText } from "./claims";
import { daysBetween } from "./dates";
import { EventChange, isPassage, NEWS_DAYS, NewsItem, newPredictions, planFor, recentNews, withoutPassage } from "./newsCases";
import { stampOf } from "./predictions";
import { noteName, noteText } from "./scenarioSpec";

const NETWORKS: Record<string, string> = { cables: "Submarine cable", gas: "Gas pipeline", oil: "Oil pipeline", shipping: "Shipping route" };

interface Org {
  path: string;
  name: string;
  aliases: string[];
  country?: string;
}

export interface Case {
  /** Null where only the patterns for the kind of event apply: there is no scenario to work out again. */
  spec: ScenarioSpec | null;
  scenario: Scenario;
}

export class ScenarioRunner {
  private built: { pins: Pin[]; index: HoldingsIndex } | null = null;

  constructor(private plugin: BrewinAtlasPlugin) {}

  private get app() {
    return this.plugin.app;
  }

  /** The kind as the atlas folders name it ("Coal Mine"), which is finer than the map's categories ("Mine"). */
  private kindOf = (pin: Pin): string => {
    const atlas = this.plugin.settings.atlasFolder.replace(/\/+$/, "") + "/";
    if (pin.path.startsWith(atlas)) {
      const first = pin.path.slice(atlas.length).split("/")[0];
      if (first && !first.endsWith(".md")) return first;
    }
    return categoryLabel(pin.category, this.plugin.settings.categories);
  };

  /** Read once per snapshot of the pins: the first scenario after a change pays for it. */
  async holdings(): Promise<{ pins: Pin[]; index: HoldingsIndex }> {
    await this.plugin.store.prepare();
    const { pins } = this.plugin.store.snapshot();
    if (this.built?.pins !== pins) this.built = { pins, index: HoldingsIndex.build(pins, this.kindOf) };
    return this.built;
  }

  async organisations(): Promise<Org[]> {
    return this.plugin.relations.organisationNotes();
  }

  frontmatterEvents(): AtlasEvent[] {
    const s = this.plugin.settings;
    const folder = s.eventsFolder || `${s.feedFolder}/Events`;
    const out: AtlasEvent[] = [];
    for (const file of notesIn(this.app, folder)) {
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
      const e = fm ? parseEvent(file.basename, fm) : null;
      if (e) out.push(e);
    }
    return out;
  }

  private playbooks(): { books: Playbook[]; problems: string[] } {
    const books: Playbook[] = [], problems: string[] = [];
    for (const file of notesIn(this.app, this.plugin.settings.playbooksFolder)) {
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
      if (!fm) continue;
      const p = parsePlaybook(file.basename, fm);
      if (typeof p === "string") problems.push(`${file.basename}: ${p}`);
      else books.push(p);
    }
    return { books, problems };
  }

  private async detours(): Promise<Detour[]> {
    const shipping = this.plugin.settings.routeLayers.shipping?.path;
    if (!shipping) return [];
    const path = normalizePath(shipping.replace(/[^/]*$/, "Detours.geojson"));
    try {
      return parseDetours(JSON.parse(await this.app.vault.adapter.read(path)));
    } catch {
      return [];
    }
  }

  /** The note or pin a scenario names. */
  private pinFor(n: Named, pins: Pin[]): Pin | null {
    const file = this.app.metadataCache.getFirstLinkpathDest(n.link, "");
    const paths = new Set([n.link, `${n.link}.md`, ...(file ? [file.path] : [])]);
    return pins.find((p) => paths.has(p.path)) ?? pins.find((p) => p.title === n.label) ?? null;
  }

  /** What one company holds, as a sentence, for a question that is not a scenario. */
  async holdingsOf(n: Named): Promise<{ text: string; path: string; refs: string[] } | null> {
    const { index } = await this.holdings();
    const p = await this.party(n, await this.organisations(), index);
    const text = holdingsText(p);
    return text ? { text, path: n.link, refs: p.holdings.map((h) => h.id) } : null;
  }

  /** The paths of every place that names a company, under its name or an alias, as owner or operator. */
  async heldBy(n: Named): Promise<string[]> {
    const { index } = await this.holdings();
    return (await this.party(n, await this.organisations(), index)).holdings.map((h) => h.id);
  }

  private async party(n: Named, orgs: Org[], index: HoldingsIndex): Promise<Party> {
    const file = this.app.metadataCache.getFirstLinkpathDest(n.link, "");
    const lower = n.label.toLowerCase();
    const org = orgs.find((o) => (file && o.path === file.path) || o.name.toLowerCase() === lower || o.aliases.some((a) => a.toLowerCase() === lower));
    return org ? index.party(org.path, org.name, org.aliases, org.country) : index.party(n.link, n.label, []);
  }

  /** The network a group question is about, built from the pins' route fields (flights: from the routes' two ends). */
  private async networkOf(id: keyof typeof GROUP_NETWORKS, pins: Pin[]): Promise<Net> {
    const layers = this.plugin.settings.routeLayers;
    const read = async (...ids: string[]) => {
      const out: Awaited<ReturnType<BrewinAtlasPlugin["routes"]>> = [];
      for (const l of ids) if (layers[l]?.path) out.push(...(await this.plugin.routes(layers[l].path)));
      return out;
    };
    if (id === "flights") {
      const routes = (await read("flights")).filter((r) => r.ends && r.ends.length >= 2);
      const byPath = new Map(pins.map((p) => [p.path, p]));
      const net: Net = { places: new Map(), routes: new Map() };
      for (const r of routes) {
        const ends = r.ends!.filter((e) => byPath.has(e));
        if (ends.length < 2) continue;
        net.routes.set(r.id, { label: r.name, places: ends });
        for (const e of ends) {
          const p = net.places.get(e);
          if (p) p.routes.push(r.id);
          else net.places.set(e, { pin: byPath.get(e)!, routes: [r.id] });
        }
      }
      return net;
    }
    const layerIds: Record<string, string[]> = { cables: ["cables"], pipelines: ["gas", "oil"], power: ["power"], railways: ["rail", "railnet"], shipping: ["shipping"] };
    return netOf(pins, GROUP_NETWORKS[id].field!, deadRoutes(await read(...layerIds[id])));
  }

  /** Every country the pins name, as the vault labels it, for reading a question. */
  async countryLabels(): Promise<string[]> {
    const { pins } = await this.holdings();
    const out = new Set<string>();
    for (const p of pins) {
      const c = p.fields.get("Country")?.[0]?.label;
      if (c) out.add(c);
    }
    return [...out];
  }

  private async runGroup(spec: Extract<ScenarioSpec, { type: "group-loss" }>): Promise<Scenario | string> {
    const { pins } = await this.holdings();
    const labels = await this.countryLabels();
    const home = countriesIn(spec.where, labels)[0]?.label;
    if (!home) return `The vault has no country called "${spec.where}".`;
    const far = spec.far ? farFromWords(spec.far, labels) : null;
    if (far === undefined) return `I could not tell which far side "${spec.far}" means. Name a country, a region such as North America, or the Atlantic.`;
    const net = await this.networkOf(spec.network, pins);
    const plain = (c: string): string => plainCountry(c);
    const scenario = groupLoss({
      home: plain(home),
      networkLabel: GROUP_NETWORKS[spec.network].label,
      far: farCountries(far, home),
      net,
      countryOf: (path) => {
        const c = net.places.get(path)?.pin.fields.get("Country")?.[0]?.label;
        return c ? plain(c) : null;
      },
      same: (a, b) => norm(a) === norm(b),
      territoryOf: (path) => {
        const t = net.places.get(path)?.pin.frontmatter?.["Territory"] ?? net.places.get(path)?.pin.frontmatter?.["territory"];
        return typeof t === "string" && t ? t : null;
      },
    });
    return scenario;
  }

  /** What an event would have the patterns expect; null when it opens no case. */
  async forEvent(change: EventChange, title: (path: string) => string): Promise<Case | null> {
    const plan = planFor(change);
    if (!plan) return null;
    const named = (path: string): Named => ({ link: path.replace(/\.md$/, ""), label: title(path) });
    if (plan.run === "patterns") {
      const { books } = this.playbooks();
      const today = new Date().toISOString().slice(0, 10);
      const entities = change.entities.map(title);
      const fired = expectations(plan.kind, books, this.frontmatterEvents(), today, () => null, () => null);
      const scenario: Scenario = {
        type: "supply",
        title: `${entities.join(" and ")}: ${plan.kind.replace(/-/g, " ")} on ${change.date}`,
        case: { kind: plan.kind, entities },
        facts: [], consequences: [], expectations: fired, unknowns: [], show: [], detours: [],
      };
      return { spec: null, scenario: this.withTrack(scenario) };
    }
    const spec: ScenarioSpec = plan.run === "acquisition"
      ? { type: "acquisition", acquirer: named(plan.acquirer), target: named(plan.target) }
      : { type: plan.run, subject: named(plan.subject) };
    const got = await this.run(spec);
    if (typeof got === "string") return null;
    if (spec.type !== "closure") return { spec, scenario: got };
    const { pins } = await this.holdings();
    const pin = this.pinFor(spec.subject, pins);
    if (pin && isPassage(this.kindOf(pin))) return { spec, scenario: got };
    const passage = this.playbooks().books.filter((b) => b.conditions.some((c) => c.name === "on-route")).map((b) => b.title);
    return { spec, scenario: withoutPassage(got, passage) };
  }

  /** Save the case as a note with its predictions, unless this event has made them all already. */
  async openPrediction(found: Case, event: string): Promise<{ path: string; text: string } | null> {
    const folder = normalizePath(this.plugin.settings.scenariosFolder.trim());
    if (!this.plugin.settings.scenariosFolder.trim()) return null;
    const held = notesIn(this.app, folder).flatMap((f) => {
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      return fm?.["from-event"] === `[[${event}]]` ? readPredictions(fm) : [];
    });
    const today = new Date().toISOString().slice(0, 10);
    const predictions = newPredictions(found.scenario, today, stampOf(found.scenario.age), held);
    if (!predictions.length) return null;
    const name = noteName(found.scenario);
    if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
    let path = `${folder}/${name}.md`;
    for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++) path = `${folder}/${name} ${i}.md`;
    const text = noteText(found.spec, found.scenario, today, (p) => `[[${p.replace(/\.md$/, "")}]]`, { fromEvent: event, predictions });
    await this.app.vault.create(path, text);
    return { path, text };
  }

  /** The newest reports in the feed that name any of these. */
  async news(titles: string[]): Promise<string[]> {
    const wanted = [...new Set(titles)].map((title) => ({ path: title, title }));
    if (!wanted.length) return [];
    const today = new Date().toISOString().slice(0, 10);
    const items: NewsItem[] = [];
    for (const a of this.plugin.feedStore.snapshot().articles) {
      const date = a.published ?? a.retrieved;
      const file = this.app.vault.getAbstractFileByPath(a.path);
      if (!date || !(file instanceof TFile) || daysBetween(date, today) > NEWS_DAYS) continue;
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
      const url = typeof fm.url === "string" ? fm.url : "";
      const also = alsoReported(fm.also_reported);
      const body = (await this.app.vault.cachedRead(file)).replace(/^---\n[\s\S]*?\n---\n/, "");
      items.push({
        title: a.title,
        text: `${a.title}\n${storyText(body)}`,
        date,
        publishers: [typeof fm.publisher === "string" ? fm.publisher : publisherOf(url), ...also.map((r) => r.publisher)],
        urls: [url, ...also.map((r) => r.url)].filter(Boolean),
      });
    }
    const confirmed = new Set<string>();
    const s = this.plugin.settings;
    for (const file of notesIn(this.app, s.eventsFolder || `${s.feedFolder}/Events`)) {
      const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
      if (fm?.confidence === "confirmed") for (const u of [fm.source].flat()) if (typeof u === "string") confirmed.add(u);
    }
    return recentNews(items, wanted, today, confirmed);
  }

  /** Every saved prediction, with where it stands today. Read from the frontmatter of the scenario and question notes. */
  predictionItems(): { p: Prediction; v: Verdict; path: string }[] {
    const s = this.plugin.settings;
    const { books } = this.playbooks();
    const byTitle = new Map(books.map((b) => [b.title, b]));
    const events = this.frontmatterEvents();
    const today = new Date().toISOString().slice(0, 10);
    const out: { p: Prediction; v: Verdict; path: string }[] = [];
    for (const file of [...notesIn(this.app, s.scenariosFolder), ...notesIn(this.app, s.questionsFolder)]) {
      for (const p of readPredictions(this.app.metadataCache.getFileCache(file)?.frontmatter)) out.push({ p, v: judge(p, byTitle.get(p.playbook), events, today), path: file.path });
    }
    return out;
  }

  /** Record a person's mark on one prediction, or take it back with null. */
  async markPrediction(path: string, id: string, mark: Mark | null): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      const list = fm.predictions;
      if (!Array.isArray(list)) return;
      for (const item of list as Record<string, unknown>[]) {
        if (item.id !== id) continue;
        if (mark) item.mark = mark;
        else delete item.mark;
      }
    });
  }

  /** How the calls on each outcome have gone, written beside what the vault's own events say. */
  private withTrack(s: Scenario): Scenario {
    if (!s.expectations.length) return s;
    const rows = new Map(scorecard(this.predictionItems()).map((r) => [`${r.playbook}\u0000${r.outcome}`, describeRow(r)]));
    for (const e of s.expectations) for (const o of e.outcomes) o.track = rows.get(`${e.playbook}\u0000${o.outcome}`) ?? null;
    return s;
  }

  async run(spec: ScenarioSpec): Promise<Scenario | string> {
    const got = await this.runInner(spec);
    if (typeof got === "string") return got;
    const out = this.withAge(this.withTrack(got));
    const about = out.case ? [...out.case.entities] : spec.type === "group-loss" ? [spec.where] : [];
    const news = await this.news(about);
    if (news.length) out.news = news;
    return out;
  }

  private withAge(s: Scenario): Scenario {
    return withAges(s, this.plugin.ageContext());
  }

  private async runInner(spec: ScenarioSpec): Promise<Scenario | string> {
    if (spec.type === "group-loss") return this.runGroup(spec);
    const { pins, index } = await this.holdings();
    const today = new Date().toISOString().slice(0, 10);
    const { books, problems } = this.playbooks();
    const events = this.frontmatterEvents();
    const add = (s: Scenario): Scenario => {
      if (!this.plugin.settings.playbooksFolder) s.unknowns.push("No playbooks folder is set in the settings, so no pattern could be checked.");
      for (const p of problems) s.unknowns.push(`A playbook could not be read: ${p}.`);
      if (!events.length) s.unknowns.push("No events are on file, so how often things followed can't be counted.");
      return s;
    };

    if (spec.type === "acquisition") {
      const orgs = await this.organisations();
      const [a, b] = await Promise.all([this.party(spec.acquirer, orgs, index), this.party(spec.target, orgs, index)]);
      const byName = new Map<string, Org>();
      for (const o of orgs) for (const n of [o.name, ...o.aliases]) if (!byName.has(n.toLowerCase())) byName.set(n.toLowerCase(), o);
      const cache = new Map<string, Party | null>();
      const partyOf = (name: string): Party | null => {
        if (!cache.has(name)) {
          const o = byName.get(name.toLowerCase());
          cache.set(name, o ? index.party(o.path, o.name, o.aliases, o.country) : index.party(name, name, []));
        }
        return cache.get(name) ?? null;
      };
      return add(acquisition({ acquirer: a, target: b, ground: { totals: index.totals }, events, playbooks: books, today, partyOf }));
    }

    const pin = this.pinFor(spec.subject, pins);
    const file = pin ? null : this.app.metadataCache.getFirstLinkpathDest(spec.subject.link, "");
    if (!pin && !(file instanceof TFile)) return `Nothing in the vault is called "${spec.subject.label}".`;
    const path = pin?.path ?? (file as TFile).path;
    const subject: Ref & { kind: string } = { id: path, title: pin?.title ?? (file as TFile).basename, kind: pin ? this.kindOf(pin) : "Route" };

    if (spec.type === "closure") {
      let affected = linkedTo(pins, path, this.kindOf);
      let exposed: { country: string; through: number; of: number }[] | undefined;
      if (pin?.category === "chokepoint") {
        new Notice("Working out what passes it…");
        const { chokepoints } = await this.plugin.exposure();
        const c = chokepoints.find((x) => x.path === path);
        if (c) {
          affected = [...passing(c.routes, NETWORKS), ...affected];
          exposed = c.exposed;
        }
      }
      const detours = (await this.detours()).filter((d) => d.closed === path);
      return add(closure({ subject, affected, exposed, detours, events, playbooks: books, today }));
    }

    const h: Holding = pin ? holdingOf(pin, subject.kind) : { id: path, title: subject.title, kind: subject.kind };
    const group = index.byGroup.get(groupKey(h)) ?? [];
    return add(
      supply({
        subject: { ...subject, country: h.country, size: h.size, unit: h.unit },
        totalHere: index.totals[groupKey(h)],
        totalWorld: index.worldTotal(h.kind),
        dependents: linkedTo(pins, path, this.kindOf),
        alternatives: group,
        eventKind: "outage",
        events, playbooks: books, today,
      })
    );
  }
}
