import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { BLACK, player, rosterRow, permutations } from "../../../../test/sync-builders";
import type { EntryRosterState } from "../types";
import { matchRunRoster, planRoster } from "./roster";

const players = [
  player(1, "Pēteris Kalns", "2011-05-05", { externalIds: [{ sourceType: "lff", value: "77" }] }),
  player(2, "Rūdis Kalnbērziņš", "2011-02-02"),
  player(3, "Roberts Liepa", "2011-03-03", { externalIds: [{ sourceType: "lff", value: "88" }] }),
];
const stored = (rows: Partial<EntryRosterState>[]): Map<number, EntryRosterState[]> =>
  new Map([[BLACK.entryId, rows.map((row, index) => ({ id: 900 + index, playerId: 1, number: null, position: null, hasLeft: false, manualFields: [], lastAuditId: 5, ...row }))]]);

describe("matchRunRoster", () => {
  test("a new namesake with another date stays a question; the known one is picked by name + date, in any row order", () => {
    const rows = [rosterRow(0, "Pēteris Kalns", "2011-05-05"), rosterRow(1, "Pēteris Kalns", "2010-01-01")];
    for (const order of permutations(rows)) {
      const matched = matchRunRoster(BLACK.entryId, BLACK.sourceId, order, true, { players, entryRosters: stored([{ playerId: 1 }]) }, "lff");
      const bySequence = Object.fromEntries(matched.map((run) => [run.row.sequence, run.playerId]));
      assert.deepEqual(bySequence, { 0: 1, 1: null });
    }
  });

  test("one name match on a whole roster picks the player; on a partial roster it does not", () => {
    const rows = [rosterRow(0, "Rūdis Kalnbērziņš", null)];
    const snapshot = { players, entryRosters: stored([{ playerId: 2 }]) };
    assert.equal(matchRunRoster(BLACK.entryId, BLACK.sourceId, rows, true, snapshot, "lff")[0].playerId, 2);
    assert.equal(matchRunRoster(BLACK.entryId, BLACK.sourceId, rows, false, snapshot, "lff")[0].playerId, null);
  });

  test("two rows claiming one person are both questions", () => {
    const rows = [rosterRow(0, "Pēteris Kalns", null, "77"), rosterRow(3, "P. Kalns", null, "77")];
    assert.deepEqual(matchRunRoster(BLACK.entryId, BLACK.sourceId, rows, true, { players, entryRosters: new Map() }, "lff").map((run) => run.playerId), [null, null]);
  });
});

describe("planRoster", () => {
  const plan = (rows: ReturnType<typeof rosterRow>[], entryRosters: Map<number, EntryRosterState[]>, complete = true) => {
    const snapshot = { players, entryRosters };
    return planRoster(BLACK.entryId, BLACK.sourceId, "lff", matchRunRoster(BLACK.entryId, BLACK.sourceId, rows, complete, snapshot, "lff"), complete, snapshot);
  };

  test("a reliably known player without a roster row gets one with the position; the number in the source is remembered", () => {
    const decision = plan([rosterRow(0, "Rūdis Kalnbērziņš", "2011-02-02", "55", "Aizsargs")], new Map());
    assert.deepEqual(decision.writes, [{ kind: "playerAlias", playerId: 2, sourceType: "lff", value: "55" }, { kind: "rosterAdd", playerId: 2, position: "Aizsargs" }]);
  });

  test("a position the admin set is a proposal; otherwise it is written", () => {
    const row = rosterRow(0, "Pēteris Kalns", null, "77", "Pussargs");
    assert.deepEqual(plan([row], stored([{ position: "Aizsargs" }])).writes, [{ kind: "rosterUpdate", rowId: 900, position: "Pussargs" }]);
    const manual = plan([row], stored([{ position: "Aizsargs", manualFields: ["position"] }]));
    assert.deepEqual(manual.writes, []);
    assert.deepEqual(manual.proposals.map((draft) => `${draft.kind}:${draft.subjectKey}`), ["manual_differs:entryroster:900|position"]);
    assert.deepEqual(manual.basis, [{ rowId: 900, values: { number: null, position: "Aizsargs" }, lastAuditId: 5 }]);
  });

  test("an unknown row is a «who is it?» question keyed by number, else name + date", () => {
    const decision = plan([rosterRow(0, "Jauns Spēlētājs", "2012-01-01", "123"), rosterRow(1, "Pēteris Kalns", "2010-01-01")], new Map());
    assert.deepEqual(decision.proposals.map((draft) => draft.subjectKey), ["who:entry:1|123", "who:entry:1|kalns peteris+2010-01-01"]);
  });

  test("a player with a number of this source missing from a whole roster is a question, never removed; not on a partial roster", () => {
    const entryRosters = stored([{ playerId: 3 }]);
    const missing = plan([rosterRow(0, "Pēteris Kalns", null, "77")], entryRosters);
    assert.deepEqual(missing.proposals.map((draft) => `${draft.kind}:${draft.subjectKey}`), ["roster_missing:who:entry:1|88"]);
    assert.ok(!missing.writes.some((write) => write.kind === "rosterUpdate"));
    assert.deepEqual(plan([rosterRow(0, "Pēteris Kalns", null, "77")], entryRosters, false).proposals, []);
  });
});
