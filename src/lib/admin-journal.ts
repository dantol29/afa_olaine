import "server-only";

import { and, asc, desc, eq, gte, lt, type SQL } from "drizzle-orm";

import { db } from "@/db/client";
import { adminUsers, auditLog, entries, sources } from "@/db/schema";
import { isIsoDate } from "@/lib/admin-input/games";
import type { AdminName } from "@/lib/admin-journal-format";
import type { HistoryRow } from "@/lib/admin-record-history";
import { sourceTypeLabel } from "@/lib/source-types";
import { addWallClockMinutes, rigaInstant } from "@/lib/rules/time";

// What the Žurnāls screen reads: the audit log, newest first, narrowed by table, record, who and period. Read-only.
// A page is JOURNAL_PAGE_SIZE rows; "rādīt vēl" continues after the last one shown (by row number, so rows added
// meanwhile do not shift the next page).

export const JOURNAL_PAGE_SIZE = 200;
const MINUTES_PER_DAY = 24 * 60;

export type JournalWho = { actor: "admin" | "sync" | "system"; sourceId: number | null };

export type JournalFilters = {
  table: string | null;
  recordKey: string | null;
  /** Null: everybody. */
  who: JournalWho | null;
  /** First and last day, in Riga. */
  from: string | null;
  to: string | null;
  /** Continue after this journal row. */
  beforeId: number | null;
};

/** "admin", "system", "sync" (the background, every connection) or "sync:7" (one connection). */
function parseWho(raw: string | undefined): JournalWho | null {
  if (raw === "admin" || raw === "system") return { actor: raw, sourceId: null };
  const match = /^sync(?::(\d+))?$/.exec(raw ?? "");
  return match ? { actor: "sync", sourceId: match[1] ? Number(match[1]) : null } : null;
}

/** Filters from the screen's address (?tabula=games&ieraksts=12&kas=sync:3&no=2026-05-01&lidz=2026-05-31&pirms=900);
 *  anything unknown is "all". */
export function parseJournalFilters(rawParams: Record<string, string | string[] | undefined>): JournalFilters {
  // A repeated parameter (?kas=a&kas=b) arrives as a list: the first value counts.
  const params: Record<string, string | undefined> = Object.fromEntries(
    Object.entries(rawParams).map(([name, value]) => [name, Array.isArray(value) ? value[0] : value]),
  );
  const date = (raw: string | undefined) => (raw && isIsoDate(raw) ? raw : null);
  const beforeId = Number(params.pirms);
  const table = /^[a-z_]+$/.test(params.tabula ?? "") ? params.tabula! : null;
  return {
    table,
    // A record number means something only within its table: alone it would find every table's record of that number.
    recordKey: table ? params.ieraksts?.trim() || null : null,
    who: parseWho(params.kas),
    from: date(params.no),
    to: date(params.lidz),
    beforeId: Number.isSafeInteger(beforeId) && beforeId > 0 ? beforeId : null,
  };
}

const GAME_PART_TABLE_NAMES = new Set(["game_events", "game_lineups", "game_staff", "game_referees", "game_sources"]);

/** The game a journal row is about: the game itself, or a part of it (its snapshots carry the game's number). A row
 *  that deleted the record has no game to open. */
export function gameOfJournalRow(row: Pick<HistoryRow, "table" | "recordKey" | "action" | "before" | "after">): number | null {
  if (row.action === "delete") return null;
  const id = row.table === "games" ? Number(row.recordKey) : GAME_PART_TABLE_NAMES.has(row.table) ? Number((row.after ?? row.before)?.game_id) : NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export type JournalRow = HistoryRow & {
  /** "LFF · AFA Olaine" for a row of the sync, else null. */
  connection: string | null;
};

export async function loadJournal(filters: JournalFilters): Promise<{ rows: JournalRow[]; hasMore: boolean }> {
  const conditions: SQL[] = [];
  if (filters.table) conditions.push(eq(auditLog.tableName, filters.table));
  if (filters.recordKey) conditions.push(eq(auditLog.recordKey, filters.recordKey));
  if (filters.who) {
    conditions.push(eq(auditLog.actor, filters.who.actor));
    if (filters.who.sourceId !== null) conditions.push(eq(auditLog.actorSourceId, filters.who.sourceId));
  }
  if (filters.from) conditions.push(gte(auditLog.createdAt, rigaInstant(filters.from, "00:00")));
  if (filters.to) {
    // The last day counts whole: up to the midnight after it.
    const nextDay = addWallClockMinutes({ date: filters.to, time: "00:00" }, MINUTES_PER_DAY).date;
    conditions.push(lt(auditLog.createdAt, rigaInstant(nextDay, "00:00")));
  }
  if (filters.beforeId !== null) conditions.push(lt(auditLog.id, filters.beforeId));

  const found = await db.select().from(auditLog).where(and(...conditions)).orderBy(desc(auditLog.id)).limit(JOURNAL_PAGE_SIZE + 1);
  const connections = await loadConnectionNames();
  return {
    hasMore: found.length > JOURNAL_PAGE_SIZE,
    rows: found.slice(0, JOURNAL_PAGE_SIZE).map((row) => ({
      id: row.id,
      createdAt: row.createdAt,
      actor: row.actor,
      userId: row.actorUserId,
      sourceId: row.actorSourceId,
      table: row.tableName,
      recordKey: row.recordKey,
      action: row.action,
      before: row.beforeJson ? JSON.parse(row.beforeJson) as Record<string, unknown> : null,
      after: row.afterJson ? JSON.parse(row.afterJson) as Record<string, unknown> : null,
      connection: row.actorSourceId === null ? null : connections.get(row.actorSourceId) ?? `avots ${row.actorSourceId}`,
    })),
  };
}

/** The people of the journal by number. Only what is shown: never the password hash or the rest of the account. */
export async function loadAdminNames(): Promise<Map<number, AdminName>> {
  const rows = await db.select({ id: adminUsers.id, displayName: adminUsers.displayName, isActive: adminUsers.isActive }).from(adminUsers);
  return new Map(rows.map((row) => [row.id, { displayName: row.displayName, isActive: row.isActive }]));
}

/** Connections by number: "LFF · AFA Olaine" (type and the entry they belong to). */
export async function loadConnectionNames(): Promise<Map<number, string>> {
  const rows = await db.select({ id: sources.id, type: sources.type, entry: entries.name }).from(sources)
    .innerJoin(entries, eq(entries.id, sources.entryId)).orderBy(asc(sources.id));
  return new Map(rows.map((row) => [row.id, `${sourceTypeLabel(row.type)} · ${row.entry}`]));
}

/** A connection named by its entry alone, where the line is short; with its type when the entry has several. */
export async function loadShortConnectionNames(): Promise<Map<number, string>> {
  const rows = await db.select({ id: sources.id, type: sources.type, entryId: sources.entryId, entry: entries.name }).from(sources)
    .innerJoin(entries, eq(entries.id, sources.entryId)).orderBy(asc(sources.id));
  return new Map(rows.map((row) => [row.id, rows.some((other) => other.entryId === row.entryId && other.id !== row.id)
    ? `${sourceTypeLabel(row.type)} · ${row.entry}` : row.entry]));
}

/** The entry of each connection: a connection's name links to the entry's «Avoti». */
export async function loadConnectionEntries(): Promise<Map<number, number>> {
  const rows = await db.select({ id: sources.id, entryId: sources.entryId }).from(sources);
  return new Map(rows.map((row) => [row.id, row.entryId]));
}

/** Tables that have journal rows, for the table filter. */
export async function loadJournalTables(): Promise<string[]> {
  const rows = await db.selectDistinct({ table: auditLog.tableName }).from(auditLog).orderBy(asc(auditLog.tableName));
  return rows.map((row) => row.table);
}
