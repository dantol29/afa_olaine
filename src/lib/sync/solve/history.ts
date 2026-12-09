// What the journal says about a game or an entry roster row: which fields the admin set last ("manual"), whether the
// protocol was edited by the admin after its last whole replacement, and which replacement is the current protocol
// version. A field is manual when the last journal row that set it is the admin's: an `update`, or a `create` with a
// non-empty value (left empty at creation is not a manual value, so the sync may fill it). Pure: the caller reads the
// journal rows.
import type { GameField } from "@/lib/sync/types";

export type AuditRow = {
  id: number;
  actor: "admin" | "sync" | "system";
  tableName: string;
  action: "create" | "update" | "delete";
  /** Snapshots with database column names. */
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};

/**
 * The mark the write layer puts on a game's `update` row when it replaced the whole protocol. Kept equal to
 * `PROTOCOL_REPLACED` of the write layer (checked by a test); not imported, because that module is server-only.
 */
export const PROTOCOL_REPLACED_MARK = { protocol: "replaced" } as const;

const GAMES_TABLE = "games";
const PROTOCOL_PART_TABLES = new Set(["game_events", "game_lineups", "game_staff", "game_referees"]);

export const GAME_FIELD_COLUMNS: Readonly<Record<GameField, readonly string[]>> = {
  date: ["date"], startTime: ["start_time"], venueId: ["venue_id"], score: ["home_score", "away_score"],
  penalties: ["home_penalties", "away_penalties"], extraTime: ["extra_time"], status: ["status"], round: ["round"],
  attendance: ["attendance"],
};

/** Column defaults a create writes without anyone choosing them: not a manual value. */
const CREATE_DEFAULTS: Readonly<Record<string, unknown>> = { extra_time: false, status: "normal" };

function isEmptyAtCreate(column: string, value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  return column in CREATE_DEFAULTS && (CREATE_DEFAULTS[column] === value || (CREATE_DEFAULTS[column] === false && value === 0));
}

/** Columns the row sets, by the rule above. */
function columnsSet(row: AuditRow): string[] {
  if (!row.after) return [];
  if (row.action === "update") return Object.keys(row.after);
  if (row.action === "create") return Object.entries(row.after).filter(([column, value]) => !isEmptyAtCreate(column, value)).map(([column]) => column);
  return [];
}

/** For each column, whether the last row that set it is the admin's. */
function manualColumns(rows: readonly AuditRow[], table: string): Map<string, boolean> {
  const last = new Map<string, boolean>();
  for (const row of [...rows].sort((a, b) => a.id - b.id)) {
    if (row.tableName !== table) continue;
    for (const column of columnsSet(row)) last.set(column, row.actor === "admin");
  }
  return last;
}

const isProtocolMark = (row: AuditRow) =>
  row.tableName === GAMES_TABLE && row.action === "update" && row.after?.protocol === PROTOCOL_REPLACED_MARK.protocol;

export type GameHistory = { manualFields: GameField[]; protocolManual: boolean; protocolVersion: number | null };

/** `rows`: the journal rows of one game and of its parts. */
export function readGameHistory(rows: readonly AuditRow[]): GameHistory {
  const columns = manualColumns(rows, GAMES_TABLE);
  const manualFields = (Object.keys(GAME_FIELD_COLUMNS) as GameField[])
    .filter((field) => GAME_FIELD_COLUMNS[field].some((column) => columns.get(column) === true));
  const marks = rows.filter(isProtocolMark);
  const lastMark = marks.reduce<AuditRow | null>((last, row) => (last === null || row.id > last.id ? row : last), null);
  const protocolVersion = lastMark?.id ?? null;
  // The admin replaced the whole protocol last, or changed a part of it after the last replacement.
  const protocolManual = lastMark?.actor === "admin" || rows.some((row) =>
    row.actor === "admin" && PROTOCOL_PART_TABLES.has(row.tableName) && (protocolVersion === null || row.id > protocolVersion));
  return { manualFields, protocolManual, protocolVersion };
}

/** `rows`: the journal rows of one entry_rosters row. */
export function readEntryRosterHistory(rows: readonly AuditRow[]): ("number" | "position")[] {
  const columns = manualColumns(rows, "entry_rosters");
  return (["number", "position"] as const).filter((field) => columns.get(field) === true);
}
