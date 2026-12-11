# Brewin Atlas

See where your notes are, and how they're related. Brewin Atlas puts notes with coordinates on a map, and
draws the links between any of them, however many steps apart.

---

## At a glance

**Look**
- [**The map**](#the-map): every note with a location, as a pin.
- [**Layers and filters**](#layers-and-filters): choose what's drawn.
- [**Saved views**](#saved-views) you can open in one tap.
- [**The time slider**](#the-time-slider): the map as it was in any year.
- [**Routes**](#routes): cables, pipelines, railways and shipping lanes as lines.
- [**Offline**](#offline): the map you've looked at works without a connection.

**Find**
- [**Search**](#search) for places, companies, articles and everything else.
- [**Relations**](#relations): everything around a note, or the routes between two.
- [**Connections**](#connections): links you may have missed, over the whole vault.

**Take stock**
- [**Analytics**](#analytics): gaps, clusters and the notes everything hangs on.
- [**News and a weekly digest**](#news-and-the-weekly-digest) from your article notes.

## Installing

Install it from this repository with [BRAT](https://github.com/TfTHacker/obsidian42-brat). Or copy `main.js`,
`manifest.json` and `styles.css` from the latest release into `<vault>/.obsidian/plugins/brewin-atlas/`, then
enable **Brewin Atlas** under *Settings → Community plugins*.

## Getting started

1. Open the home screen from the map icon in the ribbon. It has a short guide and a tile for each view.
2. Press **Add place**, tap the map and press **Save**. Or add `location: "51.5, -0.1"` to a note in the
   `Atlas` folder.
3. Tap the pin to see its card and what it's connected to.
4. Set your folders and categories in *Settings → Brewin Atlas*.

No places come with it. The map is as full as your notes are.

---

## Features in more detail

Each section says what the feature is for. Open **More** for the details.

### The map

Each pin has its category's icon and colour. Tap one for its card, and its connections light up: places
with the same owner, operator or partners.

<details><summary>More</summary>

- Pins group together when you zoom out. Only what's on screen is drawn, so it stays smooth with thousands.
- A hollow pin isn't built yet. A faded one was refused, withdrawn or closed. Both come from `Status:`.
- **Move a pin:** right-click → *Move pin…*, tap the new spot, then **Save**. Pins can't be dragged by
  accident.
- *All connections* in the status bar draws every connection at once.
- The **health report** lists places with missing or unreadable coordinates, or with nothing linking to them.
- It uses OpenStreetMap, another tile server you choose, or a plain outline with no tiles.
- **Start with no pins** opens an empty map until you choose a layer or a country. It's quicker in a very
  large vault.

</details>

### Layers and filters

The panel switches each kind of pin and route on or off, singly or in families such as energy or transport.

<details><summary>More</summary>

*Filters* narrows the map by country, owner or any other property you choose. *What the marks mean* explains
the symbols.

</details>

### Saved views

The bookmark button keeps the layers, filters and area on screen under a name. Open it again from the map, the
home screen or a command.

### The time slider

The clock button shows what was standing in any year, or what opened that year. **Play** runs it forwards.

<details><summary>More</summary>

It reads dates in your notes, such as `Opened:` and `Closed:`. You choose which properties.

</details>

### Routes

Submarine and power cables, gas and oil pipelines, railways and shipping lanes, drawn under the pins.

<details><summary>More</summary>

- Tap a line for its card, and the places on it light up. Tap a pin and its routes light up.
- Planned routes are dashed. Cancelled or idle ones are faded. Parts under the sea have their own colour.
- You supply a GeoJSON file for each kind. The format is under [What it reads](#what-it-reads).

</details>

### Offline

Map tiles you've seen are kept on the device and show without a connection.

<details><summary>More</summary>

They use up to 100 MB, which you can change. *The map offline* can also save a whole area, if your tile server
allows it. OpenStreetMap's doesn't.

</details>

### Search

One box for every note. It forgives accents and a missed letter, and understands "port netherlands".

<details><summary>More</summary>

- Chips (or Tab) keep to one kind.
- A place flies the map to it, an article opens, and anything else opens in Relations. Ctrl/⌘ Enter opens the
  note.
- *Show all on the map* draws every place found.

</details>

### Relations

Shows a note's neighbours as rings, as many steps out as you like. **Compare** finds the routes between two
notes.

<details><summary>More</summary>

- Line colour shows the property that made the link: `up:`, a link in the text, or any property holding a link.
- Compare draws several routes side by side and names each step: `Glencore ←Owner— CMOC`.
- Hub notes that link to everything count for less, so "both are in Countries" isn't a relationship.

</details>

### Connections

A side pane about the note in front of you: its neighbours, shortest paths to other notes, and links you might
want to add.

<details><summary>More</summary>

It covers the whole vault apart from the folders you exclude. On a phone its search index is built when you
first need it.

</details>

### Analytics

What your notes are missing, and how they hang together.

<details><summary>More</summary>

- **Structure:** the most-linked notes, separate groups, clusters, and notes that hold others together.
- **Coverage:** links to notes nobody has written, how often a property is filled in, thin and stale notes.
- **Suggested links:** notes with similar neighbours.
- `up:` links are ignored when finding groups and isolated notes. Otherwise every folder would be a cluster.

</details>

### News and the weekly digest

A week of your article notes by topic, with the places each one mentions.

<details><summary>More</summary>

- A place counts if the article links it, or if the headline has its name (two words or more).
- *Save as a note* keeps the week. A setting can write last week's when Obsidian opens.
- *Add article from URL* makes a note from a page you paste.

</details>

---

## Settings

- **General:** notes (places, companies, topics), the map, filters, connections on the map.
- **Layers:** a switch for each family, with its route files. Notes in a family you switch off don't become pins.
- **Features:** the time slider, saved views, offline, news, relations, analytics, the connections pane.

Change settings in Obsidian, not by editing `data.json` while it's running.

---

## Reference

### What it reads

<details><summary>More</summary>

| Kind | What makes it one |
| --- | --- |
| A place | `location: "51.5, -0.1"` in a note in the atlas folder (`Atlas`) or another pin folder, with a category's tag |
| A related note | any note in the folders you choose (`Atlas` and `Feed` by default), through `up:`, links in the text and properties holding links |
| An article | a note tagged `Article` and `Source/<name>` in the feed folder; `Watch` marks something to follow |

**Route files** are GeoJSON, one per kind, each with its path in the settings. Features are `LineString` or
`MultiLineString`, with these properties:

| Property | Holds |
| --- | --- |
| `id`, `name`, `status`, `colour` | the route |
| `note` | the path of its note |
| `offshore` | the indexes of the parts under the sea |
| `type` | a sub-type, such as HVDC or a lane's rank |

A pin lights the routes named in its `Cables:`, `Pipelines:`, `Power cables:` or `Railways:`.

</details>

### Commands

<details><summary>More</summary>

- **Open:** atlas · atlas home · relations · analytics · a saved map view · What each view is for
- **Find:** Search places, companies and articles… · Show active note on the map · Show relations for the active
  note
- **Add:** Add a place on the map · Add article from URL · Save this map view…
- **Check:** Show atlas health report · The map offline · Feed digest: the latest week as a note

</details>

### Network use

It goes online for these, and only these:

- **Map tiles**, from the tile server in the settings (OpenStreetMap by default). It asks only for what you
  look at, or an area you choose to save. Switch tiles off and it uses its own outline map.
- **Add article from URL** downloads the one page you paste.
- **Your own article script** (computer only, off by default). Atlas can start a Python script you point it at.
  What that fetches is up to the script.

No accounts, no telemetry.

### Vault access

The map, news and analytics read only the folders in the settings. Connections and its search read the whole
vault, apart from folders you exclude, because a path can run through any note. It writes only the notes you
create, move or link with it, and the digest if you save one.

### Building

```bash
npm install
npm run dev      # rebuild on every change
npm run build    # type-check, then bundle
npm test
```

MIT licensed.
