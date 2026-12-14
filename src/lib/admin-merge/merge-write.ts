import "server-only";

import { count, eq } from "drizzle-orm";

import { MERGED_TABLES, type MergedTable, referenceName, schemaReferencesTo } from "@/lib/admin-merge/references";
import type { AuditWriter } from "@/lib/write/audit-write";
import type { MergeMark } from "@/lib/write/merge-mark";

// The last step of every merge: delete the record merged away, once nothing points at it any more.

/** The mark every journal row of merging record `mergedId` away carries (write/merge-mark.ts). */
export const mergeMarkOf = (mergedId: number): MergeMark => ({ merge: mergedId });

/**
 * Deletes the merged record after its rows were moved. Anything still pointing at it — a cascading variant as well,
 * which the database would delete without a word — means the merge missed a reference: a code error, the whole write
 * rolls back.
 */
export async function removeMergedRecord(writer: AuditWriter, table: MergedTable, mergedId: number, intoId?: number): Promise<void> {
  const target = MERGED_TABLES[table];
  for (const { table: child, column } of schemaReferencesTo(target)) {
    const [row] = await writer.tx.select({ value: count() }).from(child).where(eq(column, mergedId));
    if (row.value > 0) throw new Error(`The merge left ${row.value} row(s) of ${referenceName(child, column)} pointing at ${table} ${mergedId}.`);
  }
  await writer.remove(target, { id: mergedId }, { mark: { ...mergeMarkOf(mergedId), into: intoId } });
}
