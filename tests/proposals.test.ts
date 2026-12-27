import { strict as assert } from "node:assert";
import { test } from "node:test";

import { applyChange, currentOf, Known, Named, Names, propose, provenanceOf } from "../src/proposals";

const named = (title: string, kind: Named["kind"]): Named => ({ path: `${title}.md`, title, kind });
const names = new Names([
  named("Glencore", "organisation"), named("Gecamines", "organisation"), named("Kamoto Mine", "place"),
  named("Mutanda", "place"), named("Chile", "country"),
]);
const known: Known = { current: (p) => (p === "Kamoto Mine.md" ? ["Gecamines"] : []), status: (p) => (p === "Mutanda.md" ? "Operating" : null) };
const read = (text: string) => propose({ path: "a.md", date: "2026-11-12", text }, names, known);

test("a full purchase proposes the owner, the end of the old one and an event", () => {
  const [p] = read("Glencore has acquired the Kamoto Mine.");
  assert.deepEqual(p.changes.map((c) => c.kind), ["relation", "close", "event"]);
});

test("a share leaves the other owners, and hedged or future talk proposes nothing", () => {
  const [p] = read("Glencore acquires a 40% stake in Kamoto Mine.");
  assert.deepEqual(p.changes.map((c) => c.kind), ["relation", "event"]);
  assert.equal(p.changes[0].kind === "relation" && p.changes[0].stake, 0.4);
  for (const t of ["Glencore may buy Kamoto Mine.", "Glencore agreed to acquire Kamoto Mine.", "Glencore will close Mutanda.", "Glencore acquired assets in Chile."]) {
    assert.deepEqual(read(t), [], t);
  }
});

test("closures change status; an unchanged status does not", () => {
  assert.equal(read("Mutanda has ceased production.")[0].changes[0].kind, "status");
  assert.deepEqual(read("Glencore says Mutanda is commissioned.").flatMap((p) => p.changes).map((c) => c.kind), []);
});

test("an approved purchase keeps the old owner with an end date", () => {
  const fm: Record<string, unknown> = { Owner: "Gecamines", source: "https://old" };
  const by = provenanceOf({ url: "https://new", source: null, link: "[[a]]" });
  for (const c of read("Glencore bought Kamoto Mine.")[0].changes) if (c.kind !== "event") applyChange(fm, c, by, () => "[[Glencore]]");
  assert.equal(fm.Owner, "[[Glencore]]");
  assert.deepEqual(currentOf(fm, "owned-by"), ["Glencore"]);
  assert.deepEqual(fm.relations, [
    { type: "owned-by", target: "[[Glencore]]", from: "2026-11-12", to: null, source: "https://new", trust: "sourced" },
    { type: "owned-by", target: "Gecamines", to: "2026-11-12", source: "https://new", trust: "sourced" },
  ]);
});

test("a status change is dated, and a made-up article stays unverified", () => {
  const fm: Record<string, unknown> = { Status: "Operating", source: "https://old" };
  const by = provenanceOf({ url: "https://x", source: "model-generated 2026-08-08", link: "[[a]]" });
  applyChange(fm, { kind: "status", note: "m", value: "Closed", date: "2026-11" }, by, String);
  assert.equal(fm.Status, "Closed");
  assert.deepEqual(fm.history, [
    { field: "Status", value: "Operating", from: null, to: "2026-11", source: "https://old" },
    { field: "Status", from: "2026-11", to: null, source: "model-generated 2026-08-08", trust: "unverified" },
  ]);
});

test("a station is found by the name a headline would use", () => {
  const n = new Names([named("Sizewell B Nuclear Power Station", "place")]);
  assert.equal(n.in("Sizewell B has closed.").length, 1);
});

const wider = new Names([
  named("Kamoto Mine", "place"), named("Mutanda", "place"), named("Sizewell", "place"), named("Chile", "country"), named("Ghana", "country"),
  named("Glencore", "organisation"), named("Lithium", "commodity"), named("Copper", "commodity"),
]);
const sized: Known = {
  current: () => [],
  status: () => null,
  size: (p) => (p === "Sizewell.md" ? { field: "MW", size: 1198, unit: "MW" } : p === "Mutanda.md" ? { field: "Production Mt", size: 0.2, unit: "Mt" } : null),
};
const changes = (text: string) => propose({ path: "a.md", date: "2026-12-20", text }, wider, sized).flatMap((p) => p.changes);
const events = (text: string) => changes(text).flatMap((c) => (c.kind === "event" ? [c.event] : []));

const yes: [string, string][] = [
  ["policy", "Chile bans exports of raw lithium."],
  ["policy", "Ghana has imposed a tariff on cement."],
  ["price-shock", "Lithium prices surge 14% in a week."],
  ["price-shock", "The copper price fell by 11.5 per cent on Friday."],
  ["reopened", "Kamoto Mine has reopened after the flood."],
  ["reopened", "Glencore restarts Mutanda."],
  ["election", "Ghana held a general election."],
  ["election", "Chile's opposition wins presidential election."],
  ["leader-change", "A new leader was sworn in as president of Ghana."],
  ["leader-change", "Chile's prime minister resigns as prime minister."],
];
const no: [string, string][] = [
  ["policy", "Chile plans to ban exports of lithium."],
  ["policy", "Ghana denies it has imposed a tariff."],
  ["policy", "Chile threatens to impose tariffs."],
  ["price-shock", "Lithium prices rose 4% this week."],
  ["price-shock", "Lithium production fell 20%."],
  ["price-shock", "Copper prices may fall 15%."],
  ["reopened", "Kamoto Mine may reopen."],
  ["reopened", "Kamoto Mine is set to reopen."],
  ["reopened", "Glencore denies it has restarted Mutanda."],
  ["election", "Ghana election campaign begins."],
  ["election", "Glencore held a board election in Ghana."],
  ["election", "Chile will hold an election."],
  ["leader-change", "Ghana's president could step down."],
  ["leader-change", "Calls for Chile's leader to resign as president."],
  ["leader-change", "He resigned as president of Glencore in Ghana."],
];

test("each new kind of event is read when it has happened", () => {
  for (const [kind, text] of yes) assert.deepEqual(events(text), [kind], text);
});

test("talk, plans and denials make no event", () => {
  for (const [kind, text] of no) assert.ok(!events(text).includes(kind), text);
});

test("an event is dated by the sentence, or else it was only announced when published", () => {
  const [dated] = changes("Ghana held a general election on 7 December.");
  assert.equal(dated.date, "2026-12-07");
  assert.ok(dated.kind === "event" && dated.announced === undefined);
  const [last] = changes("Ghana held a general election on December 31.");
  assert.equal(last.date, "2025-12-31");
  const [undated] = changes("Ghana held a general election.");
  assert.ok(undated.kind === "event" && undated.date === "2026-12-20" && undated.announced === "2026-12-20");
});

test("capacity and output are read only with the place, the figure and the note's own unit", () => {
  for (const [text, value] of [["Sizewell capacity rises to 1,250 MW.", 1250], ["Sizewell has been uprated to 1,300 megawatts.", 1300], ["Mutanda produced 0.3 million tonnes of copper.", 0.3], ["Output at Mutanda is 0.25 Mt.", 0.25]] as const) {
    const [c] = changes(text).filter((x) => x.kind === "value");
    assert.ok(c?.kind === "value" && c.value === value, text);
  }
  for (const text of [
    "Sizewell capacity rises to 1.3 GW.", "Sizewell adds capacity of 200 MW.", "Sizewell capacity is 1,198 MW.",
    "Mutanda produced 0.1 million tonnes in the third quarter.", "Kamoto Mine capacity rises to 500 MW.",
    "Sizewell capacity rises to 1,250 MW from 1,198 MW.", "Sizewell and Mutanda capacity rises to 1,250 MW.",
  ]) assert.deepEqual(changes(text).filter((x) => x.kind === "value"), [], text);
});

test("an approved figure replaces the old one, which is kept", () => {
  const fm: Record<string, unknown> = { MW: 1198, source: "https://old" };
  applyChange(fm, { kind: "value", note: "m", field: "MW", value: 1250, unit: "MW", date: "2026-12-20" }, provenanceOf({ url: "https://x", source: null, link: "[[a]]" }), String);
  assert.equal(fm.MW, 1250);
  assert.deepEqual((fm.history as { value?: number; to: string | null }[]).map((h) => [h.value, h.to]), [[1198, "2026-12-20"], [undefined, null]]);
});

test("a country's initials name it only in capitals, and not as money", () => {
  const both = new Names([named("United States (US)", "country"), named("China", "country")]);
  const found = (s: string) => both.in(s).map((m) => m.named.title);
  assert.deepEqual(found("US and China talk."), ["United States (US)", "China"]);
  assert.deepEqual(found("The U.S. acted."), ["United States (US)"]);
  assert.deepEqual(found("Tell us about it. Us too."), []);
  assert.deepEqual(found("A US$59 million grant."), []);
});

test("bans by courts and governments, and trade truces carried on, are policy", () => {
  const world = new Names([named("Netherlands", "country"), named("China", "country"), named("United States (US)", "country"), named("Pakistan", "country")]);
  const policy = (text: string) => propose({ path: "a.md", date: "2026-12-20", text }, world, sized).some((p) => p.changes.some((c) => c.kind === "event" && c.event === "policy"));
  for (const t of [
    "The district court in Amsterdam, Netherlands, bans sales of smart glasses in the country.",
    "Pakistan security closes an office following the government's order to ban its operations.",
    "China bans social media for children.",
    "US and China extend trade truce to July.",
    "US China trade truce extended.",
  ]) assert.ok(policy(t), t);
  for (const t of [
    "Police in Pakistan arrest members of a banned group, government says.",
    "Pakistan government says banned outfit claimed the attack.",
    "US and China have agreed to extend their trade truce.",
    "Gambling firms in China to be banned by the government.",
    "A court in China could ban the app.",
    "Netherlands Christmas ban angers China.",
  ]) assert.ok(!policy(t), t);
});
