import { Pencil } from "lucide-react";

import { AdminLink } from "@/components/admin/admin-link";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { loadChampionshipList } from "@/lib/admin-sports-data";
import { cn } from "@/lib/utils";

import { deleteChampionship } from "./actions";

// Sport → season → championships. "Aktuāls" only keeps a championship among the choices and in "what is on now";
// history stays visible. The order is the homepage's.

export default async function AdminChampionshipsPage() {
  const groups = await loadChampionshipList();

  return (
    <div>
      <h1 className="mb-6 text-2xl font-extrabold text-club-navy">Čempionāti</h1>
      {groups.length === 0 && (
        <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Vēl nav neviena sporta veida.</p>
      )}
      <div className="flex flex-col gap-10">
        {groups.map(({ sport, seasons }) => (
          <section key={sport.id} aria-labelledby={`championships-sport-${sport.id}`}>
            <h2 id={`championships-sport-${sport.id}`} className="mb-3 text-lg font-bold text-club-navy">{sport.name}</h2>
            {seasons.length === 0 && <p className="text-sm text-slate-400">Šim sporta veidam vēl nav sezonu (tās pievieno sadaļā Sezonas).</p>}
            <div className="flex flex-col gap-6">
              {seasons.map((season) => (
                <div key={season.id}>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-sm font-bold text-club-navy">
                      {season.name}
                      {season.isCurrent && <span className="ml-2 text-xs font-semibold text-club-red">Pašreizējā sezona</span>}
                    </h3>
                    <AdminLink
                      href={`/admin/cempionati/new?sezona=${season.id}`}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-club-navy hover:bg-slate-50"
                    >
                      + Čempionāts
                    </AdminLink>
                  </div>
                  <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-400">
                        <th className="p-4 font-semibold">Nosaukums</th>
                        <th className="p-4 font-semibold">Aktuāls</th>
                        <th className="p-4 font-semibold">Draudzības</th>
                        <th className="p-4 font-semibold">Secība</th>
                        <th className="p-4 font-semibold">Pieteikumi</th>
                        <th className="p-4" />
                      </tr>
                    </thead>
                    <tbody>
                      {season.championships.map((championship) => (
                        <tr key={championship.id} className="border-b border-slate-100 last:border-0">
                          <td className={cn("p-4 font-semibold", championship.isCurrent ? "text-club-navy" : "text-slate-400")}>
                            <AdminLink href={`/admin/cempionati/${championship.id}`} className="hover:underline">{championship.name}</AdminLink>
                          </td>
                          <td className="p-4 text-slate-500">{championship.isCurrent ? "jā" : "nē"}</td>
                          <td className="p-4 text-slate-500">{championship.isFriendly ? "jā" : "nē"}</td>
                          <td className="p-4 text-slate-500">{championship.sortOrder ?? "—"}</td>
                          <td className="p-4 text-slate-500">{championship.entries}</td>
                          <td className="p-4 text-right">
                            <div className="flex items-center justify-end gap-2">
                              <AdminLink
                                href={`/admin/cempionati/${championship.id}`}
                                aria-label={`Rediģēt čempionātu "${championship.name}"`}
                                title="Rediģēt"
                                className="flex h-8 w-8 items-center justify-center rounded-lg text-club-navy transition hover:bg-club-gray-light"
                              >
                                <Pencil className="h-4 w-4" />
                              </AdminLink>
                              <RefusableDeleteButton action={deleteChampionship.bind(null, championship.id)} confirmMessage={`Dzēst čempionātu "${championship.name}"?`} />
                            </div>
                          </td>
                        </tr>
                      ))}
                      {season.championships.length === 0 && (
                        <tr>
                          <td colSpan={6} className="p-6 text-center text-slate-400">Šajā sezonā vēl nav čempionātu.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
