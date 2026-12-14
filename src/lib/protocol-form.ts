// What the protocol screen of a game offers, matching what the server accepts (speles/protocol-writes.ts): our players
// are picked from a list only for our side, an opponent's are typed; an own goal counts for the side it is written on
// and is scored by the other side, and has no second person.

export type EventSide = "home" | "away";

export const EVENT_KIND_LABELS: Record<string, string> = {
  goal: "Vārti", penalty_goal: "Vārti no 11 m", penalty_goal_10m: "Vārti no 10 m", own_goal: "Pašgols", missed_penalty: "Neizdevies soda sitiens",
  yellow: "Dzeltenā kartīte", second_yellow: "Otrā dzeltenā", red: "Sarkanā kartīte", substitution: "Maiņa",
};

/** The side a new event starts on: ours (the home one when both or neither are ours). */
export function defaultEventSide(homeIsOurs: boolean, awayIsOurs: boolean): EventSide {
  return !homeIsOurs && awayIsOurs ? "away" : "home";
}

type EventShape = { kind: string; side: EventSide };

/** The side the first person plays on: the line's own, except an own goal's scorer. */
const playerSide = ({ kind, side }: EventShape): EventSide => (kind === "own_goal" ? (side === "home" ? "away" : "home") : side);

/**
 * Whether the player a stored line names stays when the screen sends no choice for them (there is no list for a person
 * who is not ours, yet an old or loaded line may name one there): it does while the line still speaks of a person of
 * the same side. The screen's note and the save follow this one rule; a typed name replaces the player.
 */
export function keepsStoredPlayer(person: "player" | "second", stored: EventShape, next: EventShape): boolean {
  if (person === "player") return playerSide(stored) === playerSide(next);
  return next.kind !== "own_goal" && stored.side === next.side;
}

export function eventPeople(kind: string, side: EventSide, isOurs: Record<EventSide, boolean>) {
  const ownGoal = kind === "own_goal";
  return {
    /** The first person is picked from our list (else typed only). */
    playerFromList: isOurs[playerSide({ kind, side })],
    hasSecond: !ownGoal,
    secondFromList: !ownGoal && isOurs[side],
  };
}
