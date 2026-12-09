import { Pencil } from "lucide-react";

import { AdminLink } from "@/components/admin/admin-link";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { loadTeamList } from "@/lib/admin-club-data";
import { GENDER_LABELS } from "@/lib/club-labels";

import { deleteTeam } from "./actions";

export default async function AdminTeamsPage({ searchParams }: { searchParams: Promise<{ visi?: string }> }) {
  // Inactive teams are history: hidden unless "rādīt visus" is on.
  const showAll = (await searchParams).visi === "1";
  const groups = await loadTeamList();

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy">Komandas</h1>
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
        {showAll ? "Rādīt tikai aktīvās" : "Rādīt visus (arī neaktīvās)"}
      </AdminLink>

      <div className="flex flex-col gap-8">
        {groups.map(({ sport, teams }) => {
          const shown = showAll ? teams : teams.filter((team) => team.isActive);
          return (
            <section key={sport.id} aria-labelledby={`teams-sport-${sport.id}`}>
              <h2 id={`teams-sport-${sport.id}`} className="mb-3 text-lg font-bold text-club-navy">{sport.name}</h2>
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
                    <tr key={team.id} className="border-b border-slate-100 last:border-0">
                      <td className="p-4 font-semibold text-club-navy">
                        <AdminLink href={`/admin/komandas/${team.id}`} className="hover:underline">{team.name}</AdminLink>
                        {team.isMain && <span className="mt-1 block text-xs font-semibold text-club-red">Pamatkomanda</span>}
                      </td>
                      <td className="p-4 text-slate-500">{GENDER_LABELS[team.gender]}</td>
                      <td className="p-4 text-slate-500">{team.isActive ? "jā" : "nē"}</td>
                      <td className="p-4 text-slate-500">{team.sort}</td>
                      <td className="p-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <AdminLink
                            href={`/admin/komandas/${team.id}`}
                            aria-label={`Rediģēt komandu "${team.name}"`}
                            title="Rediģēt"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-club-navy transition hover:bg-club-gray-light"
                          >
                            <Pencil className="h-4 w-4" />
                          </AdminLink>
                          <RefusableDeleteButton action={deleteTeam.bind(null, team.id)} confirmMessage={`Dzēst komandu "${team.name}"?`} />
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
            </section>
          );
        })}
      </div>
    </div>
  );
}
