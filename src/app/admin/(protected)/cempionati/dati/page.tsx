import { CountLabel } from "@/components/admin/count-label";
import { CsvExportLink } from "@/components/admin/csv-export-link";
import { GameLinesTable } from "@/components/admin/game-lines-table";
import { CoverageTable } from "@/components/admin/season-stats";
import { loadDataCoverage } from "@/lib/admin-season-stats";
import { loadGameLinesByIds } from "@/lib/admin-sports-data";
import { requireAdmin } from "@/lib/admin-session";
import { isCoverageGap, isCoverageSort, sortCoverage } from "@/lib/rules/season-stats";

const GAP_TITLES = {
  lineup: "sastāva",
  starters: "sākumsastāva",
  substitutions: "pilnu maiņu datu",
  assists: "piespēļu",
} as const;

export default async function AdminDataCoveragePage({ searchParams }: { searchParams: Promise<{ sort?: string; dir?: string; entry?: string; kas?: string }> }) {
  const user = await requireAdmin();
  const query = await searchParams;
  const sort = isCoverageSort(query.sort) ? query.sort : "season";
  const reversed = query.dir === "reverse";
  const rows = await loadDataCoverage();
  const gap = isCoverageGap(query.kas) ? query.kas : null;
  const gapRow = gap ? rows.find((row) => String(row.entryId) === query.entry) : undefined;
  const gapGames = gap && gapRow ? await loadGameLinesByIds(gapRow.missing[gap]) : [];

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
      {gap && gapRow && (
        <section id="trukst" className="mt-8">
          <h2 className="mb-1 text-lg font-bold text-fg">Spēles bez {GAP_TITLES[gap]}</h2>
          <p className="mb-3 text-sm text-fg-subtle">{gapRow.championship} · {gapRow.season} · {gapRow.entry}: {gapGames.length} no {gap === "assists" ? gapRow.scoringGames : gapRow.games}.</p>
          <GameLinesTable games={gapGames} empty="Visām spēlēm šie dati ir." />
        </section>
      )}
    </div>
  );
}
