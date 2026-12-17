import { notFound } from "next/navigation";

import { AdminSearch } from "@/components/admin/admin-search";
import { CsvExportLink } from "@/components/admin/csv-export-link";
import { CountLabel } from "@/components/admin/count-label";
import { SeasonLeaders, SeasonPlayersTable, SeasonTotals } from "@/components/admin/season-stats";
import { TextLink } from "@/components/admin/text-link";
import { requireAdmin } from "@/lib/admin-session";
import { loadEntryOfficials, loadEntrySeasonStats } from "@/lib/admin-season-stats";
import { loadEntryCard } from "@/lib/admin-sports-data";
import { isSeasonSort, sortSeasonPlayers } from "@/lib/rules/season-stats";

export default async function AdminSeasonStatsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sort?: string; dir?: string }>;
}) {
  const user = await requireAdmin();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const entryId = Number(id);
  if (!Number.isSafeInteger(entryId)) notFound();
  const entry = await loadEntryCard(entryId);
  if (!entry) notFound();
  const sort = isSeasonSort(query.sort) ? query.sort : "minutes";
  const reversed = query.dir === "reverse";
  const [{ totals, coverage, players, isScoreless }, officials] = await Promise.all([loadEntrySeasonStats(entry.id), loadEntryOfficials(entry.id)]);

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-2xl font-extrabold text-fg"><CountLabel label="Sezonas statistika" count={players.length} /></h1>
        <p className="mt-1 text-sm text-fg-subtle">
          <TextLink href={`/admin/cempionati/pieteikums/${entry.id}`}>
            {entry.sportName} · {entry.seasonName} · {entry.championshipName} · {entry.name}
          </TextLink>
        </p>
        {user.role === "owner" && (
          <p className="mt-2"><CsvExportLink href={`/admin/cempionati/pieteikums/${entry.id}/statistika/csv?sort=${sort}${reversed ? "&dir=reverse" : ""}`} /></p>
        )}
      </div>
      {coverage.games === 0 ? (
        <p className="text-sm text-fg-subtle">Šim pieteikumam vēl nav aizvadītu spēļu.</p>
      ) : (
        <>
          <SeasonTotals totals={totals} gamesWithoutScore={isScoreless && totals.games === 0 ? coverage.games : undefined} gamesHref={`/admin/cempionati/pieteikums/${entryId}?tab=speles`} />
          <p className="mb-5 text-xs text-fg-subtle">
            Aprēķināts pēc {coverage.games} spēlēm: sastāvs ir {coverage.withLineup}, maiņas {coverage.withSubstitutions}.
            „—” nozīmē, ka protokolā datu nav. Ja protokolā nav atzīmēts, kurš sāka, spēle skaitās visiem sastāvā.
          </p>
          <SeasonLeaders players={players} officials={officials} href={`/admin/cempionati/pieteikums/${entry.id}/statistika`} />
          <AdminSearch placeholder="Meklēt spēlētājus…" />
          <SeasonPlayersTable players={sortSeasonPlayers(players, sort, reversed)} sort={sort} reversed={reversed} href={`/admin/cempionati/pieteikums/${entry.id}/statistika`} />
        </>
      )}
    </div>
  );
}
