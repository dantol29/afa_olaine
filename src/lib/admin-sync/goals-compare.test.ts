import assert from "node:assert/strict";
import { test } from "node:test";

import { compareGoals } from "./goals-compare";

// Invented players.
const ours = [
  { playerId: 1, name: "Ēriks Liepa", goals: 3, sourceIds: ["501"] },
  { playerId: 2, name: "Roberts Egle", goals: 1, sourceIds: [] },
  { playerId: 3, name: "Kārlis Priede", goals: 2, sourceIds: [] },
];

test("a player is matched by the source's number, else by name; equal totals sit last", () => {
  const rows = compareGoals(
    [{ personId: "501", name: "E. Liepa", goals: 3 }, { personId: null, name: "Roberts Egle", goals: 2 }, { personId: "999", name: "Jānis Ozols", goals: 1 }],
    ours,
  );
  assert.deepEqual(rows.map((row) => [row.name, row.source, row.ours, row.status]), [
    ["Roberts Egle", 2, 1, "differs"],
    ["Jānis Ozols", 1, null, "sourceOnly"],
    ["Kārlis Priede", null, 2, "oursOnly"],
    ["E. Liepa", 3, 3, "same"],
  ]);
});

test("no goals on either side: nothing is listed; no mismatch", () => {
  const rows = compareGoals([{ personId: "1", name: "Pēteris Kalns", goals: null }], []);
  assert.deepEqual(rows, []);
  assert.deepEqual(compareGoals([{ personId: "501", name: "Ēriks Liepa", goals: 3 }], [ours[0]]).map((row) => row.status), ["same"]);
});

test("a source player with no goals column against our goals differs", () => {
  assert.deepEqual(compareGoals([{ personId: "501", name: "Ēriks Liepa", goals: null }], [ours[0]]).map((row) => [row.source, row.ours, row.status]), [[0, 3, "differs"]]);
});
