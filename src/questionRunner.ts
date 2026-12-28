// The question box's Obsidian side: gathers what question.ts needs from the pins and names, once, and answers with it.
// Shared by Explore and Ask Atlas, so both give the same answer.

import { asksFigures, figuresAnswer, readFigures } from "./countryQuestion";
import type { EvidenceAge } from "./evidenceAge";
import type BrewinAtlasPlugin from "./main";
import { Answer, countAnswer, holdsAnswer, nameFit, nearAnswer, ownerAnswer, parse, productsOf, Query, Vocab } from "./question";
import { ageOfPaths } from "./scenarioAge";
import { FindIndex, FindItem, fold } from "./search";
import { Pin } from "./types";

export interface Direct {
  /** The fields it was read as; null for a question about countries' figures, which has others. */
  query: Query | null;
  answer: Answer;
  age: EvidenceAge | null;
  /** Other notes and places the name could mean. */
  others: FindItem[];
}

interface Ready {
  pins: Pin[];
  byPath: Map<string, Pin>;
  find: FindIndex;
  vocab: Vocab;
}

export class QuestionRunner {
  private ready: Ready | null = null;

  constructor(private plugin: BrewinAtlasPlugin) {}

  forget(): void {
    this.ready = null;
  }

  /** `find` saves building the names again when the caller already has them. */
  async prepare(find?: FindIndex): Promise<Ready> {
    await this.plugin.store.prepare();
    const { pins } = this.plugin.store.snapshot();
    if (this.ready?.pins === pins) return this.ready;
    const products = new Map<string, string>(), countries = new Map<string, string>(), nations = new Set<string>(), kinds = new Set<string>();
    for (const pin of pins) {
      kinds.add(pin.category);
      for (const c of pin.fields.get("Country") ?? []) if (!countries.has(c.key)) countries.set(c.key, c.label);
      const nation = pin.frontmatter?.Nation;
      if (typeof nation === "string") nations.add(nation);
      if (pin.category === "mine" || pin.category === "processing") for (const p of productsOf(pin)) if (!products.has(fold(p))) products.set(fold(p), p);
    }
    const vocab: Vocab = {
      kinds: this.plugin.settings.categories.filter((c) => kinds.has(c.id)).map((c) => ({ id: c.id, label: c.label })),
      products: [...products.values()].sort((a, b) => a.localeCompare(b)),
      countries: [...countries.values()].sort((a, b) => a.localeCompare(b)),
      nations: [...nations].sort((a, b) => a.localeCompare(b)),
    };
    return (this.ready = { pins, byPath: new Map(pins.map((p) => [p.path, p])), find: find ?? new FindIndex(this.plugin.findItems()), vocab });
  }

  /** The places and companies that go by a name, the likeliest first. */
  private named(name: string, r: Ready, company: boolean): FindItem[] {
    const typed = fold(name);
    const graph = this.plugin.graph();
    const weight = (i: FindItem): number => (r.byPath.get(i.path)?.data ? 0 : 1) * 1e6 + (graph.degree.get(i.path) ?? 0);
    const fits = r.find.fitting((n) => nameFit(typed, n)).filter(({ item }) => (company ? item.kind === "company" : item.kind === "company" || r.byPath.has(item.path)));
    return fits.sort((a, b) => b.score - a.score || weight(b.item) - weight(a.item)).map((f) => f.item);
  }

  /** A direct answer, or null when the question is not one this can answer. */
  async answer(question: string, find?: FindIndex): Promise<Direct | null> {
    const r = await this.prepare(find);
    if (asksFigures(question)) {
      const figures = await this.plugin.countries.get();
      const asked = figures && readFigures(question, figures);
      if (figures && asked) return { query: null, answer: figuresAnswer(asked, figures, new Date().getFullYear()), age: null, others: [] };
    }
    const query = parse(question, r.vocab);
    if (!query) return null;
    const got = await this.work(query, r);
    if (!got) return null;
    const paths = got.answer.places.map((p) => p.pin.path);
    if (got.subject && (query.ask === "owner" || !paths.length)) paths.push(got.subject.path);
    return { query, answer: got.answer, others: got.others, age: ageOfPaths(paths, this.plugin.ageContext()).age };
  }

  private async work(query: Query, r: Ready): Promise<{ answer: Answer; others: FindItem[]; subject?: FindItem } | null> {
    if (query.ask === "count" || query.ask === "list") return { answer: countAnswer(query, r.pins, r.vocab), others: [] };
    const [subject, ...rest] = this.named(query.subject ?? "", r, query.ask === "holds");
    if (!subject) {
      const near = r.find.search(query.subject ?? "", null, 5).items.filter((i) => i.kind === "company" || (query.ask !== "holds" && r.byPath.has(i.path))).slice(0, 5);
      if (!near.length) return null;
      return { answer: { headline: `Atlas has ${query.ask === "holds" ? "no company" : "nothing"} called “${query.subject}”.`, lines: [], unknown: [], places: [] }, others: near };
    }
    const others = rest.slice(0, 5);
    const pin = r.byPath.get(subject.path);
    if (query.ask === "owner") {
      return { answer: ownerAnswer(subject.title, this.plugin.findFrontmatter(subject.path), subject.kind === "company", pin), others, subject };
    }
    if (query.ask === "near") {
      const at = pin ?? rest.map((i) => r.byPath.get(i.path)).find((p) => p);
      if (!at) return { answer: { headline: `Atlas has no position for ${subject.title}.`, lines: [], unknown: ["It can only measure from something on the map."], places: [] }, others, subject };
      return { answer: nearAnswer(query, at.title, at, r.pins, r.vocab), others: others.filter((o) => o.path !== at.path), subject };
    }
    const held = await this.plugin.scenarios.heldBy({ link: subject.path.replace(/\.md$/, ""), label: subject.title });
    const pins = held.map((id) => r.byPath.get(id)).filter((p): p is Pin => !!p);
    return { answer: holdsAnswer(query, subject.title, pins, r.vocab), others, subject };
  }
}
