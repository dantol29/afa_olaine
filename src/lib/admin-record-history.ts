import "server-only";

import { and, desc, eq, or, sql, type SQL } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import { auditLog, entries, homePhotos, players, siteSettings, sourceLinks, sources, teamRosters, teams } from "@/db/schema";
import { MIGRATION_TABLE } from "@/lib/journal-words/dictionary";
import { MERGE_MARK_KEY } from "@/lib/write/merge-mark";
import { partsOf, tableName } from "@/lib/write/table-keys";

// The "Vēsture" tab of a card: the journal rows of one record and of its parts (a person's positions and name
// variants, an entry's roster and sources), newest first. The parts are found by the owner's number that every part
// snapshot carries, so a deleted position still shows. A roster row of a team belongs to its player and to its team
// without being deleted with either: its snapshot names both, and both histories show it. Read-only.

/** Enough for a card; the full journal has its own screen. */
const HISTORY_LIMIT = 100;

export type HistoryRow = {
  id: number;
  createdAt: number;
  actor: "admin" | "sync" | "system";
  /** The person behind the row (admin_users); null for the background and the system. */
  userId: number | null;
  /** The connection of a sync row. */
  sourceId: number | null;
  table: string;
  recordKey: string;
  action: "create" | "update" | "delete";
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

/** The number a journal row names in a column of its snapshot (after, else before for a deleted row). */
function namedNumber(column: string): SQL {
  const path = `$.${column}`;
  return sql`coalesce(json_extract(${auditLog.afterJson}, ${path}), json_extract(${auditLog.beforeJson}, ${path}))`;
}

/** Journal rows of records that show in the history of this one without being deleted with it. */
function linkedConditions(table: SQLiteTable, id: number): SQL[] {
  if (table === players) return [and(eq(auditLog.tableName, tableName(teamRosters)), sql`${namedNumber("player_id")} = ${id}`)!];
  if (table === teams) return [and(eq(auditLog.tableName, tableName(teamRosters)), sql`${namedNumber("team_id")} = ${id}`)!];
  // The homepage photo is saved on the settings screen but has no column naming the settings row.
  if (table === siteSettings) return [eq(auditLog.tableName, tableName(homePhotos))];
  if (table === entries) {
    // A link names its source only; the sources of the entry are the ones whose own rows name the entry.
    const entrySources = sql`SELECT cast(record_key AS integer) FROM audit_log WHERE table_name = ${tableName(sources)}
      AND coalesce(json_extract(after_json, '$.entry_id'), json_extract(before_json, '$.entry_id')) = ${id}`;
    return [and(eq(auditLog.tableName, tableName(sourceLinks)), sql`${namedNumber("source_id")} IN (${entrySources})`)!];
  }
  return [];
}

/** When the data was moved into this database (the journal's one row about it); null for a database set up new. */
export async function loadHistoryStart(): Promise<number | null> {
  const [moved] = await db.select({ createdAt: auditLog.createdAt }).from(auditLog).where(eq(auditLog.tableName, MIGRATION_TABLE)).limit(1);
  return moved?.createdAt ?? null;
}

export async function loadRecordHistory(table: SQLiteTable, id: number): Promise<HistoryRow[]> {
  const conditions: SQL[] = [and(eq(auditLog.tableName, tableName(table)), eq(auditLog.recordKey, String(id)))!, ...linkedConditions(table, id)];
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
    userId: row.actorUserId,
    sourceId: row.actorSourceId,
    table: row.tableName,
    recordKey: row.recordKey,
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
      // An update row also carries unchanged owner columns: only a real change sets the field.
      sql`json_extract(${auditLog.afterJson}, ${`$.${column}`}) IS NOT json_extract(${auditLog.beforeJson}, ${`$.${column}`})`,
      // A merge moved the value without choosing it (write/merge-mark.ts): the setter before it still counts.
      sql`json_type(${auditLog.afterJson}, ${`$.${MERGE_MARK_KEY}`}) IS NULL`,
    ))
    .orderBy(desc(auditLog.id))
    .limit(1);
  return (row?.actor as HistoryRow["actor"] | undefined) ?? null;
}
