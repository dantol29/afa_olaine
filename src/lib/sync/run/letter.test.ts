import assert from "node:assert/strict";
import { before, beforeEach, describe, mock, test } from "node:test";

import { asc } from "drizzle-orm";

import { sources, syncRuns } from "@/db/schema";
import { readViolaList } from "@/lib/sync/normalize/viola";
import { unreadSummary, type Unread, type UnreadCode } from "@/lib/sync/parsers/result";
import { MAX_REASON_TEXT, reasonText } from "@/lib/sync/run/reason";
import { createFileDatabases, createHarness, type Database, type Harness, MINUTE, START } from "@/lib/sync/run/run-test-support";
import { beginSourceRun, finishSourceRun, type SourceRunStatus } from "@/lib/sync/run/runs";
import { completeRun, type RunWork, startSyncRun } from "@/lib/sync/run/start";

// The whole way of the letter: connection rows written by a run, the letter at its end, run after run. The reasons are
// the texts the readers really give.

let main: Database;
let harness: Harness;
let sourceIds: number[];

before(async () => {
  const databases = await createFileDatabases();
  main = databases.main;
  const rows = await main.insert(sources).values([
    { entryId: databases.data.entries.first, type: "lff", isEnabled: true, createdAt: START },
    { entryId: databases.data.entries.first, type: "viola", isEnabled: true, createdAt: START },
  ]).returning();
  sourceIds = rows.map((row) => row.id);
});

beforeEach(async () => {
  await main.delete(syncRuns);
  harness = createHarness(main);
});

type Row = [status: SourceRunStatus, errorText?: string];

/** One scheduled run whose connections end as told; says how many letters it sent. */
async function runOnce(...rows: Row[]): Promise<number> {
  const before = harness.sent.length;
  let later: (() => Promise<void>) | undefined;
  const work: RunWork = async (run, _scope, deps) => {
    for (const [index, [status, errorText]] of rows.entries()) {
      const source = await beginSourceRun(deps, run, sourceIds[index]);
      await finishSourceRun(deps, run, source, { status, errorText, addedCount: 0, autoChangedCount: 0, proposalsCount: 0 });
    }
    await completeRun(deps, run);
    return { changedData: false };
  };
  await startSyncRun({ kind: "all" }, null, harness.deps, work, (callback) => {
    later = callback;
  });
  await later!();
  harness.clock += 6 * 60 * MINUTE;
  return harness.sent.length - before;
}

const unread = (count: number, ...codes: UnreadCode[]): Unread[] =>
  Array.from({ length: count }, (_, index) => ({ code: codes[index % codes.length], at: { part: "fixtures", index }, detail: "d" }));
const partial = (entries: Unread[]): Row => ["partial", reasonText([`lapa 1: ${unreadSummary(entries)}`])];
const foreignSeason = (found: string): Row => {
  const reading = readViolaList({ kind: "notThisPage", expected: { seasonId: "9" }, found: { seasonId: found } });
  assert.equal(reading.kind, "error");
  return ["error", reasonText([(reading as { error: string }).error])];
};

describe("the letter of a partial source", () => {
  test("is sent the first time even without a new question, and not again for the same reason", async () => {
    assert.equal(await runOnce(partial(unread(1, "unknownRow"))), 1);
    assert.match(harness.sent[0].subject, /daļēji/);
    assert.match(harness.sent[0].text, /1 nenolasīti ieraksti \(unknownRow\)/);
    assert.equal(await runOnce(partial(unread(1, "unknownRow"))), 0);
  });

  test("is sent for a mixed run: one connection succeeded, the other is partial", async () => {
    assert.equal(await runOnce(["success"], partial(unread(2, "unknownRow"))), 1);
  });

  test("another number of entries of the same codes is the same reason; a new code is a new one", async () => {
    assert.equal(await runOnce(partial(unread(3, "unknownRow"))), 1);
    assert.equal(await runOnce(partial(unread(4, "unknownRow"))), 0);
    assert.equal(await runOnce(partial(unread(4, "unknownRow", "unreadableScore"))), 1);
  });
});

describe("the letter of an error", () => {
  test("a long value from the source's page that changes every time gives one letter, and history stays short", async () => {
    for (const [index, letter] of [1, 0, 0].entries()) {
      assert.equal(await runOnce(foreignSeason(`${index};${"9".repeat(5000)}`)), letter, `run ${index + 1}`);
    }
    const rows = await main.select().from(syncRuns).orderBy(asc(syncRuns.id));
    for (const row of rows) assert.ok((row.errorText ?? "").length <= MAX_REASON_TEXT, row.errorText ?? "");
  });
});

describe("the hosting's error log", () => {
  const secretError = () => Object.assign(new Error("Failed query: insert … params: Jānis Bērziņš,2010-05-05"), {
    params: ["Jānis Bērziņš"], cause: Object.assign(new Error("UNIQUE … Jānis Bērziņš"), { code: "SQLITE_CONSTRAINT" }),
  });

  test("a failed run is logged by its number and the code, never the object or a text", async () => {
    const logged = mock.method(console, "error", () => {});
    try {
      let later: (() => Promise<void>) | undefined;
      const answer = await startSyncRun({ kind: "all" }, null, harness.deps, async () => {
        throw secretError();
      }, (callback) => {
        later = callback;
      });
      await later!();
      assert.ok("runId" in answer);
      assert.deepEqual(logged.mock.calls.map((call) => call.arguments), [["Sync run failed", { runId: answer.runId, failure: "SQLITE_CONSTRAINT" }]]);
    } finally {
      logged.mock.restore();
    }
  });
});
