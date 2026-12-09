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
