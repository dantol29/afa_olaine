import { compareSeasonsFreshestFirst } from "@/lib/rules/player-display";

// The season selector of Komandas → Sastāvs. Seasons of the team's sport, freshest first. The current season is the
// default; a season fresher than the current one is a draft (being filled before it is made current) and is marked.
// A sport without a current season opens on its freshest season.

type Season = { id: number; name: string; sortOrder: number | null };

export type RosterSeasonChoice = Season & { isCurrent: boolean; isDraft: boolean };

export function rosterSeasonChoices(sportSeasons: readonly Season[], currentSeasonId: number | null): RosterSeasonChoice[] {
  const ordered = [...sportSeasons].sort(compareSeasonsFreshestFirst);
  const currentIndex = ordered.findIndex((season) => season.id === currentSeasonId);
  return ordered.map((season, index) => ({
    ...season,
    isCurrent: index === currentIndex,
    isDraft: currentIndex > 0 && index < currentIndex,
  }));
}

/** The season the tab shows: the one asked for if it is of this sport, else the current one, else the freshest. */
export function pickRosterSeason(choices: readonly RosterSeasonChoice[], requestedId: number | null): RosterSeasonChoice | null {
  return choices.find((season) => season.id === requestedId)
    ?? choices.find((season) => season.isCurrent)
    ?? choices[0]
    ?? null;
}
