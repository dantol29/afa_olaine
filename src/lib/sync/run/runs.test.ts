import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { asc } from "drizzle-orm";

import { sources, syncRuns } from "@/db/schema";
import { assertRunAlive, beginSourceRun, finishRun, finishSourceRun, RunExpiredError, startRun, STUCK_RUN_TEXT, summarizeRun, UNFINISHED_SOURCE_TEXT, WRITE_RIGHT_MS } from "@/lib/sync/run/runs";
import { withServiceWrite } from "@/lib/write/service-write";
import { withWrite } from "@/lib/write/audit-write";
import { auditLog, venues } from "@/db/schema";
import { createFileDatabases, createHarness, type Database, type Harness, MINUTE, START } from "@/lib/sync/run/run-test-support";
import { TEST_ADMIN_ID } from "../../../../test/db";

let main: Database;
let other: Database;
let harness: Harness;
let sourceIds: number[];

const rows = () => main.select().from(syncRuns).orderBy(asc(syncRuns.id));
const noReset = () => {};

before(async () => {
  const databases = await createFileDatabases();
  main = databases.main;
  other = databases.other;
  const created = await main.insert(sources).values([
    { entryId: databases.data.entries.first, type: "lff", isEnabled: true, createdAt: START },
    { entryId: databases.data.entries.second, type: "lff", isEnabled: true, createdAt: START },
  ]).returning();
  sourceIds = created.map((source) => source.id);
});

beforeEach(async () => {
  await main.delete(syncRuns);
  harness = createHarness(main);
});

after(() => {});

async function started() {
  const run = await startRun(harness.deps, null);
  assert.ok(!("refused" in run), "the lock is free");
  return run;
}

describe("lock", () => {
  test("a free lock creates one whole-run row without a source", async () => {
    const run = await started();
    assert.deepEqual(run.startedAt, START);
    const [row, ...rest] = await rows();
    assert.equal(rest.length, 0);
    assert.deepEqual([row.id, row.sourceId, row.status, row.startedAt, row.finishedAt], [run.runId, null, "running", START, null]);
  });

  test("a race of two clients leaves one run row: the loser is refused", async () => {
    const otherHarness = createHarness(other);
    const results = await Promise.all([startRun(harness.deps, null), startRun(otherHarness.deps, null)]);
    const winners = results.filter((result) => !("refused" in result));
    const losers = results.filter((result) => "refused" in result);
    assert.equal(winners.length, 1);
    assert.equal(losers.length, 1);
    assert.ok(["running", "busy"].includes((losers[0] as { refused: string }).refused));
    assert.equal((await rows()).length, 1);
  });

  test("a fresh running run refuses a second one and says since when", async () => {
    await started();
    harness.clock += 10 * MINUTE;
    assert.deepEqual(await startRun(harness.deps, null), { refused: "running", since: START });
    assert.equal((await rows()).length, 1);
  });

  /** The schedule starts a run with no person, the admin's button with one: the second journals the click. */
  const starters = [["the schedule", null], ["a person", TEST_ADMIN_ID]] as const;
  const clicks = async () => (await main.select().from(auditLog).orderBy(asc(auditLog.id))).filter((row) => row.tableName === "sync_runs");

  for (const [who, startedBy] of starters) test(`another process writing at that moment is a refusal 'busy' for ${who}, and the holder still commits`, async () => {
    const journaled = (await clicks()).length;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const holder = withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, async (writer) => {
      await writer.insert(venues, { name: `Held venue of ${who}`, createdAt: START });
      await gate;
    }, other);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(await startRun(harness.deps, startedBy), { refused: "busy" });
    release();
    await holder;
    assert.equal((await rows()).length, 0);
    assert.equal((await clicks()).length, journaled);
    const again = await startRun(harness.deps, null); assert.ok(!("refused" in again), "after the holder commits the lock can be taken");
  });

  for (const [who, startedBy] of starters) test(`a run that slept past the hour, started over by ${who}: the lock closes it and its connection row, reserved letter becomes unknown, new run starts`, async () => {
    const journaled = (await clicks()).length;
    const old = await started();
    const source = await beginSourceRun(harness.deps, old, sourceIds[0]);
    await main.update(syncRuns).set({ emailStatus: "reserved" });
    harness.clock = START + WRITE_RIGHT_MS + MINUTE;
    const next = await startRun(harness.deps, startedBy);
    assert.ok(!("refused" in next));
    assert.notEqual(next.runId, old.runId);
    assert.deepEqual((await clicks()).slice(journaled).map((row) => [row.recordKey, row.actorUserId]),
      startedBy === null ? [] : [[String(next.runId), startedBy]]);

    const all = await rows();
    const oldRun = all.find((row) => row.id === old.runId)!;
    const oldSource = all.find((row) => row.id === source.rowId)!;
    assert.deepEqual([oldRun.status, oldRun.errorText, oldRun.finishedAt, oldRun.emailStatus], ["error", STUCK_RUN_TEXT, harness.clock, "unknown"]);
    assert.deepEqual([oldSource.status, oldSource.errorText], ["error", STUCK_RUN_TEXT]);
    assert.equal(all.find((row) => row.id === next.runId)!.status, "running");
    await assert.rejects(withServiceWrite((_service, tx) => assertRunAlive(tx, old, harness.clock), main), RunExpiredError);
  });
});

describe("right to write", () => {
  test("alive until the hour, expired from it; a closed run is expired", async () => {
    const run = await started();
    const check = (at: number) => withServiceWrite((_service, tx) => assertRunAlive(tx, run, at), main);
    await check(START + WRITE_RIGHT_MS - 1);
    await assert.rejects(check(START + WRITE_RIGHT_MS), RunExpiredError);
    await finishRun(harness.deps, run);
    await assert.rejects(check(START + MINUTE), RunExpiredError);
  });

  test("after an hour a write of the run is refused and nothing is written", async () => {
    const run = await started();
    harness.clock = START + 61 * MINUTE;
    await assert.rejects(beginSourceRun(harness.deps, run, sourceIds[0]), RunExpiredError);
    await assert.rejects(finishRun(harness.deps, run), RunExpiredError);
    const [row, ...rest] = await rows();
    assert.equal(rest.length, 0, "no connection row appeared");
    assert.deepEqual([row.status, row.finishedAt], ["running", null], "the run is left for the next lock to close");
  });

  test("a write that waited in the queue is judged by the clock after the wait", async () => {
    const run = await started();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const blocker = withServiceWrite(async () => {
      await gate;
    }, main);
    const queued = beginSourceRun(harness.deps, run, sourceIds[0]);
    harness.clock = START + 2 * WRITE_RIGHT_MS;
    release();
    await blocker;
    await assert.rejects(queued, RunExpiredError);
  });

  test("an admin write during the open transaction of the background waits in the queue and then passes", async () => {
    const run = await started();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const order: string[] = [];
    const background = withServiceWrite(async (_service, tx) => {
      await assertRunAlive(tx, run, harness.clock);
      order.push("background holds the write");
      await gate;
      order.push("background commits");
    }, main);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const adminWrite = withWrite({ actor: "admin", userId: TEST_ADMIN_ID, afterCommit: noReset }, async (writer) => {
      order.push("admin writes");
      await writer.insert(venues, { name: "Admin venue during a run", createdAt: START });
    }, main);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(order, ["background holds the write"]);
    release();
    await Promise.all([background, adminWrite]);
    assert.deepEqual(order, ["background holds the write", "background commits", "admin writes"]);
  });
});

describe("rows and summary", () => {
  const counts = (status: "success" | "partial" | "error", n = 0) => ({ status, addedCount: n, autoChangedCount: n, proposalsCount: n });

  test("status of a whole run from its connections", () => {
    assert.equal(summarizeRun([], false).status, "success", "no enabled connections");
    assert.equal(summarizeRun([counts("success"), counts("success")], false).status, "success");
    assert.equal(summarizeRun([counts("success"), counts("partial")], false).status, "partial");
    assert.equal(summarizeRun([counts("success"), counts("error")], false).status, "partial");
    assert.equal(summarizeRun([counts("error"), counts("error")], false).status, "error");
    assert.equal(summarizeRun([counts("success")], true).status, "error", "the run itself failed");
    assert.deepEqual(summarizeRun([counts("success", 1), counts("partial", 2)], false), { status: "partial", addedCount: 3, autoChangedCount: 3, proposalsCount: 3 });
  });

  test("a run with two connections: rows in order, counts are summed, unfinished one becomes an error", async () => {
    const run = await started();
    const first = await beginSourceRun(harness.deps, run, sourceIds[0]);
    await finishSourceRun(harness.deps, run, first, { status: "success", addedCount: 3, autoChangedCount: 2, proposalsCount: 1 });
    await beginSourceRun(harness.deps, run, sourceIds[1]);
    const summary = await finishRun(harness.deps, run);
    assert.deepEqual(summary, { status: "partial", addedCount: 3, autoChangedCount: 2, proposalsCount: 1 });
    const all = await rows();
    assert.deepEqual(all.map((row) => [row.sourceId, row.status]), [[null, "partial"], [sourceIds[0], "success"], [sourceIds[1], "error"]]);
    assert.equal(all[2].errorText, UNFINISHED_SOURCE_TEXT);
    assert.deepEqual([all[0].addedCount, all[0].autoChangedCount, all[0].proposalsCount, all[0].finishedAt], [3, 2, 1, START]);
  });

  test("a run that ends in error with a letter only reserved turns it into unknown", async () => {
    const run = await started();
    await main.update(syncRuns).set({ emailStatus: "reserved" });
    await finishRun(harness.deps, run, { errorText: "kļūda: x" });
    assert.equal((await rows())[0].emailStatus, "unknown");
  });

  test("a run without enabled connections finishes as success with zeros", async () => {
    const run = await started();
    assert.deepEqual(await finishRun(harness.deps, run), { status: "success", addedCount: 0, autoChangedCount: 0, proposalsCount: 0 });
  });

  test("a failed run finishes as an error with its text", async () => {
    const run = await started();
    await finishRun(harness.deps, run, { errorText: "kļūda: x" });
    const [row] = await rows();
    assert.deepEqual([row.status, row.errorText], ["error", "kļūda: x"]);
  });
});
