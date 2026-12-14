// Which number, position and photo of a player the site shows. Numbers and positions never borrow from another level
// (an empty roster number stays empty on the team page); only the photo does, because it shows the same person.
// - Team page: number and position from the roster row; photo from the roster row, otherwise the main photo.
// - Profile: main number and position; main photo, otherwise the freshest roster photo (rosterPhotoOrder).
import type { players, seasons, sports, teamRosters, teams } from "@/db/schema";
import { compareLatvian } from "@/lib/ordering";

type Player = typeof players.$inferSelect;
type TeamRoster = typeof teamRosters.$inferSelect;
type Season = typeof seasons.$inferSelect;
type Team = typeof teams.$inferSelect;
type Sport = typeof sports.$inferSelect;

export type ShownPlayerDetails = { number: number | null; position: string | null; photoId: number | null };

/** The mark of a visible former player, in the profile and in the site search (plan §6, hidden and former). */
export const FORMER_PLAYER_NOTE = "Bijušais spēlētājs";

/** Sports in the order their roster photos are preferred; other sports follow, by key. */
const SPORT_PHOTO_ORDER: readonly string[] = ["football", "futsal"];

export function rosterCardDetails(
  roster: Pick<TeamRoster, "number" | "position" | "photoId">,
  player: Pick<Player, "photoId">,
): ShownPlayerDetails {
  return { number: roster.number, position: roster.position, photoId: roster.photoId ?? player.photoId };
}

export type ProfileRoster = Pick<TeamRoster, "photoId"> & {
  season: Pick<Season, "id" | "name" | "sortOrder">;
  sportKey: Sport["key"];
  team: Pick<Team, "id" | "name" | "sort">;
};

function sportRank(key: string): number {
  const index = SPORT_PHOTO_ORDER.indexOf(key);
  return index === -1 ? SPORT_PHOTO_ORDER.length : index;
}

/** Freshest season first: filled sort_order descending, then seasons without it; then name descending, then the
 *  record number descending — never the date the rows were typed in, so a season entered afterwards does not win. */
export function compareSeasonsFreshestFirst(a: ProfileRoster["season"], b: ProfileRoster["season"]): number {
  if (a.sortOrder !== null && b.sortOrder !== null && a.sortOrder !== b.sortOrder) return b.sortOrder - a.sortOrder;
  if ((a.sortOrder === null) !== (b.sortOrder === null)) return a.sortOrder === null ? 1 : -1;
  return compareLatvian(b.name, a.name) || b.id - a.id;
}

/** Order in which roster photos stand in for a missing main photo: current seasons before past ones; football
 *  before futsal; inside a sport the freshest season; two rosters of one season by team order, then team name. */
export function rosterPhotoOrder(rosters: readonly ProfileRoster[], currentSeasonIds: ReadonlySet<number>): ProfileRoster[] {
  return [...rosters].sort(
    (a, b) =>
      Number(!currentSeasonIds.has(a.season.id)) - Number(!currentSeasonIds.has(b.season.id)) ||
      sportRank(a.sportKey) - sportRank(b.sportKey) ||
      compareLatvian(a.sportKey, b.sportKey) ||
      compareSeasonsFreshestFirst(a.season, b.season) ||
      a.team.sort - b.team.sort ||
      compareLatvian(a.team.name, b.team.name) ||
      a.team.id - b.team.id,
  );
}

/** The photo a profile shows: the main photo, otherwise the freshest roster photo. The profile, the sitemap and the
 *  site search all use it, so a person looks the same wherever they are listed. */
export function profilePhotoId(
  player: Pick<Player, "photoId">,
  rosters: readonly ProfileRoster[],
  currentSeasonIds: ReadonlySet<number>,
): number | null {
  return player.photoId
    ?? rosterPhotoOrder(rosters.filter((roster) => roster.photoId !== null), currentSeasonIds)[0]?.photoId
    ?? null;
}

export function profileDetails(
  player: Pick<Player, "number" | "position" | "photoId">,
  rosters: readonly ProfileRoster[],
  currentSeasonIds: ReadonlySet<number>,
): ShownPlayerDetails {
  return { number: player.number, position: player.position, photoId: profilePhotoId(player, rosters, currentSeasonIds) };
}
