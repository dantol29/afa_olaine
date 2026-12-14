// The numbers of the sync statistics («Ielāde» on Sākums and Pārbaude): shaped from the rows the loader reads. Pure.
import { formatDuration } from "@/lib/admin-sync/run-format";

export const STATS_DAYS = 7;
/** How many latest rows of a connection are read to count the failures in a row; more is shown as "N+". */
export const STREAK_LIMIT = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export const statsSince = (now: number) => now - STATS_DAYS * MS_PER_DAY;

type StatusRow = { status: string };

/** Failed (error or partial) rows in a row from the newest one; a row still running is skipped. */
export function failedInARow(rowsNewestFirst: readonly StatusRow[]): number {
  let count = 0;
  for (const row of rowsNewestFirst) {
    if (row.status === "running") continue;
    if (row.status === "success") break;
    count += 1;
  }
  return count;
}

export type WeekRun = { status: string; startedAt: number; finishedAt: number | null; addedCount: number; autoChangedCount: number };
export type WeekTotals = {
  runs: number; added: number; changed: number; errorRuns: number; partialRuns: number; longestMs: number | null;
};

/** Totals of the whole-run rows of the period. */
export function summarizeWeek(runs: readonly WeekRun[]): WeekTotals {
  let longestMs: number | null = null;
  for (const run of runs) {
    if (run.finishedAt === null) continue;
    const duration = Math.max(0, run.finishedAt - run.startedAt);
    if (longestMs === null || duration > longestMs) longestMs = duration;
  }
  return {
    runs: runs.length,
    added: runs.reduce((sum, run) => sum + run.addedCount, 0),
    changed: runs.reduce((sum, run) => sum + run.autoChangedCount, 0),
    errorRuns: runs.filter((run) => run.status === "error").length,
    partialRuns: runs.filter((run) => run.status === "partial").length,
    longestMs,
  };
}

export const longestText = (longestMs: number | null) => (longestMs === null ? "—" : formatDuration(0, longestMs));

export const failedText = (count: number) => (count >= STREAK_LIMIT ? `${STREAK_LIMIT}+` : String(count));
