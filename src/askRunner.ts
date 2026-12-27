// "Ask Atlas" on the Obsidian side: finds the names in a question, gathers the evidence from the vault, asks the local
// model and checks what it says. The wording, the pack and the checks are in ask.ts; nothing is sent beyond this
// computer's own Ollama.

import { normalizePath, requestUrl, TFile } from "obsidian";

import { farFromWords, farText, NETWORKS, NetworkId, readGroup, countriesIn } from "./regions";
import { predictionsOf, stampOf } from "./predictions";
import { ageOfPaths } from "./scenarioAge";
import { ageLine, ageUnknowns, EvidenceAge, shortAge, sourcesLine } from "./evidenceAge";
import { addressProblem, Asked, checkAnswer, classify, Evidence, packOf, questionName, questionNote, readReply, SYSTEM_PROMPT, userPrompt } from "./ask";
import type BrewinAtlasPlugin from "./main";
import type { AtlasEvent } from "./playbooks";
import { Names } from "./proposals";
import type { Named } from "./proposals";
import type { Scenario } from "./scenario";
import type { ScenarioSpec } from "./scenarioSpec";

/** The context Ollama is asked for: its own default would cut the evidence off. */
const CONTEXT = 8192;
/** A question has the evidence of at most this many names. */
const MAX_NAMES = 4;
const PROFILE_KEYS = ["type", "status", "country", "owner", "operator", "operators", "capacity mw", "mw", "capacity mt", "production mt", "commodity", "product", "founded", "headquarters", "capital", "continent", "resources"];

export interface Answer extends Asked {
  /** What was worked out before asking, so it can be shown beside the answer. */
  worked: Scenario | null;
}

export class AskRunner {
  private names: { pins: unknown; orgs: number; value: Names; byTitle: Map<string, Named> } | null = null;

  constructor(private plugin: BrewinAtlasPlugin) {}

  /** Why asking can't be done, or null when it can. */
  unavailable(): string | null {
    const s = this.plugin.settings;
    if (!s.ollamaModel.trim()) return "Set an Ollama model in the Brewin Atlas settings to ask questions.";
    return addressProblem(s.ollamaUrl);
  }

  private async nameIndex(): Promise<Names> {
    const { pins } = await this.plugin.scenarios.holdings();
    const orgs = await this.plugin.scenarios.organisations();
    if (this.names?.pins !== pins || this.names.orgs !== orgs.length) {
      const entries: Named[] = orgs.map((o) => ({ path: o.path, title: o.name, kind: "organisation" as const }));
      // Notes only: a data pin has no note to cite.
      const seen = new Set<string>();
      for (const p of pins) {
        // A country's name is a name however short it is. The longer ones stay places, as scenarios about them expect.
        if (!p.data) entries.push(p.category === "country" ? { path: p.path, title: p.title, kind: p.title.length < 6 ? "country" : "place", short: true } : { path: p.path, title: p.title, kind: "place" });
        // What a mine digs has a note of its own.
        for (const v of p.fields.get("Products") ?? []) {
          if (!v.path || seen.has(v.path)) continue;
          seen.add(v.path);
          entries.push({ path: v.path, title: v.path.slice(v.path.lastIndexOf("/") + 1).replace(/\.md$/, ""), kind: "other", short: true });
        }
      }
      this.names = { pins, orgs: orgs.length, value: new Names(entries), byTitle: new Map() };
    }
    return this.names.value;
  }

  /** A few plain facts about one named note, from its frontmatter. */
  private profile(n: Named): { text: string; path: string; age?: string } | null {
    const file = this.plugin.app.vault.getAbstractFileByPath(n.path);
    const fm = file instanceof TFile ? this.plugin.app.metadataCache.getFileCache(file)?.frontmatter : undefined;
    if (!fm) return null;
    const bits: string[] = [];
    for (const [key, value] of Object.entries(fm)) {
      if (!PROFILE_KEYS.includes(key.toLowerCase()) || value == null || typeof value === "object" && !Array.isArray(value)) continue;
      const text = (Array.isArray(value) ? value : [value]).map((v) => String(v).replace(/^\[\[|\]\]$/g, "").replace(/\[\[|\]\]/g, "").split("|").pop() ?? "").filter(Boolean).slice(0, 4).join(", ");
      if (text) bits.push(`${key} ${text}`);
      if (bits.length >= 7) break;
    }
    const what = n.kind === "organisation" ? "a company or organisation" : n.kind === "country" ? "a country" : n.kind === "other" ? "a mineral or product" : "a place";
    if (!bits.length) return null;
    const got = ageOfPaths([n.path], this.plugin.ageContext()).age;
    return { text: `${n.title} is ${what}. ${bits.join("; ")}.`, path: n.path, ...(got ? { age: shortAge(got) } : {}) };
  }

  private eventLines(titles: string[]): { text: string; path?: string }[] {
    const wanted = new Set(titles.map((t) => t.toLowerCase()));
    const out: { text: string; path?: string }[] = [];
    const mine = this.plugin.scenarios.frontmatterEvents().filter((e) => e.entities.some((x) => wanted.has(x.toLowerCase())));
    // How often each name was the buyer, the target or the seller, so "has it bought anything" can be answered.
    for (const title of titles) {
      const t = title.toLowerCase();
      const tally = { acquirer: 0, target: 0, seller: 0 };
      for (const e of mine) {
        if (e.acquirer?.toLowerCase() === t) tally.acquirer++;
        if (e.target?.toLowerCase() === t) tally.target++;
        if (e.seller?.toLowerCase() === t) tally.seller++;
      }
      const total = mine.filter((e) => e.entities.some((x) => x.toLowerCase() === t)).length;
      if (total) out.push({ text: `${title} is named in ${total} recorded events: ${tally.acquirer} as the buyer, ${tally.target} as the company or asset bought, ${tally.seller} as the seller.` });
    }
    // Newest first, and the ones where a name bought something before the rest.
    const asBuyer = (e: AtlasEvent): number => (e.acquirer && wanted.has(e.acquirer.toLowerCase()) ? 0 : 1);
    mine.sort((a, b) => asBuyer(a) - asBuyer(b) || b.date.localeCompare(a.date));
    for (const e of mine.slice(0, 8)) {
      const who = [e.acquirer ? `${e.acquirer} acquired` : "", e.target ?? "", e.seller ? `from ${e.seller}` : ""].filter(Boolean).join(" ");
      out.push({ text: `Event ${e.date}: ${e.kind}${who ? ` (${who})` : ""}.` });
    }
    return out;
  }

  /** Everything the model is given, and what it was taken from. */
  async gather(question: string): Promise<{ pack: Evidence[]; worked: Scenario | null; type?: ScenarioSpec["type"]; note?: string; named: string[]; age: EvidenceAge | null }> {
    const names = await this.nameIndex();
    const mentions = names.in(question, true);
    let spec: ScenarioSpec | null = null;
    let worked: Scenario | null = null;
    let note: string | undefined;
    // A country and a kind of route that is lost is a group question, whatever else the names in it could be.
    const labels = await this.plugin.scenarios.countryLabels();
    const first = readGroup(question, labels);
    if (first.asked && first.home && first.network) spec = { type: "group-loss", where: first.home, network: first.network, far: farText(first.far) };
    else spec = classify(question, mentions);
    if (!spec) {
      let g = first;
      // Nothing in the question matched: only now is the model asked, and only to read it into the same fixed fields.
      if (!g.asked && !mentions.length && !this.unavailable()) g = (await this.modelRead(question, labels)) ?? g;
      if (g.asked && g.home && g.network) spec = { type: "group-loss", where: g.home, network: g.network, far: farText(g.far) };
      else if (g.asked) note = `I read this as: ${g.understood}. Missing: ${g.missing.join("; ")}.`;
    }
    if (spec) {
      const got = await this.plugin.scenarios.run(spec);
      if (typeof got === "string") note = got;
      else worked = got;
    }
    const seen = new Set<string>();
    const named = mentions.map((m) => m.named).filter((n) => (seen.has(n.path) ? false : (seen.add(n.path), true))).slice(0, MAX_NAMES);
    const extra: { text: string; path?: string; age?: string }[] = [];
    // Everything the pack rests on, so the whole of it can be dated once.
    const paths = new Set<string>(worked ? [...worked.facts, ...worked.consequences].flatMap((l) => l.full ?? l.refs) : []);
    const ctx = this.plugin.ageContext();
    for (const n of named) {
      const p = this.profile(n);
      if (p) {
        extra.push(p);
        paths.add(p.path);
      }
      if (!worked && n.kind === "organisation") {
        const h = await this.plugin.scenarios.holdingsOf({ link: n.path.replace(/\.md$/, ""), label: n.title });
        if (h) {
          const got = ageOfPaths(h.refs, ctx).age;
          extra.push({ text: h.text, path: h.path, ...(got ? { age: shortAge(got) } : {}) });
          for (const r of h.refs) paths.add(r);
        }
      }
    }
    // A worked scenario carries its own news.
    if (!worked) extra.push(...(await this.plugin.scenarios.news(named.map((n) => n.title))).map((text) => ({ text })));
    extra.push(...this.eventLines(named.map((n) => n.title)));
    const age = ageOfPaths(paths, ctx).age;
    // A worked scenario already carries its own age lines; any other pack gets one built from what it rests on.
    const ageNote = !worked && age ? [ageLine(age), sourcesLine(age), ...ageUnknowns(age)].filter(Boolean).join(" ") : undefined;
    return { pack: packOf(worked, extra, undefined, ageNote), worked, age, named: named.map((n) => n.title), ...(spec ? { type: spec.type } : {}), ...(note ? { note } : {}) };
  }

  /** The model reads a question into fixed fields and nothing else; every field is checked against the vault before use. */
  private async modelRead(question: string, labels: string[]): Promise<ReturnType<typeof readGroup> | null> {
    const system = [
      "You read a question and fill in JSON. You never answer it. Fields:",
      '"loss": true if the question asks what happens if some country loses or has cut a kind of infrastructure, else false.',
      '"country": the country that loses it.',
      `"network": one of ${Object.keys(NETWORKS).join(", ")}.`,
      '"far": where the lost routes run to: a country, a region (north america, europe, asia, africa…), "atlantic" or "pacific" for an ocean crossing, or "" for anywhere abroad.',
    ].join("\n");
    const got = await this.chat([{ role: "system", content: system }, { role: "user", content: question }], "json");
    if (typeof got === "string") return null;
    let j: { loss?: unknown; country?: unknown; network?: unknown; far?: unknown };
    try {
      j = JSON.parse(got.text) as typeof j;
    } catch {
      return null;
    }
    const network = typeof j.network === "string" && j.network in NETWORKS ? (j.network as NetworkId) : undefined;
    const home = typeof j.country === "string" ? countriesIn(j.country, labels)[0]?.label : undefined;
    const far = typeof j.far === "string" ? farFromWords(j.far, labels) : null;
    if (j.loss !== true || !network) return null;
    return { asked: true, network, ...(home ? { home } : {}), far: far ?? null, missing: home ? [] : ["which country's network is lost (name a country in the vault, such as the UK)"], understood: `${home ?? "(no country)"} loses its ${NETWORKS[network].label}${far ? ` to ${farText(far)}` : ""}` };
  }

  /** One call to Ollama, or why it failed. */
  async chat(messages: { role: string; content: string }[], format?: "json"): Promise<{ text: string; tokens?: number; ms?: number } | string> {
    const s = this.plugin.settings;
    try {
      const res = await requestUrl({
        url: `${s.ollamaUrl.replace(/\/+$/, "")}/api/chat`,
        method: "POST",
        contentType: "application/json",
        throw: false,
        body: JSON.stringify({ model: s.ollamaModel, stream: false, think: false, ...(format ? { format } : {}), options: { num_ctx: CONTEXT, temperature: format ? 0 : 0.2 }, messages }),
      });
      const reply = readReply(res.json);
      return typeof reply === "string" && res.status >= 400 && reply === "Ollama sent no answer." ? `Ollama answered with status ${res.status}.` : reply;
    } catch {
      return "Ollama could not be reached. Is it running on this computer, and is the address in the settings right?";
    }
  }

  async ask(question: string): Promise<Answer | string> {
    const why = this.unavailable();
    if (why) return why;
    const s = this.plugin.settings;
    const { pack, worked, type, note, named, age } = await this.gather(question);
    if (!pack.length) return `${note ? `${note}\n\n` : ""}${
        named.length
          ? `The vault has notes for ${named.join(" and ")}, but none of the facts this can use as evidence.`
          : "No company, place, country or mineral with a note was found in your question, so there is no evidence to answer from."
      } The command “What would you like to know?” searches inside the notes as well.`;
    const reply = await this.chat([
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userPrompt(question, pack, worked?.title) },
    ]);
    if (typeof reply === "string") return reply;
    return {
      question,
      answer: reply.text,
      model: s.ollamaModel,
      date: new Date().toISOString().slice(0, 10),
      pack,
      checks: checkAnswer(reply.text, pack, question, age ?? undefined),
      ...(age ? { evidence: age } : {}),
      worked,
      ...(type ? { scenario: type } : {}),
      ...(worked ? { predictions: predictionsOf(worked, new Date().toISOString().slice(0, 10), stampOf(worked.age ?? age)) } : {}),
      ...(reply.tokens !== undefined ? { tokens: reply.tokens } : {}),
      ...(reply.ms !== undefined ? { ms: reply.ms } : {}),
    };
  }

  /** Write the answer into the questions folder and open it. */
  async save(a: Answer): Promise<string | null> {
    const folder = this.plugin.settings.questionsFolder.trim();
    if (!folder) return null;
    const app = this.plugin.app;
    const root = normalizePath(folder);
    if (!app.vault.getAbstractFileByPath(root)) await app.vault.createFolder(root);
    const name = questionName(a.question);
    let path = `${root}/${name}.md`;
    for (let i = 2; app.vault.getAbstractFileByPath(path); i++) path = `${root}/${name} ${i}.md`;
    const file = await app.vault.create(path, questionNote(a, (p) => `[[${p.replace(/\.md$/, "")}]]`));
    await app.workspace.getLeaf(false).openFile(file);
    return file.path;
  }
}
