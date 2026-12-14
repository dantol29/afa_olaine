// The current season of a sport. The site asks only this function, so a later "look at the site as in the next
// season" needs a change in one place. Empty while the sport is being prepared: blocks that need it are not shown.
import type { sports } from "@/db/schema";

type Sport = typeof sports.$inferSelect;

export function currentSeasonId(sport: Pick<Sport, "currentSeasonId">): number | null {
  return sport.currentSeasonId;
}

/** The current season of every sport that has one, for rules that look across sports (profile photo). */
export function currentSeasonIds(allSports: readonly Pick<Sport, "currentSeasonId">[]): Set<number> {
  const ids = new Set<number>();
  for (const sport of allSports) {
    const id = currentSeasonId(sport);
    if (id !== null) ids.add(id);
  }
  return ids;
}

const FIRST_SORT_ORDER = 1;

/** The order of a new season of a sport: it must stand freshest, and an empty order would put it behind every filled one. */
export function nextSeasonSortOrder(sportSeasons: readonly { sortOrder: number | null }[]): number {
  const filled = sportSeasons.flatMap((season) => (season.sortOrder === null ? [] : [season.sortOrder]));
  return filled.length > 0 ? Math.max(...filled) + 1 : FIRST_SORT_ORDER;
}
