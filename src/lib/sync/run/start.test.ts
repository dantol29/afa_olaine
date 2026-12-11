import assert from "node:assert/strict";
import { before, beforeEach, describe, mock, test } from "node:test";

import { asc } from "drizzle-orm";

import { sources, syncRuns } from "@/db/schema";
import { createFileDatabases, createHarness, type Database, type Harness, MINUTE, START } from "@/lib/sync/run/run-test-support";
import { beginSourceRun, finishSourceRun, WRITE_RIGHT_MS } from "@/lib/sync/run/runs";
import { completeRun, type RunWork, type Schedule, startSyncRun } from "@/lib/sync/run/start";

let main: Database;
let harness: Harness;
let sourceId: number;

before(async () => {
  const databases = await createFileDatabases();
  main = databases.main;
  [{ id: sourceId }] = await main.insert(sources).values({ entryId: databases.data.entries.first, type: "lff", isEnabled: true, createdAt: START }).returning();
});

beforeEach(async () => {
  await main.delete(syncRuns);
  harness = createHarness(main);
});

/** Collects what would run after the response, so a test decides when "after" happens. */
function fakeSchedule() {
  const pending: (() => Promise<void>)[] = [];
  const schedule: Schedule = (callback) => {
    pending.push(callback);
  };
  return { schedule, pending, runAll: () => Promise.all(pending.splice(0).map((callback) => callback())) };
}

const emptyWork: RunWork = async (run, _scope, deps) => {
  await completeRun(deps, run);
  return { changedData: false };
};

const runRows = () => main.select().from(syncRuns).orderBy(asc(syncRuns.id));

describe("starting a run", () => {
  test("the lock is taken and the answer is ready before any work happens", async () => {
    const later = fakeSchedule();
    let worked = false;
    const answer = await startSyncRun({ kind: "all" }, null, harness.deps, async (run, _scope, deps) => {
      worked = true;
      return emptyWork(run, { kind: "all" }, deps);
    }, later.schedule);
    assert.ok("runId" in answer);
    assert.equal(worked, false, "nothing ran before the response");
    assert.deepEqual((await runRows()).map((row) => [row.id, row.status]), [[answer.runId, "running"]]);
    assert.equal(later.pending.length, 1);
    assert.deepEqual(harness.points, []);

    await later.runAll();
    assert.equal(worked, true);
    assert.deepEqual(harness.points, ["locked", "beforeFinish"]);
    assert.deepEqual((await runRows()).map((row) => row.status), ["success"]);
  });

  test("while a run is going the second start is refused and schedules nothing", async () => {
    const later = fakeSchedule();
    await startSyncRun({ kind: "all" }, null, harness.deps, emptyWork, later.schedule);
    harness.clock += 5 * MINUTE;
    assert.deepEqual(await startSyncRun({ kind: "source", sourceId }, null, harness.deps, emptyWork, later.schedule), { refused: "running", since: START });
    assert.equal(later.pending.length, 1);
    assert.equal((await runRows()).length, 1);
  });

  test("the cache is reset once at the end when the work changed data, and not when it did not", async () => {
    const later = fakeSchedule();
    await startSyncRun({ kind: "all" }, null, harness.deps, async (run, _scope, deps) => {
      await completeRun(deps, run);
      return { changedData: true };
    }, later.schedule);
    await later.runAll();
    assert.equal(harness.resets, 1);

    harness.resets = 0;
    await startSyncRun({ kind: "all" }, null, harness.deps, emptyWork, later.schedule);
    await later.runAll();
    assert.equal(harness.resets, 0);
  });

  test("the work receives the run and the scope", async () => {
    const later = fakeSchedule();
    const seen: unknown[] = [];
    const answer = await startSyncRun({ kind: "source", sourceId }, null, harness.deps, async (run, scope, deps) => {
      seen.push(run.runId, scope);
      return emptyWork(run, scope, deps);
    }, later.schedule);
    await later.runAll();
    assert.deepEqual(seen, ["runId" in answer ? answer.runId : -1, { kind: "source", sourceId }]);
  });

  test("an exception in the work is logged, closes the run as an error and still resets the cache once; nothing escapes", async () => {
    const logged = mock.method(console, "error", () => {});
    try {
      const later = fakeSchedule();
      await startSyncRun({ kind: "all" }, null, harness.deps, async (run, _scope, deps) => {
        const source = await beginSourceRun(deps, run, sourceId);
        await finishSourceRun(deps, run, source, { status: "success", addedCount: 1, autoChangedCount: 0, proposalsCount: 0 });
        throw new Error("unexpected page");
      }, later.schedule);
      await later.runAll();
      const [run] = await runRows();
      assert.deepEqual([run.status, run.errorText, run.addedCount], ["error", "kļūda: unexpected page", 1]);
      assert.equal(harness.resets, 1, "rows were written before the failure");
      assert.ok(logged.mock.calls.some((call) => String(call.arguments[0]).includes("Sync run failed")));
    } finally {
      logged.mock.restore();
    }
  });

  test("a work whose right to write ran out is logged and left for the next lock; the cache is still reset", async () => {
    const logged = mock.method(console, "error", () => {});
    try {
      const later = fakeSchedule();
      await startSyncRun({ kind: "all" }, null, harness.deps, async (run, _scope, deps) => {
        harness.clock = START + WRITE_RIGHT_MS + MINUTE;
        return emptyWork(run, { kind: "all" }, deps);
      }, later.schedule);
      await later.runAll();
      assert.deepEqual((await runRows()).map((row) => row.status), ["running"]);
      assert.equal(harness.resets, 1);
      const next = await startSyncRun({ kind: "all" }, null, harness.deps, emptyWork, later.schedule);
      assert.ok("runId" in next, "the stale run no longer holds the lock");
      assert.deepEqual((await runRows()).map((row) => row.status), ["error", "running"]);
    } finally {
      logged.mock.restore();
    }
  });

  test("a cache reset that throws does not fail the run", async () => {
    const logged = mock.method(console, "error", () => {});
    try {
      harness.deps.resetCache = () => {
        throw new Error("no cache");
      };
      const later = fakeSchedule();
      await startSyncRun({ kind: "all" }, null, harness.deps, async (run, _scope, deps) => {
        await completeRun(deps, run);
        return { changedData: true };
      }, later.schedule);
      await later.runAll();
      assert.deepEqual((await runRows()).map((row) => row.status), ["success"]);
    } finally {
      logged.mock.restore();
    }
  });
});
