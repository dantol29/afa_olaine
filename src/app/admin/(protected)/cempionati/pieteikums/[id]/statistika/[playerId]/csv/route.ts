import { requireOwner } from "@/lib/admin-session";
import { loadEntryPlayerGames } from "@/lib/admin-season-stats";
import { loadEntryCard } from "@/lib/admin-sports-data";
import { respondWithCsv } from "@/lib/csv-response";
import { isPlayerGameSort, sortPlayerGames } from "@/lib/rules/season-stats";
import { PLAYER_GAME_COLUMNS } from "@/lib/season-stats-export";

export const dynamic = "force-dynamic";

/** One player's games of an entry as a file, for the owner only. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string; playerId: string }> }) {
  await requireOwner();
  const { id, playerId: rawPlayerId } = await params;
  const entryId = Number(id);
  const playerId = Number(rawPlayerId);
  const entry = Number.isSafeInteger(entryId) && Number.isSafeInteger(playerId) ? await loadEntryCard(entryId) : null;
  if (!entry) return new Response(null, { status: 404 });
  const query = new URL(request.url).searchParams;
  const sort = query.get("sort");
  const { games } = await loadEntryPlayerGames(entry.id, playerId);
  const rows = sortPlayerGames(games, isPlayerGameSort(sort) ? sort : "date", query.get("dir") === "reverse");
  return respondWithCsv(request, `statistika-pieteikums-${entry.id}-speletajs-${playerId}`, PLAYER_GAME_COLUMNS, rows);
}

/** Declared so that HEAD never falls back to GET and builds a file for nothing. */
export function HEAD() {
  return new Response(null, { status: 405, headers: { allow: "GET", "cache-control": "no-store" } });
}
