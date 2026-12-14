import "server-only";

import { and, desc, eq, isNotNull, isNull, lt, ne } from "drizzle-orm";

import { syncRuns } from "@/db/schema";
import { reasonKey } from "@/lib/sync/run/reason";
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

/** The schedule starts a load every 6 hours, so a longer pause than this between two starts means some were missed. */
export const GAP_LIMIT_MS = 12 * 60 * 60 * 1000;

/** A line of «Vēsture»: besides runs and error series, quiet runs folded together and a time without any load. */
export type TimelineItem<Row extends RunRow = RunRow> =
  | HistoryItem<Row>
  | { kind: "quiet"; rows: Row[] }
  | { kind: "gap"; from: number; to: number };

/** `rows`: whole runs, newest first. A gap (up to `now` too) breaks both quiet groups and error series. */
export function buildRunTimeline<Row extends RunRow>(rows: readonly Row[], { now, isQuiet }: { now: number; isQuiet: (row: Row) => boolean }): TimelineItem<Row>[] {
  const items: TimelineItem<Row>[] = [];
  let newer = now;
  let stretch: Row[] = [];
  const closeStretch = () => {
    let quiet: Row[] = [];
    const closeQuiet = () => {
      if (quiet.length >= 2) items.push({ kind: "quiet", rows: quiet });
      else if (quiet.length === 1) items.push({ kind: "run", row: quiet[0] });
      quiet = [];
    };
    for (const item of collapseErrorSeries(stretch)) {
      if (item.kind === "run" && isQuiet(item.row)) quiet.push(item.row);
      else { closeQuiet(); items.push(item); }
    }
    closeQuiet();
    stretch = [];
  };
  for (const row of rows) {
    if (newer - row.startedAt > GAP_LIMIT_MS) {
      closeStretch();
      items.push({ kind: "gap", from: row.startedAt, to: newer });
    }
    stretch.push(row);
    newer = row.startedAt;
  }
  closeStretch();
  return items;
}

/** How many more runs are read at a time while the line at the boundary is not known to be complete. */
const OLDER_CHUNK = 28;

export type TimelineRun = HistoryRun & RunRow;

/**
 * The runs started since `since`, newest first, as lines. A group or series that reaches further back is whole, and
 * the gap under the last line is kept. `olderAt`: when the newest run left out started, or null when none is.
 * `readQuiet`: the ids, of the runs given, that have nothing to report.
 */
export async function readRunTimeline(executor: Executor, { now, since, readQuiet }: {
  now: number; since: number; readQuiet: (runs: readonly TimelineRun[]) => Promise<ReadonlySet<number>>;
}): Promise<{ items: TimelineItem<TimelineRun>[]; olderAt: number | null }> {
  const runs = await executor.select().from(syncRuns).where(isNull(syncRuns.sourceId)).orderBy(desc(syncRuns.id));
  const detailed: TimelineRun[] = [];
  const quiet = new Set<number>();
  let wanted = runs.filter((run) => run.startedAt >= since).length + OLDER_CHUNK;
  for (;;) {
    const added: TimelineRun[] = [];
    for (const run of runs.slice(detailed.length, wanted)) added.push({ ...run, run, sources: await sourceRowsOfRun(executor, run.id) });
    detailed.push(...added);
    for (const id of await readQuiet(added)) quiet.add(id);

    const items: TimelineItem<TimelineRun>[] = [];
    let shown = 0;
    let ended = false;
    for (const item of buildRunTimeline(detailed, { now, isQuiet: (run) => quiet.has(run.id) })) {
      if (item.kind !== "gap") {
        const rows = item.kind === "run" ? [item.row] : item.rows;
        if (rows[0].startedAt < since) { ended = true; break; }
        shown += rows.length;
      }
      items.push(item);
    }
    if (ended || detailed.length === runs.length) return { items, olderAt: runs[shown]?.startedAt ?? null };
    wanted += OLDER_CHUNK;
  }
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
  /** The text of a row read only in part. */
  partialText?: string | null;
  /**
   * The previous finished row of the connection did not end the same way (error or partial) for a reason with the same
   * codes: a series of errors, or of partial reads, begins.
   */
  newErrorSeries: boolean;
};

/** What the letter of a run is built from: one fact per connection row of the run. */
export async function readRunMailFacts(executor: Executor, runId: number): Promise<RunMailFact[]> {
  const rows = await sourceRowsOfRun(executor, runId);
  const facts: RunMailFact[] = [];
  for (const row of rows) {
    let newErrorSeries = false;
    if (row.status === "error" || row.status === "partial") {
      const [previous] = await executor.select().from(syncRuns)
        .where(and(eq(syncRuns.sourceId, row.sourceId as number), lt(syncRuns.id, row.id), ne(syncRuns.status, "running"), isNotNull(syncRuns.finishedAt)))
        .orderBy(desc(syncRuns.id)).limit(1);
      newErrorSeries = !previous || previous.status !== row.status || reasonKey(previous.errorText) !== reasonKey(row.errorText);
    }
    facts.push({
      sourceId: row.sourceId as number, proposalsCount: row.proposalsCount,
      errorText: row.status === "error" ? row.errorText : null, partialText: row.status === "partial" ? row.errorText : null,
      newErrorSeries,
    });
  }
  return facts;
}
