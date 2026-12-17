import type { SeasonChoice } from "@/lib/admin-season-stats";

/** The season the address asks for; without one the season on the site, else the freshest, of the first sport. */
export function chosenSeason(choices: readonly SeasonChoice[], asked: unknown): SeasonChoice | undefined {
  return choices.find((season) => String(season.id) === asked) ?? defaultSeason(choices, choices[0]?.sportId);
}

export function defaultSeason(choices: readonly SeasonChoice[], sportId: number | undefined) {
  const own = choices.filter((season) => season.sportId === sportId);
  return own.find((season) => season.isCurrent) ?? own[0];
}
