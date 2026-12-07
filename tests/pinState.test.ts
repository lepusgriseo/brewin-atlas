import assert from "node:assert/strict";
import test from "node:test";

import { cardDetails, pinState } from "../src/pinState";

test("a pin is built unless its status says otherwise", () => {
  for (const s of [undefined, "", "Operational", "Active", "In service"]) assert.equal(pinState(s), "built", String(s));
});

test("anything not yet operating is planned, including what is being built", () => {
  for (const s of ["Planned", "Under Construction", "Awaiting Construction", "Application Submitted", "Consented", "Appeal Lodged", "Proposed"]) {
    assert.equal(pinState(s), "planned", s);
  }
});

test("refused, withdrawn, lapsed and removed schemes are gone — even when the words overlap with planning", () => {
  for (const s of ["Application Refused", "Appeal Refused", "Application Withdrawn", "Abandoned", "Planning Permission Expired", "Decommissioned", "Revised", "Closed"]) {
    assert.equal(pinState(s), "gone", s);
  }
});

test("a plant OSM marks disused, or a reactor shut down or mothballed, is gone", () => {
  // Four solar notes carried "Disused" and were drawn as working farms.
  for (const s of ["Disused", "Mothballed", "Permanently shut down", "Shutdown", "Idle", "Idled"]) assert.equal(pinState(s), "gone", s);
});

test("a battery's card shows its storage beside its power", () => {
  assert.deepEqual(cardDetails({ MW: 100, MWh: 200, Status: "Operational" }), [
    ["Status", "Operational"],
    ["Capacity", "100 MW"],
    ["Storage", "200 MWh"],
  ]);
});

test("a card lists the plain facts in a fixed order, with units", () => {
  assert.deepEqual(cardDetails({ Operator: "RWE", MW: 1218, Status: "Operational", Turbines: 87, Country: [{}] }), [
    ["Status", "Operational"],
    ["Capacity", "1,218 MW"],
    ["Turbines", "87"],
    ["Operator", "RWE"],
  ]);
  assert.deepEqual(cardDetails(undefined), []);
  assert.deepEqual(cardDetails({ MW: 2.35 }), [["Capacity", "2.4 MW"]]);
});

test("a chokepoint's card shows its traffic and the oil through it", () => {
  assert.deepEqual(cardDetails({ "Ships a year": 32496, "Tankers a year": 19540, "Oil million bpd": 20.7 }), [
    ["Ships a year", "32,496"],
    ["Tankers a year", "19,540"],
    ["Oil", "20.7 million barrels a day"],
  ]);
});

test("a year on a card has no thousands comma", () => {
  assert.deepEqual(cardDetails({ Opened: 1971, Closed: 2004, MW: 1200 }), [["Capacity", "1,200 MW"], ["Opened", "1971"], ["Closed", "2004"]]);
});
