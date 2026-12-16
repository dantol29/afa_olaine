import { canonicalJson } from "@/lib/sync/keys";

// The stored copy of the opponent's half of one protocol page (table opponent_protocols, column data). A record is
// used only while it still speaks about the game's opponent and the link's page: nothing is deleted when those change,
// the record is simply not usable and the sync reads the page again.

export const OPPONENT_PROTOCOL_VERSION = 1;

export type OpponentPlayer = {
  name: string;
  /** The source's own number of the person; LFF lineups usually give none. */
  personId: string | null;
  number: number | null;
  isStarter: boolean | null;
  isCaptain: boolean;
  isGoalkeeper: boolean;
  order: number;
};
export type OpponentCoach = { name: string; role: string | null; order: number };
export type OpponentProtocolData = {
  version: typeof OPPONENT_PROTOCOL_VERSION;
  opponentId: number;
  externalId: string;
  url: string;
  players: OpponentPlayer[];
  coaches: OpponentCoach[];
};
export type OpponentProtocolKey = { opponentId: number | null; externalId: string | null; url: string | null };

/** The only way the data is written, so stored texts can be compared. */
export const serializeOpponentProtocol = (data: OpponentProtocolData) => canonicalJson(data);

export function parseOpponentProtocol(text: string | null): OpponentProtocolData | null {
  if (!text) return null;
  try {
    const data = JSON.parse(text) as Partial<OpponentProtocolData> | null;
    if (!data || data.version !== OPPONENT_PROTOCOL_VERSION || typeof data.opponentId !== "number") return null;
    return Array.isArray(data.players) && Array.isArray(data.coaches) ? data as OpponentProtocolData : null;
  } catch {
    return null;
  }
}

/** A game has at most one opponent (games_our_side). */
export const gameOpponentId = (game: { homeOpponentId: number | null; awayOpponentId: number | null }) =>
  game.homeOpponentId ?? game.awayOpponentId;

export function usableOpponentProtocol(row: { data: string | null } | null, key: OpponentProtocolKey): OpponentProtocolData | null {
  const data = row ? parseOpponentProtocol(row.data) : null;
  if (!data) return null;
  return data.opponentId === key.opponentId && data.externalId === key.externalId && data.url === key.url ? data : null;
}

export const hasPeople = (data: Pick<OpponentProtocolData, "players" | "coaches">) => data.players.length + data.coaches.length > 0;
