import { AppLink } from "@/components/app-link";
import { AdminSearch } from "@/components/admin/admin-search";
import { TableScroll } from "@/components/admin/table-scroll";
import { DeleteAction } from "@/components/admin/delete-action";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { db } from "@/db/client";
import { requireAdmin } from "@/lib/admin-session";
import { loadChampionshipList } from "@/lib/admin-sports-data";
import { readHomeChoice } from "@/lib/home-championship-server";
import { sourceTypeLabel } from "@/lib/source-types";
import { cn } from "@/lib/utils";

import { checkChampionshipDelete, deleteChampionship } from "./actions";
import { MakeMainButton } from "./make-main-button";

// Sport → season → championships → our entries, so that an entry's roster, sources and games are one click away.
// "Aktuāls" only keeps a championship among the choices (and able to be the homepage's main one); history stays
// visible, past seasons folded. The main one is marked; «Padarīt par galveno» on another moves the mark, and stands
// under the championship's name so that a phone shows it too.

type Championship = Awaited<ReturnType<typeof loadChampionshipList>>[number]["seasons"][number]["championships"][number];
type Entry = Championship["entries"][number];

export default async function AdminChampionshipsPage() {
  await requireAdmin();
  const [groups, { mainId, candidates }] = await Promise.all([loadChampionshipList(), readHomeChoice(db)]);
  const mainName = candidates.find((candidate) => candidate.id === mainId)?.name ?? null;
  // One «?» for all the tables of the page, on the first one.
  const firstSeasonId = groups.flatMap((group) => group.seasons)[0]?.id;

  return (
    <>
      <h1 className="mb-6 text-2xl font-extrabold text-fg">
        <CountLabel label="Čempionāti" count={groups.flatMap((group) => group.seasons).reduce((sum, season) => sum + season.championships.length, 0)} />
      </h1>
      <p className="mb-4 text-sm"><TextLink href="/admin/cempionati/dati">Datu pilnīgums</TextLink></p>
      {groups.length === 0 && (
        <p className="rounded-xl bg-surface p-8 text-center text-sm text-fg-subtle shadow-sm">Vēl nav neviena sporta veida.</p>
      )}
      <AdminSearch placeholder="Meklēt čempionātus…" help={<HelpTip topic="championships.search" label="Meklēt čempionātus" />} />
      <div className="flex flex-col gap-10">
        {groups.map(({ sport, seasons }) => (
          <section key={sport.id} aria-labelledby={`championships-sport-${sport.id}`} data-admin-search-group>
            <h2 id={`championships-sport-${sport.id}`} className="mb-3 text-lg font-bold text-fg">
              <CountLabel label={sport.name} count={seasons.reduce((sum, season) => sum + season.championships.length, 0)} />
            </h2>
            {seasons.length === 0 && <p className="text-sm text-fg-subtle">Šim sporta veidam vēl nav sezonu (tās pievieno sadaļā Sezonas).</p>}
            <div className="flex flex-col gap-2">
              {seasons.map((season, index) => (
                <details key={season.id} open={season.isCurrent || (index === 0 && !seasons.some((other) => other.isCurrent))} className="group relative open:mb-4" data-admin-search-group>
                  <summary className="cursor-pointer py-2 text-sm font-bold text-fg group-open:mb-3">
                    <CountLabel label={season.name} count={season.championships.length} />
                    {season.isCurrent && <span className="ml-2 text-xs font-semibold text-brand">Sezona mājaslapā</span>}
                  </summary>
                  {/* On the season's own line; a button may not sit inside the summary that folds it. */}
                  <AppLink
                    href={`/admin/cempionati/new?sezona=${season.id}`}
                    className="absolute top-0 right-0 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-sm font-semibold text-fg hover:bg-surface-hover"
                  >
                    + Čempionāts
                  </AppLink>
                  <TableScroll>
                    <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
                      <thead>
                        <tr className="border-b border-line-strong text-fg-subtle">
                          <th className="p-4 font-semibold"><span className="whitespace-nowrap">Čempionāts/pieteikums {season.id === firstSeasonId && <HelpTip topic="championships.table" label="Čempionātu tabula" />}</span></th>
                          <th className="p-4 font-semibold">Komandas</th>
                          <th className="p-4 font-semibold">Spēlētāji</th>
                          <th className="p-4 font-semibold">Avots</th>
                          <th className="p-4 font-semibold">Spēles</th>
                          <th className="p-4" />
                        </tr>
                      </thead>
                      {/* One body per championship: the search keeps a championship and its entries together. */}
                      {season.championships.map((championship) => {
                        const candidate = candidates.find((row) => row.id === championship.id);
                        return (
                          <tbody
                            key={championship.id}
                            data-admin-search-item={[championship.name, season.name, sport.name, ...championship.entries.map((entry) => entry.name)].join(" ")}
                            className="border-b border-line-strong last:border-0"
                          >
                            <tr className="bg-surface-raised">
                              <td colSpan={5} className="px-4 py-3">
                                <TextLink href={`/admin/cempionati/${championship.id}`} className={cn("font-bold", championship.isCurrent ? "text-fg" : "text-fg-subtle")}>{championship.name}</TextLink>
                                {championship.isMain && <span className="ml-2 rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success">galvenais</span>}
                                <span className="ml-2 text-xs text-fg-subtle">{tags(championship)}</span>
                                {/* Under the name, not in the last column: on a phone that one is past the table's edge. */}
                                {candidate && !championship.isMain && (
                                  <div className="mt-2"><MakeMainButton championshipId={championship.id} name={candidate.name} mainId={mainId} mainName={mainName} /></div>
                                )}
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="flex items-center justify-end gap-2">
                                  <DeleteAction compact action={deleteChampionship.bind(null, championship.id)} check={checkChampionshipDelete.bind(null, championship.id)} title={`Dzēst čempionātu „${championship.name}”?`} />
                                </div>
                              </td>
                            </tr>
                            {championship.entries.map((entry) => <EntryRow key={entry.id} entry={entry} friendly={championship.isFriendly} />)}
                            {championship.entries.length === 0 && (
                              <tr><td colSpan={6} className="py-3 pr-4 pl-8 text-fg-subtle">Vēl nav pieteikumu.</td></tr>
                            )}
                          </tbody>
                        );
                      })}
                      {season.championships.length === 0 && (
                        <tbody>
                          <tr>
                            <td colSpan={6} className="p-6 text-center text-fg-subtle">Šajā sezonā vēl nav čempionātu.</td>
                          </tr>
                        </tbody>
                      )}
                    </table>
                  </TableScroll>
                </details>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

function tags(championship: Championship): string {
  return [
    championship.isCurrent ? "aktuāls" : null,
    championship.isFriendly ? "draudzības" : null,
  ].filter(Boolean).join(" · ");
}

/** A gap (no team, nobody entered, no source) stands out; a friendly one needs neither source nor roster. */
function EntryRow({ entry, friendly }: { entry: Entry; friendly: boolean }) {
  const href = (tab: string) => `/admin/cempionati/pieteikums/${entry.id}?tab=${tab}`;
  const gap = "font-semibold text-warning";
  return (
    <tr className="border-t border-line">
      <td className="py-3 pr-4 pl-8 font-semibold"><TextLink href={href("pamati")}>{entry.name}</TextLink></td>
      <td className="p-4 py-3"><TextLink href={href("pamati")} className={entry.teams.length === 0 ? gap : "text-fg-subtle"}>{entry.teams.join(", ") || "nav"}</TextLink></td>
      <td className="p-4 py-3"><TextLink href={href("pieteikums")} className={entry.players === 0 && !friendly ? gap : "text-fg-subtle"}>{entry.players}</TextLink></td>
      <td className="p-4 py-3 whitespace-nowrap">
        <TextLink href={href("avoti")} className={entry.sources.length === 0 && !friendly ? gap : "text-fg-subtle"}>
          {entry.sources.map((source) => `${sourceTypeLabel(source.type)} · ${!source.isEnabled ? "izslēgts" : source.isScheduled ? "automātiski" : "ar roku"}`).join(", ") || "nav"}
        </TextLink>
      </td>
      <td className="p-4 py-3"><TextLink href={href("speles")} className="text-fg-subtle">{entry.games}</TextLink></td>
      <td />
    </tr>
  );
}
