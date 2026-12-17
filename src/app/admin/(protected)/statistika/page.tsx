import { AdminSearch } from "@/components/admin/admin-search";
import { AdminSwitch } from "@/components/admin/admin-switch";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { CountLabel } from "@/components/admin/count-label";
import { CsvExportLink } from "@/components/admin/csv-export-link";
import { SeasonEntryTiles, SeasonTotalsTable } from "@/components/admin/season-overview";
import { TextLink } from "@/components/admin/text-link";
import { chosenSeason, defaultSeason } from "@/lib/admin-season-choice";
import { loadSeasonOverview, loadStatisticsSeasons } from "@/lib/admin-season-stats";
import { requireAdmin } from "@/lib/admin-session";
import { isSeasonSort, sortSeasonPlayers } from "@/lib/rules/season-stats";

const PATH = "/admin/statistika";

export default async function AdminStatisticsPage({ searchParams }: {
  searchParams: Promise<{ sezona?: string; sort?: string; dir?: string }>;
}) {
  const user = await requireAdmin();
  const [query, choices] = await Promise.all([searchParams, loadStatisticsSeasons()]);
  const season = chosenSeason(choices, query.sezona);
  if (!season) {
    return (
      <>
        <h1 className="mb-6 text-2xl font-extrabold text-fg">Statistika</h1>
        <p className="text-sm text-fg-subtle">Vēl nav neviena pieteikuma.</p>
      </>
    );
  }
  const sort = isSeasonSort(query.sort) ? query.sort : "minutes";
  const reversed = query.dir === "reverse";
  const { entries, players } = await loadSeasonOverview(season.id);
  const sports = [...new Map(choices.map((choice) => [choice.sportId, choice.sport]))];
  const href = `${PATH}?sezona=${season.id}`;

  return (
    <div>
      <h1 className="mb-4 text-2xl font-extrabold text-fg"><CountLabel label="Statistika" count={players.length} /></h1>
      <AdminTabs
        active={String(season.sportId)}
        tabs={sports.map(([sportId, label]) => ({ key: String(sportId), label, href: `${PATH}?sezona=${defaultSeason(choices, sportId)!.id}` }))}
      />
      <AdminSwitch label="Sezonas" active={season.id} items={choices.filter((choice) => choice.sportId === season.sportId).map((choice) => ({
        key: choice.id, label: choice.name, href: `${PATH}?sezona=${choice.id}`,
        note: choice.isCurrent ? <span className="ml-1.5 text-xs font-normal text-brand">mājaslapā</span> : undefined,
      }))} />
      <h2 className="mb-3 text-lg font-bold text-fg">Čempionāti</h2>
      <SeasonEntryTiles entries={entries.map(({ stats, ...entry }) => ({
        ...entry, totals: stats.totals,
        gamesWithoutScore: stats.isScoreless && stats.totals.games === 0 ? stats.coverage.games : undefined,
      }))} />
      <p className="mb-6 text-sm"><TextLink href="/admin/cempionati/dati">Datu pilnīgums</TextLink></p>
      <h2 className="mb-1 text-lg font-bold text-fg">Spēlētāji sezonā</h2>
      {players.length === 0 ? (
        <p className="text-sm text-fg-subtle">Šajā sezonā vēl nav protokolu, ko saskaitīt (pārbaudes spēles neskaita).</p>
      ) : (
        <>
          <p className="mb-3 text-xs text-fg-subtle">Kopā skaita visus sezonas čempionātus, izņemot pārbaudes spēles. „—” nozīmē, ka protokolā datu nav.</p>
          {user.role === "owner" && (
            <p className="mb-3"><CsvExportLink href={`${PATH}/csv?sezona=${season.id}&sort=${sort}${reversed ? "&dir=reverse" : ""}`} /></p>
          )}
          <AdminSearch placeholder="Meklēt spēlētājus…" />
          <SeasonTotalsTable rows={sortSeasonPlayers(players, sort, reversed)} sort={sort} reversed={reversed} href={href} />
        </>
      )}
    </div>
  );
}
