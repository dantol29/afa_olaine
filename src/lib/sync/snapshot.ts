import "server-only";

import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";

import {
  auditLog, championships, entries, entryAliases, entryRosters, gameEvents, gameLineups, gameReferees, games, gameSources,
  gameStaff, opponentAliases, opponents, photos, playerAliases, players as playersTable, seasons, sourceLinks, sources, sports, staff, staffAliases,
  syncIgnoredGames, syncProposals, venueAliases, venues, opponentProtocols,
} from "@/db/schema";
import { readMatchablePlayers } from "@/lib/preview/player-snapshot";
import { answerPersonTableOf, ignoredNumberKey } from "@/lib/sync/keys";
import { type OpponentAttempt, opponentAttemptKey } from "@/lib/sync/opponent-pages";
import { toStoredProposal } from "@/lib/sync/proposals/store";
import { type AuditRow, isLogoManual, readEntryRosterHistory, readGameHistory } from "@/lib/sync/solve/history";
import type {
  Alias, Connection, EntryRosterState, ExternalId, KnownGame, ProtocolRows, SourceType, StoredProposal, SyncSnapshot,
} from "@/lib/sync/types";
import { type Executor, GAME_PART_TABLES, tableName } from "@/lib/write/table-keys";
import { readLastAuditId } from "@/lib/write/write-basis";

// Everything the plan needs from the database, read before any decision (no writes). The shapes are exactly the ones the
// plan builds (booleans for flag columns, null for "nothing", events with their sequence, referees in the order they
// were stored), so a repeat run on the same pages finds nothing to change.
//
// Scope: the connections of every championship the run touches (enabled or not); the games linked to them, the games
// whose number a connection read, and every game of the observed dates with one of our entries on a side whatever its
// links (a manual game may be one the source shows); then the connections of those games' links too.

export type SnapshotScope = {
  /** The connections of the run. */
  sourceIds: readonly number[];
  /** Dates of the games the run observed. */
  dates: readonly string[];
  /** Game numbers the run observed (any source type). */
  numbers?: readonly string[];
};

/** Connections with their entry, championship, sport and links; all of them when `ids` is omitted. */
export async function readConnections(executor: Executor, ids?: readonly number[]): Promise<Connection[]> {
  if (ids !== undefined && ids.length === 0) return [];
  const rows = await executor.select({
    sourceId: sources.id, type: sources.type, entryId: sources.entryId, enabled: sources.isEnabled, scheduled: sources.isScheduled,
    championshipId: entries.championshipId, sportId: seasons.sportId, sportKey: sports.key, seasonName: seasons.name,
  }).from(sources)
    .innerJoin(entries, eq(entries.id, sources.entryId))
    .innerJoin(championships, eq(championships.id, entries.championshipId))
    .innerJoin(seasons, eq(seasons.id, championships.seasonId))
    .innerJoin(sports, eq(sports.id, seasons.sportId))
    .where(ids === undefined ? undefined : inArray(sources.id, [...ids]))
    .orderBy(asc(sources.id));
  const links = rows.length === 0 ? [] : await executor.select({ sourceId: sourceLinks.sourceId, name: sourceLinks.name, url: sourceLinks.url })
    .from(sourceLinks).where(inArray(sourceLinks.sourceId, rows.map((row) => row.sourceId)));
  return rows.map((row) => ({
    sourceId: row.sourceId, type: row.type as SourceType, entryId: row.entryId, championshipId: row.championshipId,
    sportId: row.sportId, sportKey: row.sportKey, seasonName: row.seasonName, enabled: row.enabled, scheduled: row.scheduled,
    links: Object.fromEntries(links.filter((link) => link.sourceId === row.sourceId).map((link) => [link.name, link.url])),
  }));
}

type AliasRow = { ownerId: number; kind: "name" | "external_id"; sourceType: string | null; value: string };

function aliasesBy(rows: readonly AliasRow[]): Map<number, Alias[]> {
  const byOwner = new Map<number, Alias[]>();
  for (const row of [...rows].sort((a, b) => a.value.localeCompare(b.value))) {
    byOwner.set(row.ownerId, [...(byOwner.get(row.ownerId) ?? []), { kind: row.kind, sourceType: row.sourceType, value: row.value }]);
  }
  return byOwner;
}

const externalIdsOf = (aliases: readonly Alias[]): ExternalId[] =>
  aliases.flatMap((alias) => (alias.kind === "external_id" && alias.sourceType !== null ? [{ sourceType: alias.sourceType, value: alias.value }] : []));
const namesOf = (aliases: readonly Alias[]) => aliases.flatMap((alias) => (alias.kind === "name" ? [alias.value] : []));

function toAuditRow(row: typeof auditLog.$inferSelect): AuditRow {
  return {
    id: row.id, actor: row.actor, tableName: row.tableName, action: row.action,
    before: row.beforeJson === null ? null : JSON.parse(row.beforeJson), after: row.afterJson === null ? null : JSON.parse(row.afterJson),
  };
}

/** Journal rows of one game and of its parts (found by the `game_id` every part snapshot carries). */
async function gameAuditRows(executor: Executor, gameId: number): Promise<AuditRow[]> {
  const partNames = GAME_PART_TABLES.map((part) => sql`${tableName(part)}`);
  const rows = await executor.select().from(auditLog).where(or(
    and(eq(auditLog.tableName, tableName(games)), eq(auditLog.recordKey, String(gameId))),
    and(
      sql`${auditLog.tableName} IN (${sql.join(partNames, sql`, `)})`,
      sql`coalesce(json_extract(${auditLog.afterJson}, '$.game_id'), json_extract(${auditLog.beforeJson}, '$.game_id')) = ${gameId}`,
    ),
  )).orderBy(asc(auditLog.id));
  return rows.map(toAuditRow);
}

/** When each link's opponent page was last asked for and what is stored; not part of the snapshot or its fingerprint. */
export async function readOpponentAttempts(executor: Executor, sourceIds: readonly number[]): Promise<Map<string, OpponentAttempt>> {
  if (sourceIds.length === 0) return new Map();
  const rows = await executor.select({
    sourceId: gameSources.sourceId, externalId: gameSources.externalId, data: opponentProtocols.data, triedAt: opponentProtocols.triedAt,
  }).from(opponentProtocols).innerJoin(gameSources, eq(gameSources.id, opponentProtocols.gameSourceId))
    .where(and(inArray(gameSources.sourceId, [...sourceIds]), isNotNull(gameSources.externalId)));
  return new Map(rows.map((row) => [opponentAttemptKey(row.sourceId, row.externalId!), { data: row.data, triedAt: row.triedAt }]));
}

/** Whether the game's protocol is the admin's: the same rule by which the load leaves it as it is (solve/history.ts). */
export async function readProtocolManual(executor: Executor, gameId: number): Promise<boolean> {
  return readGameHistory(await gameAuditRows(executor, gameId)).protocolManual;
}

/** The stored protocol in the plan's shape: events by sequence, the other parts in the order they were stored. */
export async function readStoredProtocol(executor: Executor, gameId: number): Promise<ProtocolRows> {
  const events = await executor.select({
    kind: gameEvents.kind, side: gameEvents.side, playerId: gameEvents.playerId, playerName: gameEvents.playerName,
    secondPlayerId: gameEvents.secondPlayerId, secondPlayerName: gameEvents.secondPlayerName, minute: gameEvents.minute,
    addedMinutes: gameEvents.addedMinutes, second: gameEvents.second, sequence: gameEvents.sequence,
  }).from(gameEvents).where(eq(gameEvents.gameId, gameId)).orderBy(asc(gameEvents.sequence), asc(gameEvents.id));
  const lineups = await executor.select({
    side: gameLineups.side, playerId: gameLineups.playerId, number: gameLineups.number, isStarter: gameLineups.isStarter,
    isCaptain: gameLineups.isCaptain, isGoalkeeper: gameLineups.isGoalkeeper,
  }).from(gameLineups).where(eq(gameLineups.gameId, gameId)).orderBy(asc(gameLineups.id));
  const staffRows = await executor.select({ side: gameStaff.side, staffId: gameStaff.staffId, roleText: gameStaff.roleText })
    .from(gameStaff).where(eq(gameStaff.gameId, gameId)).orderBy(asc(gameStaff.id));
  const referees = await executor.select({ name: gameReferees.name, roleText: gameReferees.roleText })
    .from(gameReferees).where(eq(gameReferees.gameId, gameId)).orderBy(asc(gameReferees.id));
  return { events, lineups, staff: staffRows, referees };
}

/** One game as the plan sees it: row, links, protocol, what the journal says about it, the basis of a write. */
export async function readKnownGame(executor: Executor, game: typeof games.$inferSelect): Promise<KnownGame> {
  // The journal mark is read first, the row once more after it: an edit saved while the rest is being read is then newer
  // than the mark, and the write refuses it (apply.ts). Read last, the mark would cover data read before the edit.
  const lastAuditId = await readLastAuditId(executor, games, { id: game.id });
  const [row = game] = await executor.select().from(games).where(eq(games.id, game.id)).limit(1);
  const links = await executor.select({ sourceId: gameSources.sourceId, externalId: gameSources.externalId, url: gameSources.url })
    .from(gameSources).where(eq(gameSources.gameId, row.id)).orderBy(asc(gameSources.sourceId));
  const protocol = await readStoredProtocol(executor, row.id);
  const history = readGameHistory(await gameAuditRows(executor, row.id));
  return { id: row.id, row, links, protocol, ...history, lastAuditId };
}

/** For each opponent, whether the admin set its logo last (then the sync only proposes a new one). */
async function readManualLogos(executor: Executor): Promise<Set<number>> {
  const rows = await executor.select().from(auditLog).where(eq(auditLog.tableName, tableName(opponents))).orderBy(asc(auditLog.id));
  const byOpponent = new Map<number, AuditRow[]>();
  for (const row of rows) byOpponent.set(Number(row.recordKey), [...(byOpponent.get(Number(row.recordKey)) ?? []), toAuditRow(row)]);
  // The rule of game fields (solve/history.ts), a merge's rows passed over.
  return new Set([...byOpponent].filter(([, history]) => isLogoManual(history)).map(([id]) => id));
}

/**
 * Applied answers that name a person no longer in the database (deleted, or merged away without the answer moved) are
 * left out: written into a protocol they would refer to a missing person and the game would be skipped on every run.
 * Without them the question is asked again. Every player and staff row counts, hidden and former ones too.
 */
async function withoutMissingPeople(executor: Executor, proposals: StoredProposal[]): Promise<StoredProposal[]> {
  const named = { players: new Set<number>(), staff: new Set<number>() };
  const tableOf = (proposal: StoredProposal) => (proposal.status === "applied" && proposal.answerPersonId !== null ? answerPersonTableOf(proposal) : null);
  for (const proposal of proposals) {
    const table = tableOf(proposal);
    if (table) named[table].add(proposal.answerPersonId!);
  }
  const existing = {
    players: new Set(named.players.size === 0 ? [] : (await executor.select({ id: playersTable.id }).from(playersTable).where(inArray(playersTable.id, [...named.players]))).map((row) => row.id)),
    staff: new Set(named.staff.size === 0 ? [] : (await executor.select({ id: staff.id }).from(staff).where(inArray(staff.id, [...named.staff]))).map((row) => row.id)),
  };
  return proposals.filter((proposal) => {
    const table = tableOf(proposal);
    return table === null || existing[table].has(proposal.answerPersonId!);
  });
}

async function readEntryRosterStates(executor: Executor, entryIds: readonly number[]): Promise<Map<number, EntryRosterState[]>> {
  const result = new Map<number, EntryRosterState[]>();
  if (entryIds.length === 0) return result;
  const rows = await executor.select().from(entryRosters).where(inArray(entryRosters.entryId, [...entryIds])).orderBy(asc(entryRosters.id));
  for (const row of rows) {
    const audit = await executor.select().from(auditLog)
      .where(and(eq(auditLog.tableName, tableName(entryRosters)), eq(auditLog.recordKey, String(row.id)))).orderBy(asc(auditLog.id));
    const state: EntryRosterState = {
      id: row.id, playerId: row.playerId, number: row.number, position: row.position, hasLeft: false,
      manualFields: readEntryRosterHistory(audit.map(toAuditRow)),
      lastAuditId: await readLastAuditId(executor, entryRosters, { id: row.id }),
    };
    result.set(row.entryId, [...(result.get(row.entryId) ?? []), state]);
  }
  return result;
}

/** Reads the snapshot of one run. Reads only; call it outside any write transaction. */
export async function readSyncSnapshot(executor: Executor, scope: SnapshotScope): Promise<SyncSnapshot> {
  const runConnections = await readConnections(executor, scope.sourceIds);
  const championshipIds = [...new Set(runConnections.map((conn) => conn.championshipId))];
  const allConnections = await readConnections(executor);
  const touched = allConnections.filter((conn) => championshipIds.includes(conn.championshipId));

  const entryRows = await executor.select({ id: entries.id, championshipId: entries.championshipId, name: entries.name }).from(entries).orderBy(asc(entries.id));
  const entryAliasMap = aliasesBy(await executor.select({ ownerId: entryAliases.ownerId, kind: entryAliases.kind, sourceType: entryAliases.sourceType, value: entryAliases.value }).from(entryAliases));
  const ourEntryIds = entryRows.map((entry) => entry.id);

  // Games: linked to a touched connection, carrying an observed number, or of an observed date with our entry on a side.
  const touchedIds = touched.map((conn) => conn.sourceId);
  const linked = touchedIds.length === 0 ? [] : await executor.select({ gameId: gameSources.gameId }).from(gameSources).where(inArray(gameSources.sourceId, touchedIds));
  const numbered = (scope.numbers ?? []).length === 0 ? [] : await executor.select({ gameId: gameSources.gameId }).from(gameSources)
    .where(and(isNotNull(gameSources.externalId), inArray(gameSources.externalId, [...(scope.numbers ?? [])])));
  const dated = scope.dates.length === 0 || ourEntryIds.length === 0 ? [] : await executor.select({ gameId: games.id }).from(games)
    .where(and(inArray(games.date, [...scope.dates]), or(inArray(games.homeEntryId, ourEntryIds), inArray(games.awayEntryId, ourEntryIds))));
  const gameIds = [...new Set([...linked, ...numbered, ...dated].map((row) => row.gameId))].sort((a, b) => a - b);
  const gameRows = gameIds.length === 0 ? [] : await executor.select().from(games).where(inArray(games.id, gameIds)).orderBy(asc(games.id));
  const known: KnownGame[] = [];
  for (const row of gameRows) known.push(await readKnownGame(executor, row));

  // The connections of those games' links too, so every link's source type is known.
  const linkSources = [...new Set(known.flatMap((game) => game.links.map((link) => link.sourceId)))];
  const connections = allConnections.filter((conn) => championshipIds.includes(conn.championshipId) || linkSources.includes(conn.sourceId));

  const opponentRows = await executor.select({ id: opponents.id, sportId: opponents.sportId, name: opponents.name, logoPhotoId: opponents.logoPhotoId, logoUrl: photos.url })
    .from(opponents).leftJoin(photos, eq(photos.id, opponents.logoPhotoId)).orderBy(asc(opponents.id));
  const opponentAliasMap = aliasesBy(await executor.select({ ownerId: opponentAliases.ownerId, kind: opponentAliases.kind, sourceType: opponentAliases.sourceType, value: opponentAliases.value }).from(opponentAliases));
  const manualLogos = await readManualLogos(executor);

  const venueRows = await executor.select({ id: venues.id, name: venues.name }).from(venues).orderBy(asc(venues.id));
  const venueAliasMap = aliasesBy(await executor.select({ ownerId: venueAliases.ownerId, kind: venueAliases.kind, sourceType: venueAliases.sourceType, value: venueAliases.value }).from(venueAliases));

  const players = await readMatchablePlayers(executor);
  const playerAliasMap = aliasesBy(await executor.select({ ownerId: playerAliases.ownerId, kind: playerAliases.kind, sourceType: playerAliases.sourceType, value: playerAliases.value }).from(playerAliases));
  const staffRows = await executor.select({ id: staff.id, name: staff.name }).from(staff).orderBy(asc(staff.id));
  const staffAliasMap = aliasesBy(await executor.select({ ownerId: staffAliases.ownerId, kind: staffAliases.kind, sourceType: staffAliases.sourceType, value: staffAliases.value }).from(staffAliases));

  const rosterEntryIds = [...new Set(entryRows.filter((entry) => championshipIds.includes(entry.championshipId)).map((entry) => entry.id))];
  const entryRostersByEntry = await readEntryRosterStates(executor, rosterEntryIds);

  // Open and rejected proposals of these connections and their «one game» answers; applied "who is it?" / "which side?"
  // answers of these games.
  const connectionIds = connections.map((conn) => conn.sourceId);
  const proposalRows = connectionIds.length === 0 ? [] : await executor.select().from(syncProposals).where(or(
    and(inArray(syncProposals.sourceId, connectionIds), inArray(syncProposals.status, ["open", "rejected"])),
    // «It is one game» about identical rows (group.ts).
    and(inArray(syncProposals.sourceId, connectionIds), eq(syncProposals.status, "applied"), eq(syncProposals.kind, "same_time")),
    gameIds.length === 0 ? sql`0` : and(
      eq(syncProposals.status, "applied"), inArray(syncProposals.gameId, gameIds),
      inArray(syncProposals.kind, ["unknown_person", "side_unknown"]),
    ),
  )).orderBy(asc(syncProposals.id));
  const proposals: StoredProposal[] = await withoutMissingPeople(executor, proposalRows.map(toStoredProposal));
  // The whole memory of deleted games: a few rows, and a number is known only after the read.
  const ignoredRows = await executor.select({ sourceType: syncIgnoredGames.sourceType, externalId: syncIgnoredGames.externalId }).from(syncIgnoredGames);

  return {
    connections,
    entries: entryRows.map((entry) => ({ ...entry, aliases: entryAliasMap.get(entry.id) ?? [] })),
    opponents: opponentRows.map((row) => ({
      id: row.id, sportId: row.sportId, name: row.name, aliases: opponentAliasMap.get(row.id) ?? [], logoPhotoId: row.logoPhotoId,
      logoUrl: row.logoUrl ?? null, logoManual: manualLogos.has(row.id),
    })),
    venues: venueRows.map((row) => ({ ...row, aliases: venueAliasMap.get(row.id) ?? [] })),
    players: players.map((player) => ({ ...player, externalIds: externalIdsOf(playerAliasMap.get(player.id) ?? []) })),
    staff: staffRows.map((row) => {
      const aliases = staffAliasMap.get(row.id) ?? [];
      return { id: row.id, name: row.name, nameVariants: namesOf(aliases), externalIds: externalIdsOf(aliases) };
    }),
    entryRosters: entryRostersByEntry,
    games: known,
    proposals,
    ignoredNumbers: new Set(ignoredRows.map((row) => ignoredNumberKey(row.sourceType, row.externalId))),
  };
}
