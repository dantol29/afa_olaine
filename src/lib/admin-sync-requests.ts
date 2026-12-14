import "server-only";

import { and, desc, eq, gte, ne, sql, type SQL } from "drizzle-orm";

import { db } from "@/db/client";
import { syncRequests, syncRuns } from "@/db/schema";
import {
  dayBars, type DayBar, LATEST_REQUESTS_LIMIT, periodDays, periodStart, type RequestFilters, SLOWEST_PAGES_LIMIT,
} from "@/lib/admin-sync/requests";
import type { Executor } from "@/lib/write/table-keys";

// Ielāde → Pieprasījumi: the numbers of the request log for a period (and one connection). Read only; every query
// takes the period by `started_at` (its own index, or the connection + time one), so a long log stays cheap. A refused
// address (outside the source) was never sent: it is not a request in the counts, times or sizes, only a figure of its
// own; the latest requests still list it.

const MS_PER_HOUR = 60 * 60 * 1000;

const total = sql<number>`count(*)`.mapWith(Number);
const failed = sql<number>`coalesce(sum(case when ${syncRequests.outcome} <> 'ok' then 1 else 0 end), 0)`.mapWith(Number);
/** Rounded to whole milliseconds; null when there are no rows. */
const averageMs = sql<number | null>`round(avg(${syncRequests.durationMs}))`.mapWith((value) => (value === null ? null : Number(value)));

/** `failed`: sent but not answered well (not ok); `refused`: never sent, counted apart from `requests`. */
export type RequestTotals = { requests: number; failed: number; averageMs: number | null; bytes: number; refused: number };
export type ConnectionRequests = { sourceId: number | null; requests: number; failed: number; averageMs: number | null };
export type SlowPage = { host: string; path: string; purpose: string; requests: number; averageMs: number | null };
export type LatestRequest = Pick<
  typeof syncRequests.$inferSelect, "id" | "startedAt" | "runId" | "sourceId" | "purpose" | "httpStatus" | "outcome" | "durationMs"
> & { runStartedAt: number };

export type RequestStats = {
  totals: RequestTotals; days: DayBar[]; connections: ConnectionRequests[]; slowest: SlowPage[]; latest: LatestRequest[];
};

/** The rows of the period, of one connection when the filter names it. */
function periodWhere(filters: RequestFilters, since: number): SQL {
  return and(
    gte(syncRequests.startedAt, since),
    filters.sourceId === null ? undefined : eq(syncRequests.sourceId, filters.sourceId),
  )!;
}

export async function loadRequestStats(filters: RequestFilters, now: number = Date.now(), executor: Executor = db): Promise<RequestStats> {
  const where = periodWhere(filters, periodStart(now, filters.days));
  const sent = and(where, ne(syncRequests.outcome, "refused"));
  // Integer division with the constant written into the statement (a bound number may arrive as a real).
  const hour = sql<number>`${syncRequests.startedAt} / ${sql.raw(String(MS_PER_HOUR))}`.mapWith(Number);
  const [[totals], [refused], hours, connections, slowest, latest] = await Promise.all([
    executor.select({
      requests: total, failed, averageMs,
      // Bytes actually received; a page refused by its declared length has none.
      bytes: sql<number>`coalesce(sum(${syncRequests.responseBytes}), 0)`.mapWith(Number),
    }).from(syncRequests).where(sent),
    executor.select({ count: total }).from(syncRequests).where(and(where, eq(syncRequests.outcome, "refused"))),
    // Hours, not days: Riga's day boundary moves with summer time, and its offset is whole hours.
    executor.select({ hour, count: total, errors: failed }).from(syncRequests).where(sent).groupBy(hour),
    executor.select({ sourceId: syncRequests.sourceId, requests: total, failed, averageMs })
      .from(syncRequests).where(sent).groupBy(syncRequests.sourceId).orderBy(syncRequests.sourceId),
    executor.select({ host: syncRequests.host, path: syncRequests.path, purpose: syncRequests.purpose, requests: total, averageMs })
      .from(syncRequests).where(sent).groupBy(syncRequests.host, syncRequests.path, syncRequests.purpose)
      .orderBy(desc(sql`avg(${syncRequests.durationMs})`), syncRequests.path).limit(SLOWEST_PAGES_LIMIT),
    executor.select({
      id: syncRequests.id, startedAt: syncRequests.startedAt, runId: syncRequests.runId, sourceId: syncRequests.sourceId,
      runStartedAt: syncRuns.startedAt,
      purpose: syncRequests.purpose, httpStatus: syncRequests.httpStatus, outcome: syncRequests.outcome, durationMs: syncRequests.durationMs,
    }).from(syncRequests).innerJoin(syncRuns, eq(syncRuns.id, syncRequests.runId)).where(where).orderBy(desc(syncRequests.startedAt), desc(syncRequests.id)).limit(LATEST_REQUESTS_LIMIT),
  ]);
  return { totals: { ...totals, refused: refused.count }, days: dayBars(hours, periodDays(now, filters.days)), connections, slowest, latest };
}

/** Requests sent in the last period of the statistics panel (any connection; refused addresses were not sent). */
export async function countRequestsSince(since: number, executor: Executor = db): Promise<number> {
  const [row] = await executor.select({ count: total }).from(syncRequests)
    .where(and(gte(syncRequests.startedAt, since), ne(syncRequests.outcome, "refused")));
  return row.count;
}
