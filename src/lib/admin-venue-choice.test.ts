import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { pickVenue } from "@/lib/admin-venue-choice";

const VENUES = [
  { id: 1, name: "Olaines stadions", aliases: ["Olaine, Zeiferta 4"] },
  { id: 2, name: "Olaines stadions (mākslīgais)", aliases: [] },
  { id: 3, name: "olaines stadions", aliases: [] },
];

describe("pickVenue", () => {
  test("an exact name wins over a spelling that only differs in case", () => {
    assert.equal(pickVenue(VENUES, "olaines stadions")?.id, 3);
    assert.equal(pickVenue(VENUES, "Olaines stadions")?.id, 1);
  });

  test("one venue written another way (case, punctuation, spaces, another spelling) is the same venue", () => {
    assert.equal(pickVenue(VENUES.slice(0, 2), " OLAINES  stadions. ")?.id, 1);
    assert.equal(pickVenue(VENUES, "olaine zeiferta 4")?.id, 1);
  });

  test("a different venue with a similar name is not matched; an empty name is none", () => {
    assert.equal(pickVenue(VENUES, "Olaines stadions 2"), null);
    assert.equal(pickVenue(VENUES, "Olaines sporta halle"), null);
    assert.equal(pickVenue(VENUES, "  "), null);
  });
});
