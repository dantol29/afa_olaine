import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { NOWHERE, outgrownRows, SAME_TEAM, withoutOutgrown } from "@/lib/season-wizard-targets";

// Who «Jauna sezona» marks «par vecu» and what «Nepārnest visus par vecu» does. Made-up teams.

const TEAMS = [
  { id: 1, name: "U12", isActive: true },
  { id: 2, name: "U13", isActive: true },
  { id: 3, name: "Vīri", isActive: true },
  { id: 4, name: "U10", isActive: false },
];
const ROWS = [
  { rowId: 10, teamId: 1, birthYear: 2015 },
  { rowId: 11, teamId: 1, birthYear: 2014 },
  { rowId: 12, teamId: 2, birthYear: 2012 },
  { rowId: 13, teamId: 3, birthYear: 1990 },
  { rowId: 14, teamId: 4, birthYear: 2000 },
];
const input = { teams: TEAMS, rows: ROWS, teamChoice: {}, rowChoice: {}, seasonName: "2027" };
const ids = (value: Parameters<typeof outgrownRows>[0]) => [...outgrownRows(value).keys()];

describe("players older than the chosen team allows", () => {
  test("by the row's own choice, else the team's; rows of an inactive team are not on the screen", () => {
    assert.deepEqual(ids(input), [11, 12]);
    assert.equal(outgrownRows(input).get(11), 2015);
    assert.deepEqual(ids({ ...input, teamChoice: { 1: "2" } }), [12], "moved up to U13 they fit");
    assert.deepEqual(ids({ ...input, teamChoice: { 1: "2" }, rowChoice: { 10: "1" } }), [12]);
  });

  test("a season without a year marks nobody", () => {
    assert.deepEqual(ids({ ...input, seasonName: "Jaunā" }), []);
  });

  test("one action carries none of them over, keeps the other choices and leaves nobody marked", () => {
    const rowChoice = { 13: SAME_TEAM };
    const next = withoutOutgrown({ ...input, rowChoice });
    assert.deepEqual(next, { 11: NOWHERE, 12: NOWHERE, 13: SAME_TEAM });
    assert.deepEqual(ids({ ...input, rowChoice: next }), []);
    assert.deepEqual(rowChoice, { 13: SAME_TEAM });
  });
});
