import "server-only";

import { and, desc, eq, or, sql, type SQL } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import { auditLog } from "@/db/schema";
import { partsOf, tableName } from "@/lib/write/table-keys";

// The "Vēsture" tab of a card: the journal rows of one record and of its parts (a person's positions and name
// variants), newest first. The parts are found by the owner's number that every part snapshot carries, so a deleted
// position still shows. Read-only.

/** Enough for a card; the full journal has its own screen. */
const HISTORY_LIMIT = 100;

export type HistoryRow = {
  id: number;
  createdAt: number;
  actor: "admin" | "sync" | "system";
  table: string;
  action: "create" | "update" | "delete";
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

export async function loadRecordHistory(table: SQLiteTable, id: number): Promise<HistoryRow[]> {
  const conditions: SQL[] = [and(eq(auditLog.tableName, tableName(table)), eq(auditLog.recordKey, String(id)))!];
  for (const part of partsOf(table)) {
    for (const link of part.links) {
      const path = `$.${link.child.name}`;
      conditions.push(and(
        eq(auditLog.tableName, tableName(part.table)),
        sql`coalesce(json_extract(${auditLog.afterJson}, ${path}), json_extract(${auditLog.beforeJson}, ${path})) = ${id}`,
      )!);
    }
  }
  const rows = await db.select().from(auditLog).where(or(...conditions)).orderBy(desc(auditLog.id)).limit(HISTORY_LIMIT);
  return rows.map((row) => ({
    id: row.id,
    createdAt: row.createdAt,
    actor: row.actor as HistoryRow["actor"],
    table: row.tableName,
    action: row.action as HistoryRow["action"],
    before: row.beforeJson ? JSON.parse(row.beforeJson) as Record<string, unknown> : null,
    after: row.afterJson ? JSON.parse(row.afterJson) as Record<string, unknown> : null,
  }));
}

/**
 * Who last set a field of a record: the newest journal row of the record whose new values contain the column (its
 * creation or an update of that field). "fons" means the sync may still change the field; "admins" means a value the
 * admin chose (an opponent's logo). Null when the journal has no such row (data from before the journal).
 */
export async function lastSetterOf(table: SQLiteTable, id: number, column: string): Promise<HistoryRow["actor"] | null> {
  const [row] = await db.select({ actor: auditLog.actor }).from(auditLog)
    .where(and(
      eq(auditLog.tableName, tableName(table)),
      eq(auditLog.recordKey, String(id)),
      sql`json_type(${auditLog.afterJson}, ${`$.${column}`}) IS NOT NULL`,
    ))
    .orderBy(desc(auditLog.id))
    .limit(1);
  return (row?.actor as HistoryRow["actor"] | undefined) ?? null;
}
