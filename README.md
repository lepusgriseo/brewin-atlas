# Brewin Atlas

An Obsidian plugin that answers "where is this" and "how is this related" from the same notes: a map
built from frontmatter coordinates, a multi-hop relations graph over every reference note, a
whole-vault link finder, and an analytics pane that reports what the vault is missing.

## What it does

**Home.** One ribbon icon opens Atlas's home screen, the launcher: the search box, tiles for Map,
Relations, Analytics and Connections, your saved map views, and the numbers — what is mapped, where,
and what is tracked. On a new install it also has a short guide to the five views; *What each view is
for* brings it back.

**Search.** One box for places, companies, articles and every other note. Accents, aliases and a dropped
letter are forgiven, and a place's kind and country count, so "port netherlands" works. Keep to one kind
with the chips (or Tab). A place flies the map to it, an article opens, and anything else opens in
Relations; Ctrl or Cmd with Enter opens the note instead. *Show all on the map* draws every place found,
and a company's pin button draws the places that name it.

**Map.** Any note with a `location:` field is a pin. Pins are grouped into categories — each with a
tag, a folder, a [Lucide](https://lucide.dev) icon and a colour — clustered at low zoom, drawn only
around the part of the map on screen (so thousands of pins stay smooth on a phone), drawn
hollow when a note's `Status:` says it is not built yet and faded when it says refused, withdrawn
or closed, and filterable by frontmatter facets (country, products, operators, owner…). The map stays clean until
you tap a pin: its card opens (with *Open note* and *Relations*) and its connections light up — the
places sharing its owner, operator or partners, joined through a hub. A filtered map draws the
connections within what is left; *all connections* in the status bar draws every one. *Add place*
and the health report's *Place on map* put a marker down to move by tapping, written only on *Save*.
Pins cannot be dragged — a pan that clipped one used to rewrite its note — so a pin is moved with
*Move pin…* on its right-click menu, the same tap-then-*Save* marker. Each pin carries its
category's icon in its head, since past a couple of dozen categories colour alone cannot tell them
apart. Tiles come from OpenStreetMap by default, or it draws a vector skeleton with no tiles at all.
A health panel lists places with no coordinates, unreadable coordinates or nothing linking to them.

**Layers.** The panel's *Layers* tab has a switch, a count and the mark drawn on the map for every kind of
pin and route, in families (energy, internet, transport and so on) that switch together; *What the marks
mean* explains the rest. *Filters* narrows what is drawn by country, owner or any other property.

**Saved views.** The bookmark button keeps the layers, filters and area on screen under a name. A view is
then one tap away on the map, on the home screen or from the command palette.

**The time slider.** The clock button shows the map in any year: what was standing then, or what opened
that year, from the dates in your notes (`Opened:`, `Closed:` and others; you choose which). Play runs it
forwards.

**Offline.** The map you have looked at stays on the device and shows without a connection. If your tile
server allows it (your own does; OpenStreetMap's doesn't), *The map offline…* saves a whole area.

**Cable routes.** Submarine cables are drawn as lines under the pins, from a GeoJSON route file in
the vault (one feature per cable, naming its note in `properties.note`), each in its own colour and
dashed if planned. Hover a line for its name; tap it for a card built from the cable's note (status,
year, length, owners) while the places it lands light up; tap a landing pin and the cables that come
ashore there light up. *Submarine cable routes* in the filter panel hides them.

**Other routes.** Gas and oil pipelines, subsea power cables, resource railways and shipping lanes are drawn
the same way, each from its own route file and with its own switch: pipelines orange (gas) or green (oil) on
land and blue or teal where a part is flagged as under the sea; power cables magenta, heavier for HVDC; railways
brown; shipping lanes faint grey-blue in the background, never tapped. Unbuilt routes are dashed and cancelled or
idle ones faded. A route's card shows what its note records (status, length, how much lies offshore, capacity,
operator, owners) and lights the pins on it; a pin lights the routes its `Cables:`, `Pipelines:`, `Power cables:`
or `Railways:` field names. A kind's switch appears in the filter panel once its file has given routes.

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

**The weekly digest.** The news pane opens on a week of the feed: its articles by topic, each with the places
it mentions, which open on the map. A place counts if the article's entity field links it, or if its
headline has the place's name (of two words or more). *Save as a note* keeps the week, and a setting writes
last week's when Obsidian opens.

Two lessons are baked in. Isolation and clustering are measured **ignoring `up:`**, because with the
hierarchy counted the vault is one island and every cluster is a folder — the answers become
tautologies. And link suggestions are ranked by **cosine overlap of neighbourhoods**, not shared
count: raw counts answer "Crude oil ↔ Natural gas, 98 shared", which is true and useless.

## The notes it reads

- **Pins**: `location: "51.5, -0.1"` (or a lat/long pair) on any note in the atlas folder, plus the
  category tags. The atlas folder is *strict* — notes in it are expected to have coordinates — while
  other pin folders are lax.
- **Graph**: the world graph spans configured folders (by default `Atlas` and `Feed`). Edges come from `up:`, body links and every frontmatter link field; a link to a note that
  does not exist becomes a bridge rather than being dropped.
- **Feed**: one note per article, tagged `Article` and `Source/<name>`, plus a `Watch` tag for
  entities to follow.
- **Cable routes**: a GeoJSON FeatureCollection at the path in settings, `MultiLineString` (or
  `LineString`) features whose properties carry `id`, `name`, `note` (the cable note's vault path),
  `status` and `colour`. A cable landing's `Cables:` links decide which lines a tapped landing
  lights. The plugin ships no route data; the vault this was built for makes the file from
  TeleGeography's Submarine Cable Map, whose routes are drawn approximations under CC BY-NC-SA 3.0.
- **Other route files**: the same format, one per kind, each path in settings; `properties.offshore` lists
  the indexes of the parts that lie under the sea, `properties.type` carries a kind's sub-type (a lane's rank,
  a cable's HVDC or AC). The vault this was built for makes them from Global Energy Monitor's trackers
  (CC BY 4.0), OpenStreetMap (ODbL) and Benden's Global Shipping Lanes (CC BY 4.0).

## Views, commands, settings

Four views — map (with its home screen), relations, connections, analytics — behind one `map` ribbon
icon that opens the home screen. Commands open each view, search, open or save a map view, add a place, show
the active note on the map or in the relations graph, run the health check, and capture an article —
so any of them can sit on the phone toolbar.

Only edits inside Atlas's folders (the atlas, pin, entity, world and feed folders) rebuild its
views, and only views on screen redraw; one in a background tab or a closed drawer redraws when it
next appears. On a phone the Connections text index is built the first time it is needed rather
than at every start. The map remembers where it was left per device, in local storage.

**Large vaults.** Notes are read in the background a few milliseconds at a time, so the home screen appears
at once (with last time's figures) and typing goes on while a map of a quarter of a million pins is built.
Switch a whole family of layers off in settings and none of its notes becomes a pin.

**Start with no pins** (Map settings) opens the map empty: pins are drawn once a layer, a country or a
focus is chosen in the panel, whose header then offers **Show all pins** for the session. On a
vault of a quarter of a million pins it skips grouping and drawing them all on every open, and
panning stays instant. Pins carry their frontmatter and build their card's facts when the card
opens; notes resolve their links only when the graph or the health check reads them; facet counts
are reused while neither the pins nor the selection change.

Settings are pages: *General* (notes, map, filters, connections on the map), *Layers* (a switch for each
family, with its route files) and *Features* (the time slider, saved views, offline, news, relations,
analytics and the connections pane).

> **The data.json trap.** A saved copy of a list in `data.json` shadows the code's defaults: two
> categories added in a later version rendered grey for weeks because `data.json` still held the
> old nine. Settings are now merged **by id** on load, and versioned migrations handle meaning
> changes (1.3.0 switched *all connections* off once, when tapping a pin became how connections
> show). Until 1.3.0 every pan rewrote `data.json` too, which with sync let one device's stale copy
> overwrite another's settings — the viewport now lives in each device's local storage. Never
> hand-edit `data.json` while Obsidian is running.

## Network use

Brewin Atlas goes online for three things, and only these:

- **Map tiles.** With tiles switched on (the default), the map downloads raster tiles from the tile
  server in settings, OpenStreetMap's by default, through Obsidian's `requestUrl` with an identifying
  User-Agent as OpenStreetMap's tile policy asks. Tiles you have seen are kept on the device, in the
  app's own storage (100 MB unless you change it), and asked for again only when the server says they may
  have changed. Nothing is fetched ahead of what you look at, unless you save an area, which is possible
  only with a tile server you have said allows it and never with OpenStreetMap's. Switch tiles off and the map draws its built-in world outline
  (Natural Earth, bundled in the plugin) with no network at all.
- **Capturing an article.** *Add article from URL* downloads the one page you paste, to stub a note
  from it.
- **The article digest (optional, desktop only, off by default).** If you point it at your own
  article-digest script, Atlas starts it with Python on your computer and shows its output; the
  script, not the plugin, decides what it fetches. The script is not part of this plugin, and the
  feature is unavailable on mobile, where Obsidian cannot start a process.

Nothing else leaves your device: no accounts, no telemetry.

## Vault access

The map, the feed and the analytics read only the folders in settings, by walking them. The link
finder (*Connections*) and its search cover the whole vault apart from the excluded folders, because
finding a path between any two notes needs every note's links. Atlas writes only the notes you create, move or link with it,
and the weekly digest if you save one. Nothing leaves your device beyond what *Network use* lists.

## Installing

In Obsidian, open *Settings → Community plugins → Browse* and search for **Brewin Atlas**. Until it
is listed there, install it from this repository with [BRAT](https://github.com/TfTHacker/obsidian42-brat),
or copy `main.js`, `manifest.json` and `styles.css` from the latest release into
`<vault>/.obsidian/plugins/brewin-atlas/` and enable it.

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

Built for one large reference vault, so its frontmatter vocabulary (`Products`, `Operators`, `Owner`…)
shows in the default facets; every folder, field and facet is a setting. Route files and feed notes
are not included: the map is only as full as the notes you give it. Betweenness is exact rather than sampled, which is fine at a few thousand notes
because it runs over flat typed arrays. No support is promised.

MIT licensed.
