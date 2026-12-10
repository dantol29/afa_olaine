import { Pencil, UserRound } from "lucide-react";
import Image from "next/image";

import { AdminLink } from "@/components/admin/admin-link";
import { AdminSearch } from "@/components/admin/admin-search";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { loadSportOptions, loadTeamLabels, loadTeamOptions } from "@/lib/admin-club-data";
import { loadPlayerList } from "@/lib/admin-player-data";
import { parsePlayerListFilters } from "@/lib/admin-player-list";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { type PersonStatus, STATUS_LABELS } from "@/lib/club-labels";

import { deletePlayer } from "./actions";

const STATUSES: PersonStatus[] = ["active", "former", "external"];
const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-club-navy outline-none focus:border-club-red";

type SearchParams = { statuss?: string; redzams?: string; bez?: string; sports?: string; komanda?: string; visi?: string };

export default async function AdminPlayersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const filters = parsePlayerListFilters(params);
  const [players, sportOptions, teamOptions, teamLabels] = await Promise.all([
    loadPlayerList(filters),
    loadSportOptions(),
    loadTeamOptions(),
    loadTeamLabels(),
  ]);
  const filtered = Object.values(params).some((value) => value);
  // As everywhere: inactive teams (history) are offered only with "Rādīt visus"; the chosen team always stays in the list.
  const showAllTeams = params.visi === "1";
  const shownTeams = teamOptions.filter((team) => showAllTeams || team.isActive || team.id === filters.teamId);

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy">Spēlētāji</h1>
        <AdminLink
          href="/admin/speletaji/new"
          className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark"
        >
          + Pievienot
        </AdminLink>
      </div>

      {/* A plain GET form: the filters live in the address, so a filtered list can be reloaded and linked. */}
      <form method="get" className="mb-5 flex flex-wrap items-end gap-3 rounded-xl bg-white p-4 shadow-sm">
        <label className="block w-40 text-sm font-semibold text-club-navy">
          Statuss
          <select name="statuss" defaultValue={filters.status ?? ""} className={FIELD_CLASS}>
            <option value="">visi</option>
            {STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
          </select>
        </label>
        <label className="block w-40 text-sm font-semibold text-club-navy">
          Mājaslapā
          <select name="redzams" defaultValue={filters.visible === null ? "" : filters.visible ? "1" : "0"} className={FIELD_CLASS}>
            <option value="">visi</option>
            <option value="1">rādīts</option>
            <option value="0">slēpts</option>
          </select>
        </label>
        <label className="block w-40 text-sm font-semibold text-club-navy">
          Sporta veids
          <select name="sports" defaultValue={filters.sportId ?? ""} className={FIELD_CLASS}>
            <option value="">visi</option>
            {sportOptions.map((sport) => <option key={sport.id} value={sport.id}>{sport.name}</option>)}
          </select>
        </label>
        <label className="block w-48 text-sm font-semibold text-club-navy">
          Komanda
          <select name="komanda" defaultValue={filters.teamId ?? ""} className={FIELD_CLASS}>
            <option value="">visas</option>
            {shownTeams.map((team) => (
              <option key={team.id} value={team.id}>{teamLabels.get(team.id) ?? team.name}{team.isActive ? "" : " (neaktīva)"}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm font-semibold text-club-navy">
          <input type="checkbox" name="visi" value="1" defaultChecked={showAllTeams} />
          Rādīt visus (arī neaktīvās komandas)
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm font-semibold text-club-navy">
          <input type="checkbox" name="bez" value="1" defaultChecked={filters.withoutTeam} />
          Bez komandas
        </label>
        <button type="submit" className="rounded-lg bg-club-navy px-4 py-2 text-sm font-semibold text-white hover:opacity-90">
          Filtrēt
        </button>
        {filtered && (
          <AdminLink href="/admin/speletaji" className="pb-2 text-sm font-semibold text-slate-500 hover:text-club-navy">
            Notīrīt
          </AdminLink>
        )}
      </form>
      <p className="-mt-3 mb-5 text-xs text-slate-400">Komanda un sporta veids — jebkurā sezonā. „Bez komandas” — nav aktīvas komandas pašreizējā sezonā (statuss „aktīvs”, bez atzīmes „aizgājis”).</p>

      <AdminSearch placeholder="Meklēt spēlētājus…" />

      {players.length === 0 ? (
        <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">
          {filtered ? "Neviens spēlētājs neatbilst filtriem." : "Vēl nav neviena spēlētāja."}
        </p>
      ) : (
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-400">
              <th className="p-4 font-semibold">Foto</th>
              <th className="p-4 font-semibold">Vārds</th>
              <th className="p-4 font-semibold">Šīs sezonas komandas</th>
              <th className="p-4 font-semibold">Statuss</th>
              <th className="p-4" />
            </tr>
          </thead>
          <tbody>
            {players.map((player) => (
              <tr
                key={player.id}
                data-admin-search-item={`${player.name} ${formatIsoBirthdate(player.birthdate)} ${player.currentTeams.join(" ")}`}
                className="border-b border-slate-100 last:border-0"
              >
                <td className="p-4">
                  {player.photoUrl ? (
                    <Image src={player.photoUrl} alt={player.name} width={40} height={40} className="h-10 w-10 rounded-lg object-cover object-top" />
                  ) : (
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-club-gray-light">
                      <UserRound className="h-5 w-5 text-club-muted" strokeWidth={1.5} />
                    </div>
                  )}
                </td>
                <td className="p-4 font-semibold text-club-navy">
                  <AdminLink href={`/admin/speletaji/${player.id}`} className="hover:underline">{player.name}</AdminLink>
                  <span className="mt-1 block text-xs font-normal text-slate-400">
                    {formatIsoBirthdate(player.birthdate)}
                    {player.hasNamesake && <span className="ml-2 font-semibold text-club-red">tāds pats vārds</span>}
                    {!player.isVisible && <span className="ml-2">slēpts mājaslapā</span>}
                  </span>
                </td>
                <td className="p-4 text-slate-500">{player.currentTeams.length > 0 ? player.currentTeams.join(", ") : "—"}</td>
                <td className="p-4 text-slate-500">{STATUS_LABELS[player.status]}</td>
                <td className="p-4 text-right">
                  <div className="flex items-center justify-end gap-2">
                    <AdminLink
                      href={`/admin/speletaji/${player.id}`}
                      aria-label={`Rediģēt spēlētāju "${player.name}"`}
                      title="Rediģēt"
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-club-navy transition hover:bg-club-gray-light"
                    >
                      <Pencil className="h-4 w-4" />
                    </AdminLink>
                    <RefusableDeleteButton action={deletePlayer.bind(null, player.id)} confirmMessage={`Dzēst spēlētāju "${player.name}"?`} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
