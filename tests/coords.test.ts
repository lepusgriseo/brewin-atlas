import assert from "node:assert/strict";
import test from "node:test";

import {
  centroid,
  distanceMetres,
  formatCoord,
  parseCoord,
  suggestDecimalFix,
} from "../src/coords";

test("parses the bare form, which is how 186 of the notes are written", () => {
  const r = parseCoord("30.633578551143717,122.06588357069853");
  assert.equal(r.ok, true);
  assert.deepEqual(r.ok && r.coord, { lat: 30.633578551143717, lon: 122.06588357069853 });
});

test("parses the quoted form identically — the quotes never reach us", () => {
  const bare = parseCoord("50.7670012470376,0.2916532180305343");
  const quoted = parseCoord('50.7670012470376,0.2916532180305343');
  assert.deepEqual(bare, quoted);
});

test("parses negative and space-padded values", () => {
  assert.deepEqual(parseCoord("-34.834471, 138.59"), {
    ok: true,
    coord: { lat: -34.834471, lon: 138.59 },
  });
});

test("parses the array form Obsidian's own Maps plugin writes", () => {
  assert.deepEqual(parseCoord([51.5, -0.08]), { ok: true, coord: { lat: 51.5, lon: -0.08 } });
});

test("tells an unfilled key apart from a missing one", () => {
  // Both are 'no pin', but the health panel words them differently.
  assert.deepEqual(parseCoord(undefined), { ok: false, reason: "absent", raw: "" });
  assert.deepEqual(parseCoord(""), { ok: false, reason: "empty", raw: "" });
  assert.deepEqual(parseCoord("   "), { ok: false, reason: "empty", raw: "" });
});

test("a lone number is malformed, not a latitude", () => {
  // `location: 51.5` is valid YAML and arrives as a number. It is still not a place.
  assert.equal(parseCoord(51.5).ok, false);
  assert.equal(parseCoord("51.5").ok, false);
});

test("rejects trailing junk rather than silently taking the leading digits", () => {
  // parseFloat would return 12 here. Number() returns NaN, which is the behaviour we want.
  const r = parseCoord("12abc,5");
  assert.deepEqual(r, { ok: false, reason: "malformed", raw: "12abc,5" });
});

test("rejects coordinates that are not on Earth, and says so specifically", () => {
  assert.equal(parseCoord("91,0").ok, false);
  assert.deepEqual(parseCoord("0,181"), { ok: false, reason: "out-of-range", raw: "0,181" });
});

test("keeps the raw text so the health panel can quote it back", () => {
  const r = parseCoord("nonsense");
  assert.equal(r.ok, false);
  assert.equal(!r.ok && r.raw, "nonsense");
});

test("round-trips through formatCoord without gaining trailing zeros", () => {
  assert.equal(formatCoord({ lat: 52.5, lon: -0.8 }), "52.5,-0.8");
  const r = parseCoord(formatCoord({ lat: 51.513909941168606, lon: -0.08837534517691016 }));
  assert.equal(r.ok, true);
  // Written at centimetre precision, so it is close but deliberately not bit-identical.
  assert.ok(r.ok && Math.abs(r.coord.lat - 51.513909941168606) < 1e-7);
});

test("distance is roughly right between two known ports", () => {
  // Bank of England to Camilla's Bookshop, Eastbourne — about 90 km.
  const d = distanceMetres(
    { lat: 51.513909941168606, lon: -0.08837534517691016 },
    { lat: 50.7670953825566, lon: 0.2783944111160297 }
  );
  assert.ok(d > 85_000 && d < 95_000, `expected ~90km, got ${Math.round(d / 1000)}km`);
});

test("centroid averages, and refuses an empty group", () => {
  assert.equal(centroid([]), null);
  assert.deepEqual(centroid([{ lat: 0, lon: 0 }, { lat: 10, lon: 20 }]), { lat: 5, lon: 10 });
});

// ── Recovering the three corrupted longitudes found in the vault ───────────────

test("suggests the dropped decimal point for LA PLATA", () => {
  // Stored as -34.851,-578845; the port is at about -57.88 E.
  const fix = suggestDecimalFix("-34.851,-578845");
  assert.ok(fix);
  assert.equal(fix.lat, -34.851);
  assert.ok(Math.abs(fix.lon - -57.8845) < 1e-9, `got ${fix?.lon}`);
});

test("suggests the dropped decimal point for PUERTO MADRYN", () => {
  const fix = suggestDecimalFix("-42.76667,-6503333");
  assert.ok(fix);
  assert.ok(Math.abs(fix.lon - -65.03333) < 1e-9, `got ${fix?.lon}`);
});

test("rescues Prudhoe Bay's magnitude even though its sign was lost too", () => {
  // Stored as 70.1824,1484357. The field is at -148.4357; the magnitude is recoverable, the
  // sign is not, so the panel offers a correction the user still has to eyeball.
  const fix = suggestDecimalFix("70.1824,1484357");
  assert.ok(fix);
  assert.equal(fix.lat, 70.1824);
  assert.ok(Math.abs(Math.abs(fix.lon) - 148.4357) < 1e-9, `got ${fix?.lon}`);
});

test("offers nothing for values that are merely absent or malformed", () => {
  assert.equal(suggestDecimalFix(""), null);
  assert.equal(suggestDecimalFix("nonsense"), null);
  assert.equal(suggestDecimalFix("51.5,-0.08"), null);
});
