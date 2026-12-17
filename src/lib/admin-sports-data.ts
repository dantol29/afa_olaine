import "server-only";

import { countCards } from "@/lib/admin-sync/cards";
import { readOpenProposals } from "@/lib/sync/proposals/answer";
import { and, asc, count, desc, eq, inArray, isNotNull, like, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

import { db } from "@/db/client";
import {
  championships, entries, entryAliases, entryRosters, entryTeams, events, games, gameSources, gameStaff, opponentAliases, opponents, photos,
  players, seasons, sourceLinks, sources, sports, syncRuns, teamRosters, teams, venueAliases, venues,
} from "@/db/schema";
import { lastSetterOf } from "@/lib/admin-record-history";
import { readHomeChoice } from "@/lib/home-championship-server";
import { compareLatvian, sortByName } from "@/lib/ordering";
import { compareSeasonsFreshestFirst } from "@/lib/rules/player-display";
import { entryGuestIds, unlinkedEntryTeams } from "@/lib/rules/guest";
import type { Executor } from "@/lib/write/table-keys";
import { loadRunChanges } from "@/lib/admin-run-changes";
import { lastRunLine } from "@/lib/admin-sync/run-format";

// What the Sports screens of the admin (Čempionāti, Pretinieki, Vietas) read. The lists are small (tens or a few
// hundred rows), so each screen gets them whole. Read-only.

const homeEntries = alias(entries, "home_entries");
const awayEntries = alias(entries, "away_entries");
const homeOpponents = alias(opponents, "home_opponents");
const awayOpponents = alias(opponents, "away_opponents");

/** One game as the admin lists show it: when, who, score and state. */
export type GameLine = {
  id: number;
  date: string;
  startTime: string;
  status: string;
  home: string;
  away: string;
  score: string | null;
  championship: string;
};

/** Games matching `condition`, newest first, with both sides named and the championship of our side. */
export async function loadGameLines(condition: SQL | undefined, executor: Executor = db): Promise<GameLine[]> {
  const rows = await executor.select({
    id: games.id, date: games.date, startTime: games.startTime, status: games.status, homeScore: games.homeScore, awayScore: games.awayScore,
    homeEntry: homeEntries.name, homeOpponent: homeOpponents.name, awayEntry: awayEntries.name, awayOpponent: awayOpponents.name,
    championship: championships.name,
  })
    .from(games)
    .leftJoin(homeEntries, eq(homeEntries.id, games.homeEntryId))
    .leftJoin(homeOpponents, eq(homeOpponents.id, games.homeOpponentId))
    .leftJoin(awayEntries, eq(awayEntries.id, games.awayEntryId))
    .leftJoin(awayOpponents, eq(awayOpponents.id, games.awayOpponentId))
    // Both entries of one game are in one championship: the home one's, else the away one's.
    .innerJoin(championships, eq(championships.id, sql`coalesce(${homeEntries.championshipId}, ${awayEntries.championshipId})`))
    .where(condition)
    .orderBy(desc(games.date), desc(games.startTime), desc(games.id));
  return rows.map((row) => ({
    id: row.id,
    date: row.date,
    startTime: row.startTime,
    status: row.status,
    home: row.homeEntry ?? row.homeOpponent ?? "",
    away: row.awayEntry ?? row.awayOpponent ?? "",
    score: row.homeScore === null ? null : `${row.homeScore}:${row.awayScore}`,
    championship: row.championship,
  }));
}

/** The games of the entries this team is linked to (home or away), newest first. */
export async function loadTeamGames(teamId: number): Promise<GameLine[]> {
  const linked = (await db.select({ entryId: entryTeams.entryId }).from(entryTeams).where(eq(entryTeams.teamId, teamId))).map((row) => row.entryId);
  if (linked.length === 0) return [];
  return loadGameLines(or(inArray(games.homeEntryId, linked), inArray(games.awayEntryId, linked)));
}

/** The games with these ids, newest first. */
export function loadGameLinesByIds(ids: number[]): Promise<GameLine[]> {
  return ids.length === 0 ? Promise.resolve([]) : loadGameLines(inArray(games.id, ids));
}

/** The games whose protocol lists this official, newest first. */
export function loadStaffGames(staffId: number): Promise<GameLine[]> {
  return loadGameLines(inArray(games.id, db.select({ id: gameStaff.gameId }).from(gameStaff).where(eq(gameStaff.staffId, staffId))));
}

/** Whether any entry of the championship has a game (home or away). */
export async function championshipHasGames(executor: Executor, championshipId: number): Promise<boolean> {
  const entryRows = await executor.select({ id: entries.id }).from(entries).where(eq(entries.championshipId, championshipId));
  if (entryRows.length === 0) return false;
  const ids = entryRows.map((entry) => entry.id);
  const [game] = await executor.select({ id: games.id }).from(games)
    .where(or(inArray(games.homeEntryId, ids), inArray(games.awayEntryId, ids))).limit(1);
  return game !== undefined;
}

/** Whether the entry has a game (home or away). */
export async function entryHasGames(executor: Executor, entryId: number): Promise<boolean> {
  const [game] = await executor.select({ id: games.id }).from(games)
    .where(or(eq(games.homeEntryId, entryId), eq(games.awayEntryId, entryId))).limit(1);
  return game !== undefined;
}

// ---------------------------------------------------------------------------
// Vietas
// ---------------------------------------------------------------------------

export async function loadVenueList() {
  const [rows, gameCounts, eventCounts, aliasRows] = await Promise.all([
    db.select().from(venues),
    db.select({ venueId: games.venueId, value: count() }).from(games).groupBy(games.venueId),
    db.select({ venueId: events.venueId, value: count() }).from(events).groupBy(events.venueId),
    db.select({ venueId: venueAliases.ownerId, value: venueAliases.value, kind: venueAliases.kind }).from(venueAliases),
  ]);
  return sortByName(rows, (row) => row.name).map((venue) => ({
    ...venue,
    games: gameCounts.find((row) => row.venueId === venue.id)?.value ?? 0,
    events: eventCounts.find((row) => row.venueId === venue.id)?.value ?? 0,
    nameVariants: aliasRows.filter((row) => row.venueId === venue.id && row.kind === "name").map((row) => row.value),
  }));
}

export async function loadVenueCard(venueId: number) {
  const [venue] = await db.select().from(venues).where(eq(venues.id, venueId));
  if (!venue) return null;
  const [aliases, gameLines, eventRows, others] = await Promise.all([
    db.select().from(venueAliases).where(eq(venueAliases.ownerId, venueId)).orderBy(asc(venueAliases.id)),
    loadGameLines(eq(games.venueId, venueId)),
    db.select({ id: events.id, title: events.title, date: events.date, startTime: events.startTime }).from(events)
      .where(eq(events.venueId, venueId)).orderBy(desc(events.date), desc(events.startTime)),
    db.select({ id: venues.id, name: venues.name }).from(venues),
  ]);
  return {
    ...venue,
    aliases,
    games: gameLines,
    events: eventRows,
    mergeTargets: sortByName(others.filter((other) => other.id !== venueId), (other) => other.name),
  };
}

// ---------------------------------------------------------------------------
// Pretinieki
// ---------------------------------------------------------------------------

export async function loadSportTabs() {
  return db.select({ id: sports.id, name: sports.name }).from(sports).orderBy(asc(sports.id));
}

export async function countOpponentsBySport(): Promise<Map<number, number>> {
  const rows = await db.select({ sportId: opponents.sportId, value: count() }).from(opponents).groupBy(opponents.sportId);
  return new Map(rows.map((row) => [row.sportId, row.value]));
}

export async function loadOpponentList(sportId: number) {
  const [rows, homeCounts, awayCounts, nameVariants] = await Promise.all([
    db.select({ id: opponents.id, name: opponents.name, logoUrl: photos.url })
      .from(opponents).leftJoin(photos, eq(photos.id, opponents.logoPhotoId)).where(eq(opponents.sportId, sportId)),
    db.select({ id: games.homeOpponentId, value: count() }).from(games).where(isNotNull(games.homeOpponentId)).groupBy(games.homeOpponentId),
    db.select({ id: games.awayOpponentId, value: count() }).from(games).where(isNotNull(games.awayOpponentId)).groupBy(games.awayOpponentId),
    db.select({ ownerId: opponentAliases.ownerId, value: opponentAliases.value }).from(opponentAliases).where(eq(opponentAliases.kind, "name")),
  ]);
  return sortByName(rows, (row) => row.name).map((opponent) => ({
    ...opponent,
    /** The other spellings, for the list's search: an opponent is found by the name a source writes too. */
    aliasNames: nameVariants.filter((alias) => alias.ownerId === opponent.id).map((alias) => alias.value),
    games: (homeCounts.find((row) => row.id === opponent.id)?.value ?? 0) + (awayCounts.find((row) => row.id === opponent.id)?.value ?? 0),
  }));
}

export async function loadOpponentCard(opponentId: number) {
  const [opponent] = await db.select({
    id: opponents.id, name: opponents.name, sportId: opponents.sportId, sportName: sports.name, logoPhotoId: opponents.logoPhotoId, logoUrl: photos.url,
  })
    .from(opponents)
    .innerJoin(sports, eq(sports.id, opponents.sportId))
    .leftJoin(photos, eq(photos.id, opponents.logoPhotoId))
    .where(eq(opponents.id, opponentId));
  if (!opponent) return null;
  const [aliases, gameLines, others, logoSetter] = await Promise.all([
    db.select().from(opponentAliases).where(eq(opponentAliases.ownerId, opponentId)).orderBy(asc(opponentAliases.id)),
    loadGameLines(or(eq(games.homeOpponentId, opponentId), eq(games.awayOpponentId, opponentId))),
    db.select({ id: opponents.id, name: opponents.name }).from(opponents).where(eq(opponents.sportId, opponent.sportId)),
    opponent.logoPhotoId === null ? null : lastSetterOf(opponents, opponentId, "logo_photo_id"),
  ]);
  return {
    ...opponent,
    aliases,
    games: gameLines,
    logoSetter,
    mergeTargets: sortByName(others.filter((other) => other.id !== opponentId), (other) => other.name),
  };
}

// ---------------------------------------------------------------------------
// Čempionāti
// ---------------------------------------------------------------------------

export type SeasonChoice = { id: number; name: string; sportId: number; sportName: string };

/** Every season with its sport, freshest first inside each sport, for the championship's season choice. */
export async function loadSeasonChoices(): Promise<SeasonChoice[]> {
  const rows = await db.select({ id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder, sportId: sports.id, sportName: sports.name })
    .from(seasons).innerJoin(sports, eq(sports.id, seasons.sportId));
  return rows
    .sort((a, b) => a.sportId - b.sportId || compareSeasonsFreshestFirst(a, b))
    .map(({ id, name, sportId, sportName }) => ({ id, name, sportId, sportName }));
}

/** Sport → season → championships with our entries. Championships of a season: the main one first, then by name. */
export async function loadChampionshipList() {
  const [sportRows, seasonRows, championshipRows, entryRows, teamRows, rosterRows, sourceRows, gameRows, { mainId }] = await Promise.all([
    db.select({ id: sports.id, name: sports.name, currentSeasonId: sports.currentSeasonId }).from(sports).orderBy(asc(sports.id)),
    db.select({ id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder, sportId: seasons.sportId }).from(seasons),
    db.select().from(championships),
    db.select({ id: entries.id, championshipId: entries.championshipId, name: entries.name }).from(entries),
    db.select({ entryId: entryTeams.entryId, name: teams.name }).from(entryTeams).innerJoin(teams, eq(teams.id, entryTeams.teamId)).orderBy(asc(teams.id)),
    db.select({ entryId: entryRosters.entryId, value: count() }).from(entryRosters).groupBy(entryRosters.entryId),
    db.select({ entryId: sources.entryId, type: sources.type, isEnabled: sources.isEnabled, isScheduled: sources.isScheduled }).from(sources).orderBy(asc(sources.id)),
    db.select({ home: games.homeEntryId, away: games.awayEntryId }).from(games),
    readHomeChoice(db),
  ]);
  const players = new Map(rosterRows.map((row) => [row.entryId, row.value]));
  const entryLines = sortByName(entryRows, (entry) => entry.name).map((entry) => ({
    ...entry,
    teams: teamRows.filter((row) => row.entryId === entry.id).map((row) => row.name),
    players: players.get(entry.id) ?? 0,
    sources: sourceRows.filter((row) => row.entryId === entry.id),
    // A game of two of our entries is a game of both.
    games: gameRows.filter((game) => game.home === entry.id || game.away === entry.id).length,
  }));
  const ordered = championshipRows.sort(compareChampionshipList(mainId)).map((championship) => ({ ...championship, isMain: championship.id === mainId }));
  return sportRows.map((sport) => ({
    sport,
    seasons: seasonRows
      .filter((season) => season.sportId === sport.id)
      .sort(compareSeasonsFreshestFirst)
      .map((season) => ({
        ...season,
        isCurrent: season.id === sport.currentSeasonId,
        championships: ordered
          .filter((championship) => championship.seasonId === season.id)
          .map((championship) => ({ ...championship, entries: entryLines.filter((entry) => entry.championshipId === championship.id) })),
      })),
  }));
}

/** The order of championships in the admin's lists within their sport and season: the main one first, then by name. */
export function compareChampionshipList(mainId: number | null) {
  return (a: { id: number; name: string }, b: { id: number; name: string }): number =>
    Number(b.id === mainId) - Number(a.id === mainId) || compareLatvian(a.name, b.name);
}

/** The league logos already stored, to link one again without uploading it; `usedBy` is empty for one nothing has yet. */
export async function loadLeagueLogoChoices() {
  const rows = await db.select({ id: photos.id, url: photos.url, championship: championships.name, season: seasons.name })
    .from(photos)
    .leftJoin(championships, eq(championships.logoPhotoId, photos.id))
    .leftJoin(seasons, eq(seasons.id, championships.seasonId))
    .where(like(photos.url, "/uploads/leagues/%"))
    .orderBy(asc(photos.id), asc(championships.id));
  const choices = new Map<number, { id: number; url: string; usedBy: string[] }>();
  for (const row of rows) {
    const choice = choices.get(row.id) ?? { id: row.id, url: row.url, usedBy: [] };
    if (row.championship) choice.usedBy.push(`${row.championship} ${row.season}`);
    choices.set(row.id, choice);
  }
  return [...choices.values()];
}

export async function loadChampionshipCard(championshipId: number) {
  const [championship] = await db.select({
    id: championships.id, name: championships.name, seasonId: championships.seasonId, logoUrl: photos.url,
    playersPerSide: championships.playersPerSide, periods: championships.periods, periodMinutes: championships.periodMinutes,
    isCurrent: championships.isCurrent, isFriendly: championships.isFriendly, isScoreless: championships.isScoreless,
    seasonName: seasons.name, sportId: seasons.sportId, sportName: sports.name,
  })
    .from(championships)
    .innerJoin(seasons, eq(seasons.id, championships.seasonId))
    .innerJoin(sports, eq(sports.id, seasons.sportId))
    .leftJoin(photos, eq(photos.id, championships.logoPhotoId))
    .where(eq(championships.id, championshipId));
  if (!championship) return null;
  const entryRows = await db.select({ id: entries.id, name: entries.name }).from(entries).where(eq(entries.championshipId, championshipId));
  const entryIds = entryRows.map((entry) => entry.id);
  const [links, sourceRows, rosterCounts] = entryIds.length === 0 ? [[], [], []] : await Promise.all([
    db.select({ entryId: entryTeams.entryId, teamName: teams.name }).from(entryTeams)
      .innerJoin(teams, eq(teams.id, entryTeams.teamId)).where(inArray(entryTeams.entryId, entryIds)),
    db.select({ entryId: sources.entryId, type: sources.type, isScheduled: sources.isScheduled }).from(sources).where(inArray(sources.entryId, entryIds)),
    db.select({ entryId: entryRosters.entryId, value: count() }).from(entryRosters).where(inArray(entryRosters.entryId, entryIds)).groupBy(entryRosters.entryId),
  ]);
  return {
    ...championship,
    entries: sortByName(entryRows, (entry) => entry.name).map((entry) => ({
      ...entry,
      teams: links.filter((link) => link.entryId === entry.id).map((link) => link.teamName),
      sources: sourceRows.filter((source) => source.entryId === entry.id),
      roster: rosterCounts.find((row) => row.entryId === entry.id)?.value ?? 0,
    })),
  };
}

/** The entry's card header and Pamati: championship, season and sport, linked teams and the variants. */
export async function loadEntryCard(entryId: number) {
  const [entry] = await db.select({
    id: entries.id, name: entries.name, championshipId: entries.championshipId, championshipName: championships.name,
    seasonId: seasons.id, seasonName: seasons.name, sportId: seasons.sportId, sportName: sports.name,
  })
    .from(entries)
    .innerJoin(championships, eq(championships.id, entries.championshipId))
    .innerJoin(seasons, eq(seasons.id, championships.seasonId))
    .innerJoin(sports, eq(sports.id, seasons.sportId))
    .where(eq(entries.id, entryId));
  if (!entry) return null;
  const [links, aliases, gameCount] = await Promise.all([
    db.select({ teamId: entryTeams.teamId }).from(entryTeams).where(eq(entryTeams.entryId, entryId)),
    db.select().from(entryAliases).where(eq(entryAliases.ownerId, entryId)).orderBy(asc(entryAliases.id)),
    db.$count(games, or(eq(games.homeEntryId, entryId), eq(games.awayEntryId, entryId))),
  ]);
  return { ...entry, teamIds: links.map((link) => link.teamId), aliases, gameCount };
}

/** Championships an entry may move to: every other one of the same sport, with season and sport, freshest season first. */
export async function loadMoveChoices(currentChampionshipId: number, sportId: number) {
  const [rows, { mainId }] = await Promise.all([
    db.select({
      id: championships.id, name: championships.name, seasonName: seasons.name, sortOrder: seasons.sortOrder, seasonId: seasons.id,
      sportId: sports.id, sportName: sports.name,
    })
      .from(championships)
      .innerJoin(seasons, eq(seasons.id, championships.seasonId))
      .innerJoin(sports, eq(sports.id, seasons.sportId)),
    readHomeChoice(db),
  ]);
  const compare = compareChampionshipList(mainId);
  return rows
    .filter((row) => row.id !== currentChampionshipId && row.sportId === sportId)
    .sort((a, b) => compareSeasonsFreshestFirst({ id: a.seasonId, name: a.seasonName, sortOrder: a.sortOrder }, { id: b.seasonId, name: b.seasonName, sortOrder: b.sortOrder }) || compare(a, b))
    .map((row) => ({ id: row.id, label: `${row.sportName} · ${row.seasonName} · ${row.name}` }));
}

/** The teams the entry card warns about: they have players of its roster and are not ticked. Only while the
 *  championship is current: nobody mends the links of a finished one. */
export async function loadUnlinkedEntryTeams(entry: { id: number; championshipId: number; seasonId: number; sportId: number; teamIds: readonly number[] }) {
  const [championship] = await db.select({ isCurrent: championships.isCurrent }).from(championships).where(eq(championships.id, entry.championshipId));
  if (!championship?.isCurrent) return [];
  const [roster, sportRows, teamRows, rosterRows] = await Promise.all([
    db.select({ playerId: entryRosters.playerId, name: players.name }).from(entryRosters)
      .innerJoin(players, eq(players.id, entryRosters.playerId)).where(eq(entryRosters.entryId, entry.id)),
    db.select({ id: sports.id, name: sports.name, currentSeasonId: sports.currentSeasonId, mainTeamId: sports.mainTeamId }).from(sports),
    db.select({ id: teams.id, name: teams.name, sportId: teams.sportId, isActive: teams.isActive, sort: teams.sort }).from(teams).orderBy(asc(teams.sort), asc(teams.id)),
    db.select({ playerId: teamRosters.playerId, teamId: teamRosters.teamId, seasonId: teamRosters.seasonId, hasLeft: teamRosters.hasLeft }).from(teamRosters),
  ]);
  const found = unlinkedEntryTeams({
    rosterPlayerIds: roster.map((row) => row.playerId), linkedTeamIds: entry.teamIds, seasonId: entry.seasonId, sportId: entry.sportId,
    sports: sportRows, teams: teamRows, teamRosters: rosterRows,
  });
  return found.map(({ teamId, playerIds }) => {
    const team = teamRows.find((row) => row.id === teamId)!;
    const names = sortByName(roster.filter((row) => playerIds.includes(row.playerId)), (row) => row.name).map((row) => row.name);
    // Two sports may both have a "U15": a team of another sport than the championship's says which.
    const sport = team.sportId === entry.sportId ? "" : ` (${sportRows.find((row) => row.id === team.sportId)?.name})`;
    return { teamId, teamName: `${team.name}${sport}`, playerNames: names };
  });
}

/** Pieteikums: the entry's roster with the marks "viesis" (computed) and "bijušais" (the player's status). */
export async function loadEntryRoster(entry: { id: number; seasonId: number; sportId: number; teamIds: readonly number[] }) {
  const rows = await db.select({
    id: entryRosters.id, number: entryRosters.number, position: entryRosters.position,
    player: { id: players.id, name: players.name, birthdate: players.birthdate, status: players.status, isVisible: players.isVisible },
  })
    .from(entryRosters)
    .innerJoin(players, eq(players.id, entryRosters.playerId))
    .where(eq(entryRosters.entryId, entry.id));
  const linkedTeams = entry.teamIds.length === 0 ? [] : await db.select({ id: teams.id, sportId: teams.sportId }).from(teams).where(inArray(teams.id, [...entry.teamIds]));
  const seasonRosters = linkedTeams.length === 0 ? [] : await db.select({ playerId: teamRosters.playerId, teamId: teamRosters.teamId, seasonId: teamRosters.seasonId })
    .from(teamRosters).where(and(eq(teamRosters.seasonId, entry.seasonId), inArray(teamRosters.teamId, linkedTeams.map((team) => team.id))));
  const guests = entryGuestIds({
    rosterPlayerIds: rows.map((row) => row.player.id), linkedTeams, seasonId: entry.seasonId, sportId: entry.sportId, teamRosters: seasonRosters,
  });
  // By number (rows without one last), then by name.
  return sortByName(rows, (row) => row.player.name)
    .sort((a, b) => (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER))
    .map((row) => ({ ...row, isGuest: guests.has(row.player.id), isFormer: row.player.status === "former" }));
}

/** Avoti: the entry's connections with their links, the last run of each and whether it has ever worked. */
export async function loadEntrySources(entryId: number) {
  const sourceRows = await db.select().from(sources).where(eq(sources.entryId, entryId)).orderBy(asc(sources.id));
  const sourceIds = sourceRows.map((source) => source.id);
  if (sourceIds.length === 0) return [];
  const [links, runs, gameLinks, open] = await Promise.all([
    db.select().from(sourceLinks).where(inArray(sourceLinks.sourceId, sourceIds)).orderBy(asc(sourceLinks.id)),
    db.select().from(syncRuns).where(inArray(syncRuns.sourceId, sourceIds)).orderBy(desc(syncRuns.startedAt), desc(syncRuns.id)),
    db.select({ sourceId: gameSources.sourceId, value: count() }).from(gameSources).where(inArray(gameSources.sourceId, sourceIds)).groupBy(gameSources.sourceId),
    readOpenProposals(db, sourceIds),
  ]);
  const lastRuns = sourceIds.flatMap((id) => runs.find((run) => run.sourceId === id) ?? []);
  const changes = await loadRunChanges(lastRuns);
  const lineOf = (sourceId: number) => {
    const run = lastRuns.find((candidate) => candidate.sourceId === sourceId);
    return run ? lastRunLine(run, changes[run.id]) : null;
  };
  return sourceRows.map((source) => ({
    ...source,
    links: links.filter((link) => link.sourceId === source.id),
    lastRunText: lineOf(source.id),
    games: gameLinks.find((row) => row.sourceId === source.id)?.value ?? 0,
    // What taking the connection off the schedule would close (source-writes.ts): not the "read again" marks.
    openProposals: countCards(open.filter((view) => view.sourceId === source.id && view.kind !== "reread")),
  }));
}

export async function loadEntryGames(entryId: number) {
  return loadGameLines(or(eq(games.homeEntryId, entryId), eq(games.awayEntryId, entryId)));
}
