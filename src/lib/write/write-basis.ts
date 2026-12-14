// "Basis" of a write: what a decision was made on. The sync reads first and writes later, and an admin may save a
// preview long after it was built; in between someone may have edited the row, written a newer log entry or turned
// the connection off. The write transaction re-reads all of it and refuses on any difference, so the caller
// recalculates instead of overwriting a manual edit. Read-only: nothing here writes.
import { and, desc, eq, or, sql } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { auditLog, games, sources } from "@/db/schema";
import {
  type Executor, GAME_PART_TABLES, recordKey, type RowKey, sameValue, tableName, whereKey,
} from "@/lib/write/table-keys";

export type WriteBasis<T extends SQLiteTable> = {
  table: T;
  key: RowKey<T>;
  /** Current values the decision relied on (property names). Omitted: the row only has to exist. */
  values?: Partial<T["$inferSelect"]>;
  /** Id of the last relevant audit row when the decision was made; null — there was none. Omitted: not checked. */
  lastAuditId?: number | null;
  /** The connection whose data is being written; it must still be enabled. */
  sourceId?: number;
};

export type BasisMismatch =
  | { kind: "missing" }
  | { kind: "value"; field: string; expected: unknown; actual: unknown }
  | { kind: "audit"; expected: number | null; actual: number | null }
  | { kind: "source-disabled"; sourceId: number };

export class BasisChangedError extends Error {
  constructor(readonly mismatches: BasisMismatch[]) {
    super(`The basis of the write has changed: ${mismatches.map((mismatch) => mismatch.kind).join(", ")}.`);
    this.name = "BasisChangedError";
  }
}

/**
 * Id of the last audit row that concerns a row. For a game that includes its parts (events, lineups, staff,
 * referees, game_sources), found by the `game_id` every part snapshot carries.
 */
export async function readLastAuditId<T extends SQLiteTable>(executor: Executor, table: T, key: RowKey<T>): Promise<number | null> {
  const ownRows = and(eq(auditLog.tableName, tableName(table)), eq(auditLog.recordKey, recordKey(table, key)));
  let condition = ownRows;
  if ((table as SQLiteTable) === games) {
    const gameId = (key as RowKey<typeof games>).id;
    const partNames = GAME_PART_TABLES.map((part) => sql`${tableName(part)}`);
    condition = or(ownRows, and(
      sql`${auditLog.tableName} IN (${sql.join(partNames, sql`, `)})`,
      sql`coalesce(json_extract(${auditLog.afterJson}, '$.game_id'), json_extract(${auditLog.beforeJson}, '$.game_id')) = ${gameId}`,
    ));
  }
  const [row] = await executor.select({ id: auditLog.id }).from(auditLog).where(condition).orderBy(desc(auditLog.id)).limit(1);
  return row?.id ?? null;
}

/** Every difference between the basis and the database now; empty — the write may go ahead. */
export async function findBasisMismatches<T extends SQLiteTable>(executor: Executor, basis: WriteBasis<T>): Promise<BasisMismatch[]> {
  const mismatches: BasisMismatch[] = [];
  const [current] = await executor.select().from(basis.table as SQLiteTable).where(whereKey(basis.table, basis.key)).limit(1);
  if (!current) {
    mismatches.push({ kind: "missing" });
  } else {
    for (const [field, expected] of Object.entries(basis.values ?? {})) {
      const actual = (current as Record<string, unknown>)[field];
      if (!sameValue(expected, actual)) mismatches.push({ kind: "value", field, expected, actual });
    }
  }
  if (basis.lastAuditId !== undefined) {
    const actual = await readLastAuditId(executor, basis.table, basis.key);
    if (actual !== basis.lastAuditId) mismatches.push({ kind: "audit", expected: basis.lastAuditId, actual });
  }
  if (basis.sourceId !== undefined) {
    const [source] = await executor.select({ isEnabled: sources.isEnabled }).from(sources).where(eq(sources.id, basis.sourceId));
    if (!source?.isEnabled) mismatches.push({ kind: "source-disabled", sourceId: basis.sourceId });
  }
  return mismatches;
}

/** Throws BasisChangedError on any difference. Call it inside the write transaction, before writing. */
export async function checkBasis<T extends SQLiteTable>(executor: Executor, basis: WriteBasis<T>): Promise<void> {
  const mismatches = await findBasisMismatches(executor, basis);
  if (mismatches.length > 0) throw new BasisChangedError(mismatches);
}
