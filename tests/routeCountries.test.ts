import assert from "node:assert/strict";
import test from "node:test";

import { countriesOf, countryKeys, CountryLookup, pinCountries, routesInCountries } from "../src/routeCountries";
import { parseRoutes, Route } from "../src/routes";
import { LinkValue, Pin } from "../src/types";

const UK = "united kingdom (uk)";
const route = (id: string, more: Partial<Route> = {}): Route => ({ id, name: id, note: null, status: null, colour: "#000", parts: [], offshore: [], type: null, ...more });
const link = (label: string, path: string | null = null): LinkValue => ({ key: label.toLowerCase(), label, path });
const pin = (path: string, fields: Record<string, LinkValue[]>): Pin => ({ path, title: path, coord: { lat: 0, lon: 0 }, category: "port", tags: [], fields: new Map(Object.entries(fields)) });
const look = (notes: Record<string, unknown> = {}, pins: Pin[] = []): CountryLookup => ({ ofNote: (p) => countryKeys(notes[p]), ...pinCountries(pins) });
const ids = (rs: Route[]) => rs.map((r) => r.id);

test("a country is the same key as a link, a list of links or plain text", () => {
  assert.deepEqual(countryKeys("[[United Kingdom (UK)]]"), [UK]);
  assert.deepEqual(countryKeys(["[[Norway]]", "[[05/United Kingdom (UK)|the UK]]", 3, ""]), ["norway", "05/united kingdom (uk)"]);
  assert.deepEqual(countryKeys("United Kingdom (UK)"), [UK]);
  assert.deepEqual(countryKeys(undefined), []);
});

test("cables and pipelines stay when their note names the chosen country, among others or alone", () => {
  const l = look({ "a.md": ["[[Norway]]", "[[United Kingdom (UK)]]"], "b.md": ["[[Norway]]", "[[Denmark]]"], "c.md": "[[United Kingdom (UK)]]" });
  const routes = [route("a", { note: "a.md" }), route("b", { note: "b.md" }), route("c", { note: "c.md" })];
  assert.deepEqual(ids(routesInCountries(routes, new Set([UK]), l)), ["a", "c"]);
  assert.deepEqual(ids(routesInCountries(routes, new Set([UK, "denmark"]), l)), ["a", "b", "c"]);
});

test("with no country chosen every route is left alone, unknown ones included", () => {
  const routes = [route("lane"), route("a", { note: "a.md" })];
  assert.equal(routesInCountries(routes, undefined, look()), routes);
  assert.equal(routesInCountries(routes, new Set(), look()), routes);
});

test("a route nothing gives a country for belongs to none", () => {
  assert.deepEqual(routesInCountries([route("lane"), route("x", { note: "missing.md" })], new Set([UK]), look()), []);
});

test("an airline route belongs to the countries of both its airports", () => {
  const pins = [pin("LHR.md", { Country: [link("United Kingdom (UK)")] }), pin("JFK.md", { Country: [link("United States (US)")] }), pin("CDG.md", { Country: [link("France")] })];
  const routes = [route("LHR-JFK", { ends: ["LHR.md", "JFK.md"] }), route("JFK-LHR", { ends: ["JFK.md", "LHR.md"] }), route("CDG-JFK", { ends: ["CDG.md", "JFK.md"], region: "United Kingdom (UK)" })];
  assert.deepEqual(ids(routesInCountries(routes, new Set([UK]), look({}, pins))), ["LHR-JFK", "JFK-LHR"]);
});

test("a trade route belongs to the countries of the ports that name it", () => {
  const pins = [pin("Felixstowe.md", { Country: [link("United Kingdom (UK)")], "Shipping routes": [link("Asia-Europe", "asia.md")] }), pin("Santos.md", { Country: [link("Brazil")], "Shipping routes": [link("Ore", "ore.md")] })];
  const routes = [route("asia", { note: "asia.md" }), route("ore", { note: "ore.md" })];
  assert.deepEqual(ids(routesInCountries(routes, new Set([UK]), look({}, pins))), ["asia"]);
});

test("railway track with no note goes by its facts, then by the country its file is for", () => {
  const l = look();
  assert.deepEqual(countriesOf(route("de", { facts: [["Kind", "Tram"], ["Country", "Germany"]], region: "Austria" }), l), ["germany"]);
  assert.deepEqual(countriesOf(route("gb", { facts: [["Kind", "National network"]], region: "United Kingdom (UK)" }), l), [UK]);
});

test("parseRoutes keeps the country a file is for, and leaves it out when there is none", () => {
  const text = JSON.stringify({ features: [{ properties: { id: "w1" }, geometry: { type: "LineString", coordinates: [[0, 51], [1, 52]] } }] });
  assert.equal(parseRoutes(text, "United Kingdom (UK)")[0].region, "United Kingdom (UK)");
  assert.equal("region" in parseRoutes(text)[0], false);
});
