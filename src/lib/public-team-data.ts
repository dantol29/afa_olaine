import "server-only";

import { and, asc, eq, inArray, ne } from "drizzle-orm";

import { db } from "@/db/client";
import { photos, players, sports, staff, staffPositions, staffRoles, teamRosters, teams } from "@/db/schema";
import { FOOTBALL_SPORT_KEY, FUTSAL_SPORT_KEY } from "@/lib/club-paths";
import { orderRoster, sortByName } from "@/lib/ordering";
import { cachePublicData } from "@/lib/public-data-cache";
import { richTextHasContent } from "@/lib/rich-text";
import { rosterCardDetails } from "@/lib/rules/player-display";
import { currentSeasonId } from "@/lib/rules/season";
import { orderTeamStaff, teamRole, type RolePosition } from "@/lib/rules/staff-role";

// Loaders return the final display order, so the cache holds it and components render lists as given.
// SQL has no Latvian collation, so names are ordered in JS after the query.
// Who is shown (plan, "hidden and former"): hidden people nowhere; former players are not in the current rosters;
// players marked "left the team" are not either. Only the sport's current season is shown, never a past one.

export type RosterCard = { id: number; name: string; number: number | null; position: string | null; photoUrl: string | null };
export type TeamStaffCard = { id: number; name: string; role: string; photoUrl: string | null };
export type PublicTeam = { id: number; name: string; groupPhotoUrl: string | null; players: RosterCard[]; staff: TeamStaffCard[] };

type TeamRow = Pick<typeof teams.$inferSelect, "id" | "name" | "groupPhotoId">;
type RosterOrder = "photo-first" | "name";

export async function loadSport(key: string) {
  const [sport] = await db.select().from(sports).where(eq(sports.key, key));
  return sport ?? null;
}

/** URLs of the given photo records; one query for a whole page. */
export async function loadPhotoUrls(ids: Iterable<number | null>): Promise<Map<number, string>> {
  const wanted = [...new Set([...ids].filter((id): id is number => id !== null))];
  if (wanted.length === 0) return new Map();
  const rows = await db.select({ id: photos.id, url: photos.url }).from(photos).where(inArray(photos.id, wanted));
  return new Map(rows.map((row) => [row.id, row.url]));
}

const photoUrlOf = (urls: Map<number, string>, id: number | null) => (id === null ? null : urls.get(id) ?? null);

async function loadTeams(teamRows: readonly TeamRow[], seasonId: number | null, order: RosterOrder): Promise<PublicTeam[]> {
  const teamIds = teamRows.map((team) => team.id);
  if (teamIds.length === 0) return [];

  const rosterRows = seasonId === null ? [] : await db.select({
    teamId: teamRosters.teamId,
    number: teamRosters.number,
    position: teamRosters.position,
    photoId: teamRosters.photoId,
    player: { id: players.id, name: players.name, photoId: players.photoId },
  })
    .from(teamRosters)
    .innerJoin(players, eq(players.id, teamRosters.playerId))
    .where(and(
      inArray(teamRosters.teamId, teamIds),
      eq(teamRosters.seasonId, seasonId),
      eq(teamRosters.hasLeft, false),
      eq(players.isVisible, true),
      ne(players.status, "former"),
    ));

  // Former staff keep no positions in practice (positions are the current state only); they are left out anyway, like
  // former players, so a forgotten position does not show someone who has left as the team's coach.
  const positionRows = await db.select({
    teamId: staffPositions.teamId,
    staff: { id: staff.id, name: staff.name, photoId: staff.photoId },
    role: { id: staffRoles.id, name: staffRoles.name, sortOrder: staffRoles.sortOrder },
  })
    .from(staffPositions)
    .innerJoin(staff, eq(staff.id, staffPositions.staffId))
    .innerJoin(staffRoles, eq(staffRoles.id, staffPositions.roleId))
    .where(and(inArray(staffPositions.teamId, teamIds), eq(staff.isVisible, true), ne(staff.status, "former")));

  const cards = rosterRows.map((row) => ({ teamId: row.teamId, id: row.player.id, name: row.player.name, ...rosterCardDetails(row, row.player) }));
  const urls = await loadPhotoUrls([
    ...teamRows.map((team) => team.groupPhotoId),
    ...cards.map((card) => card.photoId),
    ...positionRows.map((row) => row.staff.photoId),
  ]);

  return teamRows.map((team) => {
    const teamPlayers = cards.filter((card) => card.teamId === team.id).map((card) => ({
      id: card.id, name: card.name, number: card.number, position: card.position, photoUrl: photoUrlOf(urls, card.photoId),
    }));
    return {
      id: team.id,
      name: team.name,
      groupPhotoUrl: photoUrlOf(urls, team.groupPhotoId),
      players: order === "photo-first"
        ? orderRoster(teamPlayers, (player) => player.name, (player) => player.photoUrl !== null)
        : sortByName(teamPlayers, (player) => player.name),
      staff: teamStaff(positionRows.filter((row) => row.teamId === team.id), team.id, urls),
    };
  });
}

type PositionRow = RolePosition & { staff: { id: number; name: string; photoId: number | null } };

/** Each person once, with the role held in this team. */
function teamStaff(rows: readonly PositionRow[], teamId: number, urls: Map<number, string>): TeamStaffCard[] {
  const people = new Map<number, PositionRow[]>();
  for (const row of rows) people.set(row.staff.id, [...(people.get(row.staff.id) ?? []), row]);
  const cards = [...people.values()].flatMap((positions) => {
    const role = teamRole(positions, teamId);
    const person = positions[0].staff;
    const photoUrl = photoUrlOf(urls, person.photoId);
    return role ? [{ id: person.id, name: person.name, role, photoUrl, hasPhoto: photoUrl !== null }] : [];
  });
  return orderTeamStaff(cards).map(({ id, name, role, photoUrl }) => ({ id, name, role: role.name, photoUrl }));
}

async function loadSportTeams(sportId: number, exceptTeamId: number | null): Promise<TeamRow[]> {
  return db.select({ id: teams.id, name: teams.name, groupPhotoId: teams.groupPhotoId })
    .from(teams)
    .where(and(
      eq(teams.sportId, sportId),
      eq(teams.isActive, true),
      exceptTeamId === null ? undefined : ne(teams.id, exceptTeamId),
    ))
    .orderBy(asc(teams.sort), asc(teams.id));
}

/** The current main football team (from its sport, whether or not it was the main one before), cards with a photo
 *  first. Null while the sport has no main team. */
export async function loadMainTeam(): Promise<PublicTeam | null> {
  const football = await loadSport(FOOTBALL_SPORT_KEY);
  if (!football?.mainTeamId) return null;
  const teamRows = await db.select({ id: teams.id, name: teams.name, groupPhotoId: teams.groupPhotoId })
    .from(teams)
    .where(eq(teams.id, football.mainTeamId));
  const [team] = await loadTeams(teamRows, currentSeasonId(football), "photo-first");
  return team ?? null;
}

/** Active football teams other than the main one, in the admin team order; players by name. */
export async function loadAcademyTeams(): Promise<PublicTeam[]> {
  const football = await loadSport(FOOTBALL_SPORT_KEY);
  if (!football) return [];
  return loadTeams(await loadSportTeams(football.id, football.mainTeamId), currentSeasonId(football), "name");
}

/** Active futsal teams, the main one included (it is not singled out), in the admin team order; players by name. */
export async function loadFutsalTeams(): Promise<PublicTeam[]> {
  const futsal = await loadSport(FUTSAL_SPORT_KEY);
  if (!futsal) return [];
  return loadTeams(await loadSportTeams(futsal.id, null), currentSeasonId(futsal), "name");
}

/** The futsal section text (HTML). Empty means no text block; nothing is put in its place. */
export async function loadFutsalDescription(): Promise<string | null> {
  const futsal = await loadSport(FUTSAL_SPORT_KEY);
  return futsal?.description && richTextHasContent(futsal.description) ? futsal.description : null;
}

export const getMainTeam = cachePublicData("main-team", loadMainTeam);
export const getAcademyTeams = cachePublicData("academy-football-teams", loadAcademyTeams);
export const getFutsalTeams = cachePublicData("futsal-teams", loadFutsalTeams);
export const getFutsalDescription = cachePublicData("futsal-description", loadFutsalDescription);
