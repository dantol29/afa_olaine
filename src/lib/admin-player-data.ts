import "server-only";

import { and, asc, eq, inArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import {
  championships, entries, entryRosters, gameEvents, gameLineups, games, opponents, photos, playerAliases, players, seasons,
  sports, staff, teamRosters, teams,
} from "@/db/schema";
import { loadTeamLabels } from "@/lib/admin-club-data";
import { filterPlayerList, type PlayerListFilters } from "@/lib/admin-player-list";
import { pickRosterSeason, rosterSeasonChoices } from "@/lib/admin-roster-seasons";
import { nameKey } from "@/lib/player-import";
import { compareLatvian, sortByName } from "@/lib/ordering";
import { compareSeasonsFreshestFirst } from "@/lib/rules/player-display";
import { playerTeamPages } from "@/lib/rules/player-site";
import { currentSeasonIds } from "@/lib/rules/season";
import { staffPlayerMismatches } from "@/lib/rules/warnings";

// What the Spēlētāji screens and the Komandas → Sastāvs tab of the admin read. The club has a few hundred players at
// most, so the list is read whole and filtered by the shared rule. Read-only.

/** The Spēlētāji list: filtered players by name, each with photo, namesake mark and this season's teams. */
/** All players, whatever the list's filters: the "n no m" of its heading. */
export async function countPlayers(): Promise<number> {
  return db.$count(players);
}

export async function loadPlayerList(filters: PlayerListFilters) {
  const [rows, rosterRows, allSports, labels] = await Promise.all([
    db.select({
      id: players.id, name: players.name, birthdate: players.birthdate, status: players.status, isVisible: players.isVisible,
      photoUrl: photos.url,
    })
      .from(players)
      .leftJoin(photos, eq(photos.id, players.photoId)),
    db.select({
      playerId: teamRosters.playerId, teamId: teamRosters.teamId, seasonId: teamRosters.seasonId, hasLeft: teamRosters.hasLeft,
      sportId: teams.sportId,
    })
      .from(teamRosters)
      .innerJoin(teams, eq(teams.id, teamRosters.teamId)),
    db.select({ currentSeasonId: sports.currentSeasonId }).from(sports),
    loadTeamLabels(),
  ]);
  const current = currentSeasonIds(allSports);
  return filterPlayerList(sortByName(rows, (row) => row.name), rosterRows, filters, current).map((player) => ({
    ...player,
    currentTeams: rosterRows
      .filter((roster) => roster.playerId === player.id && current.has(roster.seasonId) && !roster.hasLeft)
      .map((roster) => labels.get(roster.teamId) ?? "")
      .sort(compareLatvian),
  }));
}

/** The card's header and Pamati: the player, their photo, namesakes and the "also staff" link with its hint. */
export async function loadPlayerCard(playerId: number) {
  const [player] = await db.select({
    id: players.id, name: players.name, birthdate: players.birthdate, adminNote: players.adminNote,
    nationality: players.nationality, photoId: players.photoId, photoUrl: photos.url, number: players.number,
    position: players.position, status: players.status, isVisible: players.isVisible,
  })
    .from(players)
    .leftJoin(photos, eq(photos.id, players.photoId))
    .where(eq(players.id, playerId));
  if (!player) return null;

  const [linkedStaff, sameNamed, inTeams] = await Promise.all([
    db.select({ id: staff.id, name: staff.name, birthdate: staff.birthdate, playerId: staff.playerId }).from(staff)
      .where(eq(staff.playerId, playerId)).then((rows) => rows[0]),
    db.select({ id: players.id, name: players.name, birthdate: players.birthdate, adminNote: players.adminNote }).from(players),
    db.select({ name: teams.name, teamId: teams.id, isActive: teams.isActive, sportKey: sports.key, mainTeamId: sports.mainTeamId })
      .from(teamRosters)
      .innerJoin(teams, eq(teams.id, teamRosters.teamId))
      .innerJoin(sports, eq(sports.id, teams.sportId))
      .where(and(eq(teamRosters.playerId, playerId), eq(teamRosters.hasLeft, false), eq(teamRosters.seasonId, sports.currentSeasonId)))
      .orderBy(asc(teams.sort), asc(teams.id)),
  ]);
  const [mismatch] = linkedStaff ? staffPlayerMismatches([linkedStaff], [player]) : [];
  const key = nameKey(player.name);
  return {
    ...player,
    namesakes: sameNamed.filter((other) => other.id !== player.id && nameKey(other.name) === key),
    linkedStaff: linkedStaff ? { id: linkedStaff.id, name: linkedStaff.name, birthdate: linkedStaff.birthdate } : null,
    staffMismatch: mismatch ? { nameDiffers: mismatch.nameDiffers, birthdateDiffers: mismatch.birthdateDiffers } : null,
    sitePages: playerTeamPages(inTeams.map((team) => ({ ...team, isMain: team.teamId === team.mainTeamId }))),
  };
}

/** Komandas tab: every roster row of the player, freshest season first, with the team's label and the row's photo. */
export async function loadPlayerRosters(playerId: number) {
  const [rows, labels] = await Promise.all([
    db.select({
      id: teamRosters.id, number: teamRosters.number, position: teamRosters.position, hasLeft: teamRosters.hasLeft,
      photoUrl: photos.url, teamId: teams.id, teamIsActive: teams.isActive, sportName: sports.name,
      season: { id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder },
    })
      .from(teamRosters)
      .innerJoin(teams, eq(teams.id, teamRosters.teamId))
      .innerJoin(sports, eq(sports.id, teams.sportId))
      .innerJoin(seasons, eq(seasons.id, teamRosters.seasonId))
      .leftJoin(photos, eq(photos.id, teamRosters.photoId))
      .where(eq(teamRosters.playerId, playerId)),
    loadTeamLabels(),
  ]);
  return rows
    .sort((a, b) => compareSeasonsFreshestFirst(a.season, b.season) || compareLatvian(a.sportName, b.sportName))
    .map((row) => ({ ...row, teamLabel: labels.get(row.teamId) ?? "" }));
}

const homeEntries = alias(entries, "home_entries");
const awayEntries = alias(entries, "away_entries");
const homeOpponents = alias(opponents, "home_opponents");
const awayOpponents = alias(opponents, "away_opponents");

/** Pieteikumi un spēles tab: the entry rosters the player is in, and the games with their lineup or an event. */
export async function loadPlayerEntriesAndGames(playerId: number) {
  const [entryRows, lineupGames, eventGames] = await Promise.all([
    db.select({
      id: entryRosters.id, number: entryRosters.number, position: entryRosters.position, entryName: entries.name,
      entryId: entries.id, championshipId: championships.id,
      championshipName: championships.name, seasonName: seasons.name,
      season: { id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder },
    })
      .from(entryRosters)
      .innerJoin(entries, eq(entries.id, entryRosters.entryId))
      .innerJoin(championships, eq(championships.id, entries.championshipId))
      .innerJoin(seasons, eq(seasons.id, championships.seasonId))
      .where(eq(entryRosters.playerId, playerId)),
    db.select({ gameId: gameLineups.gameId }).from(gameLineups).where(eq(gameLineups.playerId, playerId)),
    db.select({ gameId: gameEvents.gameId, kind: gameEvents.kind }).from(gameEvents)
      .where(or(eq(gameEvents.playerId, playerId), eq(gameEvents.secondPlayerId, playerId))),
  ]);
  const gameIds = [...new Set([...lineupGames, ...eventGames].map((row) => row.gameId))];
  const gameRows = gameIds.length === 0 ? [] : await db.select({
    id: games.id, date: games.date, startTime: games.startTime, status: games.status,
    homeScore: games.homeScore, awayScore: games.awayScore,
    homeName: homeEntries.name, homeOpponentName: homeOpponents.name, awayName: awayEntries.name, awayOpponentName: awayOpponents.name,
  })
    .from(games)
    .leftJoin(homeEntries, eq(homeEntries.id, games.homeEntryId))
    .leftJoin(homeOpponents, eq(homeOpponents.id, games.homeOpponentId))
    .leftJoin(awayEntries, eq(awayEntries.id, games.awayEntryId))
    .leftJoin(awayOpponents, eq(awayOpponents.id, games.awayOpponentId))
    .where(inArray(games.id, gameIds))
    .orderBy(asc(games.date), asc(games.startTime));

  return {
    entries: entryRows.sort((a, b) => compareSeasonsFreshestFirst(a.season, b.season) || compareLatvian(a.championshipName, b.championshipName)),
    games: gameRows.reverse().map((game) => ({
      id: game.id,
      date: game.date,
      startTime: game.startTime,
      status: game.status,
      home: game.homeName ?? game.homeOpponentName ?? "",
      away: game.awayName ?? game.awayOpponentName ?? "",
      score: game.homeScore === null ? null : `${game.homeScore}:${game.awayScore}`,
      inLineup: lineupGames.some((row) => row.gameId === game.id),
      events: eventGames.filter((row) => row.gameId === game.id).map((row) => row.kind),
    })),
  };
}

export async function loadPlayerAliases(playerId: number) {
  return db.select().from(playerAliases).where(eq(playerAliases.ownerId, playerId)).orderBy(asc(playerAliases.id));
}

/** The Sastāvs tab: the season choices of the team's sport and the rows of the season shown. */
export async function loadTeamRoster(teamId: number, sportId: number, requestedSeasonId: number | null) {
  const [sport] = await db.select({ currentSeasonId: sports.currentSeasonId }).from(sports).where(eq(sports.id, sportId));
  const sportSeasons = await db.select({ id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder })
    .from(seasons)
    .where(eq(seasons.sportId, sportId));
  const choices = rosterSeasonChoices(sportSeasons, sport?.currentSeasonId ?? null);
  const season = pickRosterSeason(choices, requestedSeasonId);
  if (!season) return { choices, season: null, rows: [] };

  const rows = await db.select({
    id: teamRosters.id, number: teamRosters.number, position: teamRosters.position, hasLeft: teamRosters.hasLeft,
    photoId: teamRosters.photoId, photoUrl: photos.url,
    player: {
      id: players.id, name: players.name, birthdate: players.birthdate, number: players.number, position: players.position,
      status: players.status, isVisible: players.isVisible,
    },
  })
    .from(teamRosters)
    .innerJoin(players, eq(players.id, teamRosters.playerId))
    .leftJoin(photos, eq(photos.id, teamRosters.photoId))
    .where(and(eq(teamRosters.teamId, teamId), eq(teamRosters.seasonId, season.id)));
  // Players still in the team first, those who left after them; by name inside each group.
  const ordered = sortByName(rows, (row) => row.player.name).sort((a, b) => Number(a.hasLeft) - Number(b.hasLeft));
  return { choices, season, rows: ordered };
}

/** "Pievienot spēlētāju": every player with birthdate (namesakes) and status, by name. */
export async function loadRosterPlayerChoices() {
  const rows = await db.select({ id: players.id, name: players.name, birthdate: players.birthdate, status: players.status }).from(players);
  return sortByName(rows, (row) => row.name);
}

/** "Kopēt sastāvu no…": every season of every sport, freshest first, with the sport's current one marked. */
export async function loadCopySeasonChoices() {
  const [seasonRows, sportRows] = await Promise.all([
    db.select({ id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder, sportId: seasons.sportId }).from(seasons),
    db.select({ id: sports.id, currentSeasonId: sports.currentSeasonId }).from(sports),
  ]);
  const current = currentSeasonIds(sportRows);
  return seasonRows.sort(compareSeasonsFreshestFirst).map((season) => ({ ...season, isCurrent: current.has(season.id) }));
}

/** Who already has a row in a roster of the given seasons, so a window can say what adding a player would do. */
export async function loadRosterMemberships(seasonIds: number[]) {
  if (seasonIds.length === 0) return [];
  return db.select({ playerId: teamRosters.playerId, teamId: teamRosters.teamId, seasonId: teamRosters.seasonId, hasLeft: teamRosters.hasLeft })
    .from(teamRosters).where(inArray(teamRosters.seasonId, seasonIds));
}
