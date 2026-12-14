// What a merge must carry over from the record that goes to the one that stays: every column of the schema that
// points at a player, an opponent or a venue, with how the merge handles it. The merges read their moves from here
// (or are checked against it), and coverage.test.ts compares this list with the schema's foreign keys both ways, so a
// new reference fails the tests until a merge handles it. Ids held inside the JSON of `sync_proposals` are not
// foreign keys; proposal-references.ts reads them, and the merge closes or rewrites those rows (proposals.ts). Pure.
import { getTableColumns } from "drizzle-orm";
import { getTableConfig, type SQLiteColumn, type SQLiteTable } from "drizzle-orm/sqlite-core";

import * as schema from "@/db/schema";
import { SCHEMA_TABLES, tableName } from "@/lib/write/table-keys";

/**
 * - `move`: the row is moved to the record that stays (`update` with the merge mark); a row that would repeat one of
 *   the kept record's under a unique key is resolved first (one of the two is deleted, or the link cleared).
 * - `aliases`: name variants and source numbers (`moveAliasesOnMerge` for venues and opponents); deleted with the
 *   record by cascade if left behind, so a forgotten one silently loses a source number.
 */
export type ReferenceHandling = "move" | "aliases";

export type MergeReference = { table: SQLiteTable; column: SQLiteColumn; handling: ReferenceHandling };

export const MERGED_TABLES = { players: schema.players, opponents: schema.opponents, venues: schema.venues } as const;
export type MergedTable = keyof typeof MERGED_TABLES;

const reference = (table: SQLiteTable, column: SQLiteColumn, handling: ReferenceHandling = "move"): MergeReference => ({ table, column, handling });

export const MERGE_REFERENCES: Readonly<Record<MergedTable, readonly MergeReference[]>> = {
  players: [
    reference(schema.teamRosters, schema.teamRosters.playerId),
    reference(schema.entryRosters, schema.entryRosters.playerId),
    reference(schema.gameLineups, schema.gameLineups.playerId),
    reference(schema.gameEvents, schema.gameEvents.playerId),
    reference(schema.gameEvents, schema.gameEvents.secondPlayerId),
    reference(schema.staff, schema.staff.playerId),
    reference(schema.playerAliases, schema.playerAliases.ownerId, "aliases"),
  ],
  opponents: [
    reference(schema.games, schema.games.homeOpponentId),
    reference(schema.games, schema.games.awayOpponentId),
    reference(schema.opponentAliases, schema.opponentAliases.ownerId, "aliases"),
  ],
  venues: [
    reference(schema.games, schema.games.venueId),
    reference(schema.events, schema.events.venueId),
    reference(schema.venueAliases, schema.venueAliases.ownerId, "aliases"),
  ],
};

/**
 * Columns a merge may change on a row it writes with the merge mark: the references above, an opponent's logo the
 * target takes over from the merged one, and the entry side of a game that "Tā ir mūsu komanda" moves from an
 * opponent to our entry (the opponent column is cleared, the entry column set). Anything else a merge changes (a value
 * the admin picks in a conflict) is the admin's own choice and is written without the mark, so the sync treats it as
 * manual.
 */
const MERGE_MOVABLE_COLUMNS: ReadonlySet<SQLiteColumn> = new Set([
  ...Object.values(MERGE_REFERENCES).flatMap((references) => references.map((reference) => reference.column)),
  schema.opponents.logoPhotoId,
  schema.games.homeEntryId,
  schema.games.awayEntryId,
]);

/** The property names of `values` a marked write may not change (empty: allowed). */
export function unmovableColumns(table: SQLiteTable, properties: readonly string[]): string[] {
  const columns = getTableColumns(table) as Record<string, SQLiteColumn>;
  return properties.filter((property) => !MERGE_MOVABLE_COLUMNS.has(columns[property]));
}

/** "table.column" (database names) of a reference, for comparisons and messages. */
export function referenceName(table: SQLiteTable, column: SQLiteColumn): string {
  return `${tableName(table)}.${column.name}`;
}

/** Every column of the schema with a foreign key to `target`, whatever its ON DELETE (cascading ones included). */
export function schemaReferencesTo(target: SQLiteTable): { table: SQLiteTable; column: SQLiteColumn }[] {
  const found: { table: SQLiteTable; column: SQLiteColumn }[] = [];
  for (const table of SCHEMA_TABLES) {
    for (const foreignKey of getTableConfig(table).foreignKeys) {
      const { foreignTable, columns } = foreignKey.reference();
      if (foreignTable !== target) continue;
      if (columns.length !== 1) throw new Error(`${tableName(table)}: a composite reference to ${tableName(target)} is not supported by merges.`);
      found.push({ table, column: columns[0] as SQLiteColumn });
    }
  }
  return found;
}

/** Columns of the schema named like the merge mark's key would collide with it in the journal. */
export function columnsNamed(name: string): string[] {
  return SCHEMA_TABLES.flatMap((table) => Object.values(getTableColumns(table))
    .filter((column) => column.name === name).map((column) => `${tableName(table)}.${column.name}`));
}
