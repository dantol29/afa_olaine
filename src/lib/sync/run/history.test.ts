import assert from "node:assert/strict";
import { before, beforeEach, describe, test } from "node:test";

import { sources, syncRuns } from "@/db/schema";
import { collapseErrorSeries, readRunHistory, readSourceHistory, type RunRow } from "@/lib/sync/run/history";
import { createFileDatabases, createHarness, type Database, type Harness, MINUTE, START } from "@/lib/sync/run/run-test-support";
import { beginSourceRun, finishRun, finishSourceRun, startRun } from "@/lib/sync/run/runs";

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

const row = (id: number, status: RunRow["status"], errorText: string | null): RunRow => ({
  id, sourceId: null, status, startedAt: START + id * MINUTE, finishedAt: START + id * MINUTE + 10, addedCount: 0, autoChangedCount: 0,
  proposalsCount: 0, errorText, emailStatus: null, emailError: null, createdAt: START,
});

describe("identical errors in a row", () => {
  test("neighbouring errors with one text are one series from the oldest start to the newest end", () => {
    const items = collapseErrorSeries([row(5, "error", "HTTP 503"), row(4, "error", "HTTP 503"), row(3, "error", "HTTP 503"), row(2, "success", null), row(1, "error", "HTTP 503")]);
    assert.deepEqual(items.map((item) => item.kind), ["errorSeries", "run", "run"]);
    const series = items[0];
    assert.ok(series.kind === "errorSeries");
    assert.deepEqual([series.times, series.from, series.to, series.errorText], [3, START + 3 * MINUTE, START + 5 * MINUTE + 10, "HTTP 503"]);
  });

  test("another text, a success or a single error is not collapsed", () => {
    const items = collapseErrorSeries([row(4, "error", "a"), row(3, "error", "b"), row(2, "partial", "a"), row(1, "partial", "a")]);
    assert.deepEqual(items.map((item) => item.kind), ["run", "run", "run", "run"]);
  });

  test("the history lists runs newest first with their connection rows; a connection's identical errors collapse", async () => {
    const runIds: number[] = [];
    for (let index = 0; index < 3; index++) {
      const run = await startRun(harness.deps, null);
      assert.ok(!("refused" in run));
      runIds.push(run.runId);
      const source = await beginSourceRun(harness.deps, run, sourceId);
      await finishSourceRun(harness.deps, run, source, { status: "error", addedCount: 0, autoChangedCount: 0, proposalsCount: 0, errorText: "HTTP 503" });
      await finishRun(harness.deps, run);
      harness.clock += 30 * MINUTE;
    }
    const history = await readRunHistory(main, 10);
    assert.deepEqual(history.map((item) => item.kind === "run" ? [item.row.id, item.row.sources.length] : null), [[runIds[2], 1], [runIds[1], 1], [runIds[0], 1]]);

    const [series, ...rest] = await readSourceHistory(main, sourceId, 10);
    assert.equal(rest.length, 0);
    assert.ok(series.kind === "errorSeries");
    assert.deepEqual([series.times, series.errorText, series.from], [3, "HTTP 503", START]);
  });
});
