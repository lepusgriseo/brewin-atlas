// Reading the vault's events for the time slider, and finding what each names. Kept until an event note or the pins
// change.

import { App, TFile } from "obsidian";

import { parseCoord } from "./coords";
import { notesIn } from "./notesIn";
import { Found, Lookup, TimedEvent, timedEvent } from "./timelineEvents";
import { BrewinAtlasSettings } from "./settings";
import { Pin } from "./types";

const linkName = (v: unknown): string | null => {
  const first: unknown = Array.isArray(v) ? v[0] : v;
  if (typeof first !== "string" || !first.trim()) return null;
  return first.trim().replace(/^\[\[(?:[^\]|]*\|)?([^\]]*)\]\]$/, "$1").replace(/^.*\//, "");
};

export class TimelineHost {
  private held: { pins: Pin[]; stamp: string; events: TimedEvent[] } | null = null;

  constructor(
    private app: App,
    private settings: () => BrewinAtlasSettings
  ) {}

  events(pins: Pin[]): TimedEvent[] {
    const s = this.settings();
    const files = notesIn(this.app, s.eventsFolder || `${s.feedFolder}/Events`);
    const stamp = `${files.length}:${files.reduce((m, f) => Math.max(m, f.stat.mtime), 0)}`;
    if (this.held?.pins !== pins || this.held.stamp !== stamp) this.held = { pins, stamp, events: this.read(files, pins) };
    return this.held.events;
  }

  private read(files: TFile[], pins: Pin[]): TimedEvent[] {
    const byPath = new Map<string, Pin>();
    // A title two pins share points nowhere: null.
    const byTitle = new Map<string, Pin | null>();
    for (const p of pins) {
      byPath.set(p.path, p);
      byTitle.set(p.title, byTitle.has(p.title) ? null : p);
    }
    const known = new Map<string, Found | null>();
    const lookup: Lookup = (name) => {
      let found = known.get(name);
      if (found === undefined) known.set(name, (found = this.find(name, byPath, byTitle)));
      return found;
    };
    return files.flatMap((f) => {
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      const e = fm ? timedEvent(f.path, fm, lookup) : null;
      return e ? [e] : [];
    });
  }

  private find(name: string, byPath: Map<string, Pin>, byTitle: Map<string, Pin | null>): Found | null {
    const file = this.app.metadataCache.getFirstLinkpathDest(name, "");
    if (!file) {
      const pin = byTitle.get(name);
      return pin ? { title: pin.title, coord: pin.coord, isCountry: false, country: linkName(pin.frontmatter?.Country) } : null;
    }
    const fm: Record<string, unknown> = this.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const own = parseCoord(fm.location);
    const tags = [fm.tags].flat();
    return {
      title: file.basename,
      coord: byPath.get(file.path)?.coord ?? (own.ok ? own.coord : null),
      isCountry: tags.includes("Countries"),
      country: linkName(fm.Country),
    };
  }
}
