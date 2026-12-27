// The vault side of the Updates tab: reading the feed into claims, writing the approved ones, and undoing a run.

import { Notice, TFile, getFrontMatterInfo, normalizePath, parseYaml } from "obsidian";

import { alsoReported, Claim, Gathered, gather, judge, officialBy, publisherOf, recordDate, Story, storyText } from "./claims";
import { isoDate } from "./dates";
import { fromModel, modelMessages } from "./feedModel";
import { EventChange } from "./newsCases";
import type BrewinAtlasPlugin from "./main";
import { notesIn } from "./notesIn";
import { parsePreset } from "./presets";
import { currentOf, Named, Names, propose } from "./proposals";
import { runAsync } from "./runAsync";
import { sizeIn } from "./scenarioData";
import { Row, rowOf, undecided } from "./updates";
import type { Case } from "./scenarioRunner";
import { Applied, apply, Approval, Files, logText, readLog, undo } from "./updateWriter";

/** How many of the newest articles the model is asked about, a few seconds each. */
const MODEL_ARTICLES = 40;
export const UPDATES_FOLDER = "00_Systems/Updates";
const UNDONE = "\nUndone ";

export interface Run {
  path: string;
  name: string;
  lines: string[];
  undone: boolean;
}

export class Updates {
  /** Null until the feed has been read in this session. */
  private found: Gathered[] | null = null;
  private named = new Map<string, Named>();
  reading = false;
  private writing = false;

  constructor(private plugin: BrewinAtlasPlugin) {}

  get read(): boolean {
    return this.found !== null;
  }

  readonly title = (target: string): string => this.named.get(target)?.title ?? target.replace(/^.*\//, "").replace(/\.md$/, "");

  readonly frontmatter = (path: string): Record<string, unknown> =>
    this.plugin.app.metadataCache.getCache(path)?.frontmatter ?? this.plugin.store.snapshot().pins.find((p) => p.path === path)?.frontmatter ?? {};

  /** The claims still to be decided, set against what the records say now. */
  rows(): Row[] {
    if (!this.found) return [];
    const s = this.plugin.settings;
    const pins = new Map(this.plugin.store.snapshot().pins.map((p) => [p.path, p.frontmatter]));
    const fm = (path: string): Record<string, unknown> => this.plugin.app.metadataCache.getCache(path)?.frontmatter ?? pins.get(path) ?? {};
    const claims = judge(undecided(this.found, s.claimDecisions, s.proposalDecisions), (note) => {
      const t = this.plugin.api.trustOf(fm(note));
      return recordDate(t);
    });
    return claims.map((c) => rowOf(c, fm, this.title));
  }

  private officialSites(): string[] {
    return notesIn(this.plugin.app, this.plugin.settings.presetsFolder).flatMap((file) => {
      const fm = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter;
      const preset = fm ? parsePreset(file.basename, fm) : null;
      return preset && typeof preset !== "string" ? preset.official : [];
    });
  }

  /** Read every article in the feed for what it says has changed. */
  async find(): Promise<void> {
    if (this.reading) return;
    this.reading = true;
    this.plugin.redrawUpdates();
    let progress: Notice | null = null;
    try {
      const { app, settings } = this.plugin;
      await this.plugin.store.prepare();
      const { pins } = this.plugin.store.snapshot();
      const { articles, entities } = this.plugin.feedStore.snapshot();
      const named = new Map<string, Named>();
      for (const p of pins) named.set(p.path, { path: p.path, title: p.title, kind: "place" });
      // A pipeline filed under Commodities is still a place.
      for (const e of entities) if (e.kind !== "commodity" || !named.has(e.path)) named.set(e.path, { path: e.path, title: e.title, kind: e.kind });
      this.named = named;
      const names = new Names([...named.values()].filter((n) => n.kind !== "other"));
      const known = {
        current: (path: string, type: "owned-by" | "operated-by") => currentOf(this.frontmatter(path), type),
        status: (path: string) => (typeof this.frontmatter(path).Status === "string" ? (this.frontmatter(path).Status as string) : null),
        size: (path: string) => sizeIn(this.frontmatter(path)),
      };

      let toRead = 0;
      const newest = [...articles].sort((a, b) => (b.published ?? "").localeCompare(a.published ?? ""));
      if (settings.feedUseModel) {
        const why = this.plugin.asker.unavailable();
        if (why) new Notice(`Brewin Atlas: ${why}`);
        else toRead = Math.min(newest.length, MODEL_ARTICLES);
      }
      if (toRead) progress = new Notice("", 0);

      const stories: Story[] = [];
      for (const [i, a] of newest.entries()) {
        const file = app.vault.getAbstractFileByPath(a.path);
        const date = a.published ?? a.retrieved;
        if (!(file instanceof TFile) || !date) continue;
        const body = (await app.vault.cachedRead(file)).replace(/^---\n[\s\S]*?\n---\n/, "");
        const fm = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
        const url = typeof fm.url === "string" ? fm.url : null;
        const story: Story = {
          path: a.path,
          title: a.title,
          body,
          date,
          url,
          publisher: typeof fm.publisher === "string" ? fm.publisher : publisherOf(url),
          source: typeof fm.source === "string" ? fm.source : "",
          also: alsoReported(fm.also_reported),
        };
        if (i < toRead) {
          progress?.setMessage(`Brewin Atlas: the model is reading article ${i + 1} of ${toRead}…`);
          const text = { path: a.path, date, text: `${a.title}\n${storyText(body)}` };
          const reply = await this.plugin.asker.chat(modelMessages(text), "json");
          if (typeof reply === "string") {
            new Notice(`Brewin Atlas: ${reply} The rest was read by the rules alone.`);
            toRead = 0;
          } else {
            const byRules = new Set(propose(text, names, known).map((p) => p.id));
            story.model = fromModel(reply.text, text, names, known).filter((p) => !byRules.has(p.id));
          }
        }
        stories.push(story);
      }
      const website = (note: string): string | null => {
        const v = named.get(note)?.kind === "organisation" ? this.frontmatter(note).Website : null;
        return typeof v === "string" ? v : null;
      };
      this.found = gather(stories, names, known, officialBy(this.officialSites(), website));
    } finally {
      progress?.hide();
      this.reading = false;
      this.plugin.redrawUpdates();
    }
  }

  private files(): Files {
    const { app } = this.plugin;
    const file = (path: string): TFile | null => {
      const f = app.vault.getAbstractFileByPath(path);
      return f instanceof TFile ? f : null;
    };
    const folders = async (path: string): Promise<void> => {
      const parts = path.split("/").slice(0, -1);
      for (let i = 1; i <= parts.length; i++) {
        const folder = parts.slice(0, i).join("/");
        if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
      }
    };
    const need = (path: string): TFile => {
      const f = file(path);
      if (!f) throw new Error(`${path} is not there`);
      return f;
    };
    const events = normalizePath(this.eventsFolder());
    return {
      read: async (p) => {
        const f = file(p);
        return f ? app.vault.read(f) : null;
      },
      write: async (p, t) => app.vault.modify(need(p), t),
      create: async (p, t) => {
        await folders(p);
        await app.vault.create(p, t);
      },
      trash: async (p) => app.fileManager.trashFile(need(p)),
      note: async (p) => (await this.plugin.makeNote(p))?.path ?? null,
      frontmatter: (t) => {
        const info = getFrontMatterInfo(t);
        const fm: unknown = info.exists ? parseYaml(info.frontmatter) : null;
        return typeof fm === "object" && fm !== null ? (fm as Record<string, unknown>) : {};
      },
      edited: async (p, fn) => app.fileManager.processFrontMatter(need(p), fn),
      events: async (year) => notesIn(app, `${events}/${year}`).map((f) => f.path),
      link: (target) => {
        const f = file(target);
        return `[[${f ? app.metadataCache.fileToLinktext(f, "") : this.title(target)}]]`;
      },
      title: this.title,
    };
  }

  private eventsFolder(): string {
    return this.plugin.settings.eventsFolder || `${this.plugin.settings.feedFolder}/Events`;
  }

  /** One thing at a time: a second press while files are being written is ignored. */
  private async alone(work: () => Promise<void>): Promise<void> {
    if (this.writing) return;
    this.writing = true;
    try {
      await work();
    } finally {
      this.writing = false;
      // The index of the vault catches up a moment after a write.
      window.setTimeout(() => this.plugin.redrawUpdates(), 500);
    }
  }

  async apply(approvals: Approval[], rejected: Claim[] = []): Promise<void> {
    await this.alone(async () => {
      const files = this.files();
      // Worked out before anything is written: an acquisition's patterns turn on who held what until now.
      const cases = new Map<EventChange, Case>();
      for (const change of approvals.flatMap((a) => a.changes)) {
        if (change.kind !== "event") continue;
        try {
          const found = await this.plugin.scenarios.forEvent(change, this.title);
          if (found) cases.set(change, found);
        } catch (err) {
          console.error("Brewin Atlas:", err);
        }
      }
      const applied: Applied = await apply(files, approvals, normalizePath(this.eventsFolder()));
      for (const e of applied.events) {
        const found = cases.get(e.change);
        const made = found ? await this.plugin.scenarios.openPrediction(found, e.path.replace(/^.*\//, "").replace(/\.md$/, "")) : null;
        if (!made) continue;
        applied.entries.push({ path: made.path, before: null, after: made.text });
        applied.done.push(`New prediction: ${made.path}`);
      }
      const failed = new Set(applied.failed.map((f) => f.claim.key));
      const settled = [...approvals.map((a) => a.claim).filter((c) => !failed.has(c.key)), ...(failed.size ? [] : rejected)];
      if (applied.entries.length) {
        const now = new Date();
        const pad = (n: number): string => String(n).padStart(2, "0");
        const when = `${isoDate(now)} ${pad(now.getHours())}${pad(now.getMinutes())} ${pad(now.getSeconds())}`;
        let path = `${UPDATES_FOLDER}/${when}.md`;
        for (let i = 2; (await files.read(path)) !== null; i++) path = `${UPDATES_FOLDER}/${when} ${i}.md`;
        await files.create(path, logText(when, applied, settled.map((c) => c.key)));
      }
      await this.decide(settled);
      for (const f of applied.failed) new Notice(`Brewin Atlas: not applied, ${f.why}`, 10000);
      if (applied.done.length) new Notice(`Brewin Atlas: ${applied.done.length} change${applied.done.length === 1 ? "" : "s"} written`);
    });
  }

  async decide(claims: Claim[]): Promise<void> {
    if (!claims.length) return;
    for (const c of claims) this.plugin.settings.claimDecisions[c.key] = c.reports.reduce((a, r) => (r.date > a ? r.date : a), "");
    await this.plugin.saveSettings();
  }

  reject(claims: Claim[]): void {
    runAsync(async () => {
      await this.decide(claims);
      this.plugin.redrawUpdates();
    });
  }

  async runs(): Promise<Run[]> {
    const logs = notesIn(this.plugin.app, UPDATES_FOLDER).sort((a, b) => b.basename.localeCompare(a.basename)).slice(0, 50);
    return Promise.all(
      logs.map(async (f) => {
        const text = await this.plugin.app.vault.cachedRead(f);
        const lines = text.slice(0, text.indexOf("~~~~")).split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
        return { path: f.path, name: f.basename, lines, undone: text.includes(UNDONE) };
      })
    );
  }

  async undoRun(path: string): Promise<void> {
    await this.alone(async () => {
      const files = this.files();
      const text = await files.read(path);
      const log = text === null ? null : readLog(text);
      if (!log) {
        new Notice("Brewin Atlas: that log cannot be read");
        return;
      }
      const { undone, left } = await undo(files, log.entries);
      for (const key of log.keys) delete this.plugin.settings.claimDecisions[key];
      await this.plugin.saveSettings();
      const report = [`${UNDONE}${isoDate(new Date())}: ${undone.length} put back.`, ...left.map((p) => `- Left alone, edited since: ${p}`)].join("\n");
      await files.write(path, `${text}${report}\n`);
      new Notice(`Brewin Atlas: ${undone.length} file${undone.length === 1 ? "" : "s"} put back${left.length ? `, ${left.length} left alone because edited since (listed in the log)` : ""}`, 10000);
      // What the feed says was set against the records as they were then.
      if (this.found) window.setTimeout(() => runAsync(() => this.find()), 1000);
    });
  }
}
