import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { answerPersonTableOf, type ProposalContent, proposalReferences, refersTo } from "@/lib/admin-merge/proposal-references";

// The records a stored proposal names, read by its kind's shape (keys built by sync/keys.ts, JSON by the solvers).
// Every number here is made up.

const ids = (content: ProposalContent) => Object.fromEntries(Object.entries(proposalReferences(content))
  .filter(([, set]) => set.size > 0).map(([table, set]) => [table, [...set].sort((a, b) => a - b)]));

const observation = (sides: unknown[], venueId: number | null) => ({ sourceId: 1, externalId: null, date: "2026-06-20", time: null, sides, venueId });

describe("keys", () => {
  test("a game, an entry, an entry roster row and the sides of a new game without a number", () => {
    assert.deepEqual(ids({ kind: "manual_differs", subjectKey: "game:12|startTime", before: "10:00", after: "11:00" }), { games: [12] });
    assert.deepEqual(ids({ kind: "unknown_person", subjectKey: "who:entry:3|70001", before: null, after: null }), { entries: [3] });
    assert.deepEqual(ids({ kind: "manual_differs", subjectKey: "entryroster:41|position", before: "A", after: "B" }), { entryRosters: [41] });
    assert.deepEqual(ids({ kind: "our_team_unknown", subjectKey: "ourteam:3|viola", before: null, after: null }), { entries: [3] });
    assert.deepEqual(ids({ kind: "no_time", subjectKey: "newgame:2026-06-20||e3-o45", before: null, after: null }), { entries: [3], opponents: [45] });
    assert.deepEqual(ids({ kind: "same_game", subjectKey: "same:lff|2026-06-20|10:00|?jaunie-izdomājums fk-o45", before: null, after: null }), { opponents: [45] },
      "a name the source wrote, dashes and all, is not a side");
    assert.deepEqual(ids({ kind: "no_time", subjectKey: "newgame:lff|9001", before: null, after: null }), {}, "a numbered game names no side in its key");
  });
});

describe("JSON", () => {
  test("observations of a new game: sides (a conflict's both) and the venue found", () => {
    const after = { observations: [observation([{ kind: "entry", entryId: 3 }, { kind: "conflict", byName: { kind: "opponent", opponentId: 45 }, byNumber: { kind: "opponent", opponentId: 46 } }], 70)] };
    assert.deepEqual(ids({ kind: "new_game_variant", subjectKey: "newgame:lff|9010", before: null, after }), { entries: [3], opponents: [45, 46], venues: [70] });
    const sameGame = { candidates: [{ gameId: 500, date: "2026-06-20", time: null, venueId: 71, reversed: false }] };
    assert.deepEqual(ids({ kind: "same_game", subjectKey: "same:lff|9010", before: sameGame, after }), { entries: [3], games: [500], opponents: [45, 46], venues: [70, 71] });
  });

  test("a venue field's values; other fields hold no record", () => {
    assert.deepEqual(ids({ kind: "manual_differs", subjectKey: "game:12|venueId", before: 70, after: 71 }), { games: [12], venues: [70, 71] });
    assert.deepEqual(ids({ kind: "sources_disagree", subjectKey: "game:12|venueId", before: 70, after: { value: 71, values: [{ sourceId: 1, value: 71 }, { sourceId: 2, value: 72 }] } }),
      { games: [12], venues: [70, 71, 72] });
    assert.deepEqual(ids({ kind: "late_change", subjectKey: "game:12|attendance", before: 70, after: 71 }), { games: [12] });
  });

  test("protocols: stored rows, built rows, deferred rows and the questions travelling with a value", () => {
    const rows = { events: [{ playerId: 1, secondPlayerId: 2 }], lineups: [{ playerId: 3 }], staff: [{ staffId: 9 }], referees: [] };
    const deferred = [{ rowKind: "event", row: { playerId: 4, secondPlayerId: null } }, { rowKind: "lineup", row: { name: "X", personId: null } }];
    assert.deepEqual(ids({ kind: "protocol_changed", subjectKey: "game:12|protocol", before: { version: 5, rows }, after: { rows: { events: [{ playerId: 5 }] }, deferred } }),
      { games: [12], players: [1, 2, 3, 4, 5], staff: [9] });
    const value = { rows, deferred: [], questions: [{ occurrence: { rowKind: "staff" }, candidates: [{ id: 8 }], deferred: null }, { occurrence: { rowKind: "event" }, candidates: [{ id: 6 }], deferred: deferred[0] }] };
    assert.deepEqual(ids({ kind: "sources_disagree", subjectKey: "game:12|protocol", before: null, after: { value, values: [{ sourceId: 1, value }] } }),
      { games: [12], players: [1, 2, 3, 4, 6], staff: [8, 9] });
  });

  test("a game gone missing: its sides and venue", () => {
    const row = { homeEntryId: 3, awayEntryId: null, homeOpponentId: null, awayOpponentId: 45, venueId: 70 };
    assert.deepEqual(ids({ kind: "game_missing", subjectKey: "game:12|missing", before: row, after: { aliveIn: [] } }), { entries: [3], games: [12], opponents: [45], venues: [70] });
  });

  test("questions about people: candidates and the answer, a staff row's of staff", () => {
    const answered = { candidates: [{ id: 1 }, { id: 2 }], deferred: null, answer: { personId: 2, side: null } };
    assert.deepEqual(ids({ kind: "unknown_person", subjectKey: "who:game:12|event|main|home|h|0", before: null, after: answered }), { games: [12], players: [1, 2] });
    assert.deepEqual(ids({ kind: "unknown_person", subjectKey: "who:game:12|staff|main|home|h|0", before: null, after: answered }), { games: [12], staff: [1, 2] });
    assert.deepEqual(ids({ kind: "side_unknown", subjectKey: "side:game:12|h|0", before: null, after: { deferred: { rowKind: "event", row: { playerId: 7 } }, answer: { personId: 7, side: "home" } } }),
      { games: [12], players: [7] });
    assert.deepEqual(ids({ kind: "roster_missing", subjectKey: "who:entry:3|70001", before: { rowId: 41, playerId: 7 }, after: null }), { entries: [3], entryRosters: [41], players: [7] });
    assert.deepEqual(ids({ kind: "id_conflict", subjectKey: "opponent:football|lff|X", before: { byName: { kind: "opponent", opponentId: 45 }, byNumber: { kind: "entry", entryId: 3 } }, after: null }),
      { entries: [3], opponents: [45] });
  });

  test("refersTo and whom an answer names", () => {
    const content: ProposalContent = { kind: "unknown_person", subjectKey: "who:game:12|lineup|main|home|h|0", before: null, after: { answer: { personId: 7 } } };
    assert.equal(refersTo(content, { table: "players", id: 7 }), true);
    assert.equal(refersTo(content, { table: "staff", id: 7 }), false);
    assert.equal(answerPersonTableOf(content), "players");
    assert.equal(answerPersonTableOf({ kind: "unknown_person", subjectKey: "who:game:12|staff|main|home|h|0" }), "staff");
    assert.equal(answerPersonTableOf({ kind: "manual_differs", subjectKey: "game:12|date" }), null);
  });
});
