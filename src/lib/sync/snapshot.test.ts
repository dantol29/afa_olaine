import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import * as schema from "@/db/schema";
import { readSyncSnapshot } from "@/lib/sync/snapshot";
import { canonicalProtocol } from "@/lib/sync/solve/protocol";
import { withWrite } from "@/lib/write/audit-write";
import { insertDataset, type Dataset } from "../../../test/dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";

// The snapshot in the plan's own shapes: what the database holds after a write must read back exactly as the plan
// would build it (flags as booleans, null for nothing, events with their sequence), or every repeat run would "change"
// something. Also its scope: games of the observed dates with our entries even without links, and the history.

const T0 = Date.UTC(2026, 0, 2);
const noReset = () => {};
let data: Dataset;
let sourceId: number;
let gameId: number;

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  [{ id: sourceId }] = await db.insert(schema.sources).values({ entryId: data.entries.first, type: "lff", isEnabled: true, isScheduled: true, createdAt: T0 }).returning();
  await db.insert(schema.sourceLinks).values({ sourceId, name: "team", url: "https://lff.lv/klubi/x-1003/?cid=5003", createdAt: T0 });
  gameId = await withWrite({ actor: "sync", sourceId, userId: null, afterCommit: noReset }, async (writer) => {
    const game = await writer.insert(schema.games, {
      homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium,
      date: "2026-07-04", startTime: "10:00", homeScore: 1, awayScore: 0, createdAt: T0,
    });
    await writer.insert(schema.gameSources, { gameId: game.id, sourceId, externalId: "9500", url: null, lastSeenAt: T0, createdAt: T0 });
    await writer.replaceProtocol(game.id, {
      events: [{ kind: "goal", side: "home", playerId: data.players.goalkeeper, playerName: null, secondPlayerId: null, secondPlayerName: null, minute: null, addedMinutes: null, second: null, sequence: 2, createdAt: T0 }],
      lineups: [{ side: "home", playerId: data.players.goalkeeper, number: 1, isStarter: null, isCaptain: false, isGoalkeeper: true, createdAt: T0 }],
      staff: [{ side: "home", staffId: data.staff.coach, roleText: "Galvenais treneris", createdAt: T0 }],
      referees: [{ name: "Otrais Tiesnesis", roleText: null, createdAt: T0 }, { name: "Pirmais Tiesnesis", roleText: "Galvenais", createdAt: T0 }],
    });
    return game.id;
  }, db);
  await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, (writer) => writer.update(schema.games, { id: gameId }, { startTime: "10:30" }), db);
  await db.insert(schema.syncProposals).values({
    sourceId, gameId, kind: "unknown_person", subjectKey: `who:game:${gameId}|event|main|home|h|0`, message: "Kas tas ir?",
    afterJson: JSON.stringify({ content: {}, answer: { personId: data.players.goalkeeper, side: null } }), status: "applied", lastSeenAt: T0, createdAt: T0,
  });
});

describe("readSyncSnapshot", () => {
  test("the stored protocol, history and answers in the plan's shapes", async () => {
    const snapshot = await readSyncSnapshot(db, { sourceIds: [sourceId], dates: [] });
    const known = snapshot.games.find((game) => game.id === gameId)!;
    assert.deepEqual(known.protocol, {
      events: [{ kind: "goal", side: "home", playerId: data.players.goalkeeper, playerName: null, secondPlayerId: null, secondPlayerName: null, minute: null, addedMinutes: null, second: null, sequence: 2 }],
      lineups: [{ side: "home", playerId: data.players.goalkeeper, number: 1, isStarter: null, isCaptain: false, isGoalkeeper: true }],
      staff: [{ side: "home", staffId: data.staff.coach, roleText: "Galvenais treneris" }],
      referees: [{ name: "Otrais Tiesnesis", roleText: null }, { name: "Pirmais Tiesnesis", roleText: "Galvenais" }],
    });
    assert.equal(canonicalProtocol(known.protocol), canonicalProtocol(structuredClone(known.protocol)));
    assert.equal(known.row.extraTime, false);
    assert.deepEqual(known.manualFields, ["startTime"]);
    assert.equal(known.protocolManual, false);
    assert.ok(known.protocolVersion !== null && known.lastAuditId !== null && known.lastAuditId > known.protocolVersion);
    assert.deepEqual(known.links, [{ sourceId, externalId: "9500", url: null }]);
    const answered = snapshot.proposals.find((proposal) => proposal.gameId === gameId)!;
    assert.deepEqual([answered.status, answered.answerPersonId], ["applied", data.players.goalkeeper]);
  });

  test("scope: a game of an observed date with one of our entries is in it without a link; others are not", async () => {
    const without = await readSyncSnapshot(db, { sourceIds: [sourceId], dates: [] });
    assert.ok(!without.games.some((game) => game.id === data.games.derby));
    const withDate = await readSyncSnapshot(db, { sourceIds: [sourceId], dates: ["2026-06-13"] });
    assert.ok(withDate.games.some((game) => game.id === data.games.derby));
    assert.deepEqual(withDate.connections.map((conn) => conn.sourceId), [sourceId]);
    assert.equal(withDate.connections[0].sportKey, "football");
  });
});
