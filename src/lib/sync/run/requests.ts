import "server-only";

import { lt } from "drizzle-orm";

import { syncRequests } from "@/db/schema";
import type { RequestObserver, RunClock } from "@/lib/sync/run/deps";
import { assertRunAlive, RunExpiredError, type RunHandle } from "@/lib/sync/run/runs";
import { withServiceWrite } from "@/lib/write/service-write";
import { withBusyRetry } from "@/lib/write/write-queue";

// The request log of a run (`sync_requests`): one row per HTTP request to a source, for the «Pieprasījumi» screen.
// Rows are kept in memory while pages are read and written in one short service transaction after each list, every few
// protocol pages and at the end of the run, so a run that is cut off still shows about where it stopped. The log is not club data:
// no journal rows. A log that cannot be written is dropped with a short message; the run goes on.

/** Rows older than this are deleted at the end of every run. */
export const REQUEST_RETENTION_DAYS = 90;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const REQUEST_RETENTION_MS = REQUEST_RETENTION_DAYS * MS_PER_DAY;
/** Rows per insert statement: well under SQLite's limit of bound values. */
export const FLUSH_CHUNK_ROWS = 200;
const MAX_HOST_LENGTH = 255;
const MAX_PATH_LENGTH = 500;

type RequestRow = typeof syncRequests.$inferInsert;

/**
 * Host and path of an address: the query string (LFF and Viola put season and team state there), the fragment and any
 * user info are dropped. An address that does not parse keeps neither.
 */
export function addressParts(url: string): { host: string; path: string } {
  try {
    const parsed = new URL(url);
    return { host: parsed.host.slice(0, MAX_HOST_LENGTH), path: parsed.pathname.slice(0, MAX_PATH_LENGTH) };
  } catch {
    return { host: "", path: "" };
  }
}

/** A short description of a failure for the server log: its code or class name, never the object or its message. */
function failureName(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string") return code;
  return error instanceof Error ? error.name : "unknown";
}

export type RequestLog = ReturnType<typeof createRequestLog>;

export function createRequestLog(clock: RunClock, run: RunHandle) {
  let pending: RequestRow[] = [];

  /** Write failures of the log end here: only a run that lost its right to write stops. */
  function dropOnFailure(error: unknown, what: string) {
    if (error instanceof RunExpiredError) throw error;
    console.error(`Sync request log: ${what} failed (run ${run.runId}): ${failureName(error)}`);
  }

  return {
    /** The observer for the requests of one connection (null: not made for a connection). */
    observerFor(sourceId: number | null): RequestObserver {
      return (measure) => {
        // The run's clock, so the rows agree with the run rows and the periods (tests run on a fake one); the request
        // started its duration before the moment it was reported.
        const now = clock.now();
        pending.push({
          runId: run.runId, sourceId, startedAt: measure.startedAt ?? now - measure.durationMs, purpose: measure.purpose, ...addressParts(measure.url),
          httpStatus: measure.httpStatus, outcome: measure.outcome, durationMs: measure.durationMs,
          responseBytes: measure.responseBytes, errorCode: measure.errorCode, createdAt: now,
        });
      };
    },

    /** Rows not written yet. */
    get pendingCount() {
      return pending.length;
    },

    /** Writes the rows gathered so far in one transaction; on failure they are dropped and the run goes on. */
    async flush(): Promise<void> {
      if (pending.length === 0) return;
      const rows = pending;
      pending = [];
      try {
        await withBusyRetry(() => withServiceWrite(async (service, tx) => {
          await assertRunAlive(tx, run, clock.now());
          for (let start = 0; start < rows.length; start += FLUSH_CHUNK_ROWS) {
            await service.insert(syncRequests).values(rows.slice(start, start + FLUSH_CHUNK_ROWS));
          }
        }, clock.db));
      } catch (error) {
        dropOnFailure(error, `writing ${rows.length} rows`);
      }
    },

    /** Deletes the rows older than REQUEST_RETENTION_DAYS; a failure waits for the next run. */
    async prune(): Promise<void> {
      try {
        await withBusyRetry(() => withServiceWrite(async (service, tx) => {
          const now = clock.now();
          await assertRunAlive(tx, run, now);
          await service.delete(syncRequests).where(lt(syncRequests.startedAt, now - REQUEST_RETENTION_MS));
        }, clock.db));
      } catch (error) {
        dropOnFailure(error, "deleting old rows");
      }
    },
  };
}
