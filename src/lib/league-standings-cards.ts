type RankedTeam = { pos: number };
type MarkedTeam = { isOurs: boolean };

/** Sorts live standings into the compact ranking-card order. */
export function leagueCardRows<T extends RankedTeam>(standings: T[], limit = standings.length): T[] {
  return [...standings].sort((first, second) => first.pos - second.pos).slice(0, limit);
}

/** Finds the card where the compact rail should initially be positioned: our entry's row (required change 4). */
export function initialStandingCardIndex<T extends MarkedTeam>(standings: T[]): number {
  const ourIndex = standings.findIndex((team) => team.isOurs);
  return ourIndex === -1 ? 0 : ourIndex;
}
