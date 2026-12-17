import { chosenSeason } from "@/lib/admin-season-choice";
import { loadSeasonOverview, loadStatisticsSeasons } from "@/lib/admin-season-stats";
import { requireOwner } from "@/lib/admin-session";
import { respondWithCsv } from "@/lib/csv-response";
import { isSeasonSort, sortSeasonPlayers } from "@/lib/rules/season-stats";
import { SEASON_COLUMNS } from "@/lib/season-stats-export";

export const dynamic = "force-dynamic";

/** The season's sums as a file, for the owner only: it names children. */
export async function GET(request: Request) {
  await requireOwner();
  const query = new URL(request.url).searchParams;
  const season = chosenSeason(await loadStatisticsSeasons(), query.get("sezona"));
  if (!season) return new Response(null, { status: 404 });
  const sort = query.get("sort");
  const { players } = await loadSeasonOverview(season.id);
  const rows = sortSeasonPlayers(players, isSeasonSort(sort) ? sort : "minutes", query.get("dir") === "reverse");
  return respondWithCsv(request, `statistika-sezona-${season.id}`, SEASON_COLUMNS, rows);
}

/** Declared so that HEAD never falls back to GET and builds a file for nothing. */
export function HEAD() {
  return new Response(null, { status: 405, headers: { allow: "GET", "cache-control": "no-store" } });
}
