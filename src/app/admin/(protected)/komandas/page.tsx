import { AdminLink } from "@/components/admin/admin-link";
import { AdminSearch } from "@/components/admin/admin-search";
import { TableScroll } from "@/components/admin/table-scroll";
import { DeleteAction } from "@/components/admin/delete-action";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { loadTeamList } from "@/lib/admin-club-data";
import { requireAdmin } from "@/lib/admin-session";
import { GENDER_LABELS } from "@/lib/club-labels";

import { checkTeamDelete, deleteTeam } from "./actions";

export default async function AdminTeamsPage({ searchParams }: { searchParams: Promise<{ visi?: string }> }) {
  await requireAdmin();
  // Inactive teams are history: hidden unless "rādīt visus" is on.
  const showAll = (await searchParams).visi === "1";
  const groups = await loadTeamList();
  // One «?» for all the «Pamatkomanda» marks, on the first one shown.
  const firstMainId = groups.flatMap((group) => group.teams).find((team) => team.isMain && (showAll || team.isActive))?.id;

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy">
          <CountLabel label="Komandas" count={groups.flatMap((group) => group.teams).filter((team) => showAll || team.isActive).length} />
        </h1>
        <AdminLink
          href="/admin/komandas/new"
          className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark"
        >
          + Pievienot
        </AdminLink>
      </div>

      <AdminLink
        href={showAll ? "/admin/komandas" : "/admin/komandas?visi=1"}
        className="mb-5 inline-block rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:bg-slate-50"
      >
        {showAll ? "Rādīt tikai aktīvās" : <CountLabel label="Rādīt visus (arī neaktīvās)" count={groups.flatMap((group) => group.teams).filter((team) => !team.isActive).length} hideZero />}
      </AdminLink>

      <AdminSearch key={showAll ? "all" : "active"} placeholder="Meklēt komandas…" help={<HelpTip topic="teams.search" label="Meklēt komandas" />} />

      <div className="flex flex-col gap-8">
        {groups.map(({ sport, teams }) => {
          const shown = showAll ? teams : teams.filter((team) => team.isActive);
          return (
            <section key={sport.id} aria-labelledby={`teams-sport-${sport.id}`} data-admin-search-group>
              <h2 id={`teams-sport-${sport.id}`} className="mb-3 text-lg font-bold text-club-navy"><CountLabel label={sport.name} count={shown.length} /></h2>
              <TableScroll>
                <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-400">
                      <th className="p-4 font-semibold">Nosaukums</th>
                      <th className="p-4 font-semibold">Dzimums</th>
                      <th className="p-4 font-semibold">Aktīva</th>
                      <th className="p-4 font-semibold">Secība</th>
                      <th className="p-4" />
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((team) => (
                      <tr key={team.id} data-admin-search-item={`${team.name} ${sport.name} ${GENDER_LABELS[team.gender]}`} className="border-b border-slate-100 last:border-0">
                        <td className="p-4 font-semibold text-club-navy">
                          <TextLink href={`/admin/komandas/${team.id}`}>{team.name}</TextLink>
                          {team.isMain && (
                            <span className="mt-1 block text-xs font-semibold text-club-red"><span className="whitespace-nowrap">Pamatkomanda {team.id === firstMainId && <HelpTip topic="team.main" label="Pamatkomanda" />}</span></span>
                          )}
                        </td>
                        <td className="p-4 text-slate-500">{GENDER_LABELS[team.gender]}</td>
                        <td className="p-4 text-slate-500">{team.isActive ? "jā" : "nē"}</td>
                        <td className="p-4 text-slate-500">{team.sort}</td>
                        <td className="p-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <DeleteAction compact action={deleteTeam.bind(null, team.id)} check={checkTeamDelete.bind(null, team.id)} title={`Dzēst komandu „${team.name}”?`} />
                          </div>
                        </td>
                      </tr>
                    ))}
                    {shown.length === 0 && (
                      <tr>
                        <td colSpan={5} className="p-8 text-center text-slate-400">Nav nevienas komandas.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </TableScroll>
            </section>
          );
        })}
      </div>
    </div>
  );
}
