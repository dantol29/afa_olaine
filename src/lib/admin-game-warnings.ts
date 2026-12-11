import type { gameEvents, gameLineups, games } from "@/db/schema";
import { eventPlayersOutsideLineup, eventSideMismatches, goalCountMismatches } from "@/lib/rules/warnings";

// The warnings on one game's card, worded for the admin. Nothing is stored: the card computes them from the rows it has
// just read, with the same rules the admin home uses (src/lib/rules/warnings.ts). They advise and never block a save.

type Game = typeof games.$inferSelect;
type GameEvent = typeof gameEvents.$inferSelect;
type GameLineup = typeof gameLineups.$inferSelect;

const SIDE_LABELS = { home: "saimnieku", away: "viesu" } as const;

export type GameWarning = { key: string; text: string };

export function gameWarnings(input: {
  game: Pick<Game, "id" | "status" | "homeScore" | "awayScore">;
  events: readonly GameEvent[];
  lineups: readonly GameLineup[];
  playerName: (playerId: number) => string;
  /** Titles of the games and events that get in the way at the venue, already worded. */
  clashes: readonly string[];
  /** The other games one of the sides has at the same time, already worded. */
  teamClashes?: readonly string[];
}): GameWarning[] {
  const { game, events, lineups, playerName } = input;
  const warnings: GameWarning[] = [];

  // A technical game and a game without a score are left out by the rule: a children's game has goals and no score.
  for (const mismatch of goalCountMismatches([game], events)) {
    warnings.push({
      key: "goals",
      text: `Protokolā vārti ${mismatch.feed.home}:${mismatch.feed.away}, rezultāts ${mismatch.score.home}:${mismatch.score.away}.`,
    });
  }
  for (const missing of eventPlayersOutsideLineup(events, lineups)) {
    warnings.push({ key: `outside-${missing.eventId}-${missing.playerId}`, text: `${playerName(missing.playerId)} ir notikumos, bet nav spēles sastāvā.` });
  }
  for (const mismatch of eventSideMismatches(events, lineups)) {
    warnings.push({
      key: `side-${mismatch.eventId}-${mismatch.playerId}`,
      text: `${playerName(mismatch.playerId)}: notikums ir pie ${SIDE_LABELS[mismatch.eventSide]}, bet sastāvā spēlētājs ir pie ${SIDE_LABELS[mismatch.lineupSide]}.`,
    });
  }
  for (const [index, clash] of input.clashes.entries()) {
    warnings.push({ key: `venue-${index}`, text: `Vieta šajā laikā ir aizņemta: ${clash}.` });
  }
  for (const [index, clash] of (input.teamClashes ?? []).entries()) {
    warnings.push({ key: `team-${index}`, text: `Komandai tajā pašā laikā ir vēl viena spēle: ${clash}.` });
  }
  return warnings;
}
