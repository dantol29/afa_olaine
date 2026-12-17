import { AppLink } from "@/components/app-link";
import { TableScroll } from "@/components/admin/table-scroll";
import { AdminSearch } from "@/components/admin/admin-search";
import { PersonPhoto } from "@/components/admin/person-photo";
import { DeleteAction } from "@/components/admin/delete-action";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { loadSportOptions, loadTeamLabels, loadTeamOptions } from "@/lib/admin-club-data";
import { countPlayers, loadPlayerList } from "@/lib/admin-player-data";
import { parsePlayerListFilters } from "@/lib/admin-player-list";
import { requireAdmin } from "@/lib/admin-session";
import { formatIsoBirthdate } from "@/lib/birthdate";
import { type PersonStatus, STATUS_LABELS } from "@/lib/club-labels";

import { checkPlayerDelete, deletePlayer } from "./actions";
import { BulkStatus, PlayerTick, TickAllPlayers } from "./bulk-status";

const STATUSES: PersonStatus[] = ["active", "former", "external"];
const FIELD_CLASS = "mt-1.5 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-fg outline-none focus:border-brand";

type SearchParams = { statuss?: string; redzams?: string; bez?: string; sports?: string; komanda?: string; visi?: string };

export default async function AdminPlayersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireAdmin();
  const params = await searchParams;
  const filters = parsePlayerListFilters(params);
  const [players, everyone, sportOptions, teamOptions, teamLabels] = await Promise.all([
    loadPlayerList(filters),
    countPlayers(),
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
        <h1 className="text-2xl font-extrabold text-fg"><CountLabel label="Spēlētāji" count={players.length} total={everyone} /></h1>
        <AppLink
          href="/admin/speletaji/new"
          className="rounded-lg bg-brand text-on-brand px-4 py-2 text-sm font-semibold hover:bg-brand-strong"
        >
          + Pievienot
        </AppLink>
      </div>

      {/* A plain GET form: the filters live in the address, so a filtered list can be reloaded and linked. */}
      <form method="get" className="mb-5 flex flex-wrap items-end gap-3 rounded-xl bg-surface p-4 shadow-sm">
        <label className="block w-40 text-sm font-semibold text-fg">
          Statuss
          <select name="statuss" defaultValue={filters.status ?? ""} className={FIELD_CLASS}>
            <option value="">visi</option>
            {STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
          </select>
        </label>
        <label className="block w-40 text-sm font-semibold text-fg">
          Mājaslapā
          <select name="redzams" defaultValue={filters.visible === null ? "" : filters.visible ? "1" : "0"} className={FIELD_CLASS}>
            <option value="">visi</option>
            <option value="1">rādīts</option>
            <option value="0">slēpts</option>
          </select>
        </label>
        <label className="block w-40 text-sm font-semibold text-fg">
          Sporta veids
          <select name="sports" defaultValue={filters.sportId ?? ""} className={FIELD_CLASS}>
            <option value="">visi</option>
            {sportOptions.map((sport) => <option key={sport.id} value={sport.id}>{sport.name}</option>)}
          </select>
        </label>
        <label className="block w-48 text-sm font-semibold text-fg">
          Komanda
          <select name="komanda" defaultValue={filters.teamId ?? ""} className={FIELD_CLASS}>
            <option value="">visas</option>
            {shownTeams.map((team) => (
              <option key={team.id} value={team.id}>{teamLabels.get(team.id) ?? team.name}{team.isActive ? "" : " (neaktīva)"}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm font-semibold text-fg">
          <input type="checkbox" name="visi" value="1" defaultChecked={showAllTeams} />
          Rādīt visus (arī neaktīvās komandas)
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm font-semibold text-fg">
          <input type="checkbox" name="bez" value="1" defaultChecked={filters.withoutTeam} />
          <span>Bez <span className="whitespace-nowrap">komandas <HelpTip topic="player.withoutTeam" label="Bez komandas" /></span></span>
        </label>
        <button type="submit" className="rounded-lg bg-brand text-on-brand px-4 py-2 text-sm font-semibold transition hover:bg-brand-strong">
          Filtrēt
        </button>
        {filtered && (
          <AppLink href="/admin/speletaji" className="pb-2 text-sm font-semibold text-fg-subtle hover:text-fg">
            Notīrīt
          </AppLink>
        )}
      </form>
      <p className="-mt-3 mb-5 text-xs text-fg-subtle">Komanda un sporta veids — jebkurā sezonā. „Bez komandas” — nav aktīvas komandas mājaslapas sezonā (statuss „aktīvs”, bez atzīmes „aizgājis”).</p>

      <AdminSearch placeholder="Meklēt spēlētājus…" />

      {players.length === 0 ? (
        <p className="rounded-xl bg-surface p-8 text-center text-sm text-fg-subtle shadow-sm">
          {filtered ? "Neviens spēlētājs neatbilst filtriem." : "Vēl nav neviena spēlētāja."}
        </p>
      ) : (
        <>
        <BulkStatus />
        <TableScroll>
          <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
            <thead>
              <tr className="border-b border-line-strong text-fg-subtle">
                <th className="p-4"><TickAllPlayers /></th>
                <th className="p-4 font-semibold">Foto</th>
                <th className="p-4 font-semibold"><span className="whitespace-nowrap">Vārds {players.some((player) => player.hasNamesake) && <HelpTip topic="player.namesake" label="tāds pats vārds" />}</span></th>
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
                  className="border-b border-line last:border-0"
                >
                  <td className="p-4">
                    <PlayerTick id={player.id} name={player.name} status={player.status} />
                  </td>
                  <td className="p-4">
                    <PersonPhoto src={player.photoUrl} name={player.name} />
                  </td>
                  <td className="p-4 font-semibold text-fg">
                    <TextLink href={`/admin/speletaji/${player.id}`}>{player.name}</TextLink>
                    <span className="mt-1 block text-xs font-normal text-fg-subtle">
                      {formatIsoBirthdate(player.birthdate)}
                      {player.hasNamesake && <span className="ml-2 font-semibold text-brand">tāds pats vārds</span>}
                      {!player.isVisible && <span className="ml-2">slēpts mājaslapā</span>}
                    </span>
                  </td>
                  <td className="p-4 text-fg-subtle">{player.currentTeams.length > 0 ? player.currentTeams.join(", ") : "—"}</td>
                  <td className="p-4 text-fg-subtle">{STATUS_LABELS[player.status]}</td>
                  <td className="p-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <DeleteAction compact action={deletePlayer.bind(null, player.id)} check={checkPlayerDelete.bind(null, player.id)} title={`Dzēst spēlētāju „${player.name}”?`} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        </>
      )}
    </div>
  );
}
