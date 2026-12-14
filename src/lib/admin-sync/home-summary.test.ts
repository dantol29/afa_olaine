import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { type HomeSource, summarizeLoading } from "@/lib/admin-sync/home-summary";
import { formatRunShort } from "@/lib/admin-sync/run-format";
import { SYNC_STALE_HOURS } from "@/lib/rules/warnings";
import { WRITE_RIGHT_MS } from "@/lib/sync/run/limits";
import { STUCK_RUN_TEXT } from "@/lib/sync/run/runs";

const now = Date.UTC(2026, 5, 2, 12);
const at = now - 60_000;
const source = (values: Partial<HomeSource> = {}): HomeSource => ({
  id: 1, entryId: 7, label: "LFF · Paraugs", lastRun: { status: "success", startedAt: at, errorText: null }, lastSuccessAt: at, failedInARow: 0, openQuestions: 0,
  isScheduled: true, isUnfinished: false, createdAt: at - 30 * 24 * 3_600_000, ...values,
});
const problems = (values: Partial<HomeSource>) => summarizeLoading([source(values)], 0, null, now).attention.map((row) => row.problems);
const STALE_MS = SYNC_STALE_HOURS * 3_600_000;

describe("the one line about loading on Sākums", () => {
  test("all is well: no source lines, the time of the latest load", () => {
    const older = source({ id: 2, lastRun: { status: "success", startedAt: at - 1000, errorText: null } });
    assert.deepEqual(summarizeLoading([older, source()], 0, null, now), { state: "viss kārtībā", lastAt: at, run: null, attention: [] });
  });

  test("no automatic connections, and connections that were never run", () => {
    assert.deepEqual(summarizeLoading([], 0, null, now), { state: "nav automātisku avotu", lastAt: null, run: null, attention: [] });
    const never = summarizeLoading([source({ lastRun: null, lastSuccessAt: null })], 0, null, now);
    assert.equal(never.state, "vēl nav bijusi");
    assert.equal(never.lastAt, null);
    assert.deepEqual(never.attention.map(({ id, entryId, label, problems }) => [id, entryId, label, problems]), [[1, 7, "LFF · Paraugs", ["vēl nav bijusi ielāde"]]]);
  });

  test("a source that needs attention gets its own line naming what is wrong", () => {
    assert.deepEqual(problems({ lastRun: { status: "error", startedAt: at, errorText: "HTTP 500" }, failedInARow: 1 }), [["pēdējā ielāde beidzās ar kļūdu: HTTP 500"]]);
    assert.deepEqual(problems({ lastRun: { status: "partial", startedAt: at, errorText: null }, failedInARow: 3 }), [["pēdējā ielāde izdevās daļēji", "neveiksmes pēc kārtas: 3"]]);
    assert.deepEqual(problems({ lastRun: { status: "running", startedAt: now - WRITE_RIGHT_MS, errorText: null } }), [["pēdējā ielāde pārtraukta"]]);
    // A load that goes on says nothing about the failures before it.
    assert.deepEqual(problems({ lastRun: { status: "running", startedAt: now, errorText: null }, failedInARow: 1 }), [["neveiksmes pēc kārtas: 1"]]);
    assert.deepEqual(problems({ openQuestions: 2 }), [["atvērti jautājumi: 2"]]);
    assert.deepEqual(problems({ lastSuccessAt: null, lastRun: { status: "running", startedAt: now, errorText: null } }), [["vēl nav bijusi sekmīga ielāde"]]);
    assert.deepEqual(problems({ lastRun: { status: "running", startedAt: now, errorText: null } }), []);
  });

  test("the summary does not say all is well while a source or a question waits", () => {
    assert.equal(summarizeLoading([source({ openQuestions: 1 })], 1, null, now).state, "vajag uzmanību");
    // A question of a switched-off connection has no line of its own, but it is still open.
    assert.equal(summarizeLoading([source()], 1, null, now).state, "vajag uzmanību");
    assert.equal(summarizeLoading([], 1, null, now).state, "vajag uzmanību");
  });

  test("an interrupted load does not hide the failures before it", () => {
    // failedInARow skips a running row, so the failure before the cut-off one is not the same news.
    assert.deepEqual(problems({ lastRun: { status: "running", startedAt: now - WRITE_RIGHT_MS, errorText: null }, failedInARow: 1 }),
      [["pēdējā ielāde pārtraukta", "neveiksmes pēc kārtas: 1"]]);
  });

  test("a whole load that failed on its own is not «viss kārtībā», though every connection's row is fine", () => {
    const failed = summarizeLoading([source()], 0, { status: "error", startedAt: at + 5, errorText: "SQLITE_BUSY" }, now);
    assert.equal(failed.state, "vajag uzmanību");
    assert.equal(failed.run, "pēdējā ielāde beidzās ar kļūdu: SQLITE_BUSY");
    const crashed = summarizeLoading([source()], 0, { status: "error", startedAt: at + 5, errorText: "kļūda: disk full" }, now);
    assert.equal(crashed.run, "pēdējā ielāde beidzās ar kļūdu: disk full", "the stored «kļūda: » is not said twice");
    assert.equal(failed.lastAt, at + 5);
    const stuck = summarizeLoading([source()], 0, { status: "running", startedAt: now - WRITE_RIGHT_MS, errorText: null }, now);
    assert.equal(stuck.state, "vajag uzmanību");
    assert.equal(stuck.run, "pēdējā ielāde pārtraukta");
    assert.equal(summarizeLoading([source()], 0, { status: "error", startedAt: at, errorText: STUCK_RUN_TEXT }, now).state, "vajag uzmanību");
    // A partial whole load is the sum of its connections' rows, judged on their own (a later check may have fixed them).
    const partial = summarizeLoading([source()], 0, { status: "partial", startedAt: at, errorText: null }, now);
    assert.deepEqual([partial.state, partial.run], ["viss kārtībā", null]);
  });

  test("manual connections: a failed last load or an unfinished connecting needs a look; never loaded does not", () => {
    const manual = { isScheduled: false, label: "LFF · Rokas" };
    assert.deepEqual(problems({ ...manual, lastRun: { status: "error", startedAt: at, errorText: "HTTP 404" }, failedInARow: 4, lastSuccessAt: null }),
      [["pēdējā ielāde beidzās ar kļūdu: HTTP 404"]]);
    assert.deepEqual(problems({ ...manual, lastRun: null, lastSuccessAt: null }), []);
    assert.deepEqual(problems({ ...manual, lastRun: null, lastSuccessAt: null, createdAt: now - 10 * STALE_MS }), []);
    assert.deepEqual(problems({ ...manual, isUnfinished: true }), [["pieslēgšana nav pabeigta"]]);
    assert.deepEqual(problems({ isUnfinished: true }), [["pieslēgšana nav pabeigta"]]);
    const summary = summarizeLoading([source({ ...manual, lastRun: { status: "partial", startedAt: at, errorText: null } })], 0, null, now);
    assert.equal(summary.state, "vajag uzmanību");
    assert.equal(summary.attention[0].label, "LFF · Rokas · tikai ar roku");
    // Only the automatic ones say when loading last ran, and only they are «vēl nav bijusi».
    assert.equal(summary.lastAt, null);
    assert.deepEqual(summarizeLoading([source({ ...manual, lastRun: null, lastSuccessAt: null })], 0, null, now).state, "nav automātisku avotu");
  });

  test("an automatic connection without a successful load for too long, as the warning above it says", () => {
    const old = now - STALE_MS - 1;
    assert.deepEqual(problems({ lastRun: { status: "success", startedAt: old, errorText: null }, lastSuccessAt: old }),
      [[`nav sekmīgas ielādes kopš ${formatRunShort(old)}`]]);
    assert.deepEqual(problems({ lastRun: { status: "success", startedAt: now - STALE_MS + 1000, errorText: null }, lastSuccessAt: now - STALE_MS + 1000 }), []);
  });
});
