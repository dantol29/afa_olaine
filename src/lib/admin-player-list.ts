import type { PersonStatus } from "@/lib/club-labels";
import { isPersonStatus } from "@/lib/club-labels";
import { namesakes, playersWithoutTeam } from "@/lib/rules/warnings";

// Filters of the Spēlētāji list (status, shown / hidden, "bez komandas", sport, team) and the namesake mark. Pure, so
// the page and the tests share it. "Bez komandas" is the Sākums hint's rule (playersWithoutTeam): an active player in
// no team of a current season; the status filter narrows it further. Sport and team look at every season, so a past
// player of a team is found by it as well.

export type PlayerListFilters = {
  status: PersonStatus | null;
  visible: boolean | null;
  withoutTeam: boolean;
  sportId: number | null;
  teamId: number | null;
};

type ListPlayer = { id: number; name: string; status: PersonStatus; isVisible: boolean };
type ListRoster = { playerId: number; teamId: number; sportId: number; seasonId: number; hasLeft: boolean };

function positiveId(raw: string | undefined): number | null {
  const value = Number(raw);
  return raw && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** Filters from the list's address (?statuss=former&redzams=0&bez=1&sports=2&komanda=5); anything unknown is "all". */
export function parsePlayerListFilters(params: Record<string, string | undefined>): PlayerListFilters {
  const status = params.statuss ?? "";
  return {
    status: isPersonStatus(status) ? status : null,
    visible: params.redzams === "1" ? true : params.redzams === "0" ? false : null,
    withoutTeam: params.bez === "1",
    sportId: positiveId(params.sports),
    teamId: positiveId(params.komanda),
  };
}

/** The players the filters keep, in the given order, each with whether another player has the same name. */
export function filterPlayerList<P extends ListPlayer>(
  allPlayers: readonly P[],
  rosters: readonly ListRoster[],
  filters: PlayerListFilters,
  currentSeasonIds: ReadonlySet<number>,
): (P & { hasNamesake: boolean })[] {
  const withNamesake = new Set(namesakes(allPlayers).flat().map((player) => player.id));
  const withoutTeam = new Set(playersWithoutTeam(allPlayers, rosters, currentSeasonIds).map((player) => player.id));
  const inSport = (playerId: number) => rosters.some((roster) => roster.playerId === playerId && roster.sportId === filters.sportId);
  const inTeam = (playerId: number) => rosters.some((roster) => roster.playerId === playerId && roster.teamId === filters.teamId);

  return allPlayers
    .filter((player) =>
      (filters.status === null || player.status === filters.status) &&
      (filters.visible === null || player.isVisible === filters.visible) &&
      (!filters.withoutTeam || withoutTeam.has(player.id)) &&
      (filters.sportId === null || inSport(player.id)) &&
      (filters.teamId === null || inTeam(player.id)))
    .map((player) => ({ ...player, hasNamesake: withNamesake.has(player.id) }));
}
