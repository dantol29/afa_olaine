import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { copiedGameValues, copyHref, copySourceId, savedGameKey } from "@/lib/admin-copy";

describe("copySourceId", () => {
  test("reads the id to copy from", () => {
    assert.equal(copySourceId({ kopija: "12" }), 12);
    assert.equal(copySourceId({ kopija: ["7", "8"] }), 7);
  });

  test("ignores a missing or malformed id", () => {
    for (const value of [undefined, "", "0", "-1", "1.5", "abc", "12x"]) {
      assert.equal(copySourceId({ kopija: value }), null, String(value));
    }
  });
});

test("a saved game leaves its own booking out of the venue's load; a copy or a new game leaves nothing out", () => {
  assert.equal(savedGameKey({ id: 7 }), "game-7");
  assert.equal(savedGameKey(undefined), undefined);
});

test("copyHref links to the new-record form with the source id", () => {
  assert.equal(copyHref("speles", 5), "/admin/speles/new?kopija=5");
});

test("a game's copy keeps who, where, when and the format, and drops what happened", () => {
  const values = {
    championshipId: 3, date: "2026-05-09", startTime: "11:00", endTime: "13:00", venue: "Stadions", status: "technical", round: "5. kārta",
    periods: 2, periodMinutes: 35, playersPerSide: 11, notes: "piezīme", homeScore: 3, awayScore: 0, extraTime: true, homePenalties: 5,
    awayPenalties: 4, attendance: 90,
  };
  assert.deepEqual(copiedGameValues(values), {
    ...values, endTime: "", status: "normal", homeScore: null, awayScore: null, extraTime: false, homePenalties: null, awayPenalties: null,
    attendance: null,
  });
});
