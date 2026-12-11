import { AdminLink } from "@/components/admin/admin-link";
import { TableScroll } from "@/components/admin/table-scroll";
import { AdminSearch } from "@/components/admin/admin-search";
import { AdminTabs } from "@/components/admin/admin-tabs";
import { PersonPhoto } from "@/components/admin/person-photo";
import { DeleteAction } from "@/components/admin/delete-action";
import { TextLink } from "@/components/admin/text-link";
import { countStaffTabs, loadRoles, loadStaffList } from "@/lib/admin-club-data";
import { requireAdmin } from "@/lib/admin-session";
import { STATUS_LABELS } from "@/lib/club-labels";

import { checkStaffDelete, deleteStaff } from "./actions";
import { RolesTable } from "./roles-table";
import { roleVersion } from "./staff-writes";

const TABS = [
  { key: "cilveki", label: "Cilvēki", href: "/admin/vadiba" },
  { key: "lomas", label: "Lomas", href: "/admin/vadiba?tab=lomas" },
] as const;

/** "U15 — Galvenais treneris" or "Klubs — …" for a position without a team. */
function positionLabel(position: { teamLabel: string | null; role: { name: string } }) {
  return `${position.teamLabel ?? "Klubs"} — ${position.role.name}`;
}

export default async function AdminStaffPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireAdmin();
  const active = (await searchParams).tab === "lomas" ? "lomas" : "cilveki";
  const counted = await countStaffTabs();

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy">Vadība</h1>
        {active === "cilveki" && (
          <AdminLink
            href="/admin/vadiba/new"
            className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark"
          >
            + Pievienot
          </AdminLink>
        )}
      </div>
      <AdminTabs tabs={TABS.map((tab) => ({ ...tab, count: counted[tab.key] }))} active={active} />
      {active === "lomas" ? <RolesTable roles={(await loadRoles()).map((role) => ({ ...role, version: roleVersion(role) }))} /> : <StaffList />}
    </div>
  );
}

async function StaffList() {
  const people = await loadStaffList();
  return (
    <div>
      <AdminSearch placeholder="Meklēt cilvēkus…" />
      {people.length === 0 ? (
        <p className="rounded-xl bg-white p-8 text-center text-sm text-slate-400 shadow-sm">Vēl nav neviena cilvēka.</p>
      ) : (
        <TableScroll>
          <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
            <thead>
              <tr className="border-b border-slate-200 text-slate-400">
                <th className="p-4 font-semibold">Foto</th>
                <th className="p-4 font-semibold">Vārds</th>
                <th className="p-4 font-semibold">Amati</th>
                <th className="p-4 font-semibold">Statuss</th>
                <th className="p-4" />
              </tr>
            </thead>
            <tbody>
              {people.map((person) => {
                const positions = person.positions.map((position) => ({ id: position.id, label: positionLabel(position) }));
                return (
                  <tr
                    key={person.id}
                    data-admin-search-item={`${person.name} ${positions.map((position) => position.label).join(" ")}`}
                    className="border-b border-slate-100 last:border-0"
                  >
                    <td className="p-4">
                      <PersonPhoto src={person.photoUrl} name={person.name} />
                    </td>
                    <td className="p-4 font-semibold text-club-navy">
                      <TextLink href={`/admin/vadiba/${person.id}`}>{person.name}</TextLink>
                      {!person.isVisible && <span className="mt-1 block text-xs font-normal text-slate-400">slēpts mājaslapā</span>}
                    </td>
                    <td className="p-4 text-slate-500">
                      {positions.length > 0 ? positions.map((position) => <span key={position.id} className="block">{position.label}</span>) : "—"}
                    </td>
                    <td className="p-4 text-slate-500">{STATUS_LABELS[person.status]}</td>
                    <td className="p-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <DeleteAction compact action={deleteStaff.bind(null, person.id)} check={checkStaffDelete.bind(null, person.id)} title={`Dzēst „${person.name}”?`} what="Kopā tiek dzēsti cilvēka amati un vārda varianti." />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      )}
    </div>
  );
}
