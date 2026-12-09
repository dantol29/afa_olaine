import { Pencil } from "lucide-react";

import { AdminLink } from "@/components/admin/admin-link";
import { RefusableDeleteButton } from "@/components/admin/refusable-delete-button";
import { loadVenueList } from "@/lib/admin-sports-data";

import { deleteVenue } from "./actions";

export default async function AdminVenuesPage() {
  const venues = await loadVenueList();

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy">Vietas</h1>
        <AdminLink
          href="/admin/vietas/new"
          className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark"
        >
          + Pievienot
        </AdminLink>
      </div>

      <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
        <thead>
          <tr className="border-b border-slate-200 text-slate-400">
            <th className="p-4 font-semibold">Nosaukums</th>
            <th className="p-4 font-semibold">Adrese</th>
            <th className="p-4 font-semibold">Spēles</th>
            <th className="p-4 font-semibold">Notikumi</th>
            <th className="p-4" />
          </tr>
        </thead>
        <tbody>
          {venues.map((venue) => (
            <tr key={venue.id} className="border-b border-slate-100 last:border-0">
              <td className="p-4 font-semibold text-club-navy">
                <AdminLink href={`/admin/vietas/${venue.id}`} className="hover:underline">{venue.name}</AdminLink>
                {venue.nameVariants.length > 0 && (
                  <span className="mt-1 block text-xs font-normal text-slate-400">Varianti: {venue.nameVariants.join(", ")}</span>
                )}
              </td>
              <td className="p-4 text-slate-500">{venue.address ?? "—"}</td>
              <td className="p-4 text-slate-500">{venue.games}</td>
              <td className="p-4 text-slate-500">{venue.events}</td>
              <td className="p-4 text-right">
                <div className="flex items-center justify-end gap-2">
                  <AdminLink
                    href={`/admin/vietas/${venue.id}`}
                    aria-label={`Rediģēt vietu "${venue.name}"`}
                    title="Rediģēt"
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-club-navy transition hover:bg-club-gray-light"
                  >
                    <Pencil className="h-4 w-4" />
                  </AdminLink>
                  <RefusableDeleteButton action={deleteVenue.bind(null, venue.id)} confirmMessage={`Dzēst vietu "${venue.name}"?`} />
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
    </div>
  );
}
