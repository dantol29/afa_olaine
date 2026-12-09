// Public addresses of players, staff and teams: one place, so pages, search and the sitemap spell them the same way.
// Pure, so server pages and client components share it.
import { TEAM_FILTER_PARAM } from "@/lib/url-state";

export const FOOTBALL_SPORT_KEY = "football";
export const FUTSAL_SPORT_KEY = "futsal";

/** Where the main football team lives; it has no `?komanda=` address. */
export const MAIN_TEAM_PATH = "/komanda";
const ACADEMY_PATH = "/akademija";
const FUTSAL_PATH = "/futzals";

export function playerProfilePath(id: number): string {
  return `/speletaji/${id}`;
}

export function staffProfilePath(id: number): string {
  return `/vadiba/${id}`;
}

/** A team's one address: the main football team is /komanda; every other team is selected on its section page. The
 *  main futsal team is not singled out. */
export function teamPagePath(team: { id: number; sportKey: string; isMainFootballTeam: boolean }): string {
  if (team.sportKey === FUTSAL_SPORT_KEY) return `${FUTSAL_PATH}?${TEAM_FILTER_PARAM}=${team.id}`;
  return team.isMainFootballTeam ? MAIN_TEAM_PATH : `${ACADEMY_PATH}?${TEAM_FILTER_PARAM}=${team.id}`;
}
