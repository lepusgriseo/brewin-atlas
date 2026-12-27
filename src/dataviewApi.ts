// Data pins for Dataview scripts. Dataview only sees notes, so a hub's dataviewjs that counts wind farms by country
// asks the plugin instead:
//
//   const atlas = app.plugins.plugins["brewin-atlas"].api;
//   const farms = await atlas.pages(dv, "05_Resources/Atlas/Wind Farm");
//
// which returns Dataview's own pages for the notes under the folder plus a page-shaped object for every data pin
// there, as one DataArray. No Obsidian imports.

import { frontmatterLinks } from "./dataPins";
import { Pin } from "./types";

/** The few parts of Dataview's inline API used here. */
export interface DataviewLike {
  pages(source: string): { array(): unknown[] };
  array(values: unknown[]): unknown;
  fileLink(path: string, embed?: boolean, display?: string): unknown;
  luxon: { DateTime: { fromMillis(ms: number): unknown } };
}

export interface DataPinFacts {
  pin: Pin;
  /** Where a frontmatter link points from this pin, or null. */
  resolve: (link: string) => string | null;
  /** When the pin's data file last changed. */
  mtime: number;
}

export interface DataPinLookup {
  /** Where a link points from a given pin, or null. */
  resolve: (link: string, from: string) => string | null;
  mtime: (path: string) => number;
}

/** Dataview's spelling of a field name as a second key: lower case, spaces to dashes ("Antenna height" → "antenna-height"). */
function dvKey(key: string): string {
  return key.toLowerCase().replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_-]/gu, "");
}

/** Every parent of a nested tag, as Dataview's `file.tags` lists them: `#A/B` gives `#A` and `#A/B`. */
function expandTags(tags: string[]): string[] {
  const out = new Set<string>();
  for (const t of tags) {
    const parts = t.split("/");
    for (let i = 1; i <= parts.length; i++) out.add("#" + parts.slice(0, i).join("/"));
  }
  return [...out];
}

export function dataPinPage(dv: DataviewLike, facts: DataPinFacts): Record<string, unknown> {
  const { pin, resolve, mtime } = facts;
  const fm = pin.frontmatter ?? {};
  const linkFor = new Map(frontmatterLinks(fm).map((l) => [l.original, l]));
  const value = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(value);
    if (typeof v === "string") {
      const l = linkFor.get(v.trim());
      if (l) return dv.fileLink(resolve(l.link) ?? l.link, false, l.displayText);
    }
    return v;
  };
  const page: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fm)) {
    const converted = value(v);
    page[k] = converted;
    const alt = dvKey(k);
    if (alt && !(alt in page)) page[alt] = converted;
  }
  const slash = pin.path.lastIndexOf("/");
  const time = dv.luxon.DateTime.fromMillis(mtime);
  page.file = {
    path: pin.path,
    name: pin.title,
    folder: slash >= 0 ? pin.path.slice(0, slash) : "",
    ext: "md",
    link: dv.fileLink(pin.path),
    tags: expandTags(pin.tags),
    etags: pin.tags.map((t) => "#" + t),
    mtime: time,
    ctime: time,
    frontmatter: fm,
    // A data pin, for any script that needs to tell: following its link makes the note from the data.
    atlasData: true,
  };
  return page;
}

/** Dataview's pages for the notes under `folder`, plus page-shaped data pins under it, as one DataArray. */
export function pagesWithData(dv: DataviewLike, folder: string, pins: Pin[], lookup: DataPinLookup): unknown {
  const clean = folder.replace(/^"+|"+$/g, "").replace(/\/+$/, "");
  const notes = dv.pages(`"${clean}"`).array();
  const extra: unknown[] = [];
  for (const pin of pins) {
    if (!pin.data || !pin.path.startsWith(clean + "/")) continue;
    extra.push(dataPinPage(dv, { pin, resolve: (l) => lookup.resolve(l, pin.path), mtime: lookup.mtime(pin.path) }));
  }
  return dv.array([...notes, ...extra]);
}
