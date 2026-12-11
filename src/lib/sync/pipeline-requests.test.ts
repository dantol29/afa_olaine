import assert from "node:assert/strict";
import { beforeEach, describe, mock, test } from "node:test";

import { asc } from "drizzle-orm";

import * as schema from "@/db/schema";
import { createHttpFetcher, MAX_PAGE_BYTES } from "@/lib/sync/fetch";
import { createRequestLog, REQUEST_RETENTION_MS } from "@/lib/sync/run/requests";
import { RunExpiredError, startRun, WRITE_RIGHT_MS } from "@/lib/sync/run/runs";
import { START } from "@/lib/sync/run/run-test-support";
import { CLUBS } from "../../../test/sync-database";
import type { PageGame } from "../../../test/sync-pages";
import {
  auditRows, createSyncWorld, dumpData, gameRows, protocolUrl, runOnce, runRows, setProtocol, setTeamPage, type SyncWorld,
} from "../../../test/sync-run";
import { BLACK_TEAM_URL, ORANGE_TEAM_URL } from "../../../test/sync-database";

// The request log of a whole run: one row per HTTP request through the real network fetcher (a stand-in `fetch` serves
// the invented pages), with the purpose named where the page is asked for, no query string and nothing of the body;
// old rows go at the end of every run, and a log that cannot be written does not fail the run.

const played: PageGame = { id: "9001", date: "2026-05-31", time: "10:00", home: CLUBS.black, away: CLUBS.opponent, score: [2, 1], protocol: "/speles/game-9001/" };
const shared: PageGame = { id: "9002", date: "2026-06-06", time: "11:00", home: CLUBS.black, away: CLUBS.orange, protocol: "/speles/game-9002/" };
const orangeOnly: PageGame = { id: "9003", date: "2026-06-07", time: "12:00", home: CLUBS.otherOpponent, away: CLUBS.orange, protocol: "/speles/game-9003/" };

let world: SyncWorld;
/** Addresses the stand-in network answers with a body declared larger than the fetcher reads. */
let tooLarge: Set<string>;

const requestRows = () => world.main.select().from(schema.syncRequests).orderBy(asc(schema.syncRequests.id));

beforeEach(async () => {
  world = await createSyncWorld();
  world.harness.clock = START;
  setTeamPage(world, BLACK_TEAM_URL, CLUBS.black, [played, shared]);
  setTeamPage(world, ORANGE_TEAM_URL, CLUBS.orange, [shared, orangeOnly]);
  setProtocol(world, played, []);
  // 9002 has no protocol page (404); 9003's is too large.
  tooLarge = new Set([protocolUrl(orangeOnly.protocol!)]);
  const fetchImpl = (async (url: string) => {
    if (tooLarge.has(url)) return new Response("x", { headers: { "Content-Length": String(MAX_PAGE_BYTES + 1) } });
    const page = world.pages[url];
    return typeof page === "string" ? new Response(page) : new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  world.harness.deps.fetcher = createHttpFetcher({ fetchImpl, sleep: async () => {} });
});

describe("the request log of a run", () => {
  test("one row per request: purpose, status, outcome, size; host and path only; no journal rows", async () => {
    const answer = await runOnce(world);
    assert.ok("runId" in answer);
    const rows = await requestRows();
    const { black, orange } = world.sync.sources;
    const summary = rows.map((row) => [row.sourceId, row.purpose, row.path, row.httpStatus, row.outcome]);
    assert.deepEqual(summary.filter(([, purpose]) => purpose === "list"), [
      [black, "list", new URL(BLACK_TEAM_URL).pathname, 200, "ok"],
      [orange, "list", new URL(ORANGE_TEAM_URL).pathname, 200, "ok"],
    ]);
    assert.ok(summary.some((row) => row[0] === black && row[2] === "/speles/game-9001/" && row[4] === "ok"));
    assert.ok(summary.some((row) => row[2] === "/speles/game-9002/" && row[3] === 404 && row[4] === "http_error"));
    const large = rows.find((row) => row.path === "/speles/game-9003/");
    assert.deepEqual([large?.sourceId, large?.purpose, large?.outcome, large?.responseBytes], [orange, "protocol", "too_large", null], "refused unread: nothing received");

    for (const row of rows) {
      assert.equal(row.runId, answer.runId);
      assert.equal(row.host, "lff.lv");
      assert.ok(!row.path.includes("?") && !row.path.includes("cid="), row.path);
      assert.ok(row.startedAt <= START && row.startedAt > START - 60_000);
      assert.equal(row.errorCode, null);
    }
    const listRow = rows.find((row) => row.sourceId === black && row.purpose === "list")!;
    assert.equal(listRow.responseBytes, Buffer.byteLength(world.pages[BLACK_TEAM_URL] as string));
    assert.deepEqual(Object.keys(listRow).sort(), [
      "createdAt", "durationMs", "errorCode", "host", "httpStatus", "id", "outcome", "path", "purpose", "responseBytes", "runId", "sourceId", "startedAt",
    ], "no column holds a page's content");
    assert.ok(!(await auditRows(world.main)).some((row) => row.tableName === "sync_requests"), "the log is not in the journal");
  });

  test("a repeat run adds its own rows but changes no club table and no journal", async () => {
    await runOnce(world);
    const firstCount = (await requestRows()).length;
    const before = await dumpData(world.main);
    world.harness.clock = START + 60 * 60 * 1000 + 1;
    world.harness.resets = 0;
    await runOnce(world);
    assert.deepEqual(await dumpData(world.main), before);
    assert.equal(world.harness.resets, 0, "the log is not a change of data");
    assert.ok((await requestRows()).length > firstCount);
  });

  test(`rows older than ${REQUEST_RETENTION_MS / 86_400_000} days are deleted at the end of a run`, async () => {
    await runOnce(world);
    const [firstRun] = await runRows(world.main);
    const secondRunAt = START + 60 * 60 * 1000 + 1;
    const old = (age: number) => ({
      runId: firstRun.id, startedAt: secondRunAt - age, purpose: "list" as const, host: "lff.lv", path: "/old/", outcome: "ok" as const, durationMs: 1, createdAt: START,
    });
    await world.main.insert(schema.syncRequests).values([old(REQUEST_RETENTION_MS + 1), old(REQUEST_RETENTION_MS - 60_000)]);
    world.harness.clock = secondRunAt;
    await runOnce(world);
    const ages = (await requestRows()).filter((row) => row.path === "/old/").map((row) => secondRunAt - row.startedAt);
    assert.deepEqual(ages, [REQUEST_RETENTION_MS - 60_000]);
  });

  test("a log that cannot be written is dropped with a short message; the run does its work and ends as usual", async () => {
    await world.main.$client.execute("DROP TABLE sync_requests");
    const logged = mock.method(console, "error", () => {});
    try {
      await runOnce(world);
    } finally {
      logged.mock.restore();
    }
    const [run] = (await runRows(world.main)).filter((row) => row.sourceId === null);
    assert.notEqual(run.status, "error");
    assert.notEqual(run.status, "running");
    assert.ok((await gameRows(world.main)).some((game) => game.date === played.date), "the games were still written");
    const messages = logged.mock.calls.map((call) => call.arguments);
    assert.ok(messages.length > 0);
    for (const args of messages) {
      assert.equal(args.length, 1, "one line, no objects");
      assert.match(String(args[0]), /^Sync request log: .+ failed \(run \d+\): \w+$/);
    }
  });

  test("a log whose run lost its right to write writes nothing and stops the run", async () => {
    const asked: string[] = [];
    const inner = world.harness.deps.fetcher;
    world.harness.deps.fetcher = (request) => {
      asked.push(request.url);
      return inner(request);
    };
    // The hour runs out while the first connection is being read: its flush is the first write after that.
    world.harness.hooks[`read:${world.sync.sources.black}`] = () => {
      world.harness.clock = START + WRITE_RIGHT_MS + 1;
    };
    await runOnce(world);
    assert.deepEqual(await requestRows(), []);
    assert.deepEqual(asked, [BLACK_TEAM_URL], "the run stopped after the first connection's reading");
    const [whole] = (await runRows(world.main)).filter((row) => row.sourceId === null);
    assert.equal(whole.status, "running", "left for the next lock to close");
    assert.ok(!(await gameRows(world.main)).some((game) => game.date === played.date), "nothing written after the hour");
  });

  test("flush and prune of an expired run throw RunExpiredError and change nothing", async () => {
    const run = await startRun(world.harness.deps, null);
    assert.ok("runId" in run);
    const old = { runId: run.runId, startedAt: START - REQUEST_RETENTION_MS - 1, purpose: "list" as const, host: "lff.lv", path: "/old/", outcome: "ok" as const, durationMs: 1, createdAt: START };
    await world.main.insert(schema.syncRequests).values(old);
    const log = createRequestLog(world.harness.deps, run);
    log.observerFor(world.sync.sources.black)({
      url: BLACK_TEAM_URL, purpose: "list", outcome: "ok", httpStatus: 200, durationMs: 5, responseBytes: 10, errorCode: null,
    });
    world.harness.clock = START + WRITE_RIGHT_MS + 1;
    await assert.rejects(log.flush(), RunExpiredError);
    await assert.rejects(log.prune(), RunExpiredError);
    assert.deepEqual((await requestRows()).map((row) => row.path), ["/old/"], "no new row, the old one not deleted");
  });

  test("a request of the check keeps its own time when the save writes it later", async () => {
    const run = await startRun(world.harness.deps, null);
    assert.ok("runId" in run);
    const log = createRequestLog(world.harness.deps, run);
    log.observerFor(world.sync.sources.black)({
      url: BLACK_TEAM_URL, purpose: "list", outcome: "ok", httpStatus: 200, durationMs: 5, responseBytes: 10, errorCode: null, startedAt: START - 90_000,
    });
    await log.flush();
    assert.deepEqual((await requestRows()).map((row) => row.startedAt), [START - 90_000]);
  });
});
