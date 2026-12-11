// "Guest" in a tournament is not stored: a player in an entry's roster who, in the championship's season, is in none
// of the club teams linked to that entry. It is an approximation by season rosters: a player who joined such a team
// later in the same season counts as ours in its spring tournaments too, and so does one marked as having left.
// Nobody is marked a guest in an entry without linked teams, nor in an entry linked to a team of another sport than
// the championship: that team has no rosters in the championship's season, so everyone would look like a guest.
import type { teamRosters, teams } from "@/db/schema";

type Team = typeof teams.$inferSelect;
type TeamRoster = typeof teamRosters.$inferSelect;

export function entryGuestIds(data: {
  /** Players of the entry's roster. */
  rosterPlayerIds: readonly number[];
  /** Club teams linked to the entry. */
  linkedTeams: readonly Pick<Team, "id" | "sportId">[];
  /** The championship's season and its sport. */
  seasonId: number;
  sportId: number;
  teamRosters: readonly Pick<TeamRoster, "playerId" | "teamId" | "seasonId">[];
}): Set<number> {
  if (data.linkedTeams.length === 0 || data.linkedTeams.some((team) => team.sportId !== data.sportId)) return new Set();
  const linked = new Set(data.linkedTeams.map((team) => team.id));
  const members = new Set(data.teamRosters
    .filter((roster) => roster.seasonId === data.seasonId && linked.has(roster.teamId))
    .map((roster) => roster.playerId));
  return new Set(data.rosterPlayerIds.filter((playerId) => !members.has(playerId)));
}

/**
 * Club teams that have players of an entry's roster but are not linked to it: the entry's games are then missing from
 * their filter and calendar. Only players in none of the linked teams count. A team of the championship's sport is read
 * in the championship's season, a team of another sport (a football team in futsal) in its sport's current season.
 * An entry of a main team is left alone: young players playing up there are normal and their teams must not be linked.
 */
export function unlinkedEntryTeams(data: {
  rosterPlayerIds: readonly number[];
  linkedTeamIds: readonly number[];
  seasonId: number;
  sportId: number;
  sports: readonly { id: number; currentSeasonId: number | null; mainTeamId: number | null }[];
  teams: readonly Pick<Team, "id" | "sportId" | "isActive">[];
  teamRosters: readonly Pick<TeamRoster, "playerId" | "teamId" | "seasonId" | "hasLeft">[];
}): { teamId: number; playerIds: number[] }[] {
  const linked = new Set(data.linkedTeamIds);
  if (data.sports.some((sport) => sport.mainTeamId !== null && linked.has(sport.mainTeamId))) return [];
  const membersOf = (team: Pick<Team, "id" | "sportId">) => {
    const seasonId = team.sportId === data.sportId ? data.seasonId : data.sports.find((sport) => sport.id === team.sportId)?.currentSeasonId;
    return new Set(data.teamRosters.filter((row) => row.teamId === team.id && row.seasonId === seasonId && !row.hasLeft).map((row) => row.playerId));
  };
  const covered = new Set(data.teams.filter((team) => linked.has(team.id)).flatMap((team) => [...membersOf(team)]));
  const outside = data.rosterPlayerIds.filter((playerId) => !covered.has(playerId));
  return data.teams.filter((team) => team.isActive && !linked.has(team.id)).flatMap((team) => {
    const members = membersOf(team);
    const playerIds = outside.filter((playerId) => members.has(playerId));
    return playerIds.length > 0 ? [{ teamId: team.id, playerIds }] : [];
  });
}
