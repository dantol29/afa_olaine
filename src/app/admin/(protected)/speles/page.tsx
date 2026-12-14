import { FilterSubmitButton } from "@/components/admin/filter-submit-button";
import { AdminLink } from "@/components/admin/admin-link";
import { AdminSearch } from "@/components/admin/admin-search";
import { TableScroll } from "@/components/admin/table-scroll";
import { DeleteAction } from "@/components/admin/delete-action";
import { CopyRowLink } from "@/components/admin/form-copy";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { GAME_TITLE_WRAP_CLASS, keepNumberWithName } from "@/lib/game-title-wrap";
import { GAME_LIST_LIMIT, loadGameFilterChoices, loadGameList, parseGameListFilters } from "@/lib/admin-games-data";
import { copyHref } from "@/lib/admin-copy";
import { requireAdmin } from "@/lib/admin-session";
import { teamWithSport } from "@/lib/club-labels";
import { formatFullDate } from "@/lib/date-display";
import { sourceTypeLabel } from "@/lib/source-types";
import { cn } from "@/lib/utils";

import { deleteGame } from "./actions";
import { deleteConsequence } from "./delete-texts";
import { PeriodFilter } from "./period-filter";

// Spēles: games newest first. The filters are plain form fields sent by "Rādīt" (GET), so a filtered list has its own
// address. Without "Rādīt visus" only current championships and active teams are offered and listed.

const STATUS_LABELS: Record<string, string> = { normal: "Normāla", cancelled: "Atcelta", technical: "Tehniskais", postponed: "Pārcelta" };
const FIELD_CLASS = "mt-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export default async function AdminGamesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin();
  const filters = parseGameListFilters(await searchParams);
  const [{ rows, isTruncated }, choices] = await Promise.all([loadGameList(filters), loadGameFilterChoices(filters.showAll)]);
  const sports = [...new Set(choices.teams.map((team) => team.sportName))];

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy"><CountLabel label="Spēles" count={rows.length} isCapped={isTruncated} /></h1>
        <AdminLink href="/admin/speles/new" className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark">
          + Jauna spēle
        </AdminLink>
      </div>

      <form method="get" className="admin-filter-bar mb-6 flex flex-wrap items-end gap-3 rounded-xl bg-white p-4 shadow-sm">
        <label className="block text-sm font-semibold text-club-navy">
          <span className="whitespace-nowrap">Komanda <HelpTip topic="games.filterTeam" label="Komanda" /></span>
          <select name="komanda" defaultValue={filters.teamId ?? ""} className={cn(FIELD_CLASS, "block")}>
            <option value="">visas</option>
            {sports.map((sport) => (
              <optgroup key={sport} label={sport}>
                {choices.teams.filter((team) => team.sportName === sport).map((team) => <option key={team.id} value={team.id}>{teamWithSport(team.name, sport)}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="block text-sm font-semibold text-club-navy">
          Čempionāts
          <select name="cempionats" defaultValue={filters.championshipId ?? ""} className={cn(FIELD_CLASS, "block")}>
            <option value="">visi</option>
            {choices.championships.map((championship) => (
              <option key={championship.id} value={championship.id}>{championship.sportName} · {championship.seasonName} · {championship.name}</option>
            ))}
          </select>
        </label>
        <PeriodFilter from={filters.from ?? ""} to={filters.to ?? ""} />
        <label className="block text-sm font-semibold text-club-navy">
          Stāvoklis
          <select name="stavoklis" defaultValue={filters.status ?? ""} className={cn(FIELD_CLASS, "block")}>
            <option value="">visi</option>
            {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm text-club-navy">
          <input type="checkbox" name="visi" value="1" defaultChecked={filters.showAll} />
          <span>Rādīt <span className="whitespace-nowrap">visus <HelpTip topic="games.showAll" label="Rādīt visus" /></span></span>
        </label>
        <FilterSubmitButton />
      </form>

      <AdminSearch
        key={JSON.stringify(filters)}
        placeholder="Meklēt spēles…"
        help={<HelpTip topic="games.search" label="Meklēt spēles" />}
        note="Meklē parādītajās spēlēs; vecākām lietojiet filtrus."
      />
      <TableScroll size="wide">
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-400">
              <th className="p-4 font-semibold">Datums</th>
              <th className="p-4 font-semibold">Spēle</th>
              <th className="p-4 font-semibold">Rezultāts</th>
              <th className="p-4 font-semibold">Čempionāts</th>
              <th className="p-4 font-semibold"><span className="whitespace-nowrap">Avots <HelpTip topic="games.sourceColumn" label="Avots" /></span></th>
              <th className="p-4" />
            </tr>
          </thead>
          <tbody>
            {rows.map((game) => (
              <tr
                key={game.id}
                data-admin-search-item={`${game.home} ${game.away} ${game.championship} ${game.venue} ${formatFullDate(game.date)}`}
                className="border-b border-slate-100 last:border-0"
              >
                <td className="whitespace-nowrap p-4 text-slate-500">{formatFullDate(game.date)} {game.startTime}</td>
                <td className="p-4 font-semibold text-club-navy">
                  <TextLink href={`/admin/speles/${game.id}`} className={GAME_TITLE_WRAP_CLASS}>{keepNumberWithName(`${game.home} — ${game.away}`)}</TextLink>
                  {game.status !== "normal" && <span className="ml-2 text-xs font-normal text-club-red">{STATUS_LABELS[game.status]?.toLowerCase()}</span>}
                </td>
                <td className="p-4 text-slate-500">{game.score ?? "—"}</td>
                <td className="p-4 text-slate-500">{game.championship}</td>
                <td className="p-4 text-xs text-slate-500">
                  {game.sourceTypes.map(sourceTypeLabel).join(", ") || "ar roku"}
                  {game.isEditedByAdmin && game.sourceTypes.length > 0 && <span className="ml-2 rounded bg-club-gray-light px-1.5 py-0.5 text-club-navy">labota ar roku</span>}
                </td>
                <td className="p-4 text-right">
                  <div className="flex items-center justify-end gap-2">
                    <CopyRowLink href={copyHref("speles", game.id)} label={`Kopēt spēli „${game.home} — ${game.away}”`} />
                    <DeleteAction
                      compact
                      action={deleteGame.bind(null, game.id)}
                      title={`Dzēst spēli „${game.home} — ${game.away}”?`}
                      what={deleteConsequence({ numbered: game.hasNumberedSource, numberless: game.hasNumberlessSource })}
                    />
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="p-8 text-center text-slate-400">Spēļu nav. Izmēģiniet „Rādīt visus” vai citus filtrus.</td>
              </tr>
            )}
          </tbody>
        </table>
      </TableScroll>
      {isTruncated && <p className="mt-3 text-xs text-slate-400">Parādītas jaunākās {GAME_LIST_LIMIT} spēles; sašauriniet filtrus.</p>}
    </div>
  );
}
