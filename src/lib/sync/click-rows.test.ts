import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import { eq } from "drizzle-orm";

import * as schema from "@/db/schema";
import { handleLoadSource, handleRejectGroup, handleReopen, handleStartRun, type HandlerEnv } from "@/lib/admin-sync/handlers";
import { rememberDeletedGame, restoreIgnoredGame, readIgnoredGames } from "@/lib/sync/ignored-games";
import { applyProposal } from "@/lib/sync/proposals/answer";
import { proposalVersion } from "@/lib/sync/proposals/version";
import { startRun } from "@/lib/sync/run/runs";
import { START } from "@/lib/sync/run/run-test-support";
import { readKnownGame } from "@/lib/sync/snapshot";
import { withWrite } from "@/lib/write/audit-write";

import { TEST_ADMIN_ID } from "../../../test/db";
import { BLACK_TEAM_URL, ORANGE_TEAM_URL } from "../../../test/sync-database";
import type { PageGame } from "../../../test/sync-pages";
import {
  auditRows, CLUBS, createSyncWorld, dumpData, gameRows, proposalRows, runOnce, runRows, setProtocol, setTeamPage, type SyncWorld,
} from "../../../test/sync-run";

// The journal rows of a person's clicks that change no club data (reject and reopen, a run started by hand, a deleted
// game returned) and of their answers, between real runs of the pipeline. All names are invented.

const HOUR = 60 * 60 * 1000;
const NOBODY = 999_999;
const shared: PageGame = { id: "9002", date: "2026-06-06", time: "11:00", home: CLUBS.black, away: CLUBS.orange, protocol: "/speles/game-9002/" };

let world: SyncWorld;
let env: HandlerEnv;
let scheduled: (() => Promise<void>)[];
let gameId: number;

const adminEdit = (values: Partial<typeof schema.games.$inferInsert>) => withWrite(
  { actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) => writer.update(schema.games, { id: gameId }, values), world.main,
);
const nextRun = async () => {
  world.harness.clock += HOUR;
  await runOnce(world);
};
const question = async () => (await proposalRows(world.main)).find((row) => row.kind === "manual_differs")!;
const item = async () => {
  const row = await question();
  return { proposalId: row.id, version: proposalVersion(row) };
};
const mark = async () => (await auditRows(world.main)).length;
const since = async (from: number) => (await auditRows(world.main)).slice(from);
const brief = async (from: number) => (await since(from)).map((row) => ({
  actor: row.actor, user: row.actorUserId, table: row.tableName, key: row.recordKey, action: row.action,
  before: row.beforeJson && JSON.parse(row.beforeJson), after: row.afterJson && JSON.parse(row.afterJson),
}));

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [shared]);
  setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, [shared]);
  setProtocol(world, shared, [], []);
  scheduled = [];
  env = {
    userId: TEST_ADMIN_ID, db: world.main, now: () => world.harness.clock, afterCommit: () => {},
    createDeps: () => world.harness.deps, schedule: (callback) => { scheduled.push(callback); },
  };
  await runOnce(world);
  [{ id: gameId }] = (await gameRows(world.main)).filter((game) => game.date === shared.date);
  await adminEdit({ startTime: "13:00" });
  await nextRun();
});

describe("reject and reopen", () => {
  test("one row each with the person; a stale click writes none", async () => {
    const seen = await item();
    let from = await mark();
    assert.ok((await handleRejectGroup({ items: [seen] }, env)).ok);
    const row = { actor: "admin", user: TEST_ADMIN_ID, table: "sync_proposals", key: String(seen.proposalId), action: "update" };
    assert.deepEqual(await brief(from), [{ ...row, before: { status: "open" }, after: { status: "rejected" } }]);

    from = await mark();
    assert.equal((await handleRejectGroup({ items: [seen] }, env)).ok, false);
    assert.equal((await handleReopen(seen, env)).ok, false, "the version before the rejection");
    assert.deepEqual(await since(from), []);

    assert.ok((await handleReopen(await item(), env)).ok);
    assert.deepEqual(await brief(from), [{ ...row, before: { status: "rejected" }, after: { status: "open" } }]);
  });

  test("a batch with a stale card rejects nothing and journals nothing", async () => {
    const from = await mark();
    const outcome = await handleRejectGroup({ items: [await item(), { proposalId: 999_999, version: "x" }] }, env);
    assert.equal(outcome.ok, false);
    assert.equal((await question()).status, "open");
    assert.deepEqual(await since(from), []);
  });

  test("they neither count as an edit of the game nor change what the sync decides next", async () => {
    const known = async () => readKnownGame(world.main, (await gameRows(world.main)).find((game) => game.id === gameId)!);
    await nextRun();
    const [knownBefore, clubBefore, questionsBefore] = [await known(), await dumpData(world.main), await proposalRows(world.main)];
    assert.ok((await handleRejectGroup({ items: [await item()] }, env)).ok);
    assert.ok((await handleReopen(await item(), env)).ok);
    assert.deepEqual(await known(), knownBefore);
    await nextRun();
    const after = await dumpData(world.main);
    const withoutClicks = (after.audit_log as (typeof schema.auditLog.$inferSelect)[]).filter((row) => row.tableName !== "sync_proposals");
    assert.deepEqual({ ...after, audit_log: withoutClicks }, clubBefore);
    assert.deepEqual((await proposalRows(world.main)).map((row) => [row.id, row.status, row.afterJson]),
      questionsBefore.map((row) => [row.id, row.status, row.afterJson]));
  });
});

describe("an answer", () => {
  test("writes as the sync of its connection and carries the person", async () => {
    const from = await mark();
    assert.deepEqual(await applyProposal(await item(), { userId: TEST_ADMIN_ID, db: world.main, afterCommit: () => {} }), { ok: true });
    assert.deepEqual((await since(from)).map((row) => [row.tableName, row.actor, row.actorSourceId, row.actorUserId]),
      [["games", "sync", world.sync.sources.black, TEST_ADMIN_ID]]);
  });
});

describe("a run", () => {
  const clicks = (rows: (typeof schema.auditLog.$inferSelect)[]) => rows.filter((row) => row.tableName === "sync_runs");

  test("started by hand: one row naming the run; its own writes name nobody", async () => {
    const added: PageGame = { ...shared, id: "9003", date: "2026-06-13", away: CLUBS.opponent, protocol: null };
    setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [shared, added]);
    world.harness.clock += HOUR;
    const from = await mark();
    const outcome = await handleStartRun(env);
    assert.ok(outcome.ok);
    assert.deepEqual(await brief(from), [{
      actor: "admin", user: TEST_ADMIN_ID, table: "sync_runs", key: String(outcome.runId), action: "create",
      before: null, after: { status: "running", started_at: world.harness.clock },
    }]);

    const refused = await mark();
    assert.equal((await handleStartRun(env)).ok, false, "one is going");
    assert.deepEqual(await since(refused), []);

    await scheduled[0]();
    const own = await since(refused);
    assert.ok(own.length > 0, "the run wrote something");
    assert.deepEqual([...new Set(own.map((row) => `${row.actor} ${row.actorUserId}`))], ["sync null"]);
  });

  test("of one connection names it; a turned-off one starts and journals nothing", async () => {
    const black = world.sync.sources.black;
    const from = await mark();
    const outcome = await handleLoadSource(black, env);
    assert.ok(outcome.ok);
    assert.deepEqual(JSON.parse(clicks(await since(from))[0].afterJson!).source_ids, [black]);
    await scheduled[0]();

    await world.main.update(schema.sources).set({ isEnabled: false }).where(eq(schema.sources.id, black));
    const refused = await mark();
    assert.equal((await handleLoadSource(black, env)).ok, false);
    assert.deepEqual(await since(refused), []);
  });

  test("of the schedule has no person at all", async () => {
    const from = await mark();
    await nextRun();
    assert.deepEqual(clicks(await since(from)), []);
    assert.deepEqual((await since(0)).filter((row) => row.actor === "sync" && row.actorUserId !== null), []);
  });

  test("the click and the lock are one transaction: a row that cannot be journaled starts nothing", async () => {
    const runs = await runRows(world.main);
    await assert.rejects(startRun(world.harness.deps, NOBODY));
    assert.deepEqual(await runRows(world.main), runs);
  });
});

describe("a deleted game returned", () => {
  const remember = async () => {
    await withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: () => {} }, (writer) => rememberDeletedGame(writer, gameId), world.main);
    return (await readIgnoredGames(world.main))[0];
  };

  test("one row holding what was removed; a second click writes none", async () => {
    const remembered = await remember();
    const from = await mark();
    assert.equal(await restoreIgnoredGame(remembered.id, TEST_ADMIN_ID, world.main), true);
    assert.equal(await restoreIgnoredGame(remembered.id, TEST_ADMIN_ID, world.main), false);
    assert.deepEqual(await brief(from), [{
      actor: "admin", user: TEST_ADMIN_ID, table: "sync_ignored_games", key: String(remembered.id), action: "delete", after: null,
      before: {
        id: remembered.id, source_type: remembered.sourceType, external_id: remembered.externalId, label: remembered.label,
        created_at: remembered.createdAt,
      },
    }]);
  });

  test("stays remembered when the row cannot be journaled", async () => {
    const remembered = await remember();
    await assert.rejects(restoreIgnoredGame(remembered.id, NOBODY, world.main));
    assert.ok((await readIgnoredGames(world.main)).some((row) => row.id === remembered.id));
  });
});
