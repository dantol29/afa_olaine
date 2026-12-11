import assert from "node:assert/strict";
import { before, describe, test } from "node:test";

import * as schema from "@/db/schema";
import { countRequestsSince, loadRequestStats } from "@/lib/admin-sync-requests";
import { LATEST_REQUESTS_LIMIT, SLOWEST_PAGES_LIMIT } from "@/lib/admin-sync/requests";
import { insertDataset } from "../../test/dataset";
import { applySchema, db } from "../../test/db";
import { insertSyncData, type SyncData } from "../../test/sync-database";

// The loader of Ielāde → Pieprasījumi on the site's own database, with request rows written by hand: totals, the
// per-day bars, the per-connection table, the slowest pages, the latest requests, the period and the connection filter.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// 12:00 on 10 December 2026 in Riga (UTC+2).
const NOW = Date.UTC(2026, 11, 10, 10);
let sync: SyncData;
let runId: number;

type Row = typeof schema.syncRequests.$inferInsert;

before(async () => {
  await applySchema();
  sync = await insertSyncData(db, await insertDataset(db));
  [{ id: runId }] = await db.insert(schema.syncRuns).values({ status: "success", startedAt: NOW - 3 * DAY, createdAt: NOW }).returning({ id: schema.syncRuns.id });
  const { black, orange } = sync.sources;
  const row = (overrides: Partial<Row>): Row => ({
    runId, sourceId: black, startedAt: NOW - HOUR, purpose: "protocol", host: "lff.lv", path: "/speles/a/", httpStatus: 200,
    outcome: "ok", durationMs: 100, responseBytes: 1000, errorCode: null, createdAt: NOW, ...overrides,
  });
  await db.insert(schema.syncRequests).values([
    row({}),
    row({ durationMs: 300 }),
    row({ path: "/speles/b/", httpStatus: 404, outcome: "http_error", durationMs: 50, responseBytes: null }),
    row({ sourceId: orange, purpose: "list", path: "/klubi/x/", durationMs: 900, responseBytes: 5000, startedAt: NOW - 2 * DAY }),
    row({ sourceId: orange, purpose: "list", path: "/klubi/x/", outcome: "network_error", httpStatus: null, responseBytes: null, errorCode: "timeout", durationMs: 12_000, startedAt: NOW - 2 * DAY + 1 }),
    // 20 days ago: only in the 30- and 90-day periods.
    row({ sourceId: orange, purpose: "list", path: "/klubi/old/", durationMs: 20_000, startedAt: NOW - 20 * DAY }),
    // Refused before sending: not a request in the counts, a figure of its own; still in the latest rows.
    row({ purpose: "protocol", host: "example.com", path: "/speles/c/", outcome: "refused", httpStatus: null, responseBytes: null, errorCode: "outside_source", durationMs: 0, startedAt: NOW - 2 * HOUR }),
    // Older than 90 days: in no period.
    row({ path: "/speles/ancient/", durationMs: 99_000, startedAt: NOW - 95 * DAY }),
  ]);
});

describe("request statistics", () => {
  test("seven days: totals, bars by Riga day, connections, slowest pages and the latest rows", async () => {
    const stats = await loadRequestStats({ days: 7, sourceId: null }, NOW);
    assert.deepEqual(stats.totals, { requests: 5, failed: 2, averageMs: Math.round((100 + 300 + 50 + 900 + 12_000) / 5), bytes: 7000, refused: 1 });
    assert.equal(stats.days.length, 7);
    assert.equal(stats.days[6].day, "2026-12-10");
    assert.deepEqual(stats.days.map((bar) => bar.count), [0, 0, 0, 0, 2, 0, 3]);
    assert.deepEqual(stats.days.map((bar) => bar.errors), [0, 0, 0, 0, 1, 0, 1]);
    assert.deepEqual(stats.connections, [
      { sourceId: sync.sources.black, requests: 3, failed: 1, averageMs: 150 },
      { sourceId: sync.sources.orange, requests: 2, failed: 1, averageMs: 6450 },
    ]);
    assert.deepEqual(stats.slowest.map((page) => [page.path, page.purpose, page.requests, page.averageMs]), [
      ["/klubi/x/", "list", 2, 6450], ["/speles/a/", "protocol", 2, 200], ["/speles/b/", "protocol", 1, 50],
    ]);
    assert.equal(stats.latest[0].startedAt, NOW - HOUR);
    assert.ok(stats.latest.every((row, index) => index === 0 || row.startedAt <= stats.latest[index - 1].startedAt), "newest first");
    assert.ok(stats.latest.every((row) => row.runId === runId));
    assert.ok(stats.latest.every((row) => row.runStartedAt === NOW - 3 * DAY), "the load is named by its time");
    assert.ok(stats.latest.some((row) => row.outcome === "refused"), "the latest rows still list a refused address");
    assert.ok(!stats.slowest.some((page) => page.host === "example.com"));
    assert.equal(await countRequestsSince(NOW - 7 * DAY), 5, "the panel's total counts sent requests only");
  });

  test("a longer period reaches further back; nothing older than its first day", async () => {
    const month = await loadRequestStats({ days: 30, sourceId: null }, NOW);
    assert.equal(month.totals.requests, 6);
    assert.equal(month.slowest[0].path, "/klubi/old/");
    assert.equal((await loadRequestStats({ days: 90, sourceId: null }, NOW)).totals.requests, 6);
  });

  test("one connection only", async () => {
    const stats = await loadRequestStats({ days: 7, sourceId: sync.sources.orange }, NOW);
    assert.equal(stats.totals.requests, 2);
    assert.deepEqual(stats.connections.map((row) => row.sourceId), [sync.sources.orange]);
    assert.ok(stats.latest.every((row) => row.sourceId === sync.sources.orange));
  });

  test("an empty period", async () => {
    const stats = await loadRequestStats({ days: 7, sourceId: null }, NOW + 200 * DAY);
    assert.deepEqual(stats.totals, { requests: 0, failed: 0, averageMs: null, bytes: 0, refused: 0 });
    assert.deepEqual([stats.connections, stats.slowest, stats.latest], [[], [], []]);
    assert.ok(stats.days.every((bar) => bar.count === 0 && bar.heightPercent === 0));
  });

  test("the slowest pages and the latest requests are capped", async () => {
    const many = Array.from({ length: LATEST_REQUESTS_LIMIT + 5 }, (_, index) => ({
      runId, sourceId: null, startedAt: NOW + 10 * DAY + index, purpose: "other" as const, host: "lff.lv", path: `/p/${index}/`,
      outcome: "ok" as const, durationMs: index, createdAt: NOW,
    }));
    await db.insert(schema.syncRequests).values(many);
    const stats = await loadRequestStats({ days: 7, sourceId: null }, NOW + 11 * DAY);
    assert.equal(stats.latest.length, LATEST_REQUESTS_LIMIT);
    assert.equal(stats.latest[0].startedAt, NOW + 10 * DAY + LATEST_REQUESTS_LIMIT + 4);
    assert.equal(stats.slowest.length, SLOWEST_PAGES_LIMIT);
    assert.equal(stats.connections[0].sourceId, null);
    assert.equal(await countRequestsSince(NOW + 10 * DAY), LATEST_REQUESTS_LIMIT + 5);
  });
});
