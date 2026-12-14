import "server-only";

import { and, desc, eq, isNotNull, isNull, lt, ne } from "drizzle-orm";

import { syncRuns } from "@/db/schema";
import { sourceRowsOfRun } from "@/lib/sync/run/runs";
import type { Executor } from "@/lib/write/table-keys";

// Reading the history of runs for the admin ("Vēsture", the cards of connections) and for the letter. Read only.

export type RunRow = typeof syncRuns.$inferSelect;

/** One line of the list: a run, or a series of runs that failed with the same text one after another. */
export type HistoryItem<Row extends RunRow = RunRow> =
  | { kind: "run"; row: Row }
  | { kind: "errorSeries"; errorText: string; times: number; from: number; to: number; rows: Row[] };

/**
 * Collapses identical errors in a row. `rows` are one stream of runs, newest first (all whole-run rows, or all rows
 * of one connection). Two or more neighbours with status `error` and the same text become one series that says from
 * when to when and how many times ("no … līdz …, N reizes"); a single error stays a plain row.
 */
export function collapseErrorSeries<Row extends RunRow>(rows: readonly Row[]): HistoryItem<Row>[] {
  const items: HistoryItem<Row>[] = [];
  let index = 0;
  while (index < rows.length) {
    const row = rows[index];
    let end = index + 1;
    if (row.status === "error" && row.errorText !== null) {
      while (end < rows.length && rows[end].status === "error" && rows[end].errorText === row.errorText) end += 1;
    }
    if (end - index >= 2) {
      const series = rows.slice(index, end);
      items.push({
        kind: "errorSeries",
        errorText: row.errorText as string,
        times: series.length,
        from: series[series.length - 1].startedAt,
        to: row.finishedAt ?? row.startedAt,
        rows: series,
      });
    } else {
      items.push({ kind: "run", row });
    }
    index = end;
  }
  return items;
}

export type HistoryRun = { run: RunRow; sources: RunRow[] };

/** The latest runs, newest first, each with its connection rows, and identical failed whole runs collapsed into series. */
export async function readRunHistory(executor: Executor, limit: number): Promise<HistoryItem<HistoryRun & RunRow>[]> {
  const runs = await executor.select().from(syncRuns).where(isNull(syncRuns.sourceId)).orderBy(desc(syncRuns.id)).limit(limit);
  const detailed: (HistoryRun & RunRow)[] = [];
  for (const run of runs) detailed.push({ ...run, run, sources: await sourceRowsOfRun(executor, run.id) });
  return collapseErrorSeries(detailed);
}

/** The latest rows of one connection, newest first, with identical errors collapsed. */
export async function readSourceHistory(executor: Executor, sourceId: number, limit: number): Promise<HistoryItem[]> {
  const rows = await executor.select().from(syncRuns).where(eq(syncRuns.sourceId, sourceId)).orderBy(desc(syncRuns.id)).limit(limit);
  return collapseErrorSeries(rows);
}

export type RunMailFact = {
  sourceId: number;
  /** Proposals and questions created by this run for the connection. */
  proposalsCount: number;
  errorText: string | null;
  /** The previous finished row of the connection was not an error with the same text: a series of errors begins. */
  newErrorSeries: boolean;
};

/** What the letter of a run is built from: one fact per connection row of the run. */
export async function readRunMailFacts(executor: Executor, runId: number): Promise<RunMailFact[]> {
  const rows = await sourceRowsOfRun(executor, runId);
  const facts: RunMailFact[] = [];
  for (const row of rows) {
    const isError = row.status === "error";
    let newErrorSeries = false;
    if (isError) {
      const [previous] = await executor.select().from(syncRuns)
        .where(and(eq(syncRuns.sourceId, row.sourceId as number), lt(syncRuns.id, row.id), ne(syncRuns.status, "running"), isNotNull(syncRuns.finishedAt)))
        .orderBy(desc(syncRuns.id)).limit(1);
      newErrorSeries = !previous || previous.status !== "error" || previous.errorText !== row.errorText;
    }
    facts.push({ sourceId: row.sourceId as number, proposalsCount: row.proposalsCount, errorText: isError ? row.errorText : null, newErrorSeries });
  }
  return facts;
}
