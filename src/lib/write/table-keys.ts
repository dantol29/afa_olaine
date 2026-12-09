// Pure helpers shared by the write layer and the basis check: how a row of any table is addressed, keyed in the
// audit log and turned into a snapshot. Nothing here writes.
import type { ResultSet } from "@libsql/client";
import { and, eq, getTableColumns, is, type Column, type SQL } from "drizzle-orm";
import { type BaseSQLiteDatabase, getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";

import * as schema from "@/db/schema";

/** The database or an open transaction: both read and write the same way. */
export type Executor = BaseSQLiteDatabase<"async", ResultSet, typeof schema>;

/** Values of a row's primary key columns, by property name: `{ id: 5 }` or `{ entryId: 1, teamId: 2 }`. */
export type RowKey<T extends SQLiteTable> = Partial<T["$inferSelect"]>;

/** A row as the audit log stores it: database column names, plain JSON values. */
export type Snapshot = Record<string, unknown>;

/**
 * Parts of a game: their snapshots always carry `game_id`, so the history of one game can be read from the log
 * even when a part row only changed another field.
 */
export const GAME_PART_TABLES: readonly SQLiteTable[] = [
  schema.gameEvents, schema.gameLineups, schema.gameStaff, schema.gameReferees, schema.gameSources,
];

/** The protocol of a game is replaced as one whole; game_sources is not part of it. */
export const PROTOCOL_TABLES = [schema.gameEvents, schema.gameLineups, schema.gameStaff, schema.gameReferees] as const;

const GAME_ID_COLUMN = "game_id";

export function tableName(table: SQLiteTable): string {
  return getTableConfig(table).name;
}

export function isGamePart(table: SQLiteTable): boolean {
  return GAME_PART_TABLES.includes(table);
}

type KeyColumn = { property: string; column: Column };

/** Primary key columns in declaration order (the order of a pair key like '12:4'). */
export function keyColumns(table: SQLiteTable): KeyColumn[] {
  const properties = new Map(Object.entries(getTableColumns(table)).map(([property, column]) => [column, property]));
  const config = getTableConfig(table);
  const columns = config.primaryKeys[0]?.columns ?? config.columns.filter((column) => column.primary);
  if (columns.length === 0) throw new Error(`Table ${config.name} has no primary key.`);
  return columns.map((column) => ({ property: properties.get(column)!, column }));
}

/** The key of a row picked from a whole row or a key object; refuses a key with missing or extra columns. */
export function rowKey<T extends SQLiteTable>(table: T, row: RowKey<T>): RowKey<T> {
  const columns = keyColumns(table);
  const values = row as Record<string, unknown>;
  const key: Record<string, unknown> = {};
  for (const { property } of columns) {
    if (values[property] === undefined || values[property] === null) {
      throw new Error(`Key of ${tableName(table)} needs ${columns.map((column) => column.property).join(", ")}.`);
    }
    key[property] = values[property];
  }
  return key as RowKey<T>;
}

/** Text key of the audit log: '512', or '12:4' for pair-keyed links. */
export function recordKey<T extends SQLiteTable>(table: T, row: RowKey<T>): string {
  const key = rowKey(table, row) as Record<string, unknown>;
  return keyColumns(table).map(({ property }) => String(key[property])).join(":");
}

export function whereKey<T extends SQLiteTable>(table: T, row: RowKey<T>): SQL {
  const key = rowKey(table, row) as Record<string, unknown>;
  return and(...keyColumns(table).map(({ property, column }) => eq(column, key[property])))!;
}

/** A row (property names) as database column names, the form of before_json / after_json. */
export function toSnapshot(table: SQLiteTable, row: Record<string, unknown>): Snapshot {
  const snapshot: Snapshot = {};
  for (const [property, column] of Object.entries(getTableColumns(table))) {
    if (property in row) snapshot[column.name] = row[property] ?? null;
  }
  return snapshot;
}

/** Changed columns only, as `{ before, after }` snapshots; game parts keep `game_id` on both sides. */
export function diffSnapshots(
  table: SQLiteTable,
  before: Snapshot,
  after: Snapshot,
  ignoredColumns: readonly string[] = [],
): { before: Snapshot; after: Snapshot } | null {
  const changedBefore: Snapshot = {};
  const changedAfter: Snapshot = {};
  for (const column of Object.keys(after)) {
    if (ignoredColumns.includes(column) || sameValue(before[column], after[column])) continue;
    changedBefore[column] = before[column] ?? null;
    changedAfter[column] = after[column];
  }
  if (Object.keys(changedAfter).length === 0) return null;
  if (isGamePart(table)) {
    changedBefore[GAME_ID_COLUMN] = before[GAME_ID_COLUMN];
    changedAfter[GAME_ID_COLUMN] = after[GAME_ID_COLUMN];
  }
  // Update rows also carry the owner / linked-record columns, unchanged, so a record's history can find them.
  for (const column of ownerColumnNames(table)) {
    if (column in changedAfter || !(column in after)) continue;
    changedBefore[column] = before[column] ?? null;
    changedAfter[column] = after[column];
  }
  return { before: changedBefore, after: changedAfter };
}

/** Values compare as JSON, the form the audit log keeps them in. */
export function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

/** Every table of the schema, for finding what is deleted together with an owner. */
export const SCHEMA_TABLES: readonly SQLiteTable[] = (Object.values(schema) as unknown[]).filter(
  (value): value is SQLiteTable => is(value, SQLiteTable),
);

export type CascadePart = {
  table: SQLiteTable;
  /** Child column → owner column property. */
  links: { child: Column; owner: string }[];
};

let cascadeParts: Map<SQLiteTable, CascadePart[]> | undefined;

/**
 * Tables whose rows the database would delete together with a row of `owner` (ON DELETE CASCADE). The write
 * layer deletes them itself first, so each one reaches the log; the cascade stays only as a safety net.
 */
export function partsOf(owner: SQLiteTable): CascadePart[] {
  cascadeParts ??= collectCascadeParts();
  return cascadeParts.get(owner) ?? [];
}

/**
 * Rows that belong to a record without being deleted with it (the roster row of a player in a team) but must show in
 * its history: the columns that name those records are kept in every snapshot, like the owner of a part.
 */
const LINKED_RECORD_COLUMNS: ReadonlyMap<SQLiteTable, readonly string[]> = new Map([
  [schema.teamRosters, ["player_id", "team_id"]],
]);

let ownerColumns: Map<SQLiteTable, string[]> | undefined;

/**
 * Columns of a part that name its owner (`entry_id` of a roster row, `staff_id` of a position) plus the linked-record
 * columns above. An update snapshot keeps them next to the changed fields, so the history of the owner finds the row
 * even when only its number changed.
 */
export function ownerColumnNames(table: SQLiteTable): readonly string[] {
  if (!ownerColumns) {
    ownerColumns = new Map();
    for (const table of SCHEMA_TABLES) {
      for (const part of partsOf(table)) {
        const names = part.links.map((link) => link.child.name);
        ownerColumns.set(part.table, [...new Set([...(ownerColumns.get(part.table) ?? []), ...names])]);
      }
    }
  }
  return [...(ownerColumns.get(table) ?? []), ...(LINKED_RECORD_COLUMNS.get(table) ?? [])];
}

function collectCascadeParts(): Map<SQLiteTable, CascadePart[]> {
  const parts = new Map<SQLiteTable, CascadePart[]>();
  for (const table of SCHEMA_TABLES) {
    for (const foreignKey of getTableConfig(table).foreignKeys) {
      if (foreignKey.onDelete !== "cascade") {
        // "set null" would be an unlogged update; the schema has none, and a new one must be handled here first.
        if (foreignKey.onDelete === "set null" || foreignKey.onDelete === "set default") {
          throw new Error(`${tableName(table)}: ON DELETE ${foreignKey.onDelete} is not supported by the write layer.`);
        }
        continue;
      }
      const reference = foreignKey.reference();
      const owner = reference.foreignTable as SQLiteTable;
      const ownerProperties = new Map(Object.entries(getTableColumns(owner)).map(([property, column]) => [column, property]));
      const links = reference.columns.map((column, index) => ({
        child: column,
        owner: ownerProperties.get(reference.foreignColumns[index])!,
      }));
      parts.set(owner, [...(parts.get(owner) ?? []), { table, links }]);
    }
  }
  return parts;
}
