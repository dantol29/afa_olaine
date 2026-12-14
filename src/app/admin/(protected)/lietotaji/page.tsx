import { AdminLink } from "@/components/admin/admin-link";
import { CountLabel } from "@/components/admin/count-label";
import { TableScroll } from "@/components/admin/table-scroll";
import { TextLink } from "@/components/admin/text-link";
import { formatJournalTime } from "@/lib/admin-journal-format";
import { requireOwner } from "@/lib/admin-session";
import { loadAdminUserList } from "@/lib/admin-user-list";

export default async function AdminUsersPage() {
  const owner = await requireOwner();
  const users = await loadAdminUserList();

  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-club-navy"><CountLabel label="Lietotāji" count={users.length} /></h1>
        <AdminLink
          href="/admin/lietotaji/new"
          className="rounded-lg bg-club-red px-4 py-2 text-sm font-semibold text-white hover:bg-club-red-dark"
        >
          + Pievienot
        </AdminLink>
      </div>

      <TableScroll>
        <table className="w-full overflow-hidden rounded-xl bg-white text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-slate-200 text-slate-400">
              <th className="p-4 font-semibold">Lietotājvārds</th>
              <th className="p-4 font-semibold">Vārds</th>
              <th className="p-4 font-semibold">E-pasts</th>
              <th className="p-4 font-semibold">Piekļuve</th>
              <th className="p-4 font-semibold">Parole</th>
              <th className="p-4 font-semibold">Pēdējoreiz ienācis</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id} className="border-b border-slate-100 last:border-0">
                <td className="p-4 font-semibold text-club-navy">
                  <TextLink href={`/admin/lietotaji/${user.id}`}>{user.login}</TextLink>
                  {(user.isOwner || user.id === owner.id) && (
                    <span className="mt-1 block text-xs font-normal text-slate-400">
                      {[user.isOwner && "Galvenais administrators", user.id === owner.id && "tas esat jūs"].filter(Boolean).join(", ")}
                    </span>
                  )}
                </td>
                <td className="p-4 text-slate-500">{user.displayName}</td>
                <td className="p-4 text-slate-500">{user.email ?? "—"}</td>
                <td className={user.isActive ? "p-4 text-slate-500" : "p-4 font-semibold text-club-red"}>{user.isActive ? "Ieslēgta" : "Atslēgta"}</td>
                <td className="p-4 text-slate-500">{user.mustChangePassword ? "Pagaidu" : "Sava"}</td>
                <td className="whitespace-nowrap p-4 text-slate-500">{user.lastLoginAt === null ? "Nekad" : formatJournalTime(user.lastLoginAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}
