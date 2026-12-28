// A country's figures on its map card, in the year the time slider stands at, or the latest.

import { bordersMoved, Country, figureAt, Figures, findCountry, gdpAt, inWords, measureOf, Point, stoodOver } from "./countryFigures";
import type BrewinAtlasPlugin from "./main";

export function drawCountryCard(el: HTMLElement, plugin: BrewinAtlasPlugin, name: string, year: number | undefined): void {
  el.addClass("brewin-atlas-popup-figures");
  // The card is drawn afresh with every step of the slider: once the figures are read, it is drawn without a flicker.
  const { ready } = plugin.countries;
  if (ready) fill(el, plugin, ready, name, year);
  else void plugin.countries.get().then((f) => f && fill(el, plugin, f, name, year));
}

function fill(el: HTMLElement, plugin: BrewinAtlasPlugin, f: Figures, name: string, year: number | undefined): void {
  const c = findCountry(f, name);
  if (!c) return;
  const at = year ?? new Date().getFullYear();
  const row = (label: string, p: Point, money: boolean, unit = ""): void => {
    const s = f.sources.get(p.source);
    const r = el.createDiv({ cls: "brewin-atlas-popup-row" });
    r.createSpan({ cls: "brewin-atlas-popup-key", text: label });
    const v = r.createSpan({ cls: "brewin-atlas-popup-values" });
    v.createSpan({ cls: "brewin-atlas-popup-figure", text: inWords(p.value, money) });
    v.createSpan({ text: ` in ${p.year <= 0 ? "year 1" : p.year}${s?.estimate ? ", estimate" : ""}` });
    v.createDiv({ cls: "brewin-atlas-popup-from", text: [unit, s?.name.split(/,| \(/)[0] ?? p.source].filter(Boolean).join(" · ") });
  };
  const people = figureAt(c, "pop", at), gdp = gdpAt(c, "total", at), each = gdpAt(c, "person", at);
  if (people) row("Population", people, false);
  if (gdp) row("GDP", gdp.point, true, measureOf(gdp.id).unit);
  if (each) row("Per person", each.point, true, measureOf(each.id).unit);
  const note = (text: string): unknown => el.createDiv({ cls: "brewin-atlas-popup-from", text });
  if (!people && !gdp) note(`No population or GDP figure for ${at}.`);
  else if (!gdp) note("No GDP figure for then.");
  if (year !== undefined && bordersMoved(at) && (people || gdp)) note(bordersNote(f, c, at));
  const go = el.createEl("button", { cls: "brewin-atlas-popup-compare", text: "Compare countries" });
  go.addEventListener("click", () => void plugin.openCountries(c.code, year));
}

/** Whose land the figures are for, and the state that held it, when it is one Atlas has figures for. */
function bordersNote(f: Figures, c: Country, year: number): string {
  const over = stoodOver(f, c, year).flatMap((x) => {
    const p = figureAt(x, "pop", year);
    return p ? [`${x.name}: ${inWords(p.value, false)} people`] : [];
  });
  return `Population is for today's borders.${over.length ? ` ${over.join("; ")}.` : ""}`;
}
