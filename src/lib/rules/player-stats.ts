// A player's statistics come from the event feed; no totals are stored. Goals are goals, penalty goals and 10 m
// penalty goals by the player (own goals are not the player's, assists are not goals). Only normal and technical games
// count; cancelled and postponed ones keep their events but are left out until they are normal again. A technical
// game counts its real events only: no goals are invented for the awarded score. Friendlies stay in the protocol but
// not in the statistics.
import type { gameEvents, games } from "@/db/schema";

type Game = typeof games.$inferSelect;
type GameEvent = typeof gameEvents.$inferSelect;

export const PLAYER_GOAL_KINDS: ReadonlySet<GameEvent["kind"]> = new Set(["goal", "penalty_goal", "penalty_goal_10m"]);
const COUNTED_STATUSES: ReadonlySet<Game["status"]> = new Set(["normal", "technical"]);

/** A game as statistics see it; `isFriendly` comes from the championship of the game's entries. */
export type StatisticsGame = Pick<Game, "id" | "status"> & { isFriendly: boolean };
export type StatisticsEvent = Pick<GameEvent, "gameId" | "kind" | "playerId">;

export function countsForStatistics(game: StatisticsGame): boolean {
  return COUNTED_STATUSES.has(game.status) && !game.isFriendly;
}

/** Goals of every player with at least one, over the games passed (the profile passes the current seasons' games). An event of a game not in `allGames` is not
 *  counted: the caller passes the games the events belong to. */
export function goalsByPlayer(
  events: readonly StatisticsEvent[],
  allGames: readonly StatisticsGame[],
): Map<number, number> {
  const counted = new Set(allGames.filter(countsForStatistics).map((game) => game.id));
  const goals = new Map<number, number>();
  for (const event of events) {
    if (event.playerId === null || !PLAYER_GOAL_KINDS.has(event.kind) || !counted.has(event.gameId)) continue;
    goals.set(event.playerId, (goals.get(event.playerId) ?? 0) + 1);
  }
  return goals;
}

/** Goals of one player (the "Gūtie vārti" tile in the profile, shown even when zero). */
export function playerGoals(
  playerId: number,
  events: readonly StatisticsEvent[],
  allGames: readonly StatisticsGame[],
): number {
  return goalsByPlayer(events, allGames).get(playerId) ?? 0;
}
