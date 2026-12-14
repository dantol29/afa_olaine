import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseVenueInput } from "@/lib/admin-input/directory";
import { parseGameInput } from "@/lib/admin-input/games";
import { eventFieldProblems } from "@/lib/record-checks";

const parse = (name: string) => {
  const form = new FormData();
  form.set("name", name);
  return parseVenueInput(form);
};
const placeProblems = (location: string) =>
  eventFieldProblems({ title: "T", date: "2026-05-01", startTime: "", endDate: null, endTime: "", location }).filter((problem) => problem.kind === "place-length");

describe("a venue's name", () => {
  test("keeps the limit of an event's place, so events at the venue can still be saved", () => {
    assert.equal(parse("a".repeat(200)).error, undefined);
    assert.deepEqual(placeProblems("a".repeat(200)), []);
    assert.match(parse("a".repeat(201)).error ?? "", /200/);
    assert.equal(placeProblems("a".repeat(201)).length, 1);
    // Measured as saved: spaces at the ends and doubled ones do not count.
    assert.equal(parse(`  ${"a".repeat(100)}    ${"a".repeat(99)}  `).error, undefined);
  });

  test("the games at a venue with the longest allowed name can still be saved", () => {
    const game = (venue: string) => {
      const form = new FormData();
      for (const [key, value] of Object.entries({
        championshipId: "1", homeKind: "entry", homeEntryId: "1", awayKind: "opponent", awayOpponentId: "2",
        date: "2026-05-01", startTime: "18:00", venue,
      })) form.set(key, value);
      return parseGameInput(form);
    };
    assert.equal("error" in game("a".repeat(200)), false);
    assert.equal("error" in game("a".repeat(201)), true);
  });
});
