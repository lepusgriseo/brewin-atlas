# Brewin Atlas

An Obsidian plugin that answers "where is this" and "how is this related" from the same notes: a map
built from frontmatter coordinates, a multi-hop relations graph over every reference note, a
whole-vault link finder, and an analytics pane that reports what the vault is missing.

## What it does

**Map.** Any note with a `location:` field is a pin. Pins are grouped into categories — each with a
tag, a folder, a [Lucide](https://lucide.dev) icon and a colour — clustered at low zoom, filterable
by frontmatter facets (country, products, operators, owner…), and draggable to correct a coordinate.
Tiles come from OpenStreetMap by default, or it draws a vector skeleton with no tiles at all. A
health panel lists pins with no coordinates, unreadable coordinates or nothing linking to them.

**Relations.** A focus note's neighbourhood as rings, out to as many hops as you ask for, with edges
coloured by the field that made them: `up:`, body links, and every frontmatter link field. Hub notes
are penalised on a graded curve so a route through "Countries" does not count as a relationship.
**Compare** two notes and it draws several weighted routes between them as lanes, each connector
naming what it crossed (`Glencore ←Owner— CMOC`), which is how you find out that two topics are
related through something you had forgotten.

**Connections.** The whole-vault link finder: shortest paths, a note's neighbourhood, suggested
links, and search. Folded in from the separate Brewin Links plugin at 1.2.0.

**Analytics.** Structure (degree ranking, components, communities, cut points, betweenness),
coverage (links pointing at notes nobody wrote, how much of a field is filled in, thin notes, stale
notes), suggested links by neighbourhood overlap, and a news pane over the article feed. Folded in
from the separate Brewin Intel plugin at 1.1.0.

Two lessons are baked in. Isolation and clustering are measured **ignoring `up:`**, because with the
hierarchy counted the vault is one island and every cluster is a folder — the answers become
tautologies. And link suggestions are ranked by **cosine overlap of neighbourhoods**, not shared
count: raw counts answer "Crude oil ↔ Natural gas, 98 shared", which is true and useless.

## The notes it reads

- **Pins**: `location: "51.5, -0.1"` (or a lat/long pair) on any note in the atlas folder, plus the
  category tags. The atlas folder is *strict* — notes in it are expected to have coordinates — while
  other pin folders are lax.
- **Graph**: the world graph spans configured folders (by default the reference library and the
  feed). Edges come from `up:`, body links and every frontmatter link field; a link to a note that
  does not exist becomes a bridge rather than being dropped.
- **Feed**: one note per article, tagged `Article` and `Source/<name>`, plus a `Watch` tag for
  entities to follow.

## Views, commands, settings

Four views — map, relations, connections, analytics — on the `map`, `git-fork` and `bar-chart-2`
ribbon icons. Commands open each, show the active note in the map or the relations graph, run the
health check, and capture an article.

Settings cover the atlas and pin folders, the coordinate field, the category list, facet fields,
tiles, clustering, the graph's hub penalties and excluded hub notes, the path search, and the
analytics thresholds.

> **The data.json trap.** The plugin rewrites its own `data.json` as the map is panned, so a saved
> copy of a list shadows the code's defaults: two categories added in a later version rendered grey
> for weeks because `data.json` still held the old nine. Settings are now merged **by id** on load.
> Never hand-edit `data.json` while Obsidian is running.

## Installing

Not in the community directory. Install from this repository with
[BRAT](https://github.com/TfTHacker/obsidian42-brat), or copy `main.js`, `manifest.json`,
`styles.css` and `assets/` into `<vault>/.obsidian/plugins/brewin-atlas/` and enable it.

## Building

```bash
npm install
npm run dev      # watch
npm run build    # type-check, then bundle
npm test         # 383 tests
```

Graph, layout, paths, analytics and coverage are pure modules with no Obsidian imports; the stores
and views are not unit-tested. `esbuild` concatenates the three stylesheets into `styles.css`.

## Caveats

Written for one vault, so the defaults match its folder layout and its frontmatter vocabulary; all
of it is settings. Betweenness is exact rather than sampled, which is fine at a few thousand notes
because it runs over flat typed arrays. No support is promised.

MIT licensed.
