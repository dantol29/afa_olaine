import "server-only";

import { count, eq } from "drizzle-orm";
import { getTableConfig, type SQLiteColumn, type SQLiteTable } from "drizzle-orm/sqlite-core";

import { type Executor, SCHEMA_TABLES, tableName } from "@/lib/write/table-keys";

// What still points at a record the admin wants to delete. Club records (sport, season, team, person, role) may be
// deleted only while nothing refers to them; otherwise the admin is told what refers to it and what to do instead
// (mark inactive, hide). The database would refuse such a delete too, but with an error the admin cannot read, so the
// write checks first and refuses with a message. Parts that go together with the owner (ON DELETE CASCADE, such as a
// person's positions) do not block. Read-only.

/** Latvian names of the tables that can block a delete, for the refusal message. */
const TABLE_LABELS: Record<string, string> = {
  sports: "sporta veidi",
  seasons: "sezonas",
  teams: "komandas",
  team_rosters: "sastāvi",
  staff_positions: "amati",
  championships: "čempionāti",
  entry_teams: "pieteikumi",
  event_teams: "pasākumi",
  article_teams: "raksti",
  articles: "raksti",
  game_staff: "spēļu protokoli",
  entry_rosters: "pieteikumu sastāvi",
  game_lineups: "spēļu sastāvi",
  game_events: "spēļu notikumi",
  staff: "vadība (tas pats cilvēks)",
  opponents: "pretinieki",
  entries: "pieteikumi",
  games: "spēles",
  events: "pasākumi",
  game_sources: "spēļu avoti",
  sync_runs: "ielādes vēsture",
  sync_requests: "ielādes pieprasījumi",
  sync_proposals: "ieteikumi",
  sync_ignored_games: "dzēstās spēles",
  audit_log: "žurnāla ieraksti",
};

export type BlockingReference = { table: string; label: string; count: number };

/** Every table with rows that point at `id` of `table` without being deleted with it, and how many. */
export async function findBlockingReferences(executor: Executor, table: SQLiteTable, id: number): Promise<BlockingReference[]> {
  const found: BlockingReference[] = [];
  for (const child of SCHEMA_TABLES) {
    for (const foreignKey of getTableConfig(child).foreignKeys) {
      if (foreignKey.onDelete === "cascade") continue;
      const reference = foreignKey.reference();
      if (reference.foreignTable !== table) continue;
      const [column] = reference.columns as SQLiteColumn[];
      const [row] = await executor.select({ value: count() }).from(child).where(eq(column, id));
      if (row.value > 0) {
        const name = tableName(child);
        found.push({ table: name, label: TABLE_LABELS[name] ?? name, count: row.value });
      }
    }
  }
  return found;
}

/** "sastāvi: 3, raksti: 1" — the blocking references in one line. */
export function describeReferences(references: readonly BlockingReference[]): string {
  return [...new Set(references.map((reference) => `${reference.label}: ${reference.count}`))].join(", ");
}
