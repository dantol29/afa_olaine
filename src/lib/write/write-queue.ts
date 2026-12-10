import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import type { Executor } from "@/lib/write/table-keys";

// One write queue per database client in a process. SQLite allows one writer; every transaction of the libSQL driver
// opens `BEGIN IMMEDIATE` on a connection of its own, so a second concurrent write transaction in the same process
// fails at once with SQLITE_BUSY (and the driver waits synchronously, so a busy timeout would stall the first
// transaction too). Both write modules therefore take their turn here before they begin. Any write to the database
// happens in a transaction opened through this queue; a write outside a transaction that fails with SQLITE_BUSY can
// make the COMMIT of the transaction holding the lock fail as well. The queue does not cover another process, or
// another client, on the same file: there a refused write transaction followed by a read on the same client can
// still fail the holder's COMMIT while the file is in the default rollback-journal mode (seen locally).

const tails = new WeakMap<object, Promise<unknown>>();
const running = new AsyncLocalStorage<Set<object>>();

export class NestedWriteError extends Error {
  constructor() {
    super("A write was started inside another write on the same database: it would wait for itself. Use the writer of the outer write.");
    this.name = "NestedWriteError";
  }
}

/**
 * Runs `job` when every earlier job of this database has settled; the next job starts as soon as this one settles,
 * whether it succeeded or failed. Starting a job inside a running job of the same database (same async chain) would
 * wait forever, so it throws NestedWriteError instead. Limit: the marker follows the whole async continuation, so a
 * write started from a promise created inside a job but awaited after the job ended is also flagged; start such
 * writes only after the job has returned.
 */
export function enqueueWrite<Result>(database: Executor, job: () => Promise<Result>): Promise<Result> {
  const held = running.getStore();
  if (held?.has(database)) return Promise.reject(new NestedWriteError());

  const previous = tails.get(database) ?? Promise.resolve();
  const turn = previous.then(() => running.run(new Set(held ?? []).add(database), () => job().catch(async (error: unknown) => {
    if (isBusyError(error)) await discardPoisonedConnections(database);
    throw error;
  })));
  tails.set(database, turn.catch(() => {}));
  return turn;
}

/**
 * A write transaction refused with SQLITE_BUSY (another process holds the file) leaves its pooled connection with an
 * unfinished statement: every later transaction on that connection fails at COMMIT ("SQL statements in progress"),
 * for good (seen locally with @libsql/client). Reopening the client's pool heals it. This job is the only write in
 * flight in this process, so only a concurrent plain read can notice: one in flight on another pooled connection may fail with a closed-client error, and nothing retries it.
 */
async function discardPoisonedConnections(database: Executor): Promise<void> {
  const client = (database as { $client?: { reconnect?: () => Promise<void> } }).$client;
  await client?.reconnect?.();
}

type ErrorLike = { code?: unknown; rawCode?: unknown; cause?: unknown };

/** SQLITE_BUSY from another process or client on the same file; drizzle wraps driver errors, so the cause chain is read. */
export function isBusyError(error: unknown): boolean {
  for (let depth = 0, current: unknown = error; depth < 5 && typeof current === "object" && current !== null; depth++) {
    const { code, rawCode, cause } = current as ErrorLike;
    // Extended codes (SQLITE_BUSY_SNAPSHOT, ...) keep 5 in the low byte.
    if ((typeof code === "string" && /^SQLITE_BUSY(_|$)/.test(code)) || (typeof rawCode === "number" && (rawCode & 0xff) === 5)) return true;
    current = cause;
  }
  return false;
}

/** The wait before the one retry of a write refused with SQLITE_BUSY by another process. */
export const BUSY_RETRY_MS = 200;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** One retry after BUSY_RETRY_MS when another process holds the database; anything else is thrown as it is. */
export async function withBusyRetry<Result>(work: () => Promise<Result>): Promise<Result> {
  try {
    return await work();
  } catch (error) {
    if (!isBusyError(error)) throw error;
    await pause(BUSY_RETRY_MS);
    return work();
  }
}
