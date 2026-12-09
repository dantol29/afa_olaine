import { Pencil } from "lucide-react";

import { AdminLink } from "@/components/admin/admin-link";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { GAME_LIST_LIMIT, loadGameFilterChoices, loadGameList, parseGameListFilters } from "@/lib/admin-games-data";
import { formatFullDate } from "@/lib/date-display";
import { sourceTypeLabel } from "@/lib/source-types";
import { cn } from "@/lib/utils";

import { deleteGame } from "./actions";
import { PeriodFilter } from "./period-filter";

// Spēles: games newest first. The filters are plain form fields sent by "Rādīt" (GET), so a filtered list has its own
// address. Without "Rādīt visus" only current championships and active teams are offered and listed.

const STATUS_LABELS: Record<string, string> = { normal: "Normāla", cancelled: "Atcelta", technical: "Tehniskais", postponed: "Pārcelta" };
const FIELD_CLASS = "mt-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

export default async function AdminGamesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const filters = parseGameListFilters(await searchParams);
  const [{ rows, isTruncated }, choices] = await Promise.all([loadGameList(filters), loadGameFilterChoices(filters.showAll)]);
  const sports = [...new Set(choices.teams.map((team) => team.sportName))];

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy">Spēles</h1>
        <AdminLink href="/admin/speles/new" className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark">
          + Jauna spēle
        </AdminLink>
      </div>

      <form method="get" className="mb-6 flex flex-wrap items-end gap-3 rounded-xl bg-white p-4 shadow-sm">
        <label className="block text-sm font-semibold text-club-navy">
          Komanda
          <select name="komanda" defaultValue={filters.teamId ?? ""} className={cn(FIELD_CLASS, "block")}>
            <option value="">visas</option>
            {sports.map((sport) => (
              <optgroup key={sport} label={sport}>
                {choices.teams.filter((team) => team.sportName === sport).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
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
          Rādīt visus
        </label>
        <button type="submit" className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark">Rādīt</button>
      </form>

      <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="p-4 font-semibold">Datums</th>
            <th className="p-4 font-semibold">Spēle</th>
            <th className="p-4 font-semibold">Rezultāts</th>
            <th className="p-4 font-semibold">Čempionāts</th>
            <th className="p-4 font-semibold">Avots</th>
            <th className="p-4" />
          </tr>
        </thead>
        <tbody>
          {rows.map((game) => (
            <tr key={game.id} className="border-b border-slate-100 last:border-0">
              <td className="whitespace-nowrap p-4 text-slate-500">{formatFullDate(game.date)} {game.startTime}</td>
              <td className="p-4 font-semibold text-club-navy">
                <AdminLink href={`/admin/speles/${game.id}`} className="hover:underline">{game.home} — {game.away}</AdminLink>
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
                  <AdminLink href={`/admin/speles/${game.id}`} aria-label={`Atvērt spēli "${game.home} — ${game.away}"`} title="Atvērt" className="flex h-8 w-8 items-center justify-center rounded-lg text-club-navy transition hover:bg-club-gray-light">
                    <Pencil className="h-4 w-4" />
                  </AdminLink>
                  <RefusableDeleteButton
                    action={deleteGame.bind(null, game.id)}
                    confirmMessage={game.sourceTypes.length > 0
                      ? `Spēli "${game.home} — ${game.away}" ielādējis avots, un tā atgriezīsies nākamajā pārbaudē. Labāk to atzīmēt kā „Atcelta”. Dzēst tomēr?`
                      : `Dzēst spēli "${game.home} — ${game.away}" ar tās protokolu?`}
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
      {isTruncated && <p className="mt-3 text-xs text-slate-400">Parādītas jaunākās {GAME_LIST_LIMIT} spēles; sašauriniet filtrus.</p>}
    </div>
  );
}
