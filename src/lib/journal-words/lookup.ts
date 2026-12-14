import "server-only";

import { and, asc, eq, inArray } from "drizzle-orm";

import { db } from "@/db/client";
import { auditLog } from "@/db/schema";
import { MERGE_INTO_KEY, MERGE_MARK_KEY } from "@/lib/write/merge-mark";
import { type Executor, keyColumns, type Snapshot, toSnapshot } from "@/lib/write/table-keys";

import { clickedSources, describeJournal, type JournalChange, type JournalEntry } from "./describe";
import { MIGRATION_TABLE } from "./dictionary";
import { namingRefs, pairKeyData, type RecordRef, type Records, refId, refOf, TABLES_BY_NAME } from "./names";

// The records the journal rows name. Read in rounds (a row's record, then what it points to, and so on), one query per
// table in a round, so the number of queries depends on the kinds of rows shown, never on their number. A deleted
// record is read back from the journal itself. Read-only.

/** Every record a row's own values point to. */
function rowRefs(change: JournalChange): RecordRef[] {
  const refs: RecordRef[] = [];
  for (const snapshot of [change.before, change.after, pairKeyData(change.table, change.recordKey)]) {
    for (const [column, value] of Object.entries(snapshot ?? {})) {
      const ref = refOf(change.table, column, value);
      if (ref) refs.push(ref);
    }
  }
  const into = change.after?.[MERGE_INTO_KEY];
  if (typeof into === "number") refs.push({ table: change.table, key: String(into) });
  return refs;
}

/** The data of a record that is gone, put together from its journal rows (the deletion holds the whole last row). */
async function fromJournal(executor: Executor, table: string, keys: string[]): Promise<Map<string, Snapshot>> {
  const rows = await executor.select({ key: auditLog.recordKey, beforeJson: auditLog.beforeJson, afterJson: auditLog.afterJson, action: auditLog.action })
    .from(auditLog)
    .where(and(eq(auditLog.tableName, table), inArray(auditLog.recordKey, keys)))
    .orderBy(asc(auditLog.id));
  const found = new Map<string, Snapshot>();
  for (const row of rows) {
    const json = row.action === "delete" ? row.beforeJson : row.afterJson;
    if (!json) continue;
    const data = { ...found.get(row.key), ...JSON.parse(json) as Snapshot };
    delete data[MERGE_MARK_KEY];
    delete data[MERGE_INTO_KEY];
    found.set(row.key, data);
  }
  return found;
}

async function currentRows(executor: Executor, table: string, keys: string[]): Promise<Map<string, Snapshot>> {
  const definition = TABLES_BY_NAME.get(table)!;
  const [{ column, property }] = keyColumns(definition);
  const ids = keys.map(Number).filter(Number.isSafeInteger);
  if (ids.length === 0) return new Map();
  const rows = await executor.select().from(definition).where(inArray(column, ids)) as Record<string, unknown>[];
  return new Map(rows.map((row) => [String(row[property]), toSnapshot(definition, row)]));
}

export async function loadJournalRecords(changes: readonly JournalChange[], executor: Executor = db): Promise<Records> {
  const records = new Map<string, Snapshot>();
  const asked = new Set<string>();
  let wanted: RecordRef[] = [];
  const want = (ref: RecordRef) => {
    const definition = TABLES_BY_NAME.get(ref.table);
    // A pair key says everything about its link, so there is no row to read.
    if (!definition || ref.table === MIGRATION_TABLE || asked.has(refId(ref)) || keyColumns(definition).length > 1) return;
    asked.add(refId(ref));
    wanted.push(ref);
  };

  for (const change of changes) {
    want({ table: change.table, key: change.recordKey });
    rowRefs(change).forEach(want);
    clickedSources(change).forEach((id) => want({ table: "sources", key: String(id) }));
    // Pair-keyed links are named by the records of their key.
    const pairData = pairKeyData(change.table, change.recordKey);
    if (pairData) namingRefs(change.table, pairData).forEach(want);
  }

  while (wanted.length > 0) {
    const round = new Map<string, string[]>();
    for (const { table, key } of wanted) round.set(table, [...(round.get(table) ?? []), key]);
    wanted = [];
    for (const [table, keys] of round) {
      const found = await currentRows(executor, table, keys);
      const gone = keys.filter((key) => !found.has(key));
      if (gone.length > 0) for (const [key, data] of await fromJournal(executor, table, gone)) found.set(key, data);
      for (const [key, data] of found) {
        records.set(refId({ table, key }), data);
        namingRefs(table, data).forEach(want);
      }
    }
  }
  return records;
}

/** The journal rows in plain words; `card` as in describeJournal. */
export async function loadJournalEntries(
  changes: readonly JournalChange[],
  options: { card?: RecordRef } = {},
  executor: Executor = db,
): Promise<JournalEntry[]> {
  return describeJournal(changes, await loadJournalRecords(changes, executor), options);
}
