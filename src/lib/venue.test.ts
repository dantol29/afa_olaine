import assert from "node:assert/strict";
import { test } from "node:test";

import { isSameVenue, mapsSearchUrl, normalizeVenue, venueLocationText } from "./venue";

test("ignores case, punctuation, quotes and spacing", () => {
  assert.equal(normalizeVenue("  Olaines  Pilsētas stadions. "), "olaines pilsētas stadions");
  assert.ok(isSameVenue('Stadions "Daugava"', "stadions daugava"));
  assert.ok(isSameVenue("Olaines pamatskola, Skolas 1", "Olaines pamatskola Skolas 1"));
});

test("keeps other differences apart", () => {
  assert.ok(!isSameVenue('Stadions "Daugava", rezerves laukums', 'Stadions "Daugava"'));
  assert.ok(!isSameVenue("Olaines stadions", "Olaines pilsētas stadions"));
  assert.ok(!isSameVenue("", ""));
  assert.ok(!isSameVenue(null, "Olaines pilsētas stadions"));
});

test("builds a Google Maps search with the address encoded", () => {
  assert.equal(
    mapsSearchUrl("Parauga iela 1 & 2, Rīga #3"),
    "https://www.google.com/maps/search/?api=1&query=Parauga%20iela%201%20%26%202%2C%20R%C4%ABga%20%233",
  );
});

test("a calendar location is the name, with the address when there is one", () => {
  assert.equal(venueLocationText("Stadions", "Parauga iela 1, Olaine"), "Stadions, Parauga iela 1, Olaine");
  assert.equal(venueLocationText("Stadions", null), "Stadions");
  assert.equal(venueLocationText("Stadions", "  "), "Stadions");
  assert.equal(venueLocationText(null, undefined), null);
});
