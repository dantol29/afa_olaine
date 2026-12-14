import "server-only";

import { and, eq, gte, inArray, isNull, lte } from "drizzle-orm";

import { db } from "@/db/client";
import { auditLog, type syncRuns } from "@/db/schema";
import { changesByRow, type RunChanges } from "@/lib/admin-sync/run-format";
import type { Executor } from "@/lib/write/table-keys";

// What each connection row of the runs wrote, read from the journal in one query. Read only.

type RunRow = Pick<typeof syncRuns.$inferSelect, "id" | "sourceId" | "startedAt" | "finishedAt">;

export async function loadRunChanges(rows: readonly RunRow[], now: number = Date.now(), executor: Executor = db): Promise<Record<number, RunChanges>> {
  if (rows.length === 0) return {};
  const sourceIds = [...new Set(rows.flatMap((row) => (row.sourceId === null ? [] : [row.sourceId])))];
  // The sync's own writes only: a person's answers are journalled as the connection's sync too, but name the person.
  const marks = await executor.select({
    sourceId: auditLog.actorSourceId, createdAt: auditLog.createdAt, table: auditLog.tableName, recordKey: auditLog.recordKey, action: auditLog.action,
  }).from(auditLog).where(and(
    eq(auditLog.actor, "sync"), isNull(auditLog.actorUserId), inArray(auditLog.actorSourceId, sourceIds),
    gte(auditLog.createdAt, Math.min(...rows.map((row) => row.startedAt))), lte(auditLog.createdAt, now),
  ));
  return changesByRow(rows, marks, now);
}
