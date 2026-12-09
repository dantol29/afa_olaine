import "server-only";

import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import { adminLoginLimits, syncProposals, syncRuns } from "@/db/schema";
import { type Executor, tableName } from "@/lib/write/table-keys";

// Service tables: the sync's runs and proposals and the login limits. They describe how the site works, not club
// data, so they are written without the audit log. This module and audit-write.ts are the only places that write to
// the database (write-scanner.test.ts). audit_log itself is written only by audit-write.ts.

export const SERVICE_TABLES = [syncRuns, syncProposals, adminLoginLimits] as const;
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
 * Writes service tables through drizzle's own builders (upserts and conditional updates stay available). Pass an
 * open transaction to share it with the audit writer: an action that changes club data and closes a proposal
 * commits or rolls back both together.
 */
export function serviceWriter(executor: Executor = db) {
  return {
    insert: <T extends ServiceTable>(table: T) => executor.insert(requireServiceTable(table)),
    update: <T extends ServiceTable>(table: T) => executor.update(requireServiceTable(table)),
    delete: <T extends ServiceTable>(table: T) => executor.delete(requireServiceTable(table)),
  };
}

export type ServiceWriter = ReturnType<typeof serviceWriter>;

/** Several service writes in one transaction of their own. */
export function withServiceWrite<Result>(work: (service: ServiceWriter, tx: Executor) => Promise<Result>): Promise<Result> {
  return db.transaction((tx) => work(serviceWriter(tx), tx));
}
