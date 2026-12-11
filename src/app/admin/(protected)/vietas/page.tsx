import { AdminLink } from "@/components/admin/admin-link";
import { TableScroll } from "@/components/admin/table-scroll";
import { DeleteAction } from "@/components/admin/delete-action";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { HelpTip } from "@/components/admin/help-tip";
import { requireAdmin } from "@/lib/admin-session";
import { loadVenueList } from "@/lib/admin-sports-data";

import { checkVenueDelete, deleteVenue } from "./actions";

export default async function AdminVenuesPage() {
  await requireAdmin();
  const venues = await loadVenueList();

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy"><CountLabel label="Vietas" count={venues.length} /></h1>
        <AdminLink
          href="/admin/vietas/new"
          className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark"
        >
          + Pievienot
        </AdminLink>
      </div>

      <TableScroll>
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-400">
              <th className="p-4 font-semibold">Nosaukums</th>
              <th className="p-4 font-semibold">Adrese</th>
              <th className="p-4 font-semibold"><span className="whitespace-nowrap">Spēles <HelpTip topic="venues.usageColumns" label="Spēles" /></span></th>
              <th className="p-4 font-semibold">Notikumi</th>
              <th className="p-4" />
            </tr>
          </thead>
          <tbody>
            {venues.map((venue) => (
              <tr key={venue.id} className="border-b border-slate-100 last:border-0">
                <td className="p-4 font-semibold text-club-navy">
                  <TextLink href={`/admin/vietas/${venue.id}`}>{venue.name}</TextLink>
                  {venue.nameVariants.length > 0 && (
                    <span className="mt-1 block text-xs font-normal text-slate-400">Varianti: {venue.nameVariants.join(", ")}</span>
                  )}
                </td>
                <td className="p-4 text-slate-500">{venue.address ?? "—"}</td>
                <td className="p-4 text-slate-500">{venue.games}</td>
                <td className="p-4 text-slate-500">{venue.events}</td>
                <td className="p-4 text-right">
                  <div className="flex items-center justify-end gap-2">
                    <DeleteAction compact action={deleteVenue.bind(null, venue.id)} check={checkVenueDelete.bind(null, venue.id)} title={`Dzēst vietu „${venue.name}”?`} />
                  </div>
                </td>
              </tr>
            ))}
            {venues.length === 0 && (
              <tr>
                <td colSpan={5} className="p-8 text-center text-slate-400">Vēl nav nevienas vietas.</td>
              </tr>
            )}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}
