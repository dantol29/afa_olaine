import "server-only";

import { type SQLiteTable, SQLiteTransaction } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import { adminLoginLimits, adminUsers, opponentProtocols, syncIgnoredGames, syncProposals, syncRequests, syncRuns } from "@/db/schema";
import { type Executor, tableName } from "@/lib/write/table-keys";
import { enqueueWrite } from "@/lib/write/write-queue";

// Service tables: the sync's runs, proposals, request log and deleted-game memory, the login limits, the admin users (journalled rows would copy password hashes) and the copies of opponents' protocol pages (nobody edits them). They describe how the site works,
// not club data, so they are written without the audit log (only a person's click on some of them is journaled: audit-write.ts CLICK_TABLES). This module and audit-write.ts are the only places that write to
// the database (write-scanner.test.ts). audit_log itself is written only by audit-write.ts.

export const SERVICE_TABLES = [syncRuns, syncProposals, syncRequests, syncIgnoredGames, adminLoginLimits, adminUsers, opponentProtocols] as const;
export type ServiceTable = (typeof SERVICE_TABLES)[number];

export function isServiceTable(table: SQLiteTable): table is ServiceTable {
  return (SERVICE_TABLES as readonly SQLiteTable[]).includes(table);
}

function requireServiceTable<T extends ServiceTable>(table: T): T {
  // Guards against a cast: club data written here would bypass the audit log.
  if (!isServiceTable(table)) throw new Error(`${tableName(table)} is not a service table; write it with withWrite.`);
  return table;
}

/**
 * Writes service tables through drizzle's own builders (upserts and conditional updates stay available). It takes an
 * open transaction, never the bare database: every write goes through the write queue (write-queue.ts) inside a
 * transaction, and a bare write that meets SQLITE_BUSY can ruin the commit of the writer that holds the lock. The
 * transaction may be shared with the audit writer: an action that changes club data and closes a proposal commits
 * or rolls back both together.
 */
export function serviceWriter(transaction: Executor) {
  if (!(transaction instanceof SQLiteTransaction)) {
    throw new Error("Service tables are written inside a transaction: use withServiceWrite.");
  }
  return {
    insert: <T extends ServiceTable>(table: T) => transaction.insert(requireServiceTable(table)),
    update: <T extends ServiceTable>(table: T) => transaction.update(requireServiceTable(table)),
    delete: <T extends ServiceTable>(table: T) => transaction.delete(requireServiceTable(table)),
  };
}

export type ServiceWriter = ReturnType<typeof serviceWriter>;

/**
 * Several service writes in one transaction of their own, after the earlier writes of the same database (the queue).
 * Not inside another `withWrite` / `withServiceWrite` of the same database (NestedWriteError): use the outer writer.
 */
export function withServiceWrite<Result>(
  work: (service: ServiceWriter, transaction: Executor) => Promise<Result>,
  database: Executor = db,
): Promise<Result> {
  return enqueueWrite(database, () => database.transaction((transaction) => work(serviceWriter(transaction), transaction)));
}
