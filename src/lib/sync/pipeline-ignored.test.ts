import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { asc, eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { formatFullDate } from "@/lib/date-display";
import { handleRestoreIgnored, type HandlerEnv } from "@/lib/admin-sync/handlers";
import { OUTCOME_TEXTS } from "@/lib/admin-sync/outcome";
import { readIgnoredGames } from "@/lib/sync/ignored-games";
import { applyProposal } from "@/lib/sync/proposals/answer";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { START } from "@/lib/sync/run/run-test-support";
import { withWrite } from "@/lib/write/audit-write";
import { removeGame } from "../../app/admin/(protected)/speles/game-writes";
import { BLACK_TEAM_URL, CLUBS, ORANGE_TEAM_URL } from "../../../test/sync-database";
import type { PageGame } from "../../../test/sync-pages";
import {
  auditRows, createSyncWorld, dumpData, gameRows, proposalRows, protocolUrl, runOnce, runRows, setProtocol, setTeamPage, type SyncWorld,
} from "../../../test/sync-run";
import { TEST_ADMIN_ID } from "../../../test/db";

// A game the sync created and the admin deleted is not created again (sync_ignored_games): real runs on invented LFF
// pages. 9001 is Black's game against an opponent, 9002 the game of Black and Orange (one LFF number, two links), 9003
// Orange's. The deletion goes through the admin's own delete (removeGame) on the world's database.

const played: PageGame = { id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9001/" };
const shared: PageGame = { id: "9002", date: "2026-06-06", time: "11:00", home: CLUBS.black, away: CLUBS.orange, protocol: "/speles/game-9002/" };
const orangeOnly: PageGame = { id: "9003", date: "2026-06-07", time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: "/speles/game-9003/" };
const HOUR = 60 * 60 * 1000;
const noReset = () => {};

let world: SyncWorld;

const gameOn = async (date: string) => (await gameRows(world.main)).filter((game) => game.date === date);
const memory = () => world.main.select().from(schema.syncIgnoredGames).orderBy(asc(schema.syncIgnoredGames.id));
const openProposals = async () => (await proposalRows(world.main)).filter((row) => row.status === "open");
const deleteAsAdmin = (gameId: number, database = world.main) =>
  withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, (writer) => removeGame(writer, gameId), database);
const fetched = () => (world.harness.deps.fetcher as unknown as { requests: string[] }).requests;
const answerOptions = () => ({ userId: TEST_ADMIN_ID, db: world.main, afterCommit: noReset, now: () => world.harness.clock });
const later = () => {
  world.harness.clock += HOUR;
};

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played, shared]);
  setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, [shared, orangeOnly]);
  setProtocol(world, played, []);
  setProtocol(world, shared, [], []);
  setProtocol(world, orangeOnly, [], []);
  await runOnce(world);
  later();
  world.harness.points.length = 0;
});

describe("deleting a game the sync created", () => {
  test("the shared game of Black and Orange is one memory row; the journal has the delete and nothing of the memory", async () => {
    const [derby] = await gameOn(shared.date);
    const before = (await auditRows(world.main)).length;
    await deleteAsAdmin(derby.id);
    assert.deepEqual((await memory()).map((row) => [row.sourceType, row.externalId, row.label]), [
      ["lff", "9002", `06.06.2026 11:00 ${CLUBS.black.name} — ${CLUBS.orange.name}`],
    ]);
    const journal = (await auditRows(world.main)).slice(before);
    assert.ok(journal.some((row) => row.tableName === "games" && row.action === "delete" && row.actor === "admin"));
    assert.ok(!journal.some((row) => row.tableName === "sync_ignored_games"), "the memory is a service row");
  });

  test("the next run creates nothing, asks nothing, counts nothing as missing; a repeat run changes nothing", async () => {
    const [derby] = await gameOn(shared.date);
    await deleteAsAdmin(derby.id);
    const proposalsBefore = (await proposalRows(world.main)).length;
    await runOnce(world);
    assert.deepEqual(await gameOn(shared.date), [], "the deleted game is not created again");
    assert.equal(await world.main.$count(schema.gameSources, eq(schema.gameSources.externalId, "9002")), 0);
    assert.equal((await proposalRows(world.main)).length, proposalsBefore, "no question about it");
    const runs = await runRows(world.main);
    assert.deepEqual(runs.slice(-3).map((row) => [row.status, row.addedCount, row.proposalsCount]), [["success", 0, 0], ["success", 0, 0], ["success", 0, 0]]);
    assert.ok(!world.harness.points.includes(`write:new:lff|9002`), "no write is even attempted");

    const dump = await dumpData(world.main);
    later();
    await runOnce(world);
    assert.deepEqual(await dumpData(world.main), dump);
    assert.equal((await proposalRows(world.main)).length, proposalsBefore);
  });

  test("after the delete the game's protocol page is not fetched; after «Atgriezt» it is again", async () => {
    const [derby] = await gameOn(shared.date);
    await deleteAsAdmin(derby.id);
    fetched().length = 0;
    await runOnce(world);
    assert.ok(!fetched().includes(protocolUrl(shared.protocol!)), "nothing is read for the deleted game");
    later();
    const [remembered] = await readIgnoredGames(world.main);
    await handleRestoreIgnored(remembered.id, { userId: TEST_ADMIN_ID, db: world.main, afterCommit: noReset, createDeps: () => world.harness.deps });
    fetched().length = 0;
    await runOnce(world);
    assert.ok(fetched().includes(protocolUrl(shared.protocol!)), "the created game's protocol is read");
  });

  test("deleted again: the row gets the new label and date, not the stale one", async () => {
    const [derby] = await gameOn(shared.date);
    await deleteAsAdmin(derby.id);
    assert.equal((await memory())[0].label.startsWith(formatFullDate(shared.date)), true);
    later();
    // The admin linked the number to another game by hand, then deleted that one too.
    const other = await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, async (writer) => {
      const game = await writer.insert(schema.games, {
        homeEntryId: world.sync.entries.black, awayEntryId: world.sync.entries.orange, venueId: world.sync.venue, date: "2026-06-08", startTime: "12:00", createdAt: START,
      });
      await writer.insert(schema.gameSources, { gameId: game.id, sourceId: world.sync.sources.black, externalId: "9002", url: null, lastSeenAt: START, createdAt: START });
      return game;
    }, world.main);
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, (writer) => removeGame(writer, other.id), world.main);
    const rows = await memory();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].label, `08.06.2026 12:00 ${CLUBS.black.name} — ${CLUBS.orange.name}`);
  });

  test("a run that writes the number to a game again (re-linked by hand) forgets the row", async () => {
    const [derby] = await gameOn(shared.date);
    await deleteAsAdmin(derby.id);
    // The admin made the game again by hand and linked Orange's number: the number is linked, so it is not dropped.
    const manual = await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, async (writer) => {
      const game = await writer.insert(schema.games, {
        homeEntryId: world.sync.entries.black, awayEntryId: world.sync.entries.orange, venueId: world.sync.venue, date: shared.date, startTime: "11:00", createdAt: START,
      });
      await writer.insert(schema.gameSources, { gameId: game.id, sourceId: world.sync.sources.orange, externalId: "9002", url: null, lastSeenAt: START, createdAt: START });
      return game;
    }, world.main);
    await runOnce(world);
    const links = await world.main.select().from(schema.gameSources).where(eq(schema.gameSources.gameId, manual.id));
    assert.deepEqual(links.map((link) => link.sourceId).sort(), [world.sync.sources.black, world.sync.sources.orange].sort(), "Black's link is added");
    assert.deepEqual(await memory(), [], "a numbered link written: the number is no longer remembered");
  });

  test("an answer: a new game of a remembered number is outdated; «yes, it is this game» links it and forgets the row", async () => {
    const noTime: PageGame = { id: "9011", date: "2026-06-23", time: null, home: CLUBS.black, away: CLUBS.opponent, protocol: null };
    setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played, shared, noTime]);
    await runOnce(world);
    const [question] = (await openProposals()).filter((row) => row.kind === "no_time");
    await world.main.insert(schema.syncIgnoredGames).values({ sourceType: "lff", externalId: "9011", label: "2026-06-23", createdAt: START });
    const result = await applyProposal({ proposalId: question.id, version: proposalVersion(question), choice: { kind: "newGame", time: "15:30" } }, answerOptions());
    assert.ok("stale" in result && result.stale.current?.status === "outdated", "no game for a deleted number");
    assert.deepEqual(await gameOn(noTime.date), []);

    // «Is it this game?» about a manual game, then the number remembered: «yes» links it and the row goes.
    await world.main.delete(schema.syncIgnoredGames);
    const manual = await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, (writer) => writer.insert(schema.games, {
      homeEntryId: world.sync.entries.black, awayOpponentId: world.sync.opponents.main, venueId: world.sync.venue, date: noTime.date, startTime: "15:30", createdAt: START,
    }), world.main);
    later();
    await runOnce(world);
    const [same] = (await openProposals()).filter((row) => row.kind === "same_game");
    await world.main.insert(schema.syncIgnoredGames).values({ sourceType: "lff", externalId: "9011", label: "2026-06-23", createdAt: START });
    const yes = await applyProposal({ proposalId: same.id, version: proposalVersion(same), choice: { kind: "sameGame", gameId: manual.id } }, answerOptions());
    assert.deepEqual(yes, { ok: true });
    assert.deepEqual(await memory(), []);
  });

  test("«Atgriezt» forgets it: the next run creates the game again with both links", async () => {
    const [derby] = await gameOn(shared.date);
    await deleteAsAdmin(derby.id);
    await runOnce(world);
    later();
    const [remembered] = await readIgnoredGames(world.main);
    const env: HandlerEnv = { userId: TEST_ADMIN_ID, db: world.main, afterCommit: noReset, createDeps: () => world.harness.deps };
    const before = (await auditRows(world.main)).length;
    assert.deepEqual(await handleRestoreIgnored(remembered.id, env), { ok: true, message: OUTCOME_TEXTS.restored });
    assert.deepEqual((await auditRows(world.main)).slice(before).map((row) => [row.tableName, row.action, row.actorUserId]), [["sync_ignored_games", "delete", TEST_ADMIN_ID]], "who returned it");
    assert.deepEqual(await memory(), []);
    assert.equal((await handleRestoreIgnored(remembered.id, env)).message, OUTCOME_TEXTS.alreadyRestored);
    assert.equal((await handleRestoreIgnored("x", env)).message, OUTCOME_TEXTS.invalidIgnoredGame);

    await runOnce(world);
    const [again] = await gameOn(shared.date);
    assert.ok(again && again.id !== derby.id, "created again, with a new id");
    const links = await world.main.select().from(schema.gameSources).where(eq(schema.gameSources.gameId, again.id));
    assert.deepEqual(links.map((link) => [link.sourceId, link.externalId]).sort(), [
      [world.sync.sources.black, "9002"], [world.sync.sources.orange, "9002"],
    ].sort());
  });

  test("a manual game of that date and sides: no «is it this game?» while remembered, the question after «Atgriezt»", async () => {
    const [derby] = await gameOn(shared.date);
    await deleteAsAdmin(derby.id);
    const manual = await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, (writer) => writer.insert(schema.games, {
      homeEntryId: world.sync.entries.black, awayEntryId: world.sync.entries.orange, venueId: world.sync.venue,
      date: shared.date, startTime: "11:30", createdAt: START,
    }), world.main);
    await runOnce(world);
    assert.deepEqual((await openProposals()).filter((row) => row.kind === "same_game"), []);
    assert.deepEqual((await gameOn(shared.date)).map((game) => game.id), [manual.id]);

    later();
    const [remembered] = await readIgnoredGames(world.main);
    await handleRestoreIgnored(remembered.id, { userId: TEST_ADMIN_ID, db: world.main, afterCommit: noReset, createDeps: () => world.harness.deps });
    await runOnce(world);
    const questions = (await openProposals()).filter((row) => row.kind === "same_game");
    assert.deepEqual(questions.map((row) => row.subjectKey), ["same:lff|9002"]);
    assert.deepEqual((await gameOn(shared.date)).map((game) => game.id), [manual.id], "asked, not created");
  });

  test("an open question about that number is closed as outdated with the delete", async () => {
    const [derby] = await gameOn(shared.date);
    await world.main.insert(schema.syncProposals).values({
      sourceId: world.sync.sources.black, kind: "same_game", subjectKey: "same:lff|9002", message: "Vai tā ir šī spēle?",
      status: "open", lastSeenAt: START, createdAt: START,
    });
    await deleteAsAdmin(derby.id);
    assert.deepEqual((await proposalRows(world.main)).filter((row) => row.subjectKey === "same:lff|9002").map((row) => row.status), ["outdated"]);
  });
});

describe("«Atgriezt» for a source without automatic loading", () => {
  test("the scheduled run does not bring the game back; a load of that source by hand does", async () => {
    const [game] = await gameOn(orangeOnly.date);
    await world.main.update(schema.sources).set({ isScheduled: false }).where(eq(schema.sources.id, world.sync.sources.orange));
    await deleteAsAdmin(game.id);
    const [remembered] = await readIgnoredGames(world.main);
    await handleRestoreIgnored(remembered.id, { userId: TEST_ADMIN_ID, db: world.main, afterCommit: noReset, createDeps: () => world.harness.deps });
    await runOnce(world);
    assert.deepEqual(await gameOn(orangeOnly.date), []);
    later();
    await runOnce(world, { kind: "source", sourceId: world.sync.sources.orange });
    assert.equal((await gameOn(orangeOnly.date)).length, 1);
  });
});

describe("what is not remembered", () => {
  test("a game entered by hand, and a link without a number, write nothing", async () => {
    const manual = await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, (writer) => writer.insert(schema.games, {
      homeEntryId: world.sync.entries.black, awayOpponentId: world.sync.opponents.main, venueId: world.sync.venue,
      date: "2026-06-20", startTime: "10:00", createdAt: START,
    }), world.main);
    await deleteAsAdmin(manual.id);
    const numberless = await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, async (writer) => {
      const game = await writer.insert(schema.games, {
        homeEntryId: world.sync.entries.black, awayOpponentId: world.sync.opponents.main, venueId: world.sync.venue,
        date: "2026-06-21", startTime: "10:00", createdAt: START,
      });
      await writer.insert(schema.gameSources, { gameId: game.id, sourceId: world.sync.sources.black, externalId: null, url: null, lastSeenAt: START, createdAt: START });
      return game;
    }, world.main);
    await deleteAsAdmin(numberless.id);
    assert.deepEqual(await memory(), []);
  });

  test("a game linked by two source types is one row per type and number", async () => {
    const viola = (await world.main.insert(schema.sources).values({ entryId: world.sync.entries.black, type: "viola", isEnabled: false, createdAt: START }).returning())[0];
    const [first] = await gameOn(played.date);
    await world.main.insert(schema.gameSources).values({ gameId: first.id, sourceId: viola.id, externalId: "V-77", url: null, lastSeenAt: START, createdAt: START });
    await deleteAsAdmin(first.id);
    assert.deepEqual((await memory()).map((row) => [row.sourceType, row.externalId]).sort(), [["lff", "9001"], ["viola", "V-77"]]);
  });
});

describe("a deletion while the run decides", () => {
  test("the known game deleted between the plan and its write: the re-plan drops the row, no game, no question", async () => {
    const [derby] = await gameOn(shared.date);
    world.harness.hooks[`write:game:${derby.id}`] = async () => {
      await deleteAsAdmin(derby.id, world.other);
    };
    const proposalsBefore = (await proposalRows(world.main)).length;
    await runOnce(world);
    assert.deepEqual(await gameOn(shared.date), []);
    assert.equal((await proposalRows(world.main)).length, proposalsBefore);
    assert.deepEqual((await runRows(world.main)).slice(-3).map((row) => row.status), ["success", "success", "success"]);
  });

  test("a new game whose number is remembered between the plan and its write is not created", async () => {
    const [derby] = await gameOn(shared.date);
    await deleteAsAdmin(derby.id);
    // Forgotten before the run, remembered again (as by a second deletion) while it decides: the basis has changed.
    await world.main.delete(schema.syncIgnoredGames);
    world.harness.hooks["write:new:lff|9002"] = async () => {
      await world.other.insert(schema.syncIgnoredGames).values({ sourceType: "lff", externalId: "9002", label: "2026-06-06 11:00", createdAt: START });
    };
    await runOnce(world);
    assert.ok(world.harness.points.includes("write:new:lff|9002"), "the plan still wanted to create it");
    assert.ok(!world.harness.points.includes("write:new:lff|9002|again"), "the fresh plan has nothing to write");
    assert.deepEqual(await gameOn(shared.date), []);
    assert.deepEqual((await runRows(world.main)).slice(-3).map((row) => row.status), ["success", "success", "success"]);
  });
});
