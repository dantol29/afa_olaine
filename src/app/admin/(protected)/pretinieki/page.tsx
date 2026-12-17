import Image from "next/image";

import { AppLink } from "@/components/app-link";
import { AdminSearch } from "@/components/admin/admin-search";
import { TableScroll } from "@/components/admin/table-scroll";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { DeleteAction } from "@/components/admin/delete-action";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { requireAdmin } from "@/lib/admin-session";
import { countOpponentsBySport, loadOpponentList, loadSportTabs } from "@/lib/admin-sports-data";
import { parseListSort, sortListRows } from "@/lib/list-sort";
import { SortHeading } from "@/components/admin/season-stats";

import { checkOpponentDelete, deleteOpponent } from "./actions";

const LOGO_SIZE = 32;
const SORTS = ["name", "games"] as const;

export default async function AdminOpponentsPage({ searchParams }: { searchParams: Promise<{ veids?: string; sort?: string; dir?: string }> }) {
  await requireAdmin();
  const query = await searchParams;
  const { veids } = query;
  const { sort, reversed } = parseListSort(query, SORTS, "name");
  const sports = await loadSportTabs();
  const sport = sports.find((candidate) => String(candidate.id) === veids) ?? sports[0];
  const [loaded, bySport] = await Promise.all([sport ? loadOpponentList(sport.id) : [], countOpponentsBySport()]);
  const sorting = { sort, reversed, href: sport ? `/admin/pretinieki?veids=${sport.id}` : "/admin/pretinieki", defaultSort: "name" };
  const opponents = sort === "name" ? sortListRows(loaded, (opponent) => opponent.name, true, reversed)
    : sortListRows(loaded, (opponent) => opponent.games, false, reversed);

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-fg"><CountLabel label="Pretinieki" count={[...bySport.values()].reduce((sum, value) => sum + value, 0)} /></h1>
        {sport && (
          <AppLink
            href={`/admin/pretinieki/new?veids=${sport.id}`}
            className="rounded-lg bg-brand text-on-brand px-4 py-2 text-sm font-semibold hover:bg-brand-strong"
          >
            + Pievienot
          </AppLink>
        )}
      </div>

      {!sport && <p className="rounded-xl bg-surface p-8 text-center text-sm text-fg-subtle shadow-sm">Vēl nav neviena sporta veida.</p>}
      {sport && (
        <>
          <AdminTabs active={String(sport.id)} tabs={sports.map((tab) => ({ key: String(tab.id), label: tab.name, href: `/admin/pretinieki?veids=${tab.id}`, count: bySport.get(tab.id) ?? 0 }))} />
          <AdminSearch key={sport.id} placeholder="Meklēt pretiniekus (šajā sporta veidā)…" help={<HelpTip topic="opponents.search" label="Meklēt pretiniekus" />} />
          <TableScroll size="plain">
            <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
              <thead>
                <tr className="border-b border-line-strong text-fg-subtle">
                  <th className="p-4 font-semibold">Logo</th>
                  <SortHeading column="name" label="Nosaukums" sorting={sorting} firstAscending />
                  <SortHeading column="games" label="Spēles" sorting={sorting} after={<HelpTip topic="opponents.gamesColumn" label="Spēles" />} />
                  <th className="p-4" />
                </tr>
              </thead>
              <tbody>
                {opponents.map((opponent) => (
                  <tr key={opponent.id} data-admin-search-item={[opponent.name, ...opponent.aliasNames].join(" ")} className="border-b border-line last:border-0">
                    <td className="p-4">
                      {opponent.logoUrl
                        ? <Image src={opponent.logoUrl} alt={opponent.name} width={LOGO_SIZE} height={LOGO_SIZE} className="size-8 object-contain" />
                        : <span className="text-fg-subtle">—</span>}
                    </td>
                    <td className="p-4 font-semibold text-fg">
                      <TextLink href={`/admin/pretinieki/${opponent.id}`}>{opponent.name}</TextLink>
                    </td>
                    <td className="p-4 text-fg-subtle">{opponent.games > 0 ? <TextLink href={`/admin/pretinieki/${opponent.id}?tab=speles`}>{opponent.games}</TextLink> : opponent.games}</td>
                    <td className="p-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <DeleteAction compact action={deleteOpponent.bind(null, opponent.id)} check={checkOpponentDelete.bind(null, opponent.id)} title={`Dzēst pretinieku „${opponent.name}”?`} />
                      </div>
                    </td>
                  </tr>
                ))}
                {opponents.length === 0 && (
                  <tr>
                    <td colSpan={4} className="p-8 text-center text-fg-subtle">Šim sporta veidam vēl nav pretinieku.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </TableScroll>
        </>
      )}
    </div>
  );
}
