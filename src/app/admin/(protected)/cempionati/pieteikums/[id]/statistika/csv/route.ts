import { requireOwner } from "@/lib/admin-session";
import { loadEntrySeasonStats } from "@/lib/admin-season-stats";
import { loadEntryCard } from "@/lib/admin-sports-data";
import { respondWithCsv } from "@/lib/csv-response";
import { isSeasonSort, sortSeasonPlayers } from "@/lib/rules/season-stats";
import { SEASON_COLUMNS } from "@/lib/season-stats-export";

export const dynamic = "force-dynamic";

/** The season table of an entry as a file, for the owner only: it names children. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  const entryId = Number((await params).id);
  const entry = Number.isSafeInteger(entryId) ? await loadEntryCard(entryId) : null;
  if (!entry) return new Response(null, { status: 404 });
  const query = new URL(request.url).searchParams;
  const sort = query.get("sort");
  const { players } = await loadEntrySeasonStats(entry.id);
  const rows = sortSeasonPlayers(players, isSeasonSort(sort) ? sort : "minutes", query.get("dir") === "reverse");
  return respondWithCsv(request, `statistika-pieteikums-${entry.id}`, SEASON_COLUMNS, rows);
}

/** Declared so that HEAD never falls back to GET and builds a file for nothing. */
export function HEAD() {
  return new Response(null, { status: 405, headers: { allow: "GET", "cache-control": "no-store" } });
}
