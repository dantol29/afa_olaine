import { Pencil } from "lucide-react";

import { AdminLink } from "@/components/admin/admin-link";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { loadSportsOverview } from "@/lib/admin-club-data";

import { deleteSeason, deleteSport } from "./actions";

export default async function AdminSeasonsPage() {
  const sportRows = await loadSportsOverview();

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy">Sezonas</h1>
        <AdminLink
          href="/admin/sezonas/veids/new"
          className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark"
        >
          + Sporta veids
        </AdminLink>
      </div>

      {sportRows.length === 0 && (
        <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Vēl nav neviena sporta veida.</p>
      )}

      <div className="flex flex-col gap-8">
        {sportRows.map((sport) => {
          const mainTeam = sport.teams.find((team) => team.id === sport.mainTeamId);
          return (
            <section key={sport.id} aria-labelledby={`sport-${sport.id}`}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 id={`sport-${sport.id}`} className="text-lg font-bold text-club-navy">
                    {sport.name} <span className="text-sm font-normal text-slate-400">({sport.key})</span>
                  </h2>
                  <p className="text-sm text-slate-500">
                    Pamatkomanda: {mainTeam?.name ?? "nav izvēlēta"} · Apraksts: {sport.description ? "ir" : "nav"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <AdminLink
                    href={`/admin/sezonas/veids/${sport.id}/jauna-sezona`}
                    aria-label={`Jauna sezona: ${sport.name}`}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:bg-slate-50"
                  >
                    Jauna sezona
                  </AdminLink>
                  <AdminLink
                    href={`/admin/sezonas/sezona/new?sport=${sport.id}`}
                    aria-label={`Jauna sezona bez sastāviem: ${sport.name}`}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-club-navy hover:bg-slate-50"
                  >
                    + Sezona
                  </AdminLink>
                  <AdminLink
                    href={`/admin/sezonas/veids/${sport.id}`}
                    aria-label={`Rediģēt sporta veidu "${sport.name}"`}
                    title="Rediģēt"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-club-navy transition hover:bg-club-gray-light"
                  >
                    <Pencil className="h-4 w-4" />
                  </AdminLink>
                  <RefusableDeleteButton action={deleteSport.bind(null, sport.id)} confirmMessage={`Dzēst sporta veidu "${sport.name}"?`} />
                </div>
              </div>

              <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-400">
                    <th className="p-4 font-semibold">Sezona</th>
                    <th className="p-4 font-semibold">Secība</th>
                    <th className="p-4" />
                  </tr>
                </thead>
                <tbody>
                  {sport.seasons.map((season) => {
                    const isCurrent = season.id === sport.currentSeasonId;
                    return (
                      <tr key={season.id} className={isCurrent ? "border-b border-slate-100 bg-club-gray-light last:border-0" : "border-b border-slate-100 last:border-0"}>
                        <td className="p-4 font-semibold text-club-navy">
                          {season.name}
                          {isCurrent && <span className="mt-1 block text-xs font-semibold text-club-red">Pašreizējā sezona</span>}
                        </td>
                        <td className="p-4 text-slate-500">{season.sortOrder ?? "—"}</td>
                        <td className="p-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <AdminLink
                              href={`/admin/sezonas/sezona/${season.id}`}
                              aria-label={`Rediģēt sezonu "${season.name}"`}
                              title="Rediģēt"
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-club-navy transition hover:bg-club-gray-light"
                            >
                              <Pencil className="h-4 w-4" />
                            </AdminLink>
                            <RefusableDeleteButton action={deleteSeason.bind(null, season.id)} confirmMessage={`Dzēst sezonu "${season.name}"?`} />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {sport.seasons.length === 0 && (
                    <tr>
                      <td colSpan={3} className="p-8 text-center text-slate-400">Vēl nav nevienas sezonas.</td>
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
