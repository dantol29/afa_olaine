// Which connections take part in a run, and which protocol pages it needs. Shared by the run (pipeline.ts) and the
// check of one source on screen (preview/), so both decide on the same ground. Pure.
import { groupObservations } from "@/lib/sync/group";
import { buildRunContext } from "@/lib/sync/plan";
import { hasOpenReread, needsProtocolRead } from "@/lib/sync/solve/protocol";
import type { Connection, ConnectionRead, ObservedGame, SyncSnapshot } from "@/lib/sync/types";

/** The connections the schedule and «Palaist ielādi tagad» read. */
export const isInScheduledRun = (conn: Pick<Connection, "enabled" | "scheduled">) => conn.enabled && conn.scheduled;

/**
 * The snapshot as one run sees it: only the connections it can count on give consent to a change, are asked about a
 * game gone from their list, and so on. Those are the scheduled ones and, in a run by hand, the connections it is for.
 * A connection read only by hand would otherwise hold back every game it shares: no scheduled run ever reads it.
 */
export function forRun(snapshot: SyncSnapshot, byHandSourceIds: readonly number[]): SyncSnapshot {
  return {
    ...snapshot,
    connections: snapshot.connections.map((conn) => ({
      ...conn, enabled: conn.enabled && (conn.scheduled || byHandSourceIds.includes(conn.sourceId)),
    })),
  };
}

/** Which protocol pages each connection reads: decided per group against the snapshot (solve/protocol.ts). */
export function wantedProtocols(reads: readonly ConnectionRead[], snapshot: SyncSnapshot, now: number): Map<number, Set<string>> {
  const groups = groupObservations(reads, snapshot, buildRunContext(reads, snapshot));
  const wanted = new Map<number, Set<string>>();
  for (const group of groups) {
    if (group.question) continue;
    const known = group.gameId === null ? null : snapshot.games.find((game) => game.id === group.gameId) ?? null;
    for (const { game } of group.observations) {
      const wantedAgain = known !== null && hasOpenReread(known.id, snapshot.proposals, now);
      if (game.protocolUrl === null || !(needsProtocolRead(game, known, now) || wantedAgain)) continue;
      wanted.set(game.sourceId, (wanted.get(game.sourceId) ?? new Set()).add(game.protocolUrl));
    }
  }
  return wanted;
}

/** An observation as itself, whichever way round a group turned it. */
export function observationKey(game: ObservedGame): string {
  const sides = [game.home.name, game.away.name].sort().join("|");
  return [game.sourceId, game.externalId ?? "", game.date, game.time ?? "", sides, game.protocolUrl ?? ""].join("|");
}
