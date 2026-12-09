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
