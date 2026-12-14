import "server-only";

import { and, eq, inArray } from "drizzle-orm";
import { after } from "next/server";

import { sources } from "@/db/schema";

import type { RequestMeasure, RunDeps } from "@/lib/sync/run/deps";
import { failureName } from "@/lib/failure-name";
import { endProgress, startProgress } from "@/lib/sync/run/live-progress";
import { readRunMailFacts } from "@/lib/sync/run/history";
import { buildRunMail, deliverRunMail, type MailOutcome } from "@/lib/sync/run/mail";
import { finishRun, type RunHandle, RunExpiredError, type RunSummary, startRun } from "@/lib/sync/run/runs";
import type { ConnectionRead } from "@/lib/sync/types";
import { withBusyRetry } from "@/lib/write/write-queue";

// Starting a run: take the lock, answer at once, and carry on in `after()` of Next, which keeps the process working
// after the response and runs the cache reset ordered inside the callback when the callback ends. The work itself
// (the pipeline) is passed in.

/** The list the check on screen read, with the fingerprint of what it showed and the requests it took. */
export type PreparedRead = { read: Extract<ConnectionRead, { state: "read" }>; fingerprint: string; requests: readonly RequestMeasure[] };

/** The whole schedule, one connection by hand (a save after its check on screen), or some of them by hand. */
export type RunScope =
  | { kind: "all" } | { kind: "source"; sourceId: number; prepared?: PreparedRead } | { kind: "sources"; sourceIds: readonly number[] };

/** The connections a run by hand is for; null for the whole schedule. */
export const byHandSources = (scope: RunScope): readonly number[] | null =>
  scope.kind === "all" ? null : scope.kind === "source" ? [scope.sourceId] : scope.sourceIds;

/** What the work reports: whether public data changed, so the caches are reset once at the end. */
export type RunWorkOutcome = { changedData: boolean };

/**
 * The work of a run. It owns the run from the lock to the end: it writes with `assertRunAlive` in every
 * transaction and finishes with `completeRun`. It must not reset the cache itself: the starter does that once.
 */
export type RunWork = (run: RunHandle, scope: RunScope, deps: RunDeps) => Promise<RunWorkOutcome>;

export type StartSyncRunResult =
  | { runId: number } | { refused: "running"; since: number } | { refused: "busy" }
  /** A run by hand of connections that are all turned off or gone: nothing to run. */
  | { refused: "disabled" };

/** Runs a callback after the response; replaced in tests, which have no request. */
export type Schedule = (callback: () => Promise<void>) => void;

const MAX_ERROR_TEXT = 200;

/** The tail of every run: the letter (if there is a reason and `letter` is not off), then the summary rows. Throws RunExpiredError when the right to write is gone. */
export async function completeRun(
  deps: RunDeps,
  run: RunHandle,
  labels?: ReadonlyMap<number, string>,
  { letter = true }: { letter?: boolean } = {},
): Promise<{ summary: RunSummary; mail: MailOutcome }> {
  const facts = letter ? await readRunMailFacts(deps.db, run.runId) : [];
  const mail = await deliverRunMail(deps, run, buildRunMail({ startedAt: run.startedAt, facts, labels }));
  await deps.checkpoint("beforeFinish");
  // The letter is not sent twice: only the closing write is retried when another process holds the database.
  return { summary: await withBusyRetry(() => finishRun(deps, run)), mail };
}

function failureText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return `kļūda: ${message}`.slice(0, MAX_ERROR_TEXT);
}

/**
 * The part that runs after the response. Never throws: a failed run is logged and closed as an error when it still
 * may write, and the caches are reset once whenever the work may have changed data.
 */
export async function continueRun(run: RunHandle, scope: RunScope, deps: RunDeps, work: RunWork): Promise<void> {
  let mayHaveChanged = true;
  try {
    await deps.checkpoint("locked");
    ({ changedData: mayHaveChanged } = await work(run, scope, deps));
  } catch (error) {
    console.error("Sync run failed", { runId: run.runId, failure: failureName(error) });
    if (!(error instanceof RunExpiredError)) {
      try {
        await withBusyRetry(() => finishRun(deps, run, { errorText: failureText(error) }));
      } catch (closeError) {
        console.error("Sync run could not be closed", { runId: run.runId, failure: failureName(closeError) });
      }
    }
  }
  endProgress(run.runId);
  if (!mayHaveChanged) return;
  try {
    deps.resetCache();
  } catch (error) {
    console.error("Cache reset after a sync run failed", { runId: run.runId, failure: failureName(error) });
  }
}

/**
 * Takes the lock and hands the work to `schedule` (Next's `after`), so the caller answers at once with the run
 * number. A refusal says why: another run is going (since when), the database is busy with another process, or the
 * one connection asked for is turned off. `startedBy`: the person who started it by hand, null for the schedule; the
 * rows the run itself writes name nobody either way.
 */
export async function startSyncRun(
  scope: RunScope,
  startedBy: number | null,
  deps: RunDeps,
  work: RunWork,
  schedule: Schedule = (callback) => after(callback),
): Promise<StartSyncRunResult> {
  const byHand = byHandSources(scope);
  if (byHand !== null) {
    const rows = byHand.length === 0 ? [] : await deps.db.select({ id: sources.id }).from(sources)
      .where(and(inArray(sources.id, [...byHand]), eq(sources.isEnabled, true))).limit(1);
    if (rows.length === 0) return { refused: "disabled" };
  }
  const run = await startRun(deps, startedBy, byHand);
  if ("refused" in run) return run;
  // At once, so the run's page never takes a run that is only waiting for its turn for one cut off by a restart.
  startProgress(run.runId);
  schedule(() => continueRun(run, scope, deps, work));
  return { runId: run.runId };
}
