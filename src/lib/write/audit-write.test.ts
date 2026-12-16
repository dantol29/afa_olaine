import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { before, beforeEach, describe, test } from "node:test";

import { asc, eq } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import * as schema from "@/db/schema";
import { PROTOCOL_REPLACED, withWrite, type WriteActor } from "@/lib/write/audit-write";
import { applySchema, db, TEST_ADMIN_ID, insertTestAdmin } from "../../../test/db";
import { type Dataset, insertDataset } from "../../../test/dataset";

// Behaviour of the write layer against the invented dataset: every change of club data has its audit row with the
// right actor, source, key and before / after; deleting a game logs every part; service tables and the
// game_sources.last_seen_at mark leave no audit rows; a failed write rolls back data and log together.

const SEEN_AT = Date.UTC(2026, 4, 9, 12);
const LATER = SEEN_AT + 6 * 60 * 60 * 1000;

let data: Dataset;
let lffSource: number;

const noReset = () => {};
const admin = { actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset } as const;
const sync = (sourceId: number) => ({ actor: "sync", sourceId, userId: null, afterCommit: noReset }) as const;

async function auditRows() {
  const rows = await db.select().from(schema.auditLog).orderBy(asc(schema.auditLog.id));
  return rows.map((row) => ({
    actor: row.actor,
    actorSourceId: row.actorSourceId,
    table: row.tableName,
    key: row.recordKey,
    action: row.action,
    before: row.beforeJson === null ? null : JSON.parse(row.beforeJson),
    after: row.afterJson === null ? null : JSON.parse(row.afterJson),
  }));
}

async function countRows(table: SQLiteTable) {
  return (await db.select().from(table)).length;
}

before(async () => {
  await applySchema();
  await insertTestAdmin();
  data = await insertDataset(db);
  const [source] = await db.insert(schema.sources)
    .values({ entryId: data.entries.first, type: "lff", isEnabled: true, createdAt: SEEN_AT })
    .returning();
  lffSource = source.id;
});

// Each test reads only the audit rows it produced.
beforeEach(() => db.delete(schema.auditLog));

describe("audit rows", () => {
  test("a create logs the whole record under the admin, without a source", async () => {
    const venue = await withWrite(admin, (writer) => writer.insert(schema.venues, { name: "Jaunā halle", createdAt: SEEN_AT }));
    assert.deepEqual(await auditRows(), [{
      actor: "admin", actorSourceId: null, table: "venues", key: String(venue.id), action: "create",
      before: null, after: { id: venue.id, name: "Jaunā halle", address: null, created_at: SEEN_AT },
    }]);
  });

  test("an update logs changed columns only, under the sync and its source", async () => {
    await withWrite(sync(lffSource), (writer) => writer.update(schema.games, { id: data.games.derby }, { startTime: "12:30", round: "6. kārta" }));
    assert.deepEqual(await auditRows(), [{
      actor: "sync", actorSourceId: lffSource, table: "games", key: String(data.games.derby), action: "update",
      before: { start_time: "10:00" }, after: { start_time: "12:30" },
    }]);
  });

  test("an update that changes nothing writes no audit row", async () => {
    await withWrite(admin, (writer) => writer.update(schema.games, { id: data.games.derby }, { round: "6. kārta" }));
    assert.deepEqual(await auditRows(), []);
  });

  test("the system actor and a pair-keyed link ('entry:team')", async () => {
    const system: WriteActor & { afterCommit: () => void } = { actor: "system", afterCommit: noReset };
    await withWrite(system, (writer) => writer.insert(schema.entryTeams, { entryId: data.entries.second, teamId: data.teams.main }));
    const [row] = await auditRows();
    assert.equal(row.actor, "system");
    assert.equal(row.key, `${data.entries.second}:${data.teams.main}`);
    await withWrite(admin, (writer) => writer.remove(schema.entryTeams, { entryId: data.entries.second, teamId: data.teams.main }));
    assert.deepEqual((await auditRows())[1], {
      actor: "admin", actorSourceId: null, table: "entry_teams", key: `${data.entries.second}:${data.teams.main}`,
      action: "delete", before: { entry_id: data.entries.second, team_id: data.teams.main }, after: null,
    });
  });

  test("a game part's snapshot always carries game_id", async () => {
    const [lineup] = await db.select().from(schema.gameLineups).where(eq(schema.gameLineups.gameId, data.games.homeWin));
    await withWrite(admin, (writer) => writer.update(schema.gameLineups, { id: lineup.id }, { isCaptain: true }));
    const [row] = await auditRows();
    assert.deepEqual([row.before, row.after], [
      { is_captain: false, game_id: data.games.homeWin },
      { is_captain: true, game_id: data.games.homeWin },
    ]);
  });
});

describe("game_sources", () => {
  test("creation, a protocol address change and deletion are logged; last_seen_at alone is not", async () => {
    const gameSource = await withWrite(sync(lffSource), (writer) => writer.insert(schema.gameSources, {
      gameId: data.games.derby, sourceId: lffSource, externalId: "9001", lastSeenAt: SEEN_AT, createdAt: SEEN_AT,
    }));
    await withWrite(sync(lffSource), (writer) => writer.update(schema.gameSources, { id: gameSource.id }, { lastSeenAt: LATER }));
    const [touched] = await db.select().from(schema.gameSources).where(eq(schema.gameSources.id, gameSource.id));
    assert.equal(touched.lastSeenAt, LATER, "the mark itself is written");

    await withWrite(sync(lffSource), (writer) => writer.update(schema.gameSources, { id: gameSource.id }, {
      url: "https://example.com/protokols/9001", lastSeenAt: LATER + 1,
    }));
    await db.insert(schema.opponentProtocols).values({ gameSourceId: gameSource.id, triedAt: LATER, createdAt: LATER });
    await withWrite(admin, (writer) => writer.remove(schema.gameSources, { id: gameSource.id }));
    assert.equal((await db.select().from(schema.opponentProtocols)).length, 0, "unlinking removes the opponent's page copy");

    const rows = await auditRows();
    assert.deepEqual(rows.map((row) => [row.actor, row.table, row.action]), [
      ["sync", "game_sources", "create"], ["sync", "game_sources", "update"], ["admin", "game_sources", "delete"],
    ]);
    assert.deepEqual(rows[1].after, { url: "https://example.com/protokols/9001", game_id: data.games.derby }, "no last_seen_at");
    assert.equal(rows[2].before.game_id, data.games.derby);
  });
});

describe("service tables", () => {
  test("runs, proposals and login limits leave no audit rows, also inside a write", async () => {
    await withWrite(sync(lffSource), async (writer) => {
      const [run] = await writer.service.insert(schema.syncRuns).values({ status: "running", startedAt: SEEN_AT, createdAt: SEEN_AT }).returning();
      await writer.service.update(schema.syncRuns).set({ status: "success", finishedAt: LATER }).where(eq(schema.syncRuns.id, run.id));
      await writer.service.insert(schema.syncProposals).values({
        sourceId: lffSource, gameId: data.games.derby, kind: "game_missing", subjectKey: `game:${data.games.derby}|missing`,
        message: "Spēle pazuda", lastSeenAt: SEEN_AT, createdAt: SEEN_AT,
      });
      await writer.service.insert(schema.adminLoginLimits).values({ key: "ip:test", count: 1, resetAt: LATER });
    });
    assert.deepEqual(await auditRows(), []);
    await db.delete(schema.syncProposals);
  });

  test("the audit writer refuses service tables and the log itself", async () => {
    await assert.rejects(
      withWrite(admin, (writer) => writer.insert(schema.syncRuns, { status: "running", startedAt: SEEN_AT, createdAt: SEEN_AT })),
      /service table/,
    );
    await assert.rejects(
      withWrite(admin, (writer) => writer.insert(schema.auditLog, { actor: "admin", tableName: "x", recordKey: "1", action: "create", createdAt: SEEN_AT })),
      /service table/,
    );
  });
});

describe("protocol replacement", () => {
  test("old parts deleted and new created, each logged, then the game's protocol: replaced mark; also to empty", async () => {
    const oldEvents = await db.select().from(schema.gameEvents).where(eq(schema.gameEvents.gameId, data.games.homeWin));
    await withWrite(sync(lffSource), (writer) => writer.replaceProtocol(data.games.homeWin, {
      events: [{ kind: "goal", side: "home", playerId: data.players.namesakeYounger, minute: 12, createdAt: SEEN_AT }],
      lineups: [{ side: "home", playerId: data.players.namesakeYounger, number: 4, isStarter: true, createdAt: SEEN_AT }],
    }));
    const rows = await auditRows();
    const marker = rows.at(-1)!;
    assert.deepEqual(marker, {
      actor: "sync", actorSourceId: lffSource, table: "games", key: String(data.games.homeWin), action: "update",
      before: null, after: { ...PROTOCOL_REPLACED },
    });
    assert.equal(rows.filter((row) => row.table === "game_events" && row.action === "delete").length, oldEvents.length);
    assert.ok(rows.slice(0, -1).every((row) => (row.after ?? row.before).game_id === data.games.homeWin));

    await db.delete(schema.auditLog);
    await withWrite(sync(lffSource), (writer) => writer.replaceProtocol(data.games.homeWin, {}));
    assert.equal(await countRows(schema.gameEvents), 0);
    assert.deepEqual((await auditRows()).at(-1)!.after, PROTOCOL_REPLACED, "replacement with an empty protocol is marked too");
  });
});

describe("delete with parts", () => {
  test("deleting a game logs the game and every part; its proposals go unlogged", async () => {
    const [game] = await db.insert(schema.games).values({
      homeEntryId: data.entries.first, awayOpponentId: data.opponents.paraugciems, venueId: data.venues.stadium,
      date: "2026-07-04", startTime: "11:00", createdAt: SEEN_AT,
    }).returning();
    const at = { gameId: game.id, createdAt: SEEN_AT };
    await db.insert(schema.gameLineups).values({ ...at, side: "home", playerId: data.players.goalkeeper });
    await db.insert(schema.gameEvents).values({ ...at, kind: "yellow", side: "home", playerId: data.players.goalkeeper });
    await db.insert(schema.gameStaff).values({ ...at, side: "home", staffId: data.staff.coach });
    await db.insert(schema.gameReferees).values({ ...at, name: "Tiesnesis Izdomāts" });
    const [link] = await db.insert(schema.gameSources).values({ ...at, sourceId: lffSource, externalId: "77", lastSeenAt: SEEN_AT }).returning();
    await db.insert(schema.opponentProtocols).values({ gameSourceId: link.id, triedAt: SEEN_AT, createdAt: SEEN_AT });
    await db.insert(schema.syncProposals).values({
      sourceId: lffSource, gameId: game.id, kind: "game_missing", subjectKey: `game:${game.id}|missing`,
      message: "Spēle pazuda", lastSeenAt: SEEN_AT, createdAt: SEEN_AT,
    });

    await withWrite(admin, (writer) => writer.remove(schema.games, { id: game.id }));

    const rows = await auditRows();
    assert.deepEqual(rows.map((row) => row.table).sort(), [
      "game_events", "game_lineups", "game_referees", "game_sources", "game_staff", "games",
    ]);
    assert.ok(rows.every((row) => row.action === "delete" && row.after === null));
    assert.equal(rows.at(-1)!.table, "games", "parts first, the game last");
    assert.ok(rows.slice(0, -1).every((row) => row.before.game_id === game.id));
    assert.equal(rows.at(-1)!.before.date, "2026-07-04", "the whole record, to restore it");
    assert.equal((await db.select().from(schema.syncProposals)).length, 0);
    assert.equal((await db.select().from(schema.opponentProtocols)).length, 0, "the copy of the opponent's page goes unlogged");
  });

  test("a part still referenced elsewhere fails the whole write; nothing is deleted or logged", async () => {
    // The player is in a game lineup (restrict): neither the roster rows nor the player may go.
    await assert.rejects(withWrite(admin, (writer) => writer.remove(schema.players, { id: data.players.goalkeeper })));
    assert.equal((await db.select().from(schema.players).where(eq(schema.players.id, data.players.goalkeeper))).length, 1);
    assert.equal((await db.select().from(schema.teamRosters).where(eq(schema.teamRosters.playerId, data.players.goalkeeper))).length, 1);
    assert.deepEqual(await auditRows(), []);
  });
});

describe("the merge mark", () => {
  test("every row of a merge carries `merge` in its \"became\": create, update, and a delete with its parts", async () => {
    const mark = { merge: 999 };
    const { merged, kept, moved } = await withWrite(admin, async (writer) => {
      const merged = await writer.insert(schema.venues, { name: "Apvienošanas halle", createdAt: SEEN_AT });
      const kept = await writer.insert(schema.venues, { name: "Paliekošā halle", createdAt: SEEN_AT });
      const moved = await writer.insert(schema.venueAliases, { ownerId: merged.id, kind: "name", sourceType: null, value: "A. halle", createdAt: SEEN_AT });
      await writer.insert(schema.venueAliases, { ownerId: merged.id, kind: "name", sourceType: null, value: "Atkārtota", createdAt: SEEN_AT });
      return { merged, kept, moved };
    });
    await db.delete(schema.auditLog);
    await withWrite(admin, async (writer) => {
      await writer.insert(schema.venueAliases, { ownerId: kept.id, kind: "name", sourceType: null, value: "Apvienošanas halle", createdAt: SEEN_AT }, { mark });
      await writer.update(schema.venueAliases, { id: moved.id }, { ownerId: kept.id }, { mark });
      await writer.remove(schema.venues, { id: merged.id }, { mark });
    });
    const rows = await auditRows();
    assert.deepEqual(rows.map((row) => [row.table, row.action, row.after?.merge ?? null]), [
      ["venue_aliases", "create", 999], ["venue_aliases", "update", 999], ["venue_aliases", "delete", 999], ["venues", "delete", 999],
    ]);
    assert.equal(rows[1].after.venue_id, rows[0].after.venue_id, "the changed owner and the mark");
    assert.deepEqual(rows.at(-1)!.after, { merge: 999 }, "a deleted row: the mark is all of \"became\"");
    assert.equal(rows.at(-1)!.before.name, "Apvienošanas halle", "the whole record stays in \"was\"");
  });

  test("a marked update may change only the columns a merge moves: another value is refused, nothing is written", async () => {
    const venue = await withWrite(admin, (writer) => writer.insert(schema.venues, { name: "Ierobežotā halle", createdAt: SEEN_AT }));
    await db.delete(schema.auditLog);
    await assert.rejects(withWrite(admin, (writer) => writer.update(schema.venues, { id: venue.id }, { address: "Ielas 2" }, { mark: { merge: 1 } })), /may not change address/);
    await assert.rejects(withWrite(admin, (writer) => writer.update(schema.games, { id: data.games.homeWin }, { venueId: venue.id, startTime: "09:00" }, { mark: { merge: 1 } })), /may not change startTime/);
    assert.deepEqual(await auditRows(), []);
    await withWrite(admin, (writer) => writer.update(schema.games, { id: data.games.homeWin }, { venueId: venue.id }, { mark: { merge: 1 } }));
    assert.deepEqual((await auditRows()).map((row) => row.after), [{ venue_id: venue.id, merge: 1 }]);
  });

  test("only the admin merges: another actor with the mark is refused and nothing is written", async () => {
    await assert.rejects(withWrite(sync(lffSource), (writer) =>
      writer.insert(schema.venues, { name: "Fona halle", createdAt: SEEN_AT }, { mark: { merge: 1 } })), /Only the admin/);
    assert.deepEqual(await auditRows(), []);
    assert.equal((await db.select().from(schema.venues).where(eq(schema.venues.name, "Fona halle"))).length, 0);
  });
});

describe("transaction", () => {
  test("an error rolls back data and log together and skips the cache reset", async () => {
    let resets = 0;
    await assert.rejects(withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => { resets++; } }, async (writer) => {
      await writer.insert(schema.venues, { name: "Atceltā halle", createdAt: SEEN_AT });
      await writer.update(schema.games, { id: data.games.derby }, { attendance: 120 });
      throw new Error("validation failed");
    }), /validation failed/);
    assert.equal((await db.select().from(schema.venues).where(eq(schema.venues.name, "Atceltā halle"))).length, 0);
    const [derby] = await db.select().from(schema.games).where(eq(schema.games.id, data.games.derby));
    assert.equal(derby.attendance, null);
    assert.deepEqual(await auditRows(), []);
    assert.equal(resets, 0);
  });

  test("the cache reset runs once, after the commit", async () => {
    const seen: number[] = [];
    await withWrite({
      actor: "admin",
      userId: TEST_ADMIN_ID,
      afterCommit: async () => {
        const rows = await db.select().from(schema.games).where(eq(schema.games.id, data.games.derby));
        seen.push(rows[0].attendance ?? -1);
      },
    }, (writer) => writer.update(schema.games, { id: data.games.derby }, { attendance: 80 }));
    assert.deepEqual(seen, [80], "the reset sees the committed value");
  });
});

describe("photo files", () => {
  test("deleting photo rows and their users never deletes the file", async () => {
    const uploads = process.env.UPLOADS_DIR!;
    mkdirSync(path.join(uploads, "news"), { recursive: true });
    const file = path.join(uploads, "news", "sezonas-sakums.jpg");
    writeFileSync(file, "jpg");

    await withWrite(admin, async (writer) => {
      await writer.remove(schema.articles, { id: data.articles.seasonStart });
      await writer.remove(schema.photos, { id: data.photos.cover });
    });

    const rows = await auditRows();
    assert.ok(rows.some((row) => row.table === "article_photos" && row.action === "delete"), "gallery rows are parts");
    assert.ok(rows.some((row) => row.table === "photos" && row.before.url === "/uploads/news/sezonas-sakums.jpg"));
    assert.ok(existsSync(file), "the file stays on disk");
  });
});
