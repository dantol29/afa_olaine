import "server-only";

import { and, asc, eq, gt, isNotNull, isNull, lt, sql } from "drizzle-orm";

import { syncRuns } from "@/db/schema";
import type { RunClock } from "@/lib/sync/run/deps";
import { WRITE_RIGHT_MS } from "@/lib/sync/run/limits";
import { type AuditWriter, withWrite } from "@/lib/write/audit-write";
import { withServiceWrite } from "@/lib/write/service-write";
import type { Executor } from "@/lib/write/table-keys";
import { isBusyError } from "@/lib/write/write-queue";

// The lock of the sync and the rows of `sync_runs`. One "whole run" row (no source) per run; one row per connection,
// in queue order, between this row and the next whole-run row. A run may write for an hour from its start: every
// transaction of the background work begins with assertRunAlive, so a process that slept past the hour (or was
// replaced by a newer run) cannot write any more.

export { WRITE_RIGHT_MS };
export const STUCK_RUN_TEXT = "pārtraukts: nepabeidza stundas laikā";
export const UNFINISHED_SOURCE_TEXT = "pārtraukts: lasīšana nav pabeigta";

export type RunHandle = { runId: number; startedAt: number };
export type SourceRunHandle = { rowId: number; sourceId: number };
export type StartRunResult = RunHandle | { refused: "running"; since: number } | { refused: "busy" };

export type SourceRunStatus = "success" | "partial" | "error";
export type SourceRunResult = {
  status: SourceRunStatus;
  addedCount: number;
  autoChangedCount: number;
  proposalsCount: number;
  errorText?: string;
};
export type RunSummary = { status: SourceRunStatus; addedCount: number; autoChangedCount: number; proposalsCount: number };

export class RunExpiredError extends Error {
  constructor(readonly runId: number) {
    super(`Run ${runId} no longer has the right to write: it is closed or older than an hour.`);
    this.name = "RunExpiredError";
  }
}

function alive(now: number) {
  return and(eq(syncRuns.status, "running"), gt(syncRuns.startedAt, now - WRITE_RIGHT_MS));
}

/** Since when a run holds the lock, or null. */
export async function readRunningSince(executor: Executor, now: number): Promise<number | null> {
  const [run] = await executor.select({ startedAt: syncRuns.startedAt }).from(syncRuns).where(and(isNull(syncRuns.sourceId), alive(now))).limit(1);
  return run?.startedAt ?? null;
}

/** The same condition for the rows that carry the run's mail status, so the lock and the letter agree on "alive". */
export function wholeRunAlive(runId: number, now: number) {
  return and(eq(syncRuns.id, runId), isNull(syncRuns.sourceId), alive(now));
}

/** The lock itself, inside the caller's write transaction. */
async function lockRun(service: AuditWriter["service"], tx: Executor, clock: RunClock): Promise<StartRunResult> {
  // The clock is read after the queue wait, inside the transaction, so the hour is counted from the real moment.
  const now = clock.now();
  const [fresh] = await tx.select({ startedAt: syncRuns.startedAt }).from(syncRuns)
    .where(and(isNull(syncRuns.sourceId), alive(now))).limit(1);
  if (fresh) return { refused: "running", since: fresh.startedAt };

  await service.update(syncRuns)
    .set({
      status: "error",
      finishedAt: now,
      errorText: STUCK_RUN_TEXT,
      emailStatus: sql`CASE WHEN ${syncRuns.emailStatus} = 'reserved' THEN 'unknown' ELSE ${syncRuns.emailStatus} END`,
    })
    .where(eq(syncRuns.status, "running"));
  const [created] = await service.insert(syncRuns).values({ status: "running", startedAt: now, createdAt: now }).returning({ id: syncRuns.id });
  return { runId: created.id, startedAt: now };
}

/**
 * Takes the lock in one write transaction: a fresh running whole-run row refuses; otherwise every stuck running
 * row (of runs and of connections) is closed as an error, a letter that was only reserved becomes unknown, and the
 * new whole-run row is created. SQLITE_BUSY (another process writes) is a refusal, not an exception.
 * `startedBy`: the person who pressed the button (null: the schedule); their start is journalled in the same
 * transaction, with the connections asked for (`sourceIds`; null: the whole schedule).
 */
export async function startRun(clock: RunClock, startedBy: number | null, sourceIds: readonly number[] | null = null): Promise<StartRunResult> {
  try {
    if (startedBy === null) return await withServiceWrite((service, tx) => lockRun(service, tx, clock), clock.db);
    return await withWrite({ actor: "admin", userId: startedBy, afterCommit: () => {} }, async (writer) => {
      const run = await lockRun(writer.service, writer.tx, clock);
      if ("runId" in run) {
        await writer.recordClick(syncRuns, { id: run.runId }, "create", null, {
          status: "running", started_at: run.startedAt, ...(sourceIds === null ? {} : { source_ids: sourceIds }),
        });
      }
      return run;
    }, clock.db);
  } catch (error) {
    if (isBusyError(error)) return { refused: "busy" };
    throw error;
  }
}

/** Throws RunExpiredError unless the run is still `running` and younger than an hour. Reads only; call it first in every write transaction. */
export async function assertRunAlive(executor: Executor, run: RunHandle, now: number): Promise<void> {
  const [row] = await executor.select({ id: syncRuns.id }).from(syncRuns).where(wholeRunAlive(run.runId, now)).limit(1);
  if (!row) throw new RunExpiredError(run.runId);
}

/** Starts the row of one connection when its reading begins. */
export async function beginSourceRun(clock: RunClock, run: RunHandle, sourceId: number): Promise<SourceRunHandle> {
  return withServiceWrite(async (service, tx) => {
    const now = clock.now();
    await assertRunAlive(tx, run, now);
    const [created] = await service.insert(syncRuns).values({ sourceId, status: "running", startedAt: now, createdAt: now }).returning({ id: syncRuns.id });
    return { rowId: created.id, sourceId };
  }, clock.db);
}

/** Closes the row of one connection with its result. */
export async function finishSourceRun(clock: RunClock, run: RunHandle, source: SourceRunHandle, result: SourceRunResult): Promise<void> {
  await withServiceWrite(async (service, tx) => {
    const now = clock.now();
    await assertRunAlive(tx, run, now);
    await service.update(syncRuns)
      .set({
        status: result.status,
        finishedAt: now,
        addedCount: result.addedCount,
        autoChangedCount: result.autoChangedCount,
        proposalsCount: result.proposalsCount,
        errorText: result.errorText ?? null,
      })
      .where(and(eq(syncRuns.id, source.rowId), eq(syncRuns.status, "running")));
  }, clock.db);
}

type SourceRow = typeof syncRuns.$inferSelect;

/** The connection rows that belong to a whole-run row: after it and before the next whole-run row. */
export async function sourceRowsOfRun(executor: Executor, runId: number): Promise<SourceRow[]> {
  const [next] = await executor.select({ id: syncRuns.id }).from(syncRuns)
    .where(and(isNull(syncRuns.sourceId), gt(syncRuns.id, runId))).orderBy(asc(syncRuns.id)).limit(1);
  return executor.select().from(syncRuns)
    .where(and(isNotNull(syncRuns.sourceId), gt(syncRuns.id, runId), next ? lt(syncRuns.id, next.id) : undefined))
    .orderBy(asc(syncRuns.id));
}

/** Status and totals of a run from its connection rows: success needs every connection to succeed. */
export function summarizeRun(rows: readonly Pick<SourceRow, "status" | "addedCount" | "autoChangedCount" | "proposalsCount">[], failure: boolean): RunSummary {
  const totals = {
    addedCount: rows.reduce((sum, row) => sum + row.addedCount, 0),
    autoChangedCount: rows.reduce((sum, row) => sum + row.autoChangedCount, 0),
    proposalsCount: rows.reduce((sum, row) => sum + row.proposalsCount, 0),
  };
  if (failure || (rows.length > 0 && rows.every((row) => row.status === "error"))) return { status: "error", ...totals };
  return { status: rows.every((row) => row.status === "success") ? "success" : "partial", ...totals };
}

/**
 * Closes the run: connection rows still running become errors, the whole-run row gets the summary (`failure`: the
 * run itself failed, with its text). Throws RunExpiredError if the right to write is gone; the row then stays
 * `running` for the next lock to close.
 */
export async function finishRun(clock: RunClock, run: RunHandle, failure?: { errorText: string }): Promise<RunSummary> {
  return withServiceWrite(async (service, tx) => {
    const now = clock.now();
    await assertRunAlive(tx, run, now);
    const rows = await sourceRowsOfRun(tx, run.runId);
    const unfinished = rows.filter((row) => row.status === "running");
    for (const row of unfinished) {
      await service.update(syncRuns).set({ status: "error", finishedAt: now, errorText: UNFINISHED_SOURCE_TEXT }).where(eq(syncRuns.id, row.id));
    }
    const summary = summarizeRun(
      rows.map((row) => (row.status === "running" ? { ...row, status: "error" as const } : row)),
      failure !== undefined,
    );
    await service.update(syncRuns)
      .set({
        ...summary,
        finishedAt: now,
        errorText: failure?.errorText ?? null,
        // A run that ends in error with a letter only reserved cannot know whether it went out: unknown, never resent.
        ...(summary.status === "error"
          ? { emailStatus: sql`CASE WHEN ${syncRuns.emailStatus} = 'reserved' THEN 'unknown' ELSE ${syncRuns.emailStatus} END` }
          : {}),
      })
      .where(wholeRunAlive(run.runId, now));
    return summary;
  }, clock.db);
}
