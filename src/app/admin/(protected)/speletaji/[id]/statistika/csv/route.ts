import { loadPlayerHistory } from "@/lib/admin-season-stats";
import { requireOwner } from "@/lib/admin-session";
import { respondWithCsv } from "@/lib/csv-response";
import { HISTORY_COLUMNS } from "@/lib/season-stats-export";

export const dynamic = "force-dynamic";

/** A player's history as a file, for the owner like the other statistics files. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  const playerId = Number((await params).id);
  if (!Number.isSafeInteger(playerId)) return new Response(null, { status: 404 });
  return respondWithCsv(request, `statistika-speletajs-${playerId}`, HISTORY_COLUMNS, await loadPlayerHistory(playerId));
}

/** Declared so that HEAD never falls back to GET and builds a file for nothing. */
export function HEAD() {
  return new Response(null, { status: 405, headers: { allow: "GET", "cache-control": "no-store" } });
}
