import "server-only";

import { asc, eq, inArray, or } from "drizzle-orm";

import { db } from "@/db/client";
import { championships, entries, gameEvents, gameLineups, games, gameStaff, players, seasons, sports, staff, staffAliases, teamRosters } from "@/db/schema";
import { compareSeasonsFreshestFirst } from "@/lib/rules/player-display";
import { loadEntryGames } from "@/lib/admin-sports-data";
import { nameKey } from "@/lib/player-import";
import { dataCoverage, officialFigures, type OfficialFigures, playerGames, seasonStats, type SeasonPart, type SeasonPlayer, type SeasonStats, seasonTotalRows } from "@/lib/rules/season-stats";
import { gameRegulation, gameSpan } from "@/lib/rules/time";

export type SeasonStatsRow = SeasonPlayer & { name: string; birthYear: string };

/** One entry's games with our side's line-ups and events, as the counting rules take them. */
async function loadEntryRecords(entryId: number) {
  const [championship] = await db.select({ periods: championships.periods, periodMinutes: championships.periodMinutes, isScoreless: championships.isScoreless })
    .from(entries).innerJoin(championships, eq(championships.id, entries.championshipId)).where(eq(entries.id, entryId));
  const rows = await db.select().from(games).where(or(eq(games.homeEntryId, entryId), eq(games.awayEntryId, entryId)));
  const ids = rows.map((game) => game.id);
  const [lineups, events] = ids.length === 0 ? [[], []] : await Promise.all([
    db.select().from(gameLineups).where(inArray(gameLineups.gameId, ids)),
    db.select().from(gameEvents).where(inArray(gameEvents.gameId, ids)),
  ]);

  const now = new Date();
  const seasonGames = rows.map((game) => ({
    ...game, side: game.homeEntryId === entryId ? "home" as const : "away" as const,
    regulation: gameRegulation(game, championship ?? null),
    playedUnscored: (championship?.isScoreless ?? false) && gameSpan(game, championship ?? null).end <= now,
  }));
  return { seasonGames, lineups, events, isScoreless: championship?.isScoreless ?? false };
}

/** The figures of one entry's games, with the players' names. */
export async function loadEntrySeasonStats(entryId: number): Promise<Omit<SeasonStats, "players"> & { players: SeasonStatsRow[]; isScoreless: boolean }> {
  const { seasonGames, lineups, events, isScoreless } = await loadEntryRecords(entryId);
  const stats = seasonStats(seasonGames, lineups, events);
  const playerIds = stats.players.map((player) => player.playerId);
  const people = playerIds.length === 0 ? [] : await db.select({ id: players.id, name: players.name, birthdate: players.birthdate })
    .from(players).where(inArray(players.id, playerIds));
  const byId = new Map(people.map((person) => [person.id, person]));
  return {
    ...stats,
    isScoreless,
    players: stats.players.map((player) => ({
      ...player, name: byId.get(player.playerId)?.name ?? "", birthYear: byId.get(player.playerId)?.birthdate.slice(0, 4) ?? "",
    })),
  };
}

/**
 * For the «viesis» list on Pieteikums: how many games each player has in this entry, and whether the club already knows
 * them (they sit in some team's roster of some season). The two facts tell the club's own players from those who came
 * to a game or two.
 */
export async function loadEntryGuestFigures(entryId: number, playerIds: readonly number[]): Promise<{ playerId: number; games: number; isKnown: boolean }[]> {
  if (playerIds.length === 0) return [];
  const [stats, rosterRows] = await Promise.all([
    loadEntrySeasonStats(entryId),
    db.selectDistinct({ playerId: teamRosters.playerId }).from(teamRosters).where(inArray(teamRosters.playerId, [...playerIds])),
  ]);
  const gamesOf = new Map(stats.players.map((player) => [player.playerId, player.games]));
  const known = new Set(rosterRows.map((row) => row.playerId));
  return playerIds.map((playerId) => ({ playerId, games: gamesOf.get(playerId) ?? 0, isKnown: known.has(playerId) }));
}

export type SeasonOfficialRow = OfficialFigures & { name: string };

/** The team officials of the entry's games, for the «Komandas vadība» tile. */
export async function loadEntryOfficials(entryId: number): Promise<SeasonOfficialRow[]> {
  const { seasonGames, lineups, events } = await loadEntryRecords(entryId);
  const ids = seasonGames.map((game) => game.id);
  const officials = ids.length === 0 ? [] : await db.select().from(gameStaff).where(inArray(gameStaff.gameId, ids)).orderBy(asc(gameStaff.id));
  const staffIds = [...new Set(officials.map((row) => row.staffId))];
  if (staffIds.length === 0) return [];
  const [people, aliases] = await Promise.all([
    db.select({ id: staff.id, name: staff.name }).from(staff).where(inArray(staff.id, staffIds)),
    db.select({ staffId: staffAliases.ownerId, kind: staffAliases.kind, value: staffAliases.value }).from(staffAliases)
      .where(inArray(staffAliases.ownerId, staffIds)),
  ]);
  const names = new Map(people.map((person) => [person.id, new Set([nameKey(person.name)])]));
  for (const alias of aliases) if (alias.kind === "name") names.get(alias.staffId)?.add(nameKey(alias.value));
  const byId = new Map(people.map((person) => [person.id, person.name]));
  return officialFigures(seasonGames, lineups, events, officials, names).map((row) => ({ ...row, name: byId.get(row.staffId) ?? "" }));
}

/** One player's games for the entry, newest first, with the sums over them. */
export async function loadEntryPlayerGames(entryId: number, playerId: number) {
  const [{ seasonGames, lineups, events }, lines] = await Promise.all([loadEntryRecords(entryId), loadEntryGames(entryId)]);
  const rows = new Map(playerGames(playerId, seasonGames, lineups, events).map((row) => [row.gameId, row]));
  const sides = new Map(seasonGames.map((game) => [game.id, game.side]));
  return {
    player: seasonStats(seasonGames, lineups, events, playerId).players.find((row) => row.playerId === playerId),
    // The game lines come newest first.
    games: lines.flatMap((line) => {
      const row = rows.get(line.id);
      if (!row) return [];
      const atHome = sides.get(line.id) === "home";
      return [{ ...row, date: line.date, opponent: atHome ? line.away : line.home, atHome, score: line.score }];
    }),
  };
}

export type CoverageRow = ReturnType<typeof dataCoverage> & { entryId: number; entry: string; championship: string; season: string; sport: string };

/** Every entry with a played game, freshest season first, and how complete its protocols are. */
export async function loadDataCoverage(): Promise<CoverageRow[]> {
  const [entryRows, gameRows, lineups, events] = await Promise.all([
    db.select({
      entryId: entries.id, entry: entries.name, championship: championships.name, periods: championships.periods,
      periodMinutes: championships.periodMinutes,
      season: { id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder }, sport: sports.name,
    }).from(entries)
      .innerJoin(championships, eq(championships.id, entries.championshipId))
      .innerJoin(seasons, eq(seasons.id, championships.seasonId))
      .innerJoin(sports, eq(sports.id, seasons.sportId)),
    db.select().from(games),
    db.select().from(gameLineups),
    db.select().from(gameEvents),
  ]);
  const now = new Date();
  return entryRows
    .sort((a, b) => compareSeasonsFreshestFirst(a.season, b.season) || a.championship.localeCompare(b.championship, "lv")
      || a.entry.localeCompare(b.entry, "lv"))
    .flatMap(({ entryId, entry, championship, season, sport, periods, periodMinutes }) => {
      const ownGames = gameRows.filter((game) => game.homeEntryId === entryId || game.awayEntryId === entryId).map((game) => ({
        ...game, side: game.homeEntryId === entryId ? "home" as const : "away" as const, regulation: null,
        playedUnscored: false, over: gameSpan(game, { periods, periodMinutes }).end <= now,
      }));
      const counts = dataCoverage(ownGames, lineups, events);
      return counts.games === 0 ? [] : [{ ...counts, entryId, entry, championship, season: season.name, sport }];
    });
}

type EntryLabel = { entryId: number; entry: string; championship: string; isFriendly: boolean; season: { id: number; name: string; sortOrder: number | null }; sport: string; sportId: number };

/** The entries' names with their championship, season and sport, by sport and freshest season first. */
async function loadEntryLabels(entryIds: number[]): Promise<EntryLabel[]> {
  const entryRows: EntryLabel[] = await db.select({
    entryId: entries.id, entry: entries.name, championship: championships.name, isFriendly: championships.isFriendly,
    season: { id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder },
    sport: sports.name, sportId: sports.id,
  }).from(entries)
    .innerJoin(championships, eq(championships.id, entries.championshipId))
    .innerJoin(seasons, eq(seasons.id, championships.seasonId))
    .innerJoin(sports, eq(sports.id, seasons.sportId))
    .where(inArray(entries.id, entryIds));
  entryRows.sort((a, b) => a.sportId - b.sportId || compareSeasonsFreshestFirst(a.season, b.season)
    || a.championship.localeCompare(b.championship, "lv") || a.entry.localeCompare(b.entry, "lv"));
  return entryRows;
}

export type PlayerHistoryRow = SeasonPlayer & {
  entryId: number; entry: string; championship: string; season: string; sport: string; isFriendly: boolean;
};

/** The player's figures in every entry whose games name them, by sport, freshest season first. Each row is counted as
 *  the entry's own season table counts it. */
export async function loadPlayerHistory(playerId: number): Promise<PlayerHistoryRow[]> {
  const [listed, named] = await Promise.all([
    db.select({ gameId: gameLineups.gameId, side: gameLineups.side }).from(gameLineups).where(eq(gameLineups.playerId, playerId)),
    db.select({ gameId: gameEvents.gameId, side: gameEvents.side }).from(gameEvents).where(eq(gameEvents.playerId, playerId)),
  ]);
  const played = [...listed, ...named];
  if (played.length === 0) return [];
  const gameRows = await db.select({ id: games.id, home: games.homeEntryId, away: games.awayEntryId })
    .from(games).where(inArray(games.id, [...new Set(played.map((row) => row.gameId))]));
  const byGame = new Map(gameRows.map((game) => [game.id, game]));
  const entryIds = [...new Set(played.flatMap(({ gameId, side }) => {
    const entryId = byGame.get(gameId)?.[side];
    return entryId ? [entryId] : [];
  }))];
  if (entryIds.length === 0) return [];
  const entryRows = await loadEntryLabels(entryIds);
  const rows = await Promise.all(entryRows.map(async ({ entryId, entry, championship, isFriendly, season, sport }) => {
    const { seasonGames, lineups, events } = await loadEntryRecords(entryId);
    const figures = seasonStats(seasonGames, lineups, events).players.find((row) => row.playerId === playerId);
    return figures ? [{ ...figures, entryId, entry, championship, isFriendly, season: season.name, sport }] : [];
  }));
  return rows.flat();
}

export type CoachHistoryRow = OfficialFigures & { entryId: number; entry: string; championship: string; season: string; sport: string };

/** The same person's work as an official, where their «Vadība» record is linked to the player: the entries whose
 *  protocols list them, with the figures of «Komandas vadība». */
export async function loadPlayerCoachHistory(playerId: number): Promise<CoachHistoryRow[]> {
  const [person] = await db.select({ id: staff.id }).from(staff).where(eq(staff.playerId, playerId));
  if (!person) return [];
  const listed = await db.select({ gameId: gameStaff.gameId, side: gameStaff.side }).from(gameStaff).where(eq(gameStaff.staffId, person.id));
  if (listed.length === 0) return [];
  const gameRows = await db.select({ id: games.id, home: games.homeEntryId, away: games.awayEntryId })
    .from(games).where(inArray(games.id, [...new Set(listed.map((row) => row.gameId))]));
  const byGame = new Map(gameRows.map((game) => [game.id, game]));
  const entryIds = [...new Set(listed.flatMap(({ gameId, side }) => {
    const entryId = byGame.get(gameId)?.[side];
    return entryId ? [entryId] : [];
  }))];
  if (entryIds.length === 0) return [];
  const labels = await loadEntryLabels(entryIds);
  const rows = await Promise.all(labels.map(async ({ entryId, entry, championship, season, sport }) => {
    const figures = (await loadEntryOfficials(entryId)).find((row) => row.staffId === person.id);
    return figures ? [{ ...figures, entryId, entry, championship, season: season.name, sport }] : [];
  }));
  return rows.flat();
}

export type SeasonChoice = { id: number; name: string; isCurrent: boolean; sortOrder: number | null; sportId: number; sport: string };

/** The seasons that have an entry of ours, by sport, freshest first. */
export async function loadStatisticsSeasons(): Promise<SeasonChoice[]> {
  const rows = await db.selectDistinct({
    id: seasons.id, name: seasons.name, currentSeasonId: sports.currentSeasonId, sortOrder: seasons.sortOrder, sportId: sports.id, sport: sports.name,
  }).from(seasons)
    .innerJoin(sports, eq(sports.id, seasons.sportId))
    .innerJoin(championships, eq(championships.seasonId, seasons.id))
    .innerJoin(entries, eq(entries.championshipId, championships.id));
  return rows.map(({ currentSeasonId, ...season }) => ({ ...season, isCurrent: season.id === currentSeasonId }))
    .sort((a, b) => a.sportId - b.sportId || compareSeasonsFreshestFirst(a, b));
}

/** A season's entries with their results, and every player's figures over them. */
export async function loadSeasonOverview(seasonId: number) {
  const entryRows = await db.select({
    entryId: entries.id, entry: entries.name, championship: championships.name, isFriendly: championships.isFriendly,
  }).from(entries)
    .innerJoin(championships, eq(championships.id, entries.championshipId))
    .where(eq(championships.seasonId, seasonId));
  entryRows.sort((a, b) => Number(a.isFriendly) - Number(b.isFriendly) || a.championship.localeCompare(b.championship, "lv")
    || a.entry.localeCompare(b.entry, "lv"));
  const loaded = await Promise.all(entryRows.map(async (row) => ({ ...row, stats: await loadEntrySeasonStats(row.entryId) })));
  // Two teams in one championship are told apart by their names.
  const shared = (championship: string) => entryRows.filter((row) => row.championship === championship).length > 1;
  const parts: SeasonPart[] = loaded.map(({ entryId, entry, championship, isFriendly, stats }) => ({
    entryId, isFriendly, label: shared(championship) ? `${championship} · ${entry}` : championship, players: stats.players,
  }));
  return { entries: loaded, players: seasonTotalRows(parts) };
}
