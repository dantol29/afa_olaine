import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import * as schema from "@/db/schema";
import { deletePlayer } from "@/app/admin/(protected)/speletaji/player-writes";
import { deleteStaff } from "@/app/admin/(protected)/vadiba/staff-writes";
import { readSyncSnapshot } from "@/lib/sync/snapshot";
import { insertDataset, type Dataset } from "../../../test/dataset";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";

// An applied "who is it?" / "which side?" answer names a person by number. Once that person is gone (deleted by the
// admin, merged away), the snapshot leaves the answer out, so the run asks again instead of writing a missing person
// into the protocol. A person who is only hidden or former still counts. Every name is invented.

const T0 = Date.UTC(2026, 0, 2);
const noReset = () => {};
const by = { userId: TEST_ADMIN_ID, afterCommit: noReset };
let data: Dataset;
let sourceId: number;
let gameId: number;
const people = { deletedPlayer: 0, formerPlayer: 0, deletedStaff: 0 };

async function applied(subjectKey: string, personId: number, side: "home" | null = null) {
  await db.insert(schema.syncProposals).values({
    sourceId, gameId, kind: subjectKey.startsWith("side:") ? "side_unknown" : "unknown_person", subjectKey, message: "Kas tas ir?",
    afterJson: JSON.stringify({ content: {}, answer: { personId, side } }), status: "applied", lastSeenAt: T0, createdAt: T0,
  });
}
const answeredKeys = async () => (await readSyncSnapshot(db, { sourceIds: [sourceId], dates: [] })).proposals
  .filter((proposal) => proposal.status === "applied").map((proposal) => proposal.subjectKey).sort();

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  [{ id: sourceId }] = await db.insert(schema.sources).values({ entryId: data.entries.first, type: "lff", isEnabled: true, isScheduled: true, createdAt: T0 }).returning();
  await db.insert(schema.sourceLinks).values({ sourceId, name: "team", url: "https://lff.lv/klubi/x-1003/?cid=5003", createdAt: T0 });
  [{ id: gameId }] = await db.insert(schema.games).values({
    homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium, date: "2026-07-04", startTime: "10:00", createdAt: T0,
  }).returning();
  await db.insert(schema.gameSources).values({ gameId, sourceId, externalId: "9600", lastSeenAt: T0, createdAt: T0 });
  const player = async (name: string, status: "active" | "former", isVisible: boolean) =>
    (await db.insert(schema.players).values({ name, birthdate: "2012-03-03", status, isVisible, createdAt: T0 }).returning())[0].id;
  people.deletedPlayer = await player("Izdzēsts Spēlētājs", "active", true);
  people.formerPlayer = await player("Bijušais Slēptais", "former", false);
  people.deletedStaff = (await db.insert(schema.staff).values({ name: "Izdzēsts Treneris", status: "active", isVisible: true, createdAt: T0 }).returning())[0].id;
  await applied(`who:game:${gameId}|event|main|home|a|0`, people.deletedPlayer);
  await applied(`side:game:${gameId}|b|0`, people.deletedPlayer, "home");
  await applied(`who:game:${gameId}|lineup|main|home|c|0`, people.formerPlayer);
  await applied(`who:game:${gameId}|staff|main|home|d|0`, people.deletedStaff);
});

describe("applied answers naming a person who is gone", () => {
  test("all answers are read while their people exist", async () => {
    assert.equal((await answeredKeys()).length, 4);
  });

  test("after deleting the player and the staff member, their answers are left out; a hidden former player's stays", async () => {
    assert.ok("ok" in await deletePlayer(people.deletedPlayer, by));
    assert.ok("ok" in await deleteStaff(people.deletedStaff, by));
    const keys = await answeredKeys();
    assert.ok(keys.includes(`who:game:${gameId}|lineup|main|home|c|0`), "hidden and former still counts");
    for (const gone of [`who:game:${gameId}|event|main|home|a|0`, `side:game:${gameId}|b|0`, `who:game:${gameId}|staff|main|home|d|0`]) {
      assert.ok(!keys.includes(gone), gone);
    }
  });
});
