import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import { desc, eq, isNull } from "drizzle-orm";

import * as schema from "@/db/schema";
import { loadHomeSources, loadSyncStats } from "@/lib/admin-sync-data";
import { createMapFetcher, type MapPage } from "@/lib/sync/fetch";
import { runSync } from "@/lib/sync/pipeline";
import { createHarness } from "@/lib/sync/run/run-test-support";
import { startSyncRun } from "@/lib/sync/run/start";
import { insertDataset } from "../../test/dataset";
import { applySchema, db } from "../../test/db";
import { BLACK_TEAM_URL, CID, CLUBS, insertSyncData, ORANGE_TEAM_URL, type SyncData } from "../../test/sync-database";
import { lffProtocolPage, lffTeamPage, type PageGame } from "../../test/sync-pages";

// The statistics loader on the site's own database: first with no run at all, then after one real run of the pipeline
// and some old and failed rows added by hand. Names are invented.

const DAY_MS = 24 * 60 * 60 * 1000;
const played: PageGame = { id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [1, 0], protocol: "/speles/game-9001/" };
let sync: SyncData;

before(async () => {
  await applySchema();
  sync = await insertSyncData(db, await insertDataset(db));
});

describe("sync statistics", () => {
  test("before any run: every connection has no success, nothing failed, an empty week", async () => {
    const stats = await loadSyncStats();
    assert.equal(stats.connections.length, 2);
    for (const connection of stats.connections) {
      assert.deepEqual([connection.lastSuccessAt, connection.failedInARow, connection.openQuestions], [null, 0, 0]);
    }
    assert.deepEqual(stats.week, { runs: 0, added: 0, changed: 0, errorRuns: 0, partialRuns: 0, longestMs: null, questionsCreated: 0, questionsClosed: 0, requests: 0 });
  });

  test("after a real run: counts of the run, its questions and the connections", async () => {
    const pages: Record<string, MapPage> = {
      [BLACK_TEAM_URL]: lffTeamPage({ cid: CID, club: CLUBS.black, games: [played] }),
      [ORANGE_TEAM_URL]: lffTeamPage({ cid: CID, club: CLUBS.orange, games: [] }),
      "https://lff.lv/speles/game-9001/": lffProtocolPage({
        cid: CID, date: played.date, time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [1, 0],
        events: [{ side: "home", kind: "goal", minute: 5, player: { name: "Nezināmais Vārtu Guvējs" } }], referees: [],
      }),
    };
    const harness = createHarness(db);
    harness.deps.now = Date.now;
    harness.deps.fetcher = createMapFetcher(pages);
    const gamesBefore = (await db.select().from(schema.games)).length;
    let later: (() => Promise<void>) | undefined;
    await startSyncRun({ kind: "all" }, null, harness.deps, runSync, (callback) => {
      later = callback;
    });
    await later!();

    const [whole] = await db.select().from(schema.syncRuns);
    const stats = await loadSyncStats();
    assert.equal(stats.week.runs, 1);
    assert.equal(stats.week.added, whole.addedCount);
    assert.equal((await db.select().from(schema.games)).length - gamesBefore, 1);
    assert.ok((await db.select().from(schema.gameSources)).length > 0);
    assert.equal(stats.week.added, 1, "one new game counts once, whatever links come with it");
    assert.equal(stats.week.changed, whole.autoChangedCount);
    assert.equal(stats.week.errorRuns, whole.status === "error" ? 1 : 0);
    assert.ok(stats.week.longestMs !== null && stats.week.longestMs >= 0);
    const opened = (await db.select().from(schema.syncProposals)).length;
    assert.ok(opened > 0);
    assert.equal(stats.week.questionsCreated, opened);
    assert.equal(stats.week.questionsClosed, 0);
    // The map fetcher reports every page it serves: two team pages and the protocol.
    assert.equal(stats.week.requests, (await db.select().from(schema.syncRequests)).length);
    assert.equal(stats.week.requests, 3);
    const black = stats.connections.find((connection) => connection.id === sync.sources.black)!;
    assert.ok(black.lastSuccessAt !== null && black.failedInARow === 0);
    assert.ok(black.openQuestions > 0);
  });

  test("old runs are outside the week; failures in a row count from the newest row", async () => {
    const now = Date.now();
    const base = { sourceId: null, finishedAt: now, createdAt: now };
    await db.insert(schema.syncRuns).values({ ...base, status: "error", startedAt: now - 8 * DAY_MS, errorText: "old" });
    const before = (await loadSyncStats(now)).week;
    assert.equal(before.runs, 1, "the old row is not in the week");
    const [run] = await db.select().from(schema.syncRuns);
    const request = { runId: run.id, purpose: "list" as const, host: "lff.lv", path: "/x/", outcome: "ok" as const, durationMs: 1, createdAt: now };
    await db.insert(schema.syncRequests).values([{ ...request, startedAt: now - 8 * DAY_MS }, { ...request, startedAt: now - 1000 }]);
    assert.equal((await loadSyncStats(now)).week.requests, before.requests + 1, "a request older than the week is not counted");
    const successAt = now - 2000;
    await db.insert(schema.syncRuns).values({ sourceId: sync.sources.orange, status: "success", startedAt: successAt, finishedAt: successAt + 1, createdAt: now });
    await db.insert(schema.syncRuns).values([
      { ...base, status: "error", startedAt: now - 1000, errorText: "x" },
      { sourceId: sync.sources.orange, status: "error", startedAt: now + 10, finishedAt: now + 20, createdAt: now, errorText: "x" },
      { sourceId: sync.sources.orange, status: "partial", startedAt: now + 30, finishedAt: now + 40, createdAt: now },
    ]);
    const stats = await loadSyncStats(now + 100);
    assert.equal(stats.week.runs, 2);
    assert.equal(stats.week.errorRuns, 1);
    const orange = stats.connections.find((connection) => connection.id === sync.sources.orange)!;
    // The error and the partial row after the success; the run's own earlier error row is behind it.
    assert.equal(orange.failedInARow, 2);
    assert.equal(orange.lastSuccessAt, successAt);
  });
});

test("Sākums reads the enabled connections, automatic and manual, with their last load and failures, and the latest whole load", async () => {
  const { sources: home, lastWholeRun } = await loadHomeSources();
  const stats = (await loadSyncStats()).connections;
  const automatic = home.filter((row) => row.isScheduled);
  assert.deepEqual(
    automatic.map((row) => [row.id, row.label, row.lastSuccessAt, row.failedInARow, row.openQuestions]),
    stats.map((row) => [row.id, row.label, row.lastSuccessAt, row.failedInARow, row.openQuestions]),
  );
  assert.equal(automatic.every((row) => row.lastRun !== null), true);
  const [latest] = await db.select().from(schema.syncRuns).where(isNull(schema.syncRuns.sourceId)).orderBy(desc(schema.syncRuns.id)).limit(1);
  assert.deepEqual(lastWholeRun, { status: latest.status, startedAt: latest.startedAt, errorText: latest.errorText });
  // A manual connection stays, marked; a switched-off one is gone.
  await db.update(schema.sources).set({ isScheduled: false }).where(eq(schema.sources.id, sync.sources.black));
  assert.equal((await loadHomeSources()).sources.find((row) => row.id === sync.sources.black)?.isScheduled, false);
  await db.update(schema.sources).set({ isEnabled: false }).where(eq(schema.sources.id, sync.sources.black));
  assert.equal((await loadHomeSources()).sources.some((row) => row.id === sync.sources.black), false);
});
