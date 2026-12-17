import { CountLabel } from "@/components/admin/count-label";
import { CsvExportLink } from "@/components/admin/csv-export-link";
import { CoverageTable } from "@/components/admin/season-stats";
import { loadDataCoverage } from "@/lib/admin-season-stats";
import { requireAdmin } from "@/lib/admin-session";
import { isCoverageSort, sortCoverage } from "@/lib/rules/season-stats";

export default async function AdminDataCoveragePage({ searchParams }: { searchParams: Promise<{ sort?: string; dir?: string }> }) {
  const user = await requireAdmin();
  const query = await searchParams;
  const sort = isCoverageSort(query.sort) ? query.sort : "season";
  const reversed = query.dir === "reverse";
  const rows = await loadDataCoverage();

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-fg"><CountLabel label="Datu pilnīgums" count={rows.length} /></h1>
        <p className="mt-1 text-sm text-fg-subtle">Cik aizvadītajām spēlēm protokolā ir katrs no datiem.</p>
        <p className="mt-1 text-xs text-fg-subtle">
          „Maiņas” — spēles ar pilnībā pierakstītām maiņām; spēle, kurā neviens netika mainīts, tur neskaitās. „Piespēles” salīdzina
          ar spēlēm, kurās guvām vārtus. Tehniskie rezultāti netiek skaitīti.
        </p>
        <p className="mt-1 text-xs text-fg-subtle">
          Skaitļa krāsa: balts — dati ir visās spēlēs; <span className="text-brand">dzeltens</span> — tikai dažās (te jāpapildina); pelēks — nevienā.
        </p>
        {user.role === "owner" && (
          <p className="mt-2"><CsvExportLink href={`/admin/cempionati/dati/csv?sort=${sort}${reversed ? "&dir=reverse" : ""}`} /></p>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-fg-subtle">Vēl nav aizvadītu spēļu.</p>
      ) : (
        <CoverageTable rows={sortCoverage(rows, sort, reversed)} sort={sort} reversed={reversed} href="/admin/cempionati/dati" />
      )}
    </div>
  );
}
