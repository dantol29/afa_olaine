import "server-only";

import { and, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";

import { db } from "@/db/client";
import { auditLog, championships, entries, entryRosters, entryTeams, gameEvents, games, players, seasons, sports, staff, staffPositions, staffRoles, teamRosters, teams } from "@/db/schema";
import { articleTeamNames } from "@/lib/article-teams";
import { loadPhotoUrls } from "@/lib/public-team-data";
import { profileDetails, profilePhotoId } from "@/lib/rules/player-display";
import { PLAYER_GOAL_KINDS, playerGoals } from "@/lib/rules/player-stats";
import { playerTeams, type PlayerGoalEvent, type PlayerGoalGame } from "@/lib/rules/player-teams";
import { currentSeasonIds } from "@/lib/rules/season";
import { formerStaffNote, mainRole, sortPositions } from "@/lib/rules/staff-role";
import { MERGE_INTO_KEY } from "@/lib/write/merge-mark";
import { richTextHasContent } from "@/lib/rich-text";

// Profiles exist only for people shown on the site: a hidden person's address answers "not found". A visible former
// player or staff member keeps the profile, with a mark.

/** Label of a staff position without a team: the whole club. */
export const CLUB_POSITION_LABEL = "Klubs";

export type PlayerProfile = {
  id: number;
  name: string;
  number: number | null;
  position: string | null;
  birthdate: string;
  photoUrl: string | null;
  /** Goals of the current seasons, all sports together. */
  goals: number;
  /** The same by sport, for the sports the player plays this season: in a team's roster, in a championship entry, or
   *  with a goal there. */
  sportGoals: { sportKey: string; goals: number }[];
  /** The "Komanda" tile, "1. līga, U-17" (rules/player-teams); null for a former player or one without an active team. */
  teams: string | null;
  isFormer: boolean;
};

export type StaffProfile = {
  id: number;
  name: string;
  photoUrl: string | null;
  description: string | null;
  mainRole: string | null;
  positions: { team: string; role: string }[];
  /** "Bijušais treneris" or "Vairs nav klubā" for a former person (rules/staff-role); null otherwise. */
  formerNote: string | null;
};

type CurrentSport = { key: string; currentSeasonId: number | null };

/** Goals from the event feed, of each sport's current season only (the director's rule); a game's championship, and
 *  with it the season and "friendly", is the one of its entries. */
async function loadPlayerGoals(playerId: number, currentSports: readonly CurrentSport[]): Promise<Pick<PlayerProfile, "goals" | "sportGoals"> & { events: PlayerGoalEvent[]; games: PlayerGoalGame[] }> {
  const seasonIds = [...currentSeasonIds(currentSports)];
  const [events, inTeams, inEntries] = await Promise.all([
    db.select({ gameId: gameEvents.gameId, kind: gameEvents.kind, side: gameEvents.side, playerId: gameEvents.playerId })
      .from(gameEvents)
      .where(and(eq(gameEvents.playerId, playerId), inArray(gameEvents.kind, [...PLAYER_GOAL_KINDS]))),
    db.select({ seasonId: teamRosters.seasonId }).from(teamRosters)
      .where(and(eq(teamRosters.playerId, playerId), eq(teamRosters.hasLeft, false), inArray(teamRosters.seasonId, seasonIds))),
    db.select({ seasonId: championships.seasonId }).from(entryRosters)
      .innerJoin(entries, eq(entries.id, entryRosters.entryId))
      .innerJoin(championships, eq(championships.id, entries.championshipId))
      .where(and(eq(entryRosters.playerId, playerId), inArray(championships.seasonId, seasonIds))),
  ]);
  // Both entries of a game are of one championship, so either gives its season; which side scored is the team rule's.
  const eventGames = events.length === 0 ? [] : await db.select({
    id: games.id, status: games.status, isFriendly: championships.isFriendly, seasonId: championships.seasonId,
    sportId: seasons.sportId, homeEntryId: games.homeEntryId, awayEntryId: games.awayEntryId,
  })
    .from(games)
    .innerJoin(entries, eq(entries.id, sql`coalesce(${games.homeEntryId}, ${games.awayEntryId})`))
    .innerJoin(championships, eq(championships.id, entries.championshipId))
    .innerJoin(seasons, eq(seasons.id, championships.seasonId))
    .where(and(inArray(games.id, [...new Set(events.map((event) => event.gameId))]), inArray(championships.seasonId, seasonIds)));
  const joined = new Set([...inTeams, ...inEntries].map((row) => row.seasonId));
  const sportGoals = currentSports.flatMap(({ key, currentSeasonId }) => {
    if (currentSeasonId === null) return [];
    const goals = playerGoals(playerId, events, eventGames.filter((game) => game.seasonId === currentSeasonId));
    return goals > 0 || joined.has(currentSeasonId) ? [{ sportKey: key, goals }] : [];
  });
  return { goals: playerGoals(playerId, events, eventGames), sportGoals, events, games: eventGames };
}

/** The "Komanda" tile (rules/player-teams): this season's rosters and the entries the player scored for. */
async function loadPlayerTeams(playerId: number, currentSeasons: ReadonlySet<number>, scored: { events: PlayerGoalEvent[]; games: PlayerGoalGame[] }): Promise<string | null> {
  const entryIds = [...new Set(scored.games.flatMap((game) => [game.homeEntryId, game.awayEntryId]).filter((id) => id !== null))];
  const [rosters, links] = await Promise.all([
    db.select({ teamId: teamRosters.teamId, seasonId: teamRosters.seasonId, hasLeft: teamRosters.hasLeft }).from(teamRosters)
      .where(and(eq(teamRosters.playerId, playerId), inArray(teamRosters.seasonId, [...currentSeasons]))),
    entryIds.length === 0 ? [] : db.select({ entryId: entryTeams.entryId, teamId: entryTeams.teamId }).from(entryTeams).where(inArray(entryTeams.entryId, entryIds)),
  ]);
  const teamIds = [...new Set([...rosters, ...links].map((row) => row.teamId))];
  if (teamIds.length === 0) return null;
  const candidates = await db.select({ id: teams.id, name: teams.name, sort: teams.sort, sport: sports.name, sportId: teams.sportId, isActive: teams.isActive })
    .from(teams)
    .innerJoin(sports, eq(sports.id, teams.sportId))
    .where(inArray(teams.id, teamIds));
  const entryTeamIds = new Map<number, number[]>();
  for (const link of links) entryTeamIds.set(link.entryId, [...(entryTeamIds.get(link.entryId) ?? []), link.teamId]);
  const shown = playerTeams({
    playerId, currentSeasonIds: currentSeasons, rosters, events: scored.events, games: scored.games, entryTeamIds,
    teams: new Map(candidates.map((team) => [team.id, team])),
  });
  return shown.length === 0 ? null : articleTeamNames(shown);
}

/** Roster rows as the profile photo rule needs them (rules/player-display). */
function selectProfileRosters(where: SQL) {
  return db.select({
    playerId: teamRosters.playerId,
    photoId: teamRosters.photoId,
    season: { id: seasons.id, name: seasons.name, sortOrder: seasons.sortOrder },
    sportKey: sports.key,
    team: { id: teams.id, name: teams.name, sort: teams.sort },
  })
    .from(teamRosters)
    .innerJoin(teams, eq(teams.id, teamRosters.teamId))
    .innerJoin(seasons, eq(seasons.id, teamRosters.seasonId))
    .innerJoin(sports, eq(sports.id, teams.sportId))
    .where(where);
}

/** Where the address of a merged-away player leads: the player who stayed, following later merges; null when that
 *  one is hidden or the id was never merged. The journal's row of the deletion names the player who stayed. */
export async function loadMergedPlayerId(id: number): Promise<number | null> {
  const seen = new Set<number>();
  let current = id;
  while (!seen.has(current)) {
    seen.add(current);
    const [row] = await db.select({ into: sql<number | null>`json_extract(${auditLog.afterJson}, ${`$.${MERGE_INTO_KEY}`})` })
      .from(auditLog)
      .where(and(eq(auditLog.tableName, "players"), eq(auditLog.recordKey, String(current)), eq(auditLog.action, "delete")));
    if (!row || row.into === null) break;
    current = row.into;
  }
  if (current === id) return null;
  const [survivor] = await db.select({ id: players.id }).from(players).where(and(eq(players.id, current), eq(players.isVisible, true)));
  return survivor?.id ?? null;
}

export async function loadPlayerProfile(id: number): Promise<PlayerProfile | null> {
  const [player] = await db.select().from(players).where(and(eq(players.id, id), eq(players.isVisible, true)));
  if (!player) return null;

  const [rosters, allSports] = await Promise.all([
    selectProfileRosters(eq(teamRosters.playerId, id)),
    db.select({ key: sports.key, currentSeasonId: sports.currentSeasonId }).from(sports).orderBy(sports.id),
  ]);
  const currentSeasons = currentSeasonIds(allSports);
  const { events, games: eventGames, ...scored } = await loadPlayerGoals(id, allSports);
  const isFormer = player.status === "former";
  const shown = profileDetails(player, rosters, currentSeasons);
  const [urls, teamNames] = await Promise.all([
    loadPhotoUrls([shown.photoId]),
    // A former player plays for no team now: no tile, as there is no goals tile.
    isFormer ? null : loadPlayerTeams(id, currentSeasons, { events, games: eventGames }),
  ]);

  return {
    id: player.id,
    name: player.name,
    number: shown.number,
    position: shown.position,
    birthdate: player.birthdate,
    photoUrl: shown.photoId === null ? null : urls.get(shown.photoId) ?? null,
    ...scored,
    teams: teamNames,
    isFormer,
  };
}

export async function loadStaffProfile(id: number): Promise<StaffProfile | null> {
  const [person] = await db.select().from(staff).where(and(eq(staff.id, id), eq(staff.isVisible, true)));
  if (!person) return null;

  // Positions in inactive teams are not shown (no row, and no main role under the name); a club position has no team
  // and always counts.
  const [positions, urls, allRoles] = await Promise.all([
    db.select({
      teamId: staffPositions.teamId,
      role: { id: staffRoles.id, name: staffRoles.name, sortOrder: staffRoles.sortOrder },
      teamName: teams.name,
      sportName: sports.name,
    })
      .from(staffPositions)
      .innerJoin(staffRoles, eq(staffRoles.id, staffPositions.roleId))
      .leftJoin(teams, eq(teams.id, staffPositions.teamId))
      .leftJoin(sports, eq(sports.id, teams.sportId))
      .where(and(eq(staffPositions.staffId, id), or(isNull(staffPositions.teamId), eq(teams.isActive, true)))),
    loadPhotoUrls([person.photoId]),
    // The former-person note reads every role, inactive teams' too: it is about the person, not the teams.
    db.select({ name: staffRoles.name }).from(staffPositions).innerJoin(staffRoles, eq(staffRoles.id, staffPositions.roleId))
      .where(eq(staffPositions.staffId, id)),
  ]);

  // Football and futsal may both have a "U15": a name shared by two listed teams gets its sport added.
  const teamIdsByName = new Map<string, Set<number>>();
  for (const position of positions) {
    if (position.teamId === null || position.teamName === null) continue;
    teamIdsByName.set(position.teamName, (teamIdsByName.get(position.teamName) ?? new Set()).add(position.teamId));
  }
  const teamLabel = (position: (typeof positions)[number]) => {
    if (position.teamName === null) return CLUB_POSITION_LABEL;
    const shared = (teamIdsByName.get(position.teamName)?.size ?? 0) > 1;
    return shared && position.sportName ? `${position.teamName} (${position.sportName})` : position.teamName;
  };

  return {
    id: person.id,
    name: person.name,
    photoUrl: person.photoId === null ? null : urls.get(person.photoId) ?? null,
    description: person.description && richTextHasContent(person.description) ? person.description : null,
    mainRole: mainRole(positions)?.name ?? null,
    positions: sortPositions(positions).map((position) => ({ team: teamLabel(position), role: position.role.name })),
    formerNote: person.status === "former" ? formerStaffNote(allRoles.map((role) => role.name)) : null,
  };
}

export type ProfileListing = { id: number; photoUrl: string | null };

/** The photo each player's profile shows (rules/player-display), by player id; for lists of many players. */
export async function loadProfilePhotoIds(listed: readonly { id: number; photoId: number | null }[]): Promise<Map<number, number | null>> {
  const withoutPhoto = listed.filter((player) => player.photoId === null).map((player) => player.id);
  // A main photo is always the one shown; only players without it need their rosters, whose photo stands in for it.
  if (withoutPhoto.length === 0) return new Map(listed.map((player) => [player.id, player.photoId]));
  const [rosters, allSports] = await Promise.all([
    selectProfileRosters(inArray(teamRosters.playerId, withoutPhoto)),
    db.select({ currentSeasonId: sports.currentSeasonId }).from(sports),
  ]);
  const current = currentSeasonIds(allSports);
  return new Map(listed.map((player) => [
    player.id,
    profilePhotoId(player, rosters.filter((roster) => roster.playerId === player.id), current),
  ]));
}

/** Every player whose profile opens (the same rule as loadPlayerProfile), with the photo the profile shows; for the
 *  sitemap. */
export async function loadProfilePlayers(): Promise<ProfileListing[]> {
  const visible = await db.select({ id: players.id, photoId: players.photoId })
    .from(players)
    .where(eq(players.isVisible, true))
    .orderBy(players.id);
  const photoIds = await loadProfilePhotoIds(visible);
  const urls = await loadPhotoUrls(photoIds.values());
  return visible.map((player) => {
    const photoId = photoIds.get(player.id) ?? null;
    return { id: player.id, photoUrl: photoId === null ? null : urls.get(photoId) ?? null };
  });
}

/** Every staff member whose profile opens (the same rule as loadStaffProfile), with their photo; for the sitemap. */
export async function loadProfileStaff(): Promise<ProfileListing[]> {
  const visible = await db.select({ id: staff.id, photoId: staff.photoId })
    .from(staff)
    .where(eq(staff.isVisible, true))
    .orderBy(staff.id);
  const urls = await loadPhotoUrls(visible.map((person) => person.photoId));
  return visible.map((person) => ({ id: person.id, photoUrl: person.photoId === null ? null : urls.get(person.photoId) ?? null }));
}
