import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { createDatabase } from "@olaine/database/client";

import type { MailMessage, RunDeps, SyncCheckpoint } from "@/lib/sync/run/deps";
import { applySchema, db as memoryDatabase, insertTestAdmin } from "../../../../test/db";
import { insertDataset } from "../../../../test/dataset";

// Shared set-up of the run tests: a real database file (two clients on it show races and the write queue), a clock
// that only the test moves, and dependencies that record instead of sending or fetching.

export type Database = typeof memoryDatabase;

export const START = Date.UTC(2026, 5, 1, 9, 0);
export const MINUTE = 60 * 1000;

export async function createFileDatabases() {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "sync-run-")), "run.db");
  const url = `file:${file}`;
  const main = createDatabase({ url }) as Database;
  const other = createDatabase({ url }) as Database;
  await applySchema(main);
  const data = await insertDataset(main);
  await insertTestAdmin(main);
  return { main, other, data };
}

export type Harness = ReturnType<typeof createHarness>;

/** Dependencies that record: the fake clock, letters, cache resets, checkpoints; `hooks` act at a checkpoint. */
export function createHarness(database: Database) {
  const harness = {
    clock: START,
    sent: [] as MailMessage[],
    resets: 0,
    points: [] as SyncCheckpoint[],
    hooks: {} as Partial<Record<SyncCheckpoint, () => Promise<void> | void>>,
    mailResult: { sent: true } as Awaited<ReturnType<RunDeps["sendMail"]>>,
    deps: undefined as unknown as RunDeps,
  };
  harness.deps = {
    db: database,
    now: () => harness.clock,
    fetcher: async () => ({ ok: false, error: "no network in tests" }),
    mailTo: "tech@example.com",
    sendMail: async (message) => {
      harness.sent.push(message);
      return harness.mailResult;
    },
    checkpoint: async (point) => {
      harness.points.push(point);
      await harness.hooks[point]?.();
    },
    resetCache: () => {
      harness.resets += 1;
    },
  };
  return harness;
}
