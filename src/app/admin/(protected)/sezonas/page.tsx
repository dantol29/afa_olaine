import { AdminLink } from "@/components/admin/admin-link";
import { TableScroll } from "@/components/admin/table-scroll";
import { DeleteAction } from "@/components/admin/delete-action";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { OrderGroup, OrderRow, RowArrows, RowMovedNote, RowPlace } from "@/components/admin/list-order";
import { db } from "@/db/client";
import { loadSportsOverview } from "@/lib/admin-club-data";
import { listVersion } from "@/lib/admin-list-order";
import { requireAdmin } from "@/lib/admin-session";

import { checkSeasonDelete, checkSportDelete, deleteSeason, deleteSport } from "./actions";
import { SeasonsOrder } from "./seasons-order";
import { readSeasonCircles } from "./sport-writes";

export default async function AdminSeasonsPage() {
  await requireAdmin();
  const [sportRows, circles] = await Promise.all([loadSportsOverview(), readSeasonCircles(db)]);
  const drafting = sportRows.map((sport) => ({ group: `s${sport.id}`, currentSeasonId: sport.currentSeasonId, seasons: sport.seasons }));

  return (
    <SeasonsOrder version={listVersion(circles)} circles={drafting}>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy"><CountLabel label="Sezonas" count={sportRows.reduce((sum, sport) => sum + sport.seasons.length, 0)} /></h1>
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
                    <CountLabel label={<TextLink href={`/admin/sezonas/veids/${sport.id}`}>{sport.name}</TextLink>} count={sport.seasons.length} />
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
                  <HelpTip topic="seasons.newButtons" label="Jauna sezona un + Sezona" />
                  <DeleteAction compact action={deleteSport.bind(null, sport.id)} check={checkSportDelete.bind(null, sport.id)} title={`Dzēst sporta veidu „${sport.name}”?`} />
                </div>
              </div>

              <TableScroll size="plain">
                <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-400">
                      <th className="p-4 font-semibold"><span className="whitespace-nowrap">Nr. {sport.id === sportRows[0]?.id && <HelpTip topic="seasons.order" label="Sezonu secība" />}</span></th>
                      <th className="p-4 font-semibold">Sezona</th>
                      <th className="p-4" />
                    </tr>
                  </thead>
                  <tbody>
                    <OrderGroup
                      id={`s${sport.id}`}
                      items={sport.seasons.map((season) => {
                        const isCurrent = season.id === sport.currentSeasonId;
                        return {
                          id: season.id,
                          name: `${season.name} (${sport.name})`,
                          row: (
                            <OrderRow as="tr" className="border-b border-slate-100 last:border-0" idleClassName={isCurrent ? "bg-club-gray-light" : undefined}>
                              <td className="w-px p-4 whitespace-nowrap"><RowPlace /></td>
                              <td className="p-4 font-semibold text-club-navy">
                                <TextLink href={`/admin/sezonas/sezona/${season.id}`}>{season.name}</TextLink>
                                {isCurrent && <span className="mt-1 block text-xs font-semibold text-club-red">Sezona mājaslapā</span>}
                                <RowMovedNote />
                              </td>
                              <td className="p-4 text-right">
                                <div className="flex items-center justify-end gap-2">
                                  <DeleteAction compact before={<RowArrows />} action={deleteSeason.bind(null, season.id)} check={checkSeasonDelete.bind(null, season.id)} title={`Dzēst sezonu „${season.name}”?`} />
                                </div>
                              </td>
                            </OrderRow>
                          ),
                        };
                      })}
                    />
                    {sport.seasons.length === 0 && (
                      <tr>
                        <td colSpan={3} className="p-8 text-center text-slate-400">Vēl nav nevienas sezonas.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </TableScroll>
            </section>
          );
        })}
      </div>
    </SeasonsOrder>
  );
}
