// A player's part in one game, in three levels:
// - "in the protocol": the player is in the game's lineup;
// - "took the field": a starter, or came on as a substitute; unknown when the source did not split starters and
//   substitutes (children's games);
// - minutes: only with complete data — starters known, every substitution and sending-off of the player with a
//   minute, and the regulation known; otherwise unknown, never a guessed 90 or 0. With extra time a player's minutes
//   are unknown, because its length is not stored. The calendar length of a game (time.ts) is not used here.
import type { gameEvents, gameLineups } from "@/db/schema";

import type { Regulation } from "@/lib/rules/time";

type GameEvent = typeof gameEvents.$inferSelect;
type GameLineup = typeof gameLineups.$inferSelect;

/** Kinds that end a player's time on the field. */
const SENDING_OFF_KINDS: ReadonlySet<GameEvent["kind"]> = new Set(["red", "second_yellow"]);

export type ParticipationLineupRow = Pick<GameLineup, "playerId" | "isStarter">;
export type ParticipationEvent = Pick<GameEvent, "kind" | "playerId" | "secondPlayerId" | "minute" | "sequence">;

export type Participation = {
  inProtocol: boolean;
  /** Null: not known (starters and substitutes not split, or the player is not in the protocol). */
  tookField: boolean | null;
  /** Null: not known. */
  minutes: number | null;
};

type Change = { on: boolean; sendingOff: boolean; minute: number | null; sequence: number | null };

/** The player's substitutions and sendings-off. In a substitution the player is the one coming on and the second
 *  player the one going off. */
function changesOf(playerId: number, events: readonly ParticipationEvent[]): Change[] {
  const changes: Change[] = [];
  for (const event of events) {
    if (event.kind === "substitution" && event.playerId === playerId) {
      changes.push({ on: true, sendingOff: false, minute: event.minute, sequence: event.sequence });
    } else if (event.kind === "substitution" && event.secondPlayerId === playerId) {
      changes.push({ on: false, sendingOff: false, minute: event.minute, sequence: event.sequence });
    } else if (SENDING_OFF_KINDS.has(event.kind) && event.playerId === playerId) {
      changes.push({ on: false, sendingOff: true, minute: event.minute, sequence: event.sequence });
    }
  }
  return changes;
}

/** Minutes on the field from complete data, or null when anything needed is missing or contradicts itself. */
function minutesPlayed(isStarter: boolean, changes: readonly Change[], regulation: Regulation): number | null {
  if (changes.some((change) => change.minute === null)) return null;
  const length = regulation.periods * regulation.periodMinutes;
  const clamp = (minute: number) => Math.min(Math.max(minute, 0), length);
  const ordered = [...changes].sort(
    (a, b) => (a.minute ?? 0) - (b.minute ?? 0) || (a.sequence ?? 0) - (b.sequence ?? 0),
  );

  let total = 0;
  let onSince: number | null = isStarter ? 0 : null;
  for (const change of ordered) {
    const minute = clamp(change.minute ?? 0);
    if (change.on) {
      // Coming on while already on the field: the data contradicts itself.
      if (onSince !== null) return null;
      onSince = minute;
    } else if (onSince !== null) {
      total += minute - onSince;
      onSince = null;
    } else if (!change.sendingOff) {
      // Going off without being on: contradiction. A card shown on the bench changes nothing.
      return null;
    }
  }
  if (onSince !== null) total += length - onSince;
  return total;
}

export function playerParticipation(input: {
  playerId: number;
  lineup: readonly ParticipationLineupRow[];
  events: readonly ParticipationEvent[];
  /** From gameRegulation(game, championship). */
  regulation: Regulation | null;
  extraTime: boolean;
}): Participation {
  const row = input.lineup.find((line) => line.playerId === input.playerId);
  if (!row) return { inProtocol: false, tookField: null, minutes: null };
  if (row.isStarter === null) return { inProtocol: true, tookField: null, minutes: null };

  const changes = changesOf(input.playerId, input.events);
  const tookField = row.isStarter || changes.some((change) => change.on);
  const minutes = input.regulation && !input.extraTime ? minutesPlayed(row.isStarter, changes, input.regulation) : null;
  return { inProtocol: true, tookField, minutes };
}
