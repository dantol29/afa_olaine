import { AdminLink } from "@/components/admin/admin-link";
import { TableScroll } from "@/components/admin/table-scroll";
import { DeleteAction } from "@/components/admin/delete-action";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { loadChampionshipList } from "@/lib/admin-sports-data";
import { cn } from "@/lib/utils";

import { checkChampionshipDelete, deleteChampionship } from "./actions";

// Sport → season → championships. "Aktuāls" only keeps a championship among the choices (and able to be the homepage's
// main one); history stays visible. The order also picks that main championship.

export default async function AdminChampionshipsPage() {
  const groups = await loadChampionshipList();
  // One «?» for all the tables of the page, on the first one.
  const firstSeasonId = groups.flatMap((group) => group.seasons)[0]?.id;

  return (
    <div>
      <h1 className="mb-6 text-2xl font-extrabold text-club-navy">
        <CountLabel label="Čempionāti" count={groups.flatMap((group) => group.seasons).reduce((sum, season) => sum + season.championships.length, 0)} />
      </h1>
      {groups.length === 0 && (
        <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Vēl nav neviena sporta veida.</p>
      )}
      <div className="flex flex-col gap-10">
        {groups.map(({ sport, seasons }) => (
          <section key={sport.id} aria-labelledby={`championships-sport-${sport.id}`}>
            <h2 id={`championships-sport-${sport.id}`} className="mb-3 text-lg font-bold text-club-navy">
              <CountLabel label={sport.name} count={seasons.reduce((sum, season) => sum + season.championships.length, 0)} />
            </h2>
            {seasons.length === 0 && <p className="text-sm text-slate-400">Šim sporta veidam vēl nav sezonu (tās pievieno sadaļā Sezonas).</p>}
            <div className="flex flex-col gap-6">
              {seasons.map((season) => (
                <div key={season.id}>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-sm font-bold text-club-navy">
                      <CountLabel label={season.name} count={season.championships.length} />
                      {season.isCurrent && <span className="ml-2 text-xs font-semibold text-club-red">Pašreizējā sezona</span>}
                    </h3>
                    <AdminLink
                      href={`/admin/cempionati/new?sezona=${season.id}`}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-club-navy hover:bg-slate-50"
                    >
                      + Čempionāts
                    </AdminLink>
                  </div>
                  <TableScroll>
                    <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-400">
                          <th className="p-4 font-semibold">Nosaukums</th>
                          <th className="p-4 font-semibold">Aktuāls {season.id === firstSeasonId && <HelpTip topic="championships.table" label="Čempionātu tabula" />}</th>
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
                              <TextLink href={`/admin/cempionati/${championship.id}`}>{championship.name}</TextLink>
                            </td>
                            <td className="p-4 text-slate-500">{championship.isCurrent ? "jā" : "nē"}</td>
                            <td className="p-4 text-slate-500">{championship.isFriendly ? "jā" : "nē"}</td>
                            <td className="p-4 text-slate-500">{championship.sortOrder ?? "—"}</td>
                            <td className="p-4 text-slate-500">{championship.entries}</td>
                            <td className="p-4 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <DeleteAction compact action={deleteChampionship.bind(null, championship.id)} check={checkChampionshipDelete.bind(null, championship.id)} title={`Dzēst čempionātu „${championship.name}”?`} />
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
                  </TableScroll>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
