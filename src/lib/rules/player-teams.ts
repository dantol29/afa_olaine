// The teams of a player's "Komanda" tile: the teams of this season's rosters (not left) plus the teams the player
// scored for this season, active ones only. A goal belongs to the entry of the side it was scored on, not to the first
// entry of the game: in a game of two of our own entries the guests' scorer plays for the guests. When the goal cannot
// be put on one team (the entry has several), every active team of that entry is shown. Goals are the ones the goals
// tile counts, so the two tiles never disagree.
import { compareLatvian, compareTeamOrder } from "@/lib/ordering";
import { countsForStatistics, PLAYER_GOAL_KINDS, type StatisticsEvent, type StatisticsGame } from "@/lib/rules/player-stats";

export type PlayerTeamCandidate = { id: number; name: string; sort: number; sport: string; sportId: number; isActive: boolean };
export type PlayerRosterRow = { teamId: number; seasonId: number; hasLeft: boolean };
export type PlayerGoalEvent = StatisticsEvent & { side: "home" | "away" };
/** A game with its championship's season and sport, and our entry on each side (null: an opponent). */
export type PlayerGoalGame = StatisticsGame & { seasonId: number; sportId: number; homeEntryId: number | null; awayEntryId: number | null };

export function playerTeams(input: {
  playerId: number;
  currentSeasonIds: ReadonlySet<number>;
  rosters: readonly PlayerRosterRow[];
  events: readonly PlayerGoalEvent[];
  games: readonly PlayerGoalGame[];
  /** Teams of each entry the games name. */
  entryTeamIds: ReadonlyMap<number, readonly number[]>;
  teams: ReadonlyMap<number, PlayerTeamCandidate>;
}): PlayerTeamCandidate[] {
  const found = new Map<number, PlayerTeamCandidate>();
  const add = (teamId: number, sportId?: number) => {
    const team = input.teams.get(teamId);
    if (team?.isActive && (sportId === undefined || team.sportId === sportId)) found.set(team.id, team);
  };

  for (const roster of input.rosters) {
    if (!roster.hasLeft && input.currentSeasonIds.has(roster.seasonId)) add(roster.teamId);
  }

  const gamesById = new Map(input.games.map((game) => [game.id, game]));
  for (const event of input.events) {
    const game = gamesById.get(event.gameId);
    if (event.playerId !== input.playerId || !PLAYER_GOAL_KINDS.has(event.kind) || !game) continue;
    if (!countsForStatistics(game) || !input.currentSeasonIds.has(game.seasonId)) continue;
    const entryId = event.side === "home" ? game.homeEntryId : game.awayEntryId;
    if (entryId === null) continue;
    for (const teamId of input.entryTeamIds.get(entryId) ?? []) add(teamId, game.sportId);
  }

  return [...found.values()].sort((a, b) => compareLatvian(a.sport, b.sport) || compareTeamOrder(a, b));
}
