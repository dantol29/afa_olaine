import { loadDataCoverage } from "@/lib/admin-season-stats";
import { requireOwner } from "@/lib/admin-session";
import { respondWithCsv } from "@/lib/csv-response";
import { isCoverageSort, sortCoverage } from "@/lib/rules/season-stats";
import { COVERAGE_COLUMNS } from "@/lib/season-stats-export";

export const dynamic = "force-dynamic";

/** The data completeness table as a file, for the owner like the other statistics files. */
export async function GET(request: Request) {
  await requireOwner();
  const query = new URL(request.url).searchParams;
  const sort = query.get("sort");
  const rows = sortCoverage(await loadDataCoverage(), isCoverageSort(sort) ? sort : "season", query.get("dir") === "reverse");
  return respondWithCsv(request, "datu-pilnigums", COVERAGE_COLUMNS, rows);
}

/** Declared so that HEAD never falls back to GET and builds a file for nothing. */
export function HEAD() {
  return new Response(null, { status: 405, headers: { allow: "GET", "cache-control": "no-store" } });
}
