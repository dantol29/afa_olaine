import { AppLink } from "@/components/app-link";
import { TableScroll } from "@/components/admin/table-scroll";
import { DeleteAction } from "@/components/admin/delete-action";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { requireAdmin } from "@/lib/admin-session";
import { loadVenueList } from "@/lib/admin-sports-data";
import { parseListSort, sortListRows } from "@/lib/list-sort";
import { SortHeading } from "@/components/admin/season-stats";

import { checkVenueDelete, deleteVenue } from "./actions";

const SORTS = ["name", "games", "events"] as const;
const HREF = "/admin/vietas";

export default async function AdminVenuesPage({ searchParams }: { searchParams: Promise<{ sort?: string; dir?: string }> }) {
  await requireAdmin();
  const { sort, reversed } = parseListSort(await searchParams, SORTS, "name");
  const sorting = { sort, reversed, href: HREF, defaultSort: "name" };
  const loaded = await loadVenueList();
  const venues = sort === "name" ? sortListRows(loaded, (venue) => venue.name, true, reversed)
    : sortListRows(loaded, (venue) => venue[sort], false, reversed);

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-fg"><CountLabel label="Vietas" count={venues.length} /></h1>
        <AppLink
          href="/admin/vietas/new"
          className="rounded-lg bg-brand text-on-brand px-4 py-2 text-sm font-semibold hover:bg-brand-strong"
        >
          + Pievienot
        </AppLink>
      </div>

      <TableScroll>
        <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-line-strong text-fg-subtle">
              <SortHeading column="name" label="Nosaukums" sorting={sorting} firstAscending />
              <th className="p-4 font-semibold">Adrese</th>
              <SortHeading column="games" label="Spēles" sorting={sorting} after={<HelpTip topic="venues.usageColumns" label="Spēles" />} />
              <SortHeading column="events" label="Pasākumi" sorting={sorting} />
              <th className="p-4" />
            </tr>
          </thead>
          <tbody>
            {venues.map((venue) => (
              <tr key={venue.id} className="border-b border-line last:border-0">
                <td className="p-4 font-semibold text-fg">
                  <TextLink href={`/admin/vietas/${venue.id}`}>{venue.name}</TextLink>
                  {venue.nameVariants.length > 0 && (
                    <span className="mt-1 block text-xs font-normal text-fg-subtle">Varianti: {venue.nameVariants.join(", ")}</span>
                  )}
                </td>
                <td className="p-4 text-fg-subtle">{venue.address ?? "—"}</td>
                <td className="p-4 text-fg-subtle">{venue.games > 0 ? <TextLink href={`/admin/vietas/${venue.id}?tab=speles`}>{venue.games}</TextLink> : venue.games}</td>
                <td className="p-4 text-fg-subtle">{venue.events}</td>
                <td className="p-4 text-right">
                  <div className="flex items-center justify-end gap-2">
                    <DeleteAction compact action={deleteVenue.bind(null, venue.id)} check={checkVenueDelete.bind(null, venue.id)} title={`Dzēst vietu „${venue.name}”?`} />
                  </div>
                </td>
              </tr>
            ))}
            {venues.length === 0 && (
              <tr>
                <td colSpan={5} className="p-8 text-center text-fg-subtle">Vēl nav nevienas vietas.</td>
              </tr>
            )}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}
