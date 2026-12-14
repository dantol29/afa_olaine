import assert from "node:assert/strict";
import { before, beforeEach, describe, test } from "node:test";

import { sources, syncRuns } from "@/db/schema";
import { describeRunEntry, formatRunRange, loadingsText } from "@/lib/admin-sync/run-format";
import { buildRunTimeline, collapseErrorSeries, GAP_LIMIT_MS, readRunTimeline, readSourceHistory, type RunRow, type TimelineItem } from "@/lib/sync/run/history";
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
    const { items } = await readRunTimeline(main, { now: harness.clock, since: START, readQuiet: async () => new Set() });
    assert.deepEqual(items.map((item) => item.kind === "run" ? [item.row.id, item.row.sources.length] : null), [[runIds[2], 1], [runIds[1], 1], [runIds[0], 1]]);

    const [series, ...rest] = await readSourceHistory(main, sourceId, 10);
    assert.equal(rest.length, 0);
    assert.ok(series.kind === "errorSeries");
    assert.deepEqual([series.times, series.errorText, series.from], [3, "HTTP 503", START]);
  });
});

const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A run of the six-hour schedule: the higher the id, the newer. */
const at = (id: number, startedAt: number, status: RunRow["status"] = "success", errorText: string | null = null): RunRow =>
  ({ ...row(id, status, errorText), startedAt, finishedAt: startedAt + MINUTE });
const shape = <Row extends RunRow>(items: TimelineItem<Row>[]) => items.map((item) =>
  item.kind === "run" ? item.row.id : item.kind === "gap" ? "gap" : [item.kind, ...item.rows.map((one) => one.id)]);
const quietSuccess = (one: RunRow) => one.status === "success";

describe("the history as the admin reads it", () => {
  test("quiet runs in a row are one group, a single one stays a plain line, anything else breaks the group", () => {
    const rows = [at(6, 36 * HOUR), at(5, 30 * HOUR), at(4, 24 * HOUR, "partial"), at(3, 18 * HOUR), at(2, 12 * HOUR, "running"), at(1, 6 * HOUR)];
    assert.deepEqual(shape(buildRunTimeline(rows, { now: 37 * HOUR, isQuiet: quietSuccess })), [["quiet", 6, 5], 4, 3, 2, 1]);
  });

  test("only MORE than 12 hours is a gap, between runs and up to now; a gap splits a group and an error series", () => {
    assert.equal(GAP_LIMIT_MS, 12 * HOUR);
    const even = [at(2, 12 * HOUR), at(1, 0)];
    assert.deepEqual(shape(buildRunTimeline(even, { now: 24 * HOUR, isQuiet: quietSuccess })), [["quiet", 2, 1]]);
    const [now, newer, between, older] = buildRunTimeline([at(2, 12 * HOUR + 1), at(1, 0)], { now: 24 * HOUR + 2, isQuiet: quietSuccess });
    assert.deepEqual([now, between], [{ kind: "gap", from: 12 * HOUR + 1, to: 24 * HOUR + 2 }, { kind: "gap", from: 0, to: 12 * HOUR + 1 }]);
    assert.deepEqual([newer.kind, older.kind], ["run", "run"]);
    const failed = [at(3, 30 * HOUR, "error", "x"), at(2, 24 * HOUR, "error", "x"), at(1, 0, "error", "x")];
    assert.deepEqual(shape(buildRunTimeline(failed, { now: 30 * HOUR, isQuiet: quietSuccess })), [["errorSeries", 3, 2], "gap", 1]);
  });

  test("a run is folded only with nothing to say: no letter trouble, question, warning, change or run still going", () => {
    const NOW = 100 * HOUR;
    const run = { status: "success", startedAt: NOW - 2 * HOUR, errorText: null as string | null, emailStatus: null as string | null, emailError: null };
    const source = { id: 1, status: "success", startedAt: NOW - 2 * HOUR, addedCount: 0, autoChangedCount: 0, proposalsCount: 0, errorText: null as string | null };
    const quiet = (own: Partial<typeof run>, one: Partial<typeof source> = {}, found = {}) =>
      describeRunEntry({ ...run, ...own }, [{ ...source, ...one }], { 1: { newGames: 0, changedGames: 0, newInRoster: 0, changedInRoster: 0, logos: 0, other: false, ...found } }, NOW).quiet;
    assert.equal(quiet({}), true);
    assert.deepEqual([
      quiet({ emailStatus: "failed" }), quiet({ emailStatus: "unknown" }), quiet({}, { proposalsCount: 1 }),
      quiet({}, { errorText: "Brīdinājums: gads neatbilst sezonai: 2025" }), quiet({ status: "running", startedAt: NOW - MINUTE }),
      quiet({ status: "running", startedAt: NOW - 2 * HOUR }), quiet({}, { status: "error", errorText: "HTTP 503" }), quiet({}, {}, { changedGames: 1 }),
      quiet({}, { autoChangedCount: 1 }), quiet({ status: "partial" }),
    ], Array(10).fill(false));
    assert.equal(describeRunEntry(run, [], {}, NOW).quiet, false);
  });

  test("the words of a group: Latvian numbers, one date for one day", () => {
    assert.deepEqual([2, 11, 21].map(loadingsText), ["2 ielādes", "11 ielādes", "21 ielāde"]);
    // Riga is UTC+2 in winter.
    assert.equal(formatRunRange(Date.UTC(2026, 11, 14, 4), Date.UTC(2026, 11, 14, 10)), "14.12. 06:00 – 12:00");
    assert.equal(formatRunRange(Date.UTC(2026, 11, 13, 16), Date.UTC(2026, 11, 13, 22)), "13.12. 18:00 – 14.12. 00:00");
  });
});

describe("the days shown", () => {
  const NOW = START + 40 * DAY;
  /** Stored runs, newest first, `hoursAgo` hours before NOW. */
  const store = async (list: [hoursAgo: number, status: RunRow["status"]][]) => {
    for (const [hoursAgo, status] of [...list].reverse()) {
      const startedAt = NOW - hoursAgo * HOUR;
      await main.insert(syncRuns).values({ status, startedAt, finishedAt: startedAt + MINUTE, createdAt: startedAt });
    }
  };
  const read = (days: number) => readRunTimeline(main, {
    now: NOW, since: NOW - days * DAY,
    readQuiet: async (entries) => new Set(entries.filter((entry) => describeRunEntry({ ...entry.run, emailStatus: null }, [{ ...entry.run, id: 0, sourceId: 1 }], {}, NOW).quiet).map((entry) => entry.id)),
  });
  const every6h = (count: number, status: RunRow["status"] = "success"): [number, RunRow["status"]][] => Array.from({ length: count }, (_, index) => [1 + index * 6, status]);

  test("a group that goes past the first day shown is whole; older runs are offered only when there are some", async () => {
    await store(every6h(100));
    const whole = await read(7);
    assert.deepEqual([whole.items.length, whole.items[0].kind === "quiet" && whole.items[0].rows.length, whole.olderAt], [1, 100, null]);
  });

  test("the list ends after the group at the boundary, with the gap under it", async () => {
    await store([[1, "success"], [7, "partial"], [13, "success"], [19, "success"], [25, "success"], [60, "success"]]);
    const { items, olderAt } = await read(1);
    assert.deepEqual(items.map((item) => item.kind), ["run", "run", "quiet", "gap"]);
    assert.equal(olderAt, NOW - 60 * HOUR);
  });

  test("days without loads show the gap up to now even when no run is in them", async () => {
    await store([[24 * 10, "success"]]);
    const { items, olderAt } = await read(7);
    assert.deepEqual([items, olderAt], [[{ kind: "gap", from: NOW - 10 * DAY, to: NOW }], NOW - 10 * DAY]);
    assert.deepEqual((await read(14)).items.map((item) => item.kind), ["gap", "run"]);
    await main.delete(syncRuns);
    assert.deepEqual(await read(7), { items: [], olderAt: null });
  });
});
