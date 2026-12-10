import "server-only";

import { and, eq, inArray, sql, type SQL } from "drizzle-orm";

import { db } from "@/db/client";
import { auditLog, championships, entries, gameEvents, games, players, seasons, sports, staff, staffPositions, staffRoles, teamRosters, teams } from "@/db/schema";
import { loadPhotoUrls } from "@/lib/public-team-data";
import { profileDetails } from "@/lib/rules/player-display";
import { PLAYER_GOAL_KINDS, playerGoals } from "@/lib/rules/player-stats";
import { currentSeasonIds } from "@/lib/rules/season";
import { mainRole, sortPositions } from "@/lib/rules/staff-role";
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
  nationality: string | null;
  photoUrl: string | null;
  goals: number;
  isFormer: boolean;
};

export type StaffProfile = {
  id: number;
  name: string;
  photoUrl: string | null;
  description: string | null;
  mainRole: string | null;
  positions: { team: string; role: string }[];
  isFormer: boolean;
};

/** Goals from the event feed; a game's championship (friendly or not) is the one of its entries. */
async function loadPlayerGoals(playerId: number): Promise<number> {
  const events = await db.select({ gameId: gameEvents.gameId, kind: gameEvents.kind, playerId: gameEvents.playerId })
    .from(gameEvents)
    .where(and(eq(gameEvents.playerId, playerId), inArray(gameEvents.kind, [...PLAYER_GOAL_KINDS])));
  if (events.length === 0) return 0;
  const eventGames = await db.select({ id: games.id, status: games.status, isFriendly: championships.isFriendly })
    .from(games)
    .innerJoin(entries, eq(entries.id, sql`coalesce(${games.homeEntryId}, ${games.awayEntryId})`))
    .innerJoin(championships, eq(championships.id, entries.championshipId))
    .where(inArray(games.id, [...new Set(events.map((event) => event.gameId))]));
  return playerGoals(playerId, events, eventGames);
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

  const [rosters, allSports, goals] = await Promise.all([
    selectProfileRosters(eq(teamRosters.playerId, id)),
    db.select({ currentSeasonId: sports.currentSeasonId }).from(sports),
    loadPlayerGoals(id),
  ]);
  const shown = profileDetails(player, rosters, currentSeasonIds(allSports));
  const urls = await loadPhotoUrls([shown.photoId]);

  return {
    id: player.id,
    name: player.name,
    number: shown.number,
    position: shown.position,
    birthdate: player.birthdate,
    nationality: player.nationality,
    photoUrl: shown.photoId === null ? null : urls.get(shown.photoId) ?? null,
    goals,
    isFormer: player.status === "former",
  };
}

export async function loadStaffProfile(id: number): Promise<StaffProfile | null> {
  const [person] = await db.select().from(staff).where(and(eq(staff.id, id), eq(staff.isVisible, true)));
  if (!person) return null;

  const [positions, urls] = await Promise.all([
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
      .where(eq(staffPositions.staffId, id)),
    loadPhotoUrls([person.photoId]),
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
    isFormer: person.status === "former",
  };
}

export type ProfileListing = { id: number; photoUrl: string | null };

/** Every player whose profile opens (the same rule as loadPlayerProfile), with the photo the profile shows; for the
 *  sitemap. */
export async function loadProfilePlayers(): Promise<ProfileListing[]> {
  const [visible, allSports] = await Promise.all([
    db.select({ id: players.id, number: players.number, position: players.position, photoId: players.photoId })
      .from(players)
      .where(eq(players.isVisible, true))
      .orderBy(players.id),
    db.select({ currentSeasonId: sports.currentSeasonId }).from(sports),
  ]);
  const withoutPhoto = visible.filter((player) => player.photoId === null).map((player) => player.id);
  // Only players without a main photo need their rosters: the roster photo stands in for it.
  const rosters = withoutPhoto.length === 0 ? [] : await selectProfileRosters(inArray(teamRosters.playerId, withoutPhoto));
  const current = currentSeasonIds(allSports);
  const photoIds = new Map(visible.map((player) => [
    player.id,
    profileDetails(player, rosters.filter((roster) => roster.playerId === player.id), current).photoId,
  ]));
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
