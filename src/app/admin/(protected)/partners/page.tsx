import Image from "next/image";
import { AdminLink } from "@/components/admin/admin-link";
import { TableScroll } from "@/components/admin/table-scroll";

import { DeleteAction } from "@/components/admin/delete-action";
import { AdminSearch } from "@/components/admin/admin-search";
import { CountLabel } from "@/components/admin/count-label";
import { TextLink } from "@/components/admin/text-link";
import { requireAdmin } from "@/lib/admin-session";
import { getPartnersForAdmin } from "@/lib/partners-server";

import { deletePartner } from "./actions";

export default async function AdminPartnersPage() {
  await requireAdmin();
  const rows = await getPartnersForAdmin();

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy"><CountLabel label="Partneri" count={rows.length} /></h1>
        <AdminLink
          href="/admin/partners/new"
          className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark"
        >
          + Pievienot
        </AdminLink>
      </div>
      <AdminSearch placeholder="Meklēt partnerus…" />

      <TableScroll size="plain">
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-400">
              <th className="p-4 font-semibold">Logotips</th>
              <th className="p-4 font-semibold">Nosaukums</th>
              <th className="p-4 font-semibold">Izmērs</th>
              <th className="p-4" />
            </tr>
          </thead>
          <tbody>
            {rows.map((partner) => (
              <tr data-admin-search-item={`${partner.name} ${partner.size === "lg" ? "Liels" : "Mazs"}`} key={partner.id} className="border-b border-slate-100 last:border-0">
                <td className="p-4">
                  <Image
                    src={partner.logoUrl}
                    alt={partner.name}
                    width={80}
                    height={48}
                    className="h-10 w-20 rounded-lg bg-club-gray-light object-contain p-1"
                  />
                </td>
                <td className="p-4 font-semibold text-club-navy"><TextLink href={`/admin/partners/${partner.id}`}>{partner.name}</TextLink></td>
                <td className="p-4 text-slate-500">{partner.size === "lg" ? "Liels" : "Mazs"}</td>
                <td className="p-4 text-right">
                  <div className="flex items-center justify-end gap-2">
                    <DeleteAction
                      compact
                      action={deletePartner.bind(null, partner.id)}
                      title={`Dzēst partneri „${partner.name}”?`}
                      siteEffects={["Partneris vairs nebūs redzams."]}
                    />
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="p-8 text-center text-slate-400">
                  Nav pievienots neviens partneris.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}
