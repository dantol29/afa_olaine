import "server-only";

import { buildSourcePreview, type SourcePreview } from "@/lib/sync/preview/source-preview";
import { readConnectionList } from "@/lib/sync/read";
import type { Fetcher, RequestMeasure } from "@/lib/sync/run/deps";
import { forRun } from "@/lib/sync/run-scope";
import { readConnections, readSyncSnapshot } from "@/lib/sync/snapshot";
import type { ConnectionRead } from "@/lib/sync/types";
import type { Executor } from "@/lib/write/table-keys";

// The check of one connection: its list is read from the source and set against the database. Reads only: no lock, no
// run row, no request log (its rows belong to a run), no letter, no cache reset.

export type LoadedPreview =
  | { state: "gone" }
  | { state: "error"; error: string }
  | { state: "ok"; preview: SourcePreview; read: Extract<ConnectionRead, { state: "read" }>; requests: RequestMeasure[] };

export async function loadSourcePreview(
  deps: { db: Executor; fetcher: Fetcher; now: () => number }, sourceId: number,
): Promise<LoadedPreview> {
  const [conn] = await readConnections(deps.db, [sourceId]);
  if (!conn || !conn.enabled) return { state: "gone" };
  // Kept for the run a save starts with this very read: its request log then shows how the list was read.
  const requests: RequestMeasure[] = [];
  const read = await readConnectionList(conn, deps.fetcher, (measure) => requests.push({ ...measure, startedAt: deps.now() - measure.durationMs }));
  if (read.state === "error") return { state: "error", error: read.error };
  const snapshot = forRun(await readSyncSnapshot(deps.db, {
    sourceIds: [sourceId],
    dates: [...new Set(read.games.map((game) => game.date))].sort(),
    numbers: [...new Set(read.games.flatMap((game) => (game.externalId === null ? [] : [game.externalId])))].sort(),
  }), [sourceId]);
  return { state: "ok", preview: buildSourcePreview(conn, read, snapshot, deps.now()), read, requests };
}
