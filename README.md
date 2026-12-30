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
- [**Explore**](#explore): ask what you would like to know, and see everything close to it.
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

1. Open the home screen from the map icon in the ribbon. It is a dashboard: a world map of every place, six families to look at it through, and charts that follow the family you choose. The bar along the top goes to every other view.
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
- The map can be light, dark or follow Obsidian: the sun/moon button in the map header (or the command *Map: switch between light, dark and Obsidian's own*). It is kept per device. Street tiles are darkened by a colour filter; turn that off in the settings if your tile server already serves dark tiles.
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

The clock button shows what was standing in any year, or what opened then. Bars above the slider show where the
dates are, and **Play** runs it forwards.

<details><summary>More</summary>

It reads dates in your notes, such as `Opened:` and `Closed:`. You choose which properties.

- Places are drawn as they were: one that has since closed looks working in the years before its closing date.
- A `history` list in a note (`field: Status`, `value`, `from`, `to`) changes how a place or route looks by year,
  and dated `relations` show on a card only for the years they held.
- The bars count places opened (above the line, all layers) and events (below it), on a square root scale. Tap one
  to go there; hover for its figures.
- **1 year / 5 years / 10 years** sets how far back from the chosen year "Opened then" and events reach, and how far
  Play steps. "Standing then" is not affected.
- Under the slider is how much of what you have chosen has a date at all, so an empty year isn't read as nothing
  having been there. Tap it for the figures by kind.
- A planned place shows, hollow, from this year on, never in the past. It is left out of the dated figures.
- `Known by: 2012` says a place existed by then when nothing says when it began: it shows from that year, ringed with
  dashes. Where the year was worked out from a linked cable or pipeline, the card says so. A closed place with no closing year is counted and its card says "year unknown".
- A site with no date but a `Period` is placed from when that period began in its country, if
  `00_Systems/Schema/Megalith Periods.md` lists it (one `period`, `country`, `start` and `source` per entry). Its card
  says "period began about …": this dates the period, not the site.
- Tap the year to type one, such as `1897` or `2500 BC`. The arrows go to the next year with something in it.
- Routes follow the slider too, dated by their notes. Undated routes show only with **Undated too**.
- **Events** shows what your event notes (in the Events folder) say happened in the year: square markers with a
  count, and a button that lists them by month. An event is placed at something it names that has a location, or
  else at that thing's country (drawn dashed). One with neither is listed and counted, never given a position.

</details>

### Routes

Submarine and power cables, gas and oil pipelines, railways and shipping lanes, drawn under the pins.

<details><summary>More</summary>

- Tap a line for its card, and the places on it light up. Tap a pin and its routes light up.
- Choosing a country in *Filters* leaves the routes that touch it, drawn in full: a cable from the UK to Japan stays
  for either. Airline routes go by their airports and trade routes by their ports. Shipping lanes belong to no country,
  so they are hidden.
- Planned routes are dashed. Cancelled or idle ones are faded. Parts under the sea have their own colour.
- You supply a GeoJSON file for each kind. The format is under [What it reads](#what-it-reads).

</details>

### Offline

Map tiles you've seen are kept on the device and show without a connection.

<details><summary>More</summary>

They use up to 100 MB, which you can change. *The map offline* can also save a whole area, if your tile server
allows it. OpenStreetMap's doesn't.

</details>

### Population and GDP

A `brewin-atlas-country` block draws a country's population and GDP through time. Left empty it takes the country from the note's own name; or write a name or a three-letter code inside it.

````
```brewin-atlas-country
France
```
````

- Choose the years (since 1800, since 1950, all), total GDP or per person, and one of three GDP measures. The three are never joined, because their dollars differ.
- Estimates are dashed, a missing year is left open, and a dotted upright marks a figure that does not carry on from the one before.
- Point at a chart, tap it, or use the arrow keys, to read a year with its source. **Table** lists every figure.
- The long-run GDP lists the papers behind it, as its publisher asks.

The figures are read from `population.json`, `gdp.json` and `former.json` in the **Country figures folder** (settings), the first time something needs them. They don't come with the plugin.

<details><summary>What the files hold</summary>

```json
{
  "sources": { "wb": { "name": "World Bank", "licence": "CC BY 4.0", "url": "https://data.worldbank.org", "estimate": false } },
  "countries": { "FRA": { "note": "France", "series": { "pop": [[2024, 68600000, "wb"], [2025, 69000000, "wb", "break"]] } } }
}
```

- A point is a year, a value and its source; `"break"` marks one that does not carry on from the point before.
- `note` is the exact name of the country's note.
- Series: `pop`, `pop_wb` (a second population source, kept apart), `gdp_current`, `gdp_constant`, `gdp_long`, and per
  person `gdp_pc_current`, `gdp_pc_constant`, `gdp_long_pc`.
- `former.json` is for states that no longer exist.

</details>

### Countries, compared

**Analytics → Countries** ranks every country by population or GDP in any year, and draws up to five on one chart.

<details><summary>More</summary>

- Tap a country in the list to put it on the chart, or pick it from the list above the chart.
- A country with no figure is counted and named, never ranked as nothing. Where the year itself has none, the nearest
  earlier figure within ten years is used, with its own year beside it.
- States that no longer exist, and parts of a country, are listed apart: their land belongs to today's countries.
- On the map, a country's card gives its figures for the year on the time slider. Countries stay on the map in every year.
- The question box answers *population of France in 1900*, *GDP of Japan and Germany in 1970* and *largest economies in
  1970*, with the year and source.
- Old figures are for the land inside today's borders, not the states of the time.

</details>

### Explore

*What would you like to know?* Type a word, a name or a whole question, and get the notes, companies, places, events
and articles closest to it, each with the sentence that answers and why it is there.

<details><summary>More</summary>

- Open it from the search box on the home screen, or the command *What would you like to know?*
- **Some questions get a direct answer**, with no language model: how many or which places of a kind there are, who owns or
  runs something, what a company owns, and what is near a place. The answer says what is missing, where it came from and
  how old it is.
- An answer about several places comes with a small map of them, how many work, and who is named as owner most often.
- **Build a question with the lists** under the box: the kind of question, the kind of place, a mineral, a country. They
  write the question for you, and show how a typed one was read, so you can put it right.
- Otherwise the notes your question names come first, as cards. "Copper mines in Chile" is about Copper and Chile.
- Results are ranked on names, on the words inside notes, and on links. A note tied to everything you asked about
  comes before one that only mentions a word of it.
- **Show all on the map** draws every place that answers. The compass beside a result explores that one next.
- Note text is read into memory the first time you ask after opening Obsidian. On a phone it is read only when you tap
  **Read inside notes too**; until then, names and links are searched.
- It finds words, not meanings: "undersea" won't find "submarine". Nothing leaves your device.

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

### Typed relations

Says *how* two records are related: operated by, owned by, part of, located in. A pin's card lists a few, and
**All relations** walks from one record to the next, including pins that have no note.

<details><summary>More</summary>

- Run **Rebuild the relation index** once, on a computer. After that, changed notes and data files are taken
  in by themselves. A phone reads the index; it never builds it.
- The relation types, and which properties state them, are listed in yaml blocks in one note of yours (**Relation
  types note** in the settings). Rebuild after editing it.
- A `relations:` list in a note's frontmatter adds `from`, `to`, `stake` and `source` to a relation.
- The index is saved in the plugin's folder, under `index/`. It can be deleted and rebuilt; keep it out of backups.

</details>

### Trust

Says how far each record can be relied on: **verified** (you checked it), **sourced** (cited, not checked) or
**unverified** (no source, or written by a model).

<details><summary>More</summary>

- Unverified pins and the clusters holding them are dashed; verified pins have a green edge.
- A pin's card says the state and the age at the top. `brewin-atlas` tables have a **Trust** column, and a total
  made partly from unverified figures is marked `*`.
- **Analytics → Trust** lists what to check first, what is overdue, how much rests on each source, and pins
  with no relations.
- **How old it is.** With a **Sources note** (a yaml list of your sources, each with a pattern that fits the start of a
  record's `source` text), a card gives three dates: when the facts were *true* ("data as of Sep 2026"), when they
  were *fetched* (the `verified:` property) and when you *checked* them. Fetching an old snapshot again doesn't make
  it new: age and staleness count from the as-of date, or from your check. `brewin-atlas` tables get an **As of**
  column, and **Analytics → Trust → How old each source is** lists every source with its age and when it falls due.
  Scripts can ask `app.plugins.plugins["brewin-atlas"].api.trustOf(pathOrFrontmatter)`. Nothing is written to your notes.
- **Mark as checked** (a button on a card, on Trust-tab rows, and the command "Mark this note as checked against its
  source") writes `reviewed: <today>` and `trust: verified` into the note, only when you press it. A record with no
  source needs the page you checked it against, which becomes its source; with a source, the page is optional and
  is kept as `checked-against`. A place that is only a data pin gets its note first.
- **Spot check** (a button on each source in the Trust tab): ten records chosen at random, one at a time, with their
  facts and source text. Say whether each matches, then the result ("9 of 10 matched, 2026-12-20") goes in the
  Sources note, and a line in `Spot checks` beside it names any that did not. It never marks those records verified.
- **Check these again** lists sourced records past how long their kind of fact stays fresh, most connected first.
- By hand: a note counts as checked when it has `trust: verified`, `reviewed: <date>` and a `source`.
- How long each kind of fact stays fresh is in one note of yours (**Trust rules note** in the settings).

</details>

### Large vaults

The map draws before every pin is read, from a **map cache** of cluster counts and small areas of pins.

<details><summary>More</summary>

- A computer writes the cache by itself after reading all the pins, into the plugin's folder (`mapcache/`). It can
  be deleted, and is best left out of backups.
- While only layers are switched, that is all the map reads. Filters, search, the time slider and connections read
  every pin: a computer does so in the background, a phone only when you ask.
- Above 10,000 notes, Connections reads note text when first used instead of at start.
- **How long the map took to load** shows the times on the device in hand.

</details>

### Asking questions

A `brewin-atlas` block can ask where, whose and when. A note tagged `AtlasQuery` with one in it is a saved query.

<details><summary>More</summary>

```brewin-atlas
kinds: datacentre
within: 50 km of kind:nuclear
status: operational
```

| Question | Written as |
| --- | --- |
| Near | `within: 50 km of kind:nuclear`, `[[Place]]` or `51.5, -0.1` |
| Along a route | `along: 10 km of [[Route]]` |
| Closest | `nearest: 5 of [[Place]]` |
| Country | `inside: [[Country]]` |
| Ownership, running | `owned-by: [[Company]]`, `operated-by:` (all the way down) |
| Dependency and flow | `depends-on:`, `transits:`, `connected-to: [[X]] via connects`, with `hops:` |
| When | `as-of: 2015` (`undated: yes` keeps the undated), `changed-between: 2020 and 2025` |
| State | `status: operational`, `trust: unverified` |

Ownership and dependency questions need the relation index. **Show a saved query on the map…** draws its answer.

</details>

### Shipping routes

The **Shipping routes** layer draws trade corridors between ports, dashed and coloured by cargo.

<details><summary>More</summary>

- A route file is GeoJSON, one feature per corridor, each naming its note.
- A port note with `Shipping routes:` links lights its corridors when tapped.
- Corridors also count in **Analytics → Chokepoints**.

</details>

### Airline routes

Switch on **Airline routes** and tap an airport to see where it flies.

<details><summary>More</summary>

- Each route has its airlines and source. Dashed ones come from a 2014 list and may no longer fly.
- **Every airline route** in settings draws all of them at once, which is slow.

</details>

### Chokepoints

**Analytics → Chokepoints** ranks what each strait and canal carries and finds what a network leans on.

<details><summary>More</summary>

- A route passes a chokepoint if its line runs within 60 km. Countries are ranked by the share of their live
  cables that pass.
- Single points of failure are landing sites, cables or pipelines whose loss alone cuts places off.
- **Countries with one way out** lists those whose landing sites all rely on one site or cable to reach abroad,
  by submarine cable only.
- Tap a row to draw its places on the map. Only what is in service is counted.

</details>

### What if…
Ask what follows if something happened, and get an answer worked out from what the vault records. It is modelled, not verified, and not a forecast. Every answer has four parts, kept apart:

- **Facts**: what the vault says, with its trust.
- **Consequences**: what follows from those facts and the links between them.
- **Expectations**: what the playbooks say tends to happen next, with how often it did in your own events (counted, and always a floor) and what published research says, labelled as such.
- **Unknowns**: what the vault lacks, so a gap reads as a gap.

Three kinds of question:

- **A company buys another.** What each holds, where they overlap, what the buyer would add, and the buyer's share of what the vault records before and after. Only sites that are working count; planned, refused and retired ones are left out and the answer says how many.
- **A place closes or is lost.** What passes within 60 km of it or links to it, which countries rest most on it, and for a shipping chokepoint the longer way round for each trade route (from `Detours.geojson`, modelled on the same sea network as the routes).
- **A place's output stops.** Its share of what the vault records in its country and worldwide, who takes its output, and what else could replace it.

**How old it is.** Every line ends with the age of the records it rests on ("as of Sep 2026"), and the top of the answer says what the oldest and newest are, which sources they came from, and how many records are past how long their kind of fact stays fresh or are due a refresh. A snapshot that is never refreshed (the 2012 mast survey) is called out. Things that are not notes, such as airline routes built from route pairs, are counted under Unknowns rather than given a date they don't have. Group questions (cables, pipelines, railways, flights) do the same.

Where: a place's card (**What if…**), the menu of a place or company note, and the command **What if…**. **Show on map** lights what is affected and dashes the longer ways round. **Save as note** writes the answer into the scenarios folder, as a `brewin-atlas` block that works it out again from today's notes, above a dated snapshot that reads on a phone. On a phone the block waits for a tap before it works anything out.

```brewin-atlas
scenario: acquisition
acquirer: [[Northwind]]
target: [[Southgate]]
```

Set the playbooks folder and the scenarios folder in the settings. Nothing is sent anywhere.

### Ask Atlas
Type a question in your own words and a model on your computer writes the answer from what the vault records. Computer only; off until you set an Ollama model in the settings.

The plugin does the reasoning and the model only words it:

1. Names in the question are matched to notes (companies and places).
2. If it plainly asks what follows a purchase, a closure or a stoppage, the **What if…** answer is worked out first. Either way, a short numbered **evidence** list is made from the notes named: a few facts about each, what a company holds, the events it appears in, and the worked-out answer's lines.
3. The model is told to use only that evidence and to cite it as `[E3]`.
4. What it wrote is **checked**: a citation that isn't in the list, a figure or a name the evidence doesn't contain, and a claim with no citation are each flagged. No flag is not a guarantee.

The first evidence line says how old everything below it is, and the model is told to quote the ages and never call anything current without one. An answer that doesn't say how old its evidence is, or that says "currently" over evidence a year old or past its freshness window, is flagged. The window shows the age above the checks.

**Questions about a whole group** work too: "What if the UK lost all its trans-Atlantic submarine cables?" A country, a kind of route (submarine cables, power cables, gas and oil pipelines, railways, shipping routes, air routes) and a far side (a country, a region such as North America, or across the Atlantic or Pacific) are read from the question by looking the words up in the vault's countries and a fixed table, with no model. If they can't be read that way, the model is asked only to fill in those same fields, and each is checked against the vault before it is used. The answer counts the routes lost, where they land, which other countries lose them too, what the country is left with, and whether the far side can still be reached and how far round. Overseas territories the vault files under a country are told apart. The vault holds no capacity for most routes, so the answer counts routes, not traffic, and says so. A question that can't be read says what was understood and what was missing.

A question that matches no name isn't sent anywhere: there'd be no evidence to answer from. **Save as note** writes the answer into the questions folder as `trust: unverified`, with the model, the date, the flags and the evidence, linked. It reads on a phone; asking doesn't run there.

Set the model (such as `qwen3.5:9b`), the address and the questions folder in the settings. The address must be this computer (`localhost` or `127.0.0.1`); anything else is refused.

### Predictions
When you save a **What if…** answer or an **Ask Atlas** answer, each pattern that applies is kept in the note as a prediction: the pattern, what it expects, the date it was made and the date its window ends. The **Predictions** tab in Analytics sets them against the events recorded since:

- an event on file that matches counts as it coming true, by the same rule the pattern's own counts use;
- a window that ended with no such event is **to mark**, not a miss, because the vault only holds what was recorded. You mark it **Came true** or **Did not**, and can undo it;
- the **By pattern** list shows how your calls have gone, and says a pattern "keeps missing" once five are decided and fewer than a quarter came true. Later answers show the same line under that pattern ("Your own calls on this").

Predictions are written to the note's frontmatter, so they travel with it and read on a phone. Marks are saved there too.

Saved questions, scenarios and each prediction also record how old their evidence was when written: `evidence-as-of` (the oldest date), `evidence-undated` and `evidence-stale`. The scorecard counts calls made on out-of-date or undated evidence. Notes saved before this are left as they were.

### Changes from the feed

**Feed: review proposed changes** opens the **Updates** tab in Analytics and reads your articles for things that
happened. Nothing is written until you apply it.

<details><summary>More</summary>

- Claims are grouped: confirmed (two independent publishers, or an official source), conflicting, waiting for a
  second source, and older than the record. Each shows the old and new value and the sentences it rests on.
- It reads by plain rules, with no network requests: purchases and stakes, changes of operator, openings, closures,
  cancellations, capacity and output, and events such as damage, bans or price shocks. A local model can read the
  newest articles too (**Read the feed with the model**).
- A sentence with "may", "plans", "agreed to" and the like is ignored, as are names the vault does not know.
- Each change in a claim can be unticked. A rejected claim comes back only if a later report makes it.
- An applied change is marked `sourced`, never `verified`, and records every report's link; one from a
  `model-generated` article stays `unverified`. Old owners and statuses are kept with an end date.
- Applying an event also saves what the patterns expect to follow it, when one applies, as a prediction dated the
  day you apply. A pattern about a closed passage is used only for chokepoints and routes.
- **What if…** and **Ask Atlas** show up to five reports from the last 60 days that name the subject. Those not
  behind a confirmed event are marked **Unconfirmed report**, and they never count towards a pattern's rate.
- Each run is logged in `00_Systems/Updates/`. **Undo this run** puts back the files that still read as the run
  left them, and lists any edited since.
- An approved event is written as the Schema Events note has it, with who bought what, in a folder for its year
  (the **Events folder** setting).
- A company written as plain text is matched to its note by title, then by the note's `aliases`, so two spellings
  count as one company. After adding aliases, run **Rebuild the relation index**.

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

- **Countries:** see [Countries, compared](#countries-compared).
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
- **Feed presets** (desktop): *Fetch articles* has a button for each preset note, one topic and one country at a time.
  A preset fills in the searches and words, names its feeds, and starts two days before its last run.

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
| A feed preset | a note in the feed presets folder with `preset: topic` or `country`, `queries`, and optionally `terms`, `feeds` (`name`, `url`), `official` and `entities` |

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
- **Relations:** Rebuild the relation index (computer only) · Typed relations of the open note
- **Ask:** What if… · What if… for this note · Ask Atlas… (computer only) · Map: switch between light, dark and Obsidian's own
- **Check:** Show atlas health report · The map offline · Feed digest: the latest week as a note

</details>

### Network use

It goes online for these, and only these:

- **Map tiles**, from the tile server in the settings (OpenStreetMap by default). It asks only for what you
  look at, or an area you choose to save. Switch tiles off and it uses its own outline map.
- **Add article from URL** downloads the one page you paste.
- **Your own article script** (computer only, off by default). Atlas can start a Python script you point it at.
  What that fetches is up to the script.

- **Ask Atlas** (computer only, off until you set a model) sends the question and a short list of facts from your notes
  to Ollama on this computer, at the address in the settings. Only `localhost` and `127.0.0.1` are accepted, so
  nothing leaves the machine.

No accounts, no telemetry.

### Vault access

The map, news and analytics read only the folders in the settings. Connections and its search read the whole
vault, apart from folders you exclude, because a path can run through any note. It writes only the notes you
create, move or link with it, the digest if you save one, the answers you save from What if… and Ask Atlas, and the relation index in its own folder.

### Building

```bash
npm install
npm run dev      # rebuild on every change
npm run build    # type-check, then bundle
npm test
```

MIT licensed.
