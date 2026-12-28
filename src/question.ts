// The question box's direct answers: a question read into a few fixed fields, and those fields answered from the pins.
// No language model and no guessing: a question that does not fit the fields is not answered here, and any word that was
// not used is named. No Obsidian imports → unit-testable.
//
// The dropdowns write a sentence (`compose`) and the box is read back (`parse`), so the two can never disagree.

import { fold } from "./search";
import { countriesIn, norm } from "./regions";
import { PinState, recordedState } from "./pinState";
import { Coord, Pin } from "./types";

export type AskKind = "count" | "list" | "owner" | "holds" | "near";

export const ASKS: { id: AskKind; label: string }[] = [
  { id: "count", label: "How many…" },
  { id: "list", label: "Which places…" },
  { id: "owner", label: "Who owns or runs…" },
  { id: "holds", label: "What does … own or run" },
  { id: "near", label: "What is near…" },
];

export interface Query {
  ask: AskKind;
  /** A category's id, or "power" for every kind of power station. */
  kind?: string;
  /** The vault's own spelling: "Copper". */
  product?: string;
  /** A country as the vault labels it, or a nation such as Scotland. */
  area?: string;
  state?: PinState;
  /** The place or company asked about, as it was typed. */
  subject?: string;
  /** Kilometres, when the question gave them. */
  within?: number;
  /** Words that said something and were not used, so the answer can admit it. */
  unused: string[];
}

export interface Vocab {
  kinds: { id: string; label: string }[];
  products: string[];
  countries: string[];
  nations: string[];
}

// ── Words for kinds of place ──────────────────────────────────────────────

/** Singular, plural, then other words for it. A category not listed goes by its own label. */
const NOUNS = new Map<string, string[]>(Object.entries({
  power: ["power station", "power stations", "power plant", "generating station"],
  mine: ["mine", "mines", "colliery", "collieries"],
  processing: ["smelter or refinery", "smelters and refineries", "smelter", "refinery", "refineries", "processing plant"],
  manufacturing: ["factory", "factories", "steel plant", "steelworks", "cement plant", "chemical plant", "manufacturing site"],
  port: ["port", "ports", "harbour", "harbor", "seaport"],
  bank: ["central bank", "central banks"],
  logistics: ["logistics site", "logistics sites"],
  oilfield: ["oil or gas field", "oil and gas fields", "oil field", "oilfield", "gas field"],
  megalithic: ["megalithic site", "megalithic sites", "megalith", "stone circle", "standing stone", "dolmen", "menhir"],
  military: ["military site", "military sites", "military base"],
  robotics: ["robotics site", "robotics sites"],
  datacentre: ["data centre", "data centres", "data center", "datacentre", "datacenter"],
  cablelanding: ["cable landing", "cable landings", "landing station", "cable landing station"],
  ixp: ["internet exchange", "internet exchanges", "ixp"],
  satellite: ["satellite ground station", "satellite ground stations", "ground station"],
  cloudregion: ["cloud region", "cloud regions"],
  windfarm: ["wind farm", "wind farms", "windfarm", "wind park", "wind turbine"],
  solarfarm: ["solar farm", "solar farms", "solar park", "solar plant", "solar power station"],
  hydro: ["hydropower station", "hydropower stations", "hydro plant", "hydroelectric plant", "hydro station", "hydropower plant", "hydroelectric power station"],
  geothermal: ["geothermal plant", "geothermal plants", "geothermal power station"],
  bioenergy: ["bioenergy plant", "bioenergy plants", "biomass plant", "biomass power station"],
  marine: ["tidal or wave site", "tidal and wave sites", "tidal plant", "wave farm"],
  nuclear: ["nuclear power station", "nuclear power stations", "nuclear plant", "nuclear power plant", "nuclear station"],
  battery: ["battery storage site", "battery storage sites", "battery", "batteries", "grid battery"],
  hydrogen: ["hydrogen plant", "hydrogen plants"],
  coalplant: ["coal power station", "coal power stations", "coal plant", "coal power plant", "coal-fired power station"],
  gasplant: ["oil and gas power station", "oil and gas power stations", "gas plant", "gas power station", "gas power plant", "oil power station"],
  methaneplume: ["methane plume", "methane plumes"],
  pipelinepoint: ["pipeline point", "pipeline points"],
  lng: ["LNG terminal", "LNG terminals"],
  powercablepoint: ["power cable point", "power cable points"],
  railstation: ["railway station", "railway stations", "train station", "rail station", "tram stop"],
  chokepoint: ["shipping chokepoint", "shipping chokepoints", "chokepoint"],
  airport: ["airport", "airports"],
  network: ["network industry site", "network industry sites"],
  mobilemast: ["mobile mast", "mobile masts", "phone mast", "cell tower", "mast"],
  shop: ["shop", "shops"],
}));

const POWER = ["windfarm", "solarfarm", "hydro", "geothermal", "bioenergy", "marine", "nuclear", "coalplant", "gasplant"];
/** Kinds that come in minerals. */
export const HAS_PRODUCT = new Set(["mine", "processing"]);

export const idsOf = (kind: string): string[] => (kind === "power" ? POWER : [kind]);

const label = (kind: string, v: Vocab): string => v.kinds.find((k) => k.id === kind)?.label ?? kind;
const lowerFirst = (s: string): string => (/^\p{Lu}{2}/u.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

export function nounOf(kind: string, v: Vocab, many: boolean): string {
  const n = NOUNS.get(kind);
  if (n) return n[many ? 1 : 0];
  const own = lowerFirst(label(kind, v));
  return many && !own.endsWith("s") ? `${own}s` : own;
}

/** The kinds a dropdown can offer: the map's own, and power stations together. */
export function kindChoices(v: Vocab): { id: string; label: string }[] {
  const out = v.kinds.filter((k) => k.id !== "country" && k.id !== "other" && k.id !== "personal").map((k) => ({ id: k.id, label: capital(nounOf(k.id, v, true)) }));
  if (v.kinds.some((k) => POWER.includes(k.id))) out.push({ id: "power", label: "Power stations of any kind" });
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** "United Kingdom (UK)" → "United Kingdom". */
export const plain = (name: string): string => name.replace(/\s*\([^)]*\)\s*$/, "");
/** "The United Kingdom", in a sentence. */
const withThe = (name: string): string => (/^(?:United |Netherlands|Philippines|Bahamas|Maldives|Gambia)/.test(name) ? "the " : "") + plain(name);

// ── Reading a question ────────────────────────────────────────────────────

const STATES: [RegExp, PinState][] = [
  [/\b(?:under construction|planned|proposed|future|upcoming)\b/, "planned"],
  [/\b(?:closed|abandoned|retired|disused|decommissioned|refused|cancelled|canceled)\b/, "gone"],
  [/\b(?:operating|operational|working|active|running)\b/, "built"],
];
const STATE_WORD: Record<PinState, string> = { built: "working", planned: "planned", gone: "closed" };

const FILLER = new Set(
  (
    "a an the of in on at to for and or by with from is are was were be there here do does did have has had that this these those it its any all some " +
    "how many much number count total which what where who whose list show find give tell name see me us my i you please can could would like know " +
    "atlas vault map site sites place places located location recorded exist exists existing known we got currently now today world worldwide globally country anywhere"
  ).split(" ")
);

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Take a phrase out of a text, whole words only; null when it is not there. */
function take(text: string, phrase: string): string | null {
  const m = new RegExp(`(^|[^\\p{L}\\p{N}])${esc(phrase)}(?=$|[^\\p{L}\\p{N}])`, "u").exec(text);
  return m ? `${text.slice(0, m.index)}${m[1]} | ${text.slice(m.index + m[0].length)}` : null;
}

const clean = (question: string): string =>
  fold(question)
    .replace(/[^\p{L}\p{N}&.'()/ -]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .replace(/^(?:please |can you |could you )*(?:tell|show|give) (?:me|us) /, "show ");

interface Part {
  kind?: string;
  product?: string;
  area?: string;
  state?: PinState;
  unused: string[];
}

/** What a stretch of a question says about places: the kind, the mineral, where, and whether they work. */
function readPart(text: string, v: Vocab): Part {
  let rest = ` ${text} `;
  const out: Part = { unused: [] };

  // A nation first: countriesIn reads England as the United Kingdom, which is a different question.
  for (const n of [...v.nations].sort((a, b) => b.length - a.length)) {
    const left = take(rest, fold(n));
    if (left === null) continue;
    out.area = n;
    rest = left;
    break;
  }
  if (!out.area) {
    const byFold = new Map(v.countries.map((c) => [fold(c), c]));
    const found = countriesIn(rest, [...byFold.keys()])[0];
    if (found) {
      out.area = byFold.get(found.label);
      // Take out as many words as the name has: its own, or another spelling, which is one word or a known two.
      const at = rest.slice(found.at).replace(/^the /, "");
      const full = fold(plain(found.label));
      const short = [full, "united states", "great britain", "ivory coast", "czech republic"].find((s) => at.startsWith(s)) ?? /^[\p{L}\p{N}.'-]+/u.exec(at)?.[0] ?? "";
      rest = `${rest.slice(0, found.at)} | ${at.slice(short.length)}`;
    }
  }

  const names: [string, string][] = [];
  for (const id of [...v.kinds.map((k) => k.id), "power"]) {
    const own = id === "power" ? [] : [label(id, v)];
    for (const n of new Set([...(NOUNS.get(id) ?? []), ...own])) {
      const f = fold(n);
      names.push([f, id], [f.endsWith("y") ? `${f.slice(0, -1)}ies` : `${f}s`, id]);
    }
  }
  names.sort((a, b) => b[0].length - a[0].length);
  for (const [name, id] of names) {
    const left = take(rest, name);
    if (left === null) continue;
    out.kind = id;
    rest = left;
    break;
  }

  if (out.kind && HAS_PRODUCT.has(out.kind)) {
    for (const p of [...v.products].sort((a, b) => b.length - a.length)) {
      const f = fold(p);
      // "Iron ore" is what an iron mine digs.
      const left = take(rest, f) ?? (/ ore$/.test(f) ? take(rest, f.slice(0, -4)) : null);
      if (left === null) continue;
      out.product = p;
      rest = left;
      break;
    }
  }
  for (const [re, state] of STATES) {
    if (!re.test(rest)) continue;
    out.state = state;
    rest = rest.replace(re, " ");
    break;
  }
  out.unused = [...new Set(rest.split(/[^\p{L}\p{N}'-]+/u).filter((w) => w !== "" && !FILLER.has(w)))];
  return out;
}

const OWN = "(?:own|run|operate|control)";
const trimSubject = (s: string): string => s.trim().replace(/^the /, "").replace(/ (?:in total|today|now|currently)$/, "");
/** "Who owns the most copper mines" asks for a ranking, which nothing here can give. */
const RANKING = /^(?:the )?(?:most|biggest|largest|oldest|newest|smallest|top)\b/;

/** The question as fixed fields, or null when it is not one of the kinds asked here. */
export function parse(question: string, v: Vocab): Query | null {
  const t = clean(question);
  if (t === "") return null;
  let m: RegExpExecArray | null;
  const about = (ask: AskKind, subject: string, part = "", within?: number): Query | null => {
    const s = trimSubject(subject);
    if (s === "" || RANKING.test(s)) return null;
    const p = readPart(part, v);
    return { ask, subject: s, unused: p.unused, ...(p.kind ? { kind: p.kind } : {}), ...(p.product ? { product: p.product } : {}), ...(p.area ? { area: p.area } : {}), ...(p.state ? { state: p.state } : {}), ...(within ? { within } : {}) };
  };

  if ((m = /^(.*?)\b(?:nearest|closest)\b(.*?)\bto\b (.+)$/.exec(t))) return about("near", m[3], `${m[1]} ${m[2]}`);
  if ((m = /^(.*?)\bwithin (\d+) ?(?:km|kilomet(?:re|er)s?) of (.+)$/.exec(t))) return about("near", m[3], m[1], Number(m[2]));
  if ((m = /^(.*?)\b(?:near(?: to)?|close to|nearby) (.+)$/.exec(t))) return about("near", m[2], m[1]);

  if ((m = /^who (?:else |also |currently |ultimately |really )*(?:owns|own|owned|runs|run|operates|operate|controls|control)(?: (?:or|and) (?:owns|runs|operates|controls))? (.+)$/.exec(t))) return about("owner", m[1]);
  if ((m = /^who (?:is|are|was) (.+) (?:owned|run|operated|controlled) by$/.exec(t))) return about("owner", m[1]);
  if ((m = /^(?:who (?:is|are) |what is |show )?(?:the )?(?:owner|operator)s? of (.+)$/.exec(t))) return about("owner", m[1]);

  if ((m = new RegExp(`^what (?:else )?(?:do|does|did) (.+?) (?:also )?${OWN}(?: (?:or|and) ${OWN})?(?: in (.+))?$`).exec(t))) return about("holds", m[1], m[2]);
  if ((m = new RegExp(`^(?:which|what|how many) (.+?) (?:do|does|did) (.+?) (?:also )?(?:${OWN}|have)(?: (?:or|and) ${OWN})?(?: in (.+))?$`).exec(t))) return about("holds", m[2], `${m[1]} | ${m[3] ?? ""}`);
  if ((m = /^(.*?)\b(?:owned|run|operated|controlled) by (.+?)(?: in (.+))?$/.exec(t))) return about("holds", m[2], `${m[1]} | ${m[3] ?? ""}`);

  const count = /^(?:how many|(?:show )?(?:the )?(?:number|count) of|count)\b/.test(t);
  if (!count && /^(?:why|how|when|who|whose|is|does|do|did|was|were|can|should|will|explain|describe)\b/.test(t)) return null;
  const p = readPart(t, v);
  if (!p.kind) return null;
  const asked = count || /^(?:which|where|list|show|find)\b/.test(t) || /^what .*\b(?:are|in)\b/.test(t);
  // "Mine safety" and "port wine" are subjects, not lists.
  if (!asked && p.unused.length > 0) return null;
  return { ask: count ? "count" : "list", ...p };
}

/** The sentence for a set of fields; `parse` reads it back as the same fields. A part not chosen yet leaves it open. */
export function compose(q: Omit<Query, "unused">, v: Vocab): string {
  const thing = q.kind ? [q.state ? STATE_WORD[q.state] : "", q.product ? lowerFirst(q.product) : "", nounOf(q.kind, v, true)].filter(Boolean).join(" ") : "";
  const place = q.area ? ` in ${plain(q.area)}` : "";
  const subject = q.subject ?? "";
  switch (q.ask) {
    case "count":
      return `How many ${thing || "…"}${place}?`;
    case "list":
      return `Which ${thing || "…"} are ${q.area ? place.trim() : "there"}?`;
    case "owner":
      return subject ? `Who owns ${subject}?` : "Who owns ";
    case "holds":
      return subject ? (thing ? `Which ${thing} does ${subject} own${place}?` : `What does ${subject} own${place}?`) : "What does ";
    case "near":
      if (!subject) return thing ? `Which ${thing} are near ` : "What is near ";
      return q.within ? `${thing ? `Which ${thing} are` : "What is"} within ${q.within} km of ${subject}?` : `${thing ? `Which ${thing} are` : "What is"} near ${subject}?`;
  }
}

// ── Answering ─────────────────────────────────────────────────────────────

export interface Found {
  pin: Pin;
  /** What to say beside it: "12 km away". */
  why?: string;
}

export interface Answer {
  headline: string;
  lines: string[];
  /** What the vault does not hold, so a gap reads as a gap. */
  unknown: string[];
  places: Found[];
  /** `values` are for the bars, where a row's text is not a plain number. */
  table?: { head: [string, string]; rows: [string, string][]; values?: number[] };
}

const n = (x: number): string => x.toLocaleString("en-GB");
const count = (x: number, one: string, many: string): string => `${n(x)} ${x === 1 ? one : many}`;
const and = (list: string[]): string => (list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

const LINK = /^\[\[(?:[^\]|]*\/)?([^\]|/]*)(?:\|([^\]]*))?\]\]$/;

/** The names in a property, as text or as links; several in one text are parted by semicolons. */
function namesAt(fm: Record<string, unknown> | undefined, keys: string[]): string[] {
  const out: string[] = [];
  for (const k of keys) {
    for (const x of [fm?.[k]].flat()) {
      if (typeof x !== "string") continue;
      for (const part of x.split(";")) {
        const link = LINK.exec(part.trim());
        const name = (link ? link[2] || link[1] : part).trim();
        if (name !== "" && !out.includes(name)) out.push(name);
      }
    }
  }
  return out;
}
export const ownersOf = (fm: Record<string, unknown> | undefined): string[] => namesAt(fm, ["Owner", "Owners"]);
export const operatorsOf = (fm: Record<string, unknown> | undefined): string[] => namesAt(fm, ["Operators", "Operator"]);

export function productsOf(pin: Pin): string[] {
  const out = (pin.fields.get("Products") ?? []).map((v) => v.label);
  for (const t of pin.tags) {
    const m = /^(?:Mine|Processing)\/([^/]+)/.exec(t);
    if (m) out.push(m[1].replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"));
  }
  return out;
}

const statusOf = (pin: Pin): string => {
  const s = pin.frontmatter?.Status ?? pin.frontmatter?.status;
  return typeof s === "string" ? s.trim() : "";
};
const countriesOf = (pin: Pin): string[] => (pin.fields.get("Country") ?? []).map((c) => c.label);

/** Whether a pin is of the kind, mineral, area and state asked for. */
export function matcher(q: Partial<Query>, v: Vocab): (pin: Pin) => boolean {
  const ids = q.kind ? new Set(idsOf(q.kind)) : null;
  const product = q.product ? fold(q.product) : null;
  const nation = q.area !== undefined && v.nations.includes(q.area) ? q.area : null;
  const country = q.area !== undefined && !nation ? norm(q.area) : null;
  return (pin) => {
    if (ids ? !ids.has(pin.category) : pin.category === "country") return false;
    if (country !== null && !countriesOf(pin).some((c) => norm(c) === country)) return false;
    if (nation !== null && pin.frontmatter?.Nation !== nation) return false;
    if (product !== null && !productsOf(pin).some((p) => fold(p) === product)) return false;
    if (q.state) {
      if (recordedState(statusOf(pin)) !== q.state) return false;
    }
    return true;
  };
}

const thingOf = (q: Partial<Query>, v: Vocab, many: boolean): string =>
  [q.state ? STATE_WORD[q.state] : "", q.product ? lowerFirst(q.product) : "", q.kind ? nounOf(q.kind, v, many) : many ? "places" : "place"].filter(Boolean).join(" ");

const leftOut = (q: Query): string[] => (q.unused.length ? [`I didn't use ${and(q.unused.map((w) => `“${w}”`))} from your question, so this may not be exactly what you asked.`] : []);

/** What is missing from a set of places, said once for all of them. */
function gapsOf(found: Pin[], q: Partial<Query>): string[] {
  const total = found.length;
  const lacking = (missing: number, what: string): string =>
    total === 1 ? `It has no ${what}` : missing === total ? `None of the ${n(total)} has a ${what}` : `${n(missing)} of the ${n(total)} ${missing === 1 ? "has" : "have"} no ${what}`;
  const out: string[] = [];
  const noOwner = found.filter((p) => !ownersOf(p.frontmatter).length && !operatorsOf(p.frontmatter).length).length;
  if (noOwner) out.push(`${lacking(noOwner, "recorded owner or operator")}.`);
  const noStatus = q.state ? 0 : found.filter((p) => recordedState(statusOf(p)) === "unknown").length;
  if (noStatus) out.push(`${lacking(noStatus, "clear status")}, so ${total === 1 ? "it" : "some"} may be closed or only planned.`);
  const low = found.filter((p) => p.frontmatter?.Confidence === "Very Low").length;
  if (low) out.push(`${count(low, "position is", "positions are")} marked very low confidence by the source.`);
  return out;
}

const byName = (a: Pin, b: Pin): number => Number(a.data ?? false) - Number(b.data ?? false) || a.title.localeCompare(b.title);

/** "How many" and "which". */
export function countAnswer(q: Query, pins: Pin[], v: Vocab): Answer {
  const found = pins.filter(matcher(q, v)).sort(byName);
  const where = q.area ? ` in ${withThe(q.area)}` : "";
  const unknown = leftOut(q);
  if (found.length === 0) {
    const everywhere = new Set(pins.filter(matcher({ kind: q.kind }, v)).flatMap(countriesOf).map(norm));
    const nation = q.area !== undefined && v.nations.includes(q.area);
    const covered = q.area === undefined || nation || everywhere.has(norm(q.area));
    unknown.push(
      covered
        ? "That means none is listed, not that there are none."
        : `Its ${nounOf(q.kind!, v, true)} cover ${count(everywhere.size, "country", "countries")}, and ${withThe(q.area!)} isn't one of them. So this may be a gap in the data, not a real absence.`
    );
    return { headline: `Atlas lists no ${thingOf(q, v, true)}${where}.`, lines: [], unknown, places: [] };
  }
  const lines: string[] = [];
  let working = "";
  if (!q.state) {
    const states = { built: 0, planned: 0, gone: 0, unknown: 0 };
    for (const p of found) states[recordedState(statusOf(p))]++;
    const bits = [states.built && `${n(states.built)} working`, states.planned && `${n(states.planned)} planned`, states.gone && `${n(states.gone)} closed, refused or cancelled`].filter((b): b is string => !!b);
    if (bits.length) lines.push(`Recorded as: ${and(bits)}.`);
    // Planning records list what was refused as well as what was built, so the total alone would mislead.
    // "None working" would mislead where some have no clear status: most of France's reactors have none.
    if (states.planned + states.gone > 0 && (states.built || !states.unknown)) working = `, ${states.built ? n(states.built) : "none"} of them recorded as working`;
  }
  unknown.push(...gapsOf(found, q), "Atlas only holds what its sources list, so the real number may differ.");
  let table: Answer["table"];
  if (!q.area) {
    const per = new Map<string, number>();
    for (const p of found) for (const c of countriesOf(p).slice(0, 1)) per.set(plain(c), (per.get(plain(c)) ?? 0) + 1);
    if (per.size > 1) table = { head: [`Most listed, of ${n(per.size)} countries`, "Places"], rows: [...per].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([c, x]) => [c, n(x)]) };
  }
  return { headline: `Atlas lists ${count(found.length, thingOf(q, v, false), thingOf(q, v, true))}${where}${working}.`, lines, unknown, places: found.map((pin) => ({ pin })), ...(table ? { table } : {}) };
}

/** Who owns or runs a place, or stands behind a company. */
export function ownerAnswer(title: string, fm: Record<string, unknown> | undefined, company: boolean, pin?: Pin): Answer {
  const places = pin ? [{ pin }] : [];
  if (company) {
    const parents = namesAt(fm, ["Parents", "Owner", "Owners"]);
    if (!parents.length) return { headline: `Atlas has no owner recorded for ${title}.`, lines: [], unknown: ["That may be a gap in the data."], places };
    return {
      headline: `Atlas records ${and(parents)} as ${parents.length === 1 ? "the parent" : "parents"} of ${title}.`,
      lines: [],
      unknown: ["Some recorded parents are investment firms that hold shares, which is not the same as control. Check before relying on this."],
      places,
    };
  }
  const own = ownersOf(fm), run = operatorsOf(fm);
  if (!own.length && !run.length) return { headline: `Atlas has no owner or operator recorded for ${title}.`, lines: [], unknown: ["Its source may not give one, so this is a gap rather than an answer."], places };
  const same = own.length === run.length && own.every((o) => run.includes(o));
  const lines = own.length && run.length && !same ? [`Run by ${and(run)}.`] : [];
  return {
    headline: own.length ? `Atlas records ${and(own)} as the owner${own.length === 1 ? "" : "s"} of ${title}.` : `${title} is run by ${and(run)}. Atlas has no owner recorded for it.`,
    lines,
    unknown: own.length ? [own.length === 1 ? "Other part-owners may be missing, and shares are not shown here." : "Shares are not shown here."] : [],
    places,
  };
}

/** What a company owns or runs. `held` is every place that names it. */
export function holdsAnswer(q: Query, title: string, held: Pin[], v: Vocab): Answer {
  const found = held.filter(matcher({ ...q, subject: undefined }, v)).sort(byName);
  const where = q.area ? ` in ${withThe(q.area)}` : "";
  const unknown = [...leftOut(q), "Only its exact name and aliases are matched: places held through a subsidiary, or spelled another way, are missed.", ...(found.length ? ["Part-owned places count the same as wholly owned ones."] : [])];
  const rows = new Map<string, number>();
  if (!q.kind) for (const p of found) rows.set(p.category, (rows.get(p.category) ?? 0) + 1);
  return {
    headline: found.length ? `Atlas links ${count(found.length, thingOf(q, v, false), thingOf(q, v, true))}${where} to ${title}, as owner or operator.` : `Atlas links no ${thingOf(q, v, true)}${where} to ${title}.`,
    lines: [],
    unknown,
    places: found.map((pin) => ({ pin })),
    ...(rows.size > 1 ? { table: { head: ["Kind", "Places"], rows: [...rows].sort((a, b) => b[1] - a[1]).map(([k, x]): [string, string] => [capital(nounOf(k, v, x !== 1)), n(x)]) } } : {}),
  };
}

export function kmBetween(a: Coord, b: Coord): number {
  const r = Math.PI / 180;
  const x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(x)));
}

export const NEAR_KM = 50;
const NEAREST = 25;
const distance = (km: number): string => (km < 1 ? "under 1 km away" : `${km < 10 ? km.toFixed(1) : n(Math.round(km))} km away`);

/** What is around a place: everything within a distance, or the nearest of one kind. */
export function nearAnswer(q: Query, title: string, at: Pin, pins: Pin[], v: Vocab): Answer {
  const fits = matcher({ ...q, subject: undefined }, v);
  const all: { pin: Pin; km: number }[] = [];
  const within = q.within ?? (q.kind ? Infinity : NEAR_KM);
  for (const pin of pins) {
    // One degree north is 111 km, so most of the world is passed over without the trigonometry.
    if (pin.path === at.path || Math.abs(pin.coord.lat - at.coord.lat) * 111 > within || !fits(pin)) continue;
    const km = kmBetween(at.coord, pin.coord);
    if (km <= within) all.push({ pin, km });
  }
  all.sort((a, b) => a.km - b.km);
  const found = q.kind && !q.within ? all.slice(0, NEAREST) : all;
  const unknown = [...leftOut(q), "Distances are straight lines, and being close does not mean one uses the other."];
  const places = found.map(({ pin, km }) => ({ pin, why: distance(km) }));
  if (!found.length) return { headline: `Atlas lists no ${thingOf(q, v, true)}${Number.isFinite(within) ? ` within ${n(within)} km of` : " to measure from"} ${title}.`, lines: [], unknown, places };
  if (q.kind && !q.within) return { headline: `The nearest ${thingOf(q, v, false)} to ${title} is ${found[0].pin.title}, ${distance(found[0].km)}.`, lines: [], unknown, places };
  const rows = new Map<string, number>();
  for (const { pin } of found) rows.set(pin.category, (rows.get(pin.category) ?? 0) + 1);
  return {
    headline: `Atlas lists ${count(found.length, thingOf(q, v, false), thingOf(q, v, true))} within ${n(within)} km of ${title}.`,
    lines: [],
    unknown,
    places,
    ...(rows.size > 1 ? { table: { head: ["Kind", "Places"], rows: [...rows].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, x]): [string, string] => [capital(nounOf(k, v, x !== 1)), n(x)]) } } : {}),
  };
}

// ── Finding the place or company a question names ─────────────────────────

const SUFFIX = / (?:(?:coal |copper |gold |iron ore )?mine|smelter|refinery|solar farm|wind farm|(?:nuclear |hydroelectric )?power (?:station|plant)|airport|data centre)$/;

/** How well a name in the vault is the one typed: 0 for no. Both already folded. */
export function nameFit(typed: string, name: string): number {
  if (!name.startsWith(typed)) {
    if (name === `port of ${typed}`) return 1;
    // An airport is known by the last part of its name: London Heathrow.
    return / airport$/.test(name) && name.replace(/(?: international)? airport$/, "").endsWith(` ${typed}`) ? 0.4 : 0;
  }
  if (name === typed) return 3;
  const bare = name.replace(/\s*\([^)]*\)\s*$/, "");
  if (bare === typed) return 2;
  return bare.replace(SUFFIX, "") === typed ? 1 : 0;
}
