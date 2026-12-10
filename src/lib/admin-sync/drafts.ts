// The admin's answer to one card as the browser holds and sends it: plain data, nothing checked yet. The server turns it
// into a `Choice` (admin-input/sync-answers.ts), which also checks it. Pure.
import type { PersonStatus } from "@/lib/club-labels";

/** Status a new person starts with: a name read from a protocol is not yet known to be the club's. */
export const DEFAULT_NEW_PERSON_STATUS: PersonStatus = "external";
/** A name read from the roster of our own entry is our player. */
export const OWN_ROSTER_NEW_STATUS: PersonStatus = "active";

export type AnswerDraft =
  | { kind: "player"; playerId: number }
  /** `birthdate` as typed, "DD.MM.GGGG."; the server turns it into the stored date. */
  | { kind: "newPlayer"; name: string; birthdate: string; status: PersonStatus; approximateDate: boolean }
  | { kind: "staff"; staffId: number }
  | { kind: "newStaff"; name: string; status: PersonStatus }
  | { kind: "side"; side: "home" | "away" | null; playerId: number | null }
  | { kind: "opponent"; opponentId: number }
  | { kind: "newOpponent" }
  | { kind: "entry"; entryId: number }
  | { kind: "venue"; venueId: number }
  | { kind: "newVenue" }
  | { kind: "team"; externalId: string }
  | { kind: "sameGame"; gameId: number }
  /** "No, it is another game" and the new-game questions; `time` as typed ("HH:MM"). */
  | { kind: "newGame"; sourceId?: number; time?: string; venueId?: number }
  | { kind: "cancelGame" }
  | { kind: "unlinkGame" };

/** What the admin has entered on a card, with the version of the card it was entered on. */
export type Held<Value> = { value: Value; version: string };
export type HeldMap<Value> = Record<number, Held<Value>>;

export function hold<Value>(map: HeldMap<Value>, proposalId: number, version: string, value: Value | null): HeldMap<Value> {
  const next = { ...map };
  delete next[proposalId];
  return value === null ? next : { ...next, [proposalId]: { value, version } };
}

/** The entry of a card, only while the card is still the version it was entered on: a changed card starts empty. */
export function liveValue<Value>(map: HeldMap<Value>, card: { proposalId: number; version: string }): Value | null {
  const held = map[card.proposalId];
  return held !== undefined && held.version === card.version ? held.value : null;
}

/** After a saved batch: only the answered cards lose their entries; the others keep theirs. */
export function dropAnswered<Value>(map: HeldMap<Value>, answered: readonly number[]): HeldMap<Value> {
  return Object.fromEntries(Object.entries(map).filter(([id]) => !answered.includes(Number(id)))) as HeldMap<Value>;
}

/** Cards that must say «novecojis»: those the refused answer named, that are still shown and no longer as they were entered. */
export function staleCards(
  cards: readonly { proposalId: number; version: string }[], held: HeldMap<unknown>, staleIds: readonly number[],
): number[] {
  return cards.filter((card) => staleIds.includes(card.proposalId) || (held[card.proposalId] !== undefined && held[card.proposalId].version !== card.version))
    .map((card) => card.proposalId);
}
