import "server-only";

import { and, count, asc, desc, eq, gte, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import {
  auditLog, championships, entries, entryRosters, entryTeams, gameEvents, gameLineups, gameReferees, games, gameSources, gameStaff,
  opponentAliases, opponents, photos, players, seasons, sources, sports, staff, venueAliases, venues,
} from "@/db/schema";
import { describeClash, findGameClashes, findTeamClashes } from "@/lib/admin-game-clashes";
import { gameWarnings } from "@/lib/admin-game-warnings";
import { isIsoDate } from "@/lib/admin-input/games";
import { compareChampionshipList } from "@/lib/admin-sports-data";
import { readHomeChoice } from "@/lib/home-championship-server";
import { compareProtocolOrder } from "@/lib/admin-protocol-order";
import { loadTeamOptions } from "@/lib/admin-club-data";
import { CLUB_CREST } from "@/lib/games-server";
import { compareLatvian, sortByName } from "@/lib/ordering";
import { gameEnd, isGamePlayed } from "@/lib/rules/time";
import { readProtocolManual } from "@/lib/sync/snapshot";
import { MERGE_MARK_KEY } from "@/lib/write/merge-mark";
import { GAME_PART_TABLES, tableName } from "@/lib/write/table-keys";

// What the Spēles screens read: the list with its filters, the choices of the game form, and the game's card with its
// protocol and warnings. The lists are small (hundreds of games), so each screen gets them whole. Read-only.

const homeEntries = alias(entries, "home_entries");
const awayEntries = alias(entries, "away_entries");
const homeOpponents = alias(opponents, "home_opponents");
const awayOpponents = alias(opponents, "away_opponents");

/** More rows than this is a list nobody reads; the filters narrow it. */
export const GAME_LIST_LIMIT = 300;

export type GameListFilters = {
  teamId: number | null;
  championshipId: number | null;
  from: string | null;
  to: string | null;
  status: string | null;
  /** "Rādīt visus": also championships no longer current. */
  showAll: boolean;
  /** Played games without a score (the ones «Sākums» counts); a championship that keeps no score has none. */
  scoreless: boolean;
  opponentId: number | null;
  venueId: number | null;
};

function positiveId(raw: string | undefined): number | null {
  const value = Number(raw);
  return raw && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** Filters from the list's address (?komanda=5&cempionats=2&no=2026-05-01&lidz=2026-05-31&stavoklis=cancelled&visi=1);
 *  anything unknown is "all", and a date that is not a real ISO date is ignored. */
export function parseGameListFilters(params: Record<string, string | undefined>): GameListFilters {
  const date = (raw: string | undefined) => (raw && isIsoDate(raw) ? raw : null);
  return {
    teamId: positiveId(params.komanda),
    championshipId: positiveId(params.cempionats),
    from: date(params.no),
    to: date(params.lidz),
    status: params.stavoklis && ["normal", "cancelled", "technical", "postponed"].includes(params.stavoklis) ? params.stavoklis : null,
    showAll: params.visi === "1",
    scoreless: params.bezrez === "1",
    opponentId: positiveId(params.pretinieks),
    venueId: positiveId(params.vieta),
  };
}

export type GameListRow = {
  id: number;
  date: string;
  startTime: string;
  status: string;
  home: string;
  away: string;
  score: string | null;
  championship: string;
  venue: string;
  sourceTypes: string[];
  /** A source links it under a number: deleting it is remembered, so the sync does not create it again. */
  hasNumberedSource: boolean;
  /** A source links it without a number: deleted, it comes back at the next check. */
  hasNumberlessSource: boolean;
  /** The admin has entered or changed something of this game. */
  isEditedByAdmin: boolean;
};

/** Game numbers the admin has touched: a journal row of the admin on the game or on one of its parts. */
async function loadAdminEditedGameIds(gameIds: readonly number[]): Promise<Set<number>> {
  if (gameIds.length === 0) return new Set();
  const partNames = GAME_PART_TABLES.map(tableName);
  // The parts' snapshots carry the game's number, so one read finds both the games' own rows and the parts' rows.
  const partGameId = sql<number | null>`coalesce(json_extract(${auditLog.afterJson}, '$.game_id'), json_extract(${auditLog.beforeJson}, '$.game_id'))`;
  const rows = await db.select({ tableName: auditLog.tableName, recordKey: auditLog.recordKey, gameId: partGameId }).from(auditLog)
    .where(and(
      eq(auditLog.actor, "admin"),
      // A merge moved the game's venue or a player of its protocol; that is not an edit of the game (write/merge-mark.ts).
      sql`json_type(${auditLog.afterJson}, ${`$.${MERGE_MARK_KEY}`}) IS NULL`,
      or(
        and(eq(auditLog.tableName, "games"), inArray(auditLog.recordKey, gameIds.map(String))),
        and(inArray(auditLog.tableName, partNames), inArray(partGameId, [...gameIds])),
      ),
    ));
  return new Set(rows.map((row) => (row.tableName === "games" ? Number(row.recordKey) : row.gameId)).filter((id): id is number => id !== null));
}

/** How many games the Spēles screen opens with (current championships), for the menu: its number must be the list's. */
export async function countDefaultGames(): Promise<number> {
  const [row] = await db.select({ value: count() })
    .from(games)
    .leftJoin(homeEntries, eq(homeEntries.id, games.homeEntryId))
    .leftJoin(awayEntries, eq(awayEntries.id, games.awayEntryId))
    .innerJoin(championships, eq(championships.id, sql`coalesce(${homeEntries.championshipId}, ${awayEntries.championshipId})`))
    .where(eq(championships.isCurrent, true));
  return row.value;
}

export async function loadGameList(filters: GameListFilters): Promise<{ rows: GameListRow[]; isTruncated: boolean }> {
  const conditions: SQL[] = [];
  if (!filters.showAll) conditions.push(eq(championships.isCurrent, true));
  if (filters.championshipId !== null) conditions.push(eq(championships.id, filters.championshipId));
  if (filters.from) conditions.push(gte(games.date, filters.from));
  if (filters.to) conditions.push(lte(games.date, filters.to));
// Not-yet-played games have no score either: leave the far future out here, so the limit is not spent on it
  // (a day of margin for the time zone; the exact start is judged below).
  if (filters.scoreless) conditions.push(isNull(games.homeScore), eq(championships.isScoreless, false), lte(games.date, new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)));
  if (filters.opponentId !== null) conditions.push(or(eq(games.homeOpponentId, filters.opponentId), eq(games.awayOpponentId, filters.opponentId))!);
  if (filters.venueId !== null) conditions.push(eq(games.venueId, filters.venueId));
  if (filters.status) conditions.push(eq(games.status, filters.status as (typeof games.$inferSelect)["status"]));
  if (filters.teamId !== null) {
    const linked = (await db.select({ entryId: entryTeams.entryId }).from(entryTeams).where(eq(entryTeams.teamId, filters.teamId))).map((row) => row.entryId);
    // No entry of the team: nothing matches (an empty list is not "all").
    conditions.push(linked.length === 0 ? sql`0` : or(inArray(games.homeEntryId, linked), inArray(games.awayEntryId, linked))!);
  }
  const found = await db.select({
    id: games.id, date: games.date, startTime: games.startTime, status: games.status, homeScore: games.homeScore, awayScore: games.awayScore,
    homeEntry: homeEntries.name, homeOpponent: homeOpponents.name, awayEntry: awayEntries.name, awayOpponent: awayOpponents.name,
    championship: championships.name, venue: venues.name,
  })
    .from(games)
    .innerJoin(venues, eq(venues.id, games.venueId))
    .leftJoin(homeEntries, eq(homeEntries.id, games.homeEntryId))
    .leftJoin(homeOpponents, eq(homeOpponents.id, games.homeOpponentId))
    .leftJoin(awayEntries, eq(awayEntries.id, games.awayEntryId))
    .leftJoin(awayOpponents, eq(awayOpponents.id, games.awayOpponentId))
    .innerJoin(championships, eq(championships.id, sql`coalesce(${homeEntries.championshipId}, ${awayEntries.championshipId})`))
    .where(and(...conditions))
    .orderBy(desc(games.date), desc(games.startTime), desc(games.id))
    .limit(GAME_LIST_LIMIT + 1);
  // «Played» is judged by the start in Riga, as «Sākums» does; the database cannot say it.
  const now = Date.now();
  const listed = filters.scoreless ? found.filter((row) => isGamePlayed(row, now)) : found;
  const shown = listed.slice(0, GAME_LIST_LIMIT);
  const ids = shown.map((row) => row.id);
  const [sourceRows, edited] = await Promise.all([
    ids.length === 0 ? [] : db.selectDistinct({ gameId: gameSources.gameId, type: sources.type, numbered: sql<number>`${gameSources.externalId} is not null` }).from(gameSources)
      .innerJoin(sources, eq(sources.id, gameSources.sourceId)).where(inArray(gameSources.gameId, ids)),
    loadAdminEditedGameIds(ids),
  ]);
  return {
    isTruncated: listed.length > GAME_LIST_LIMIT,
    rows: shown.map((row) => ({
      id: row.id, date: row.date, startTime: row.startTime, status: row.status,
      home: row.homeEntry ?? row.homeOpponent ?? "", away: row.awayEntry ?? row.awayOpponent ?? "",
      score: row.homeScore === null ? null : `${row.homeScore}:${row.awayScore}`,
      championship: row.championship,
      venue: row.venue,
      sourceTypes: [...new Set(sourceRows.filter((source) => source.gameId === row.id).map((source) => source.type))].sort(),
      hasNumberedSource: sourceRows.some((source) => source.gameId === row.id && source.numbered === 1),
      hasNumberlessSource: sourceRows.some((source) => source.gameId === row.id && source.numbered === 0),
      isEditedByAdmin: edited.has(row.id),
    })),
  };
}

export type GameFormChampionship = {
  id: number;
  name: string;
  seasonName: string;
  sportId: number;
  sportName: string;
  isCurrent: boolean;
  isFriendly: boolean;
  playersPerSide: number | null;
  periods: number | null;
  periodMinutes: number | null;
  logoUrl: string | null;
};

/** Everything the game form chooses from: championships (current ones first, the rest behind "rādīt visus"), our
 *  entries by championship, the opponents of each sport, the venues with their other spellings, the club's teams. */
export async function loadGameFormChoices() {
  const [championshipRows, entryRows, links, opponentRows, venueRows, aliasRows, teamOptions, opponentNames, { mainId }] = await Promise.all([
    db.select({
      id: championships.id, name: championships.name, seasonName: seasons.name, seasonSort: seasons.sortOrder, sportId: sports.id, sportName: sports.name,
      isCurrent: championships.isCurrent, isFriendly: championships.isFriendly, playersPerSide: championships.playersPerSide,
      periods: championships.periods, periodMinutes: championships.periodMinutes, logoUrl: photos.url,
    }).from(championships).innerJoin(seasons, eq(seasons.id, championships.seasonId)).innerJoin(sports, eq(sports.id, seasons.sportId))
      .leftJoin(photos, eq(photos.id, championships.logoPhotoId)),
    db.select({ id: entries.id, name: entries.name, championshipId: entries.championshipId }).from(entries),
    db.select().from(entryTeams),
    db.select({ id: opponents.id, name: opponents.name, sportId: opponents.sportId, logoUrl: photos.url })
      .from(opponents).leftJoin(photos, eq(photos.id, opponents.logoPhotoId)),
    db.select({ id: venues.id, name: venues.name, address: venues.address }).from(venues),
    db.select({ venueId: venueAliases.ownerId, value: venueAliases.value }).from(venueAliases).where(eq(venueAliases.kind, "name")),
    loadTeamOptions(),
    db.select({ ownerId: opponentAliases.ownerId, value: opponentAliases.value }).from(opponentAliases).where(eq(opponentAliases.kind, "name")),
    readHomeChoice(db),
  ]);
  const compare = compareChampionshipList(mainId);
  const championshipChoices: GameFormChampionship[] = championshipRows
    .sort((a, b) => a.sportId - b.sportId || (b.seasonSort ?? 0) - (a.seasonSort ?? 0) || compare(a, b))
    .map(({ id, name, seasonName, sportId, sportName, isCurrent, isFriendly, playersPerSide, periods, periodMinutes, logoUrl }) => (
      { id, name, seasonName, sportId, sportName, isCurrent, isFriendly, playersPerSide, periods, periodMinutes, logoUrl }));
  return {
    championships: championshipChoices,
    entries: sortByName(entryRows, (entry) => entry.name).map((entry) => ({ ...entry, teamIds: links.filter((link) => link.entryId === entry.id).map((link) => link.teamId) })),
    opponents: sortByName(opponentRows, (opponent) => opponent.name).map((opponent) => ({
      ...opponent, aliases: opponentNames.filter((row) => row.ownerId === opponent.id).map((row) => row.value),
    })),
    /** The crest our sides wear on the card the form previews. */
    clubCrest: CLUB_CREST,
    venues: sortByName(venueRows, (venue) => venue.name).map((venue) => ({
      ...venue, aliases: aliasRows.filter((row) => row.venueId === venue.id).map((row) => row.value),
    })),
    teams: teamOptions,
  };
}

/** The teams the list filter offers, by sport; inactive ones only with "rādīt visus". */
export async function loadGameFilterChoices(showAll: boolean) {
  const [teamOptions, rows, { mainId }, opponentRows, venueRows] = await Promise.all([
    loadTeamOptions(),
    db.select({
      id: championships.id, name: championships.name, isCurrent: championships.isCurrent, seasonName: seasons.name, sportName: sports.name,
      sportId: sports.id, seasonSort: seasons.sortOrder,
    })
      .from(championships).innerJoin(seasons, eq(seasons.id, championships.seasonId)).innerJoin(sports, eq(sports.id, seasons.sportId)),
    readHomeChoice(db),
    db.select({ id: opponents.id, name: opponents.name }).from(opponents),
    db.select({ id: venues.id, name: venues.name }).from(venues),
  ]);
  const compare = compareChampionshipList(mainId);
  const championshipRows = rows
    .sort((a, b) => a.sportId - b.sportId || (b.seasonSort ?? 0) - (a.seasonSort ?? 0) || compare(a, b))
    .map(({ id, name, isCurrent, seasonName, sportName }) => ({ id, name, isCurrent, seasonName, sportName }));
  return {
    teams: teamOptions.filter((team) => showAll || team.isActive),
    championships: championshipRows.filter((championship) => showAll || championship.isCurrent),
    opponents: sortByName(opponentRows, (row) => row.name),
    venues: sortByName(venueRows, (row) => row.name),
  };
}

export type CardPlayer = { id: number; name: string };

/** One game with both sides, the protocol and the warnings. Null when there is no such game. */
export async function loadGameCard(gameId: number, executor = db) {
  const [game] = await executor.select().from(games).where(eq(games.id, gameId));
  if (!game) return null;
  const entryIds = [game.homeEntryId, game.awayEntryId].filter((id): id is number => id !== null);
  const [entryRows, opponentRows, venue] = await Promise.all([
    executor.select({ id: entries.id, name: entries.name, championshipId: entries.championshipId }).from(entries).where(inArray(entries.id, entryIds)),
    executor.select({ id: opponents.id, name: opponents.name, sportId: opponents.sportId }).from(opponents)
      .where(inArray(opponents.id, [game.homeOpponentId, game.awayOpponentId].filter((id): id is number => id !== null))),
    executor.select({ id: venues.id, name: venues.name }).from(venues).where(eq(venues.id, game.venueId)).then((rows) => rows[0]),
  ]);
  const [championship] = await executor.select({
    id: championships.id, name: championships.name, isFriendly: championships.isFriendly, periods: championships.periods,
    periodMinutes: championships.periodMinutes, playersPerSide: championships.playersPerSide, sportId: seasons.sportId,
  }).from(championships).innerJoin(seasons, eq(seasons.id, championships.seasonId)).where(eq(championships.id, entryRows[0].championshipId));

  const [eventRows, lineupRows, staffRows, refereeRows, sourceRows, rosterRows] = await Promise.all([
    executor.select().from(gameEvents).where(eq(gameEvents.gameId, gameId)),
    executor.select().from(gameLineups).where(eq(gameLineups.gameId, gameId)),
    executor.select({ id: gameStaff.id, side: gameStaff.side, staffId: gameStaff.staffId, roleText: gameStaff.roleText, name: staff.name })
      .from(gameStaff).innerJoin(staff, eq(staff.id, gameStaff.staffId)).where(eq(gameStaff.gameId, gameId)).orderBy(asc(gameStaff.id)),
    executor.select().from(gameReferees).where(eq(gameReferees.gameId, gameId)).orderBy(asc(gameReferees.id)),
    executor.select({
      id: gameSources.id, type: sources.type, isScheduled: sources.isScheduled, externalId: gameSources.externalId, url: gameSources.url,
      lastSeenAt: gameSources.lastSeenAt, entryName: entries.name, entryId: entries.id,
    }).from(gameSources).innerJoin(sources, eq(sources.id, gameSources.sourceId)).innerJoin(entries, eq(entries.id, sources.entryId))
      .where(eq(gameSources.gameId, gameId)).orderBy(asc(gameSources.id)),
    executor.select({ entryId: entryRosters.entryId, playerId: entryRosters.playerId, number: entryRosters.number })
      .from(entryRosters).where(inArray(entryRosters.entryId, entryIds)),
  ]);

  const playerIds = [...new Set([
    ...eventRows.flatMap((event) => [event.playerId, event.secondPlayerId]), ...lineupRows.map((row) => row.playerId), ...rosterRows.map((row) => row.playerId),
  ].filter((id): id is number => id !== null))];
  const playerRows = playerIds.length === 0 ? [] : await executor.select({ id: players.id, name: players.name, birthdate: players.birthdate }).from(players).where(inArray(players.id, playerIds));
  const playerName = (playerId: number) => playerRows.find((row) => row.id === playerId)?.name ?? `Spēlētājs ${playerId}`;

  const [clashes, teamClashes] = await Promise.all([findGameClashes(executor, game, championship), findTeamClashes(executor, game)]);
  const nameOfSide = (entryId: number | null, opponentId: number | null) =>
    (entryId !== null ? entryRows.find((row) => row.id === entryId)?.name : opponentRows.find((row) => row.id === opponentId)?.name) ?? "";
  const lineups = lineupRows.map((row) => ({ ...row, name: playerName(row.playerId) }))
    .sort((a, b) => (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER) || compareLatvian(a.name, b.name));
  const events = [...eventRows].sort(compareProtocolOrder);

  return {
    game,
    home: { entryId: game.homeEntryId, opponentId: game.homeOpponentId, name: nameOfSide(game.homeEntryId, game.homeOpponentId) },
    away: { entryId: game.awayEntryId, opponentId: game.awayOpponentId, name: nameOfSide(game.awayEntryId, game.awayOpponentId) },
    championship,
    venue,
    /** The end by the rule without the known one, shown grey beside the "faktiskās beigas" field. */
    calculatedEnd: gameEnd({ ...game, endTime: null }, championship),
    events,
    lineups,
    staff: staffRows,
    referees: refereeRows,
    sources: sourceRows,
    /** Changed by hand: the load no longer replaces it. */
    protocolManual: await readProtocolManual(executor, gameId),
    /** Each of our sides' entry roster: who may be picked first, with the entry's number. */
    rosters: rosterRows.map((row) => ({ entryId: row.entryId, playerId: row.playerId, number: row.number, name: playerName(row.playerId) })),
    playerName,
    warnings: gameWarnings({
      game, events, lineups: lineupRows, playerName, clashes: clashes.map(describeClash), teamClashes: teamClashes.map(describeClash),
    }),
  };
}

export type GameCard = NonNullable<Awaited<ReturnType<typeof loadGameCard>>>;

/** Every club player with birthdate and status, for the lineup's "any player of the club" search. */
export async function loadClubPlayerChoices() {
  const rows = await db.select({ id: players.id, name: players.name, birthdate: players.birthdate, status: players.status }).from(players);
  return sortByName(rows, (row) => row.name);
}

/** The club's staff for the "Vadība" form. */
export async function loadStaffChoices() {
  return sortByName(await db.select({ id: staff.id, name: staff.name }).from(staff), (row) => row.name);
}
