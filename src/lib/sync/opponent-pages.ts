import { isNamed } from "@/lib/game-page";
import {
  gameOpponentId, hasPeople, OPPONENT_PROTOCOL_VERSION, serializeOpponentProtocol, usableOpponentProtocol,
  type OpponentProtocolData,
} from "@/lib/opponent-protocol";
import { observationsOf } from "@/lib/sync/group";
import { hasStoredProtocol } from "@/lib/sync/solve/protocol";
import type { ConnectionRead, Observation, SyncSnapshot } from "@/lib/sync/types";

// The opponents' lineups and coaches of the pages a run read. Pure. It works on the pages as read, not on the run's
// game groups, and nothing here takes part in the decisions about our own protocol.

export type OpponentPage = { sourceId: number; externalId: string; url: string; read: boolean; observation: Observation };

/** Every LFF protocol page of the run that was asked for, read or not. Viola pages have no lineups or coaches. */
export function collectOpponentPages(reads: readonly ConnectionRead[], snapshot: SyncSnapshot): OpponentPage[] {
  const pages: OpponentPage[] = [];
  for (const read of reads) {
    if (read.state !== "read") continue;
    const conn = snapshot.connections.find((candidate) => candidate.sourceId === read.sourceId);
    if (!conn || conn.type !== "lff") continue;
    for (const observation of observationsOf(read, conn, snapshot)) {
      const { externalId, protocolUrl, protocol } = observation.game;
      if (externalId === null || protocolUrl === null || protocol.kind === "skipped") continue;
      pages.push({ sourceId: read.sourceId, externalId, url: protocolUrl, read: protocol.kind === "read", observation });
    }
  }
  return pages.sort((a, b) => a.sourceId - b.sourceId || a.externalId.localeCompare(b.externalId));
}

/** A page read only for the opponent is asked for at most once in this time, whatever came of it. */
export const OPPONENT_RETRY_MS = 24 * 60 * 60 * 1000;
/** How many such pages one run asks for: a page can take 25 s, and the run's right to write lasts an hour. */
export const MAX_OPPONENT_BACKFILL_PAGES = 20;

export type OpponentAttempt = { data: string | null; triedAt: number };
export const opponentAttemptKey = (sourceId: number, externalId: string) => `${sourceId}|${externalId}`;

/**
 * The protocol pages to read only for the opponent, by connection: games already loaded with our protocol whose record
 * of the opponent is missing or no longer usable. The pages the run reads anyway (`wanted`) are not among them. Never
 * tried first, then the longest untried.
 */
export function opponentBackfill(
  reads: readonly ConnectionRead[], snapshot: SyncSnapshot, wanted: ReadonlyMap<number, ReadonlySet<string>>,
  attempts: ReadonlyMap<string, OpponentAttempt>, eligible: (sourceId: number) => boolean, now: number,
  limit = MAX_OPPONENT_BACKFILL_PAGES,
): Map<number, Set<string>> {
  const candidates: { sourceId: number; externalId: string; url: string; triedAt: number }[] = [];
  for (const read of reads) {
    if (read.state !== "read" || !eligible(read.sourceId)) continue;
    const conn = snapshot.connections.find((candidate) => candidate.sourceId === read.sourceId);
    if (!conn || conn.type !== "lff") continue;
    for (const { game } of observationsOf(read, conn, snapshot)) {
      const { externalId, protocolUrl: url } = game;
      if (externalId === null || url === null || wanted.get(read.sourceId)?.has(url)) continue;
      const known = snapshot.games.find((candidate) => candidate.links.some((link) => link.sourceId === read.sourceId && link.externalId === externalId));
      // Another address on the link: the write would refuse it, and the attempt would not be recorded.
      if (!known || known.links.find((link) => link.sourceId === read.sourceId)?.url !== url) continue;
      const opponentId = gameOpponentId(known.row);
      if (opponentId === null || !hasStoredProtocol(known.protocol)) continue;
      const attempt = attempts.get(opponentAttemptKey(read.sourceId, externalId));
      if (attempt && (now - attempt.triedAt < OPPONENT_RETRY_MS || usableOpponentProtocol(attempt, { opponentId, externalId, url }))) continue;
      candidates.push({ sourceId: read.sourceId, externalId, url, triedAt: attempt?.triedAt ?? 0 });
    }
  }
  candidates.sort((a, b) => a.triedAt - b.triedAt || a.sourceId - b.sourceId || a.externalId.localeCompare(b.externalId));
  const chosen = new Map<number, Set<string>>();
  for (const { sourceId, url } of candidates.slice(0, limit)) chosen.set(sourceId, (chosen.get(sourceId) ?? new Set()).add(url));
  return chosen;
}

export type GameSideColumns = {
  homeEntryId: number | null; awayEntryId: number | null; homeOpponentId: number | null; awayOpponentId: number | null;
};

/**
 * The opponent's half of the page, only when the page's two sides are this connection's entry and the game's own
 * opponent. The half is chosen by the sides as the page lists them, so a swapped game needs no flipping.
 */
export function opponentHalf(observation: Observation, game: GameSideColumns, entryId: number):
  Pick<OpponentProtocolData, "opponentId" | "players" | "coaches"> | null {
  const opponentId = gameOpponentId(game);
  const { protocol } = observation.game;
  if (opponentId === null || protocol.kind !== "read") return null;
  const { sides } = observation;
  const index = ([0, 1] as const).find((at) => {
    const own = sides[1 - at];
    const other = sides[at];
    return other.kind === "opponent" && other.opponentId === opponentId && own.kind === "entry" && own.entryId === entryId;
  });
  if (index === undefined) return null;
  const half = index === 0 ? "home" : "away";
  const inOrder = <T extends { side: string; sequence: number }>(rows: readonly T[]) =>
    rows.filter((row) => row.side === half).sort((a, b) => a.sequence - b.sequence);
  return {
    opponentId,
    players: inOrder(protocol.protocol.lineups ?? []).map((row, order) => ({
      name: row.person.name, personId: row.person.personId, number: row.number,
      isStarter: row.isStarter, isCaptain: row.isCaptain, isGoalkeeper: row.isGoalkeeper, order,
    })),
    coaches: inOrder(protocol.protocol.coaches).filter((row) => isNamed(row.name)).map((row, order) => ({ name: row.name, role: row.roleText, order })),
  };
}

export type StoredOpponentPage = { data: string | null; triedAt: number; readAt: number | null };
export type OpponentWrite =
  | { kind: "none" }
  | { kind: "insert"; values: { data: string | null; triedAt: number; readAt: number | null; createdAt: number } }
  | { kind: "update"; set: { data?: string; triedAt: number; readAt?: number } };

/**
 * What to write for one page. `half` null: the page was not read, or its teams are not the game's: only the attempt is
 * recorded; so it is for an empty read over usable people, which keeps them. Unchanged data writes nothing (`readAt`
 * stays the time the stored data was read).
 */
export function decideOpponentWrite(
  row: StoredOpponentPage | null, half: ReturnType<typeof opponentHalf>, page: Pick<OpponentPage, "externalId" | "url">, now: number,
): OpponentWrite {
  if (!half) {
    return row ? { kind: "update", set: { triedAt: now } } : { kind: "insert", values: { data: null, triedAt: now, readAt: null, createdAt: now } };
  }
  const next: OpponentProtocolData = { version: OPPONENT_PROTOCOL_VERSION, ...half, externalId: page.externalId, url: page.url };
  const data = serializeOpponentProtocol(next);
  if (!row) return { kind: "insert", values: { data, triedAt: now, readAt: now, createdAt: now } };
  if (data === row.data) return { kind: "none" };
  const stored = usableOpponentProtocol(row, next);
  if (stored && hasPeople(stored) && !hasPeople(next)) return { kind: "update", set: { triedAt: now } };
  return { kind: "update", set: { data, triedAt: now, readAt: now } };
}
