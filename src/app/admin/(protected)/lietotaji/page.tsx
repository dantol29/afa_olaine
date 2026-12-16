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
        <h1 className="text-2xl font-extrabold text-fg"><CountLabel label="Lietotāji" count={users.length} /></h1>
        <AdminLink
          href="/admin/lietotaji/new"
          className="rounded-lg bg-brand text-on-brand px-4 py-2 text-sm font-semibold hover:bg-brand-strong"
        >
          + Pievienot
        </AdminLink>
      </div>

      <TableScroll>
        <table className="w-full overflow-hidden rounded-xl bg-surface text-left text-sm shadow-sm">
          <thead>
            <tr className="border-b border-line-strong text-fg-subtle">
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
              <tr key={user.id} className="border-b border-line last:border-0">
                <td className="p-4 font-semibold text-fg">
                  <TextLink href={`/admin/lietotaji/${user.id}`}>{user.login}</TextLink>
                  {(user.isOwner || user.id === owner.id) && (
                    <span className="mt-1 block text-xs font-normal text-fg-subtle">
                      {[user.isOwner && "Galvenais administrators", user.id === owner.id && "tas esat jūs"].filter(Boolean).join(", ")}
                    </span>
                  )}
                </td>
                <td className="p-4 text-fg-subtle">{user.displayName}</td>
                <td className="p-4 text-fg-subtle">{user.email ?? "—"}</td>
                <td className={user.isActive ? "p-4 text-fg-subtle" : "p-4 font-semibold text-brand"}>{user.isActive ? "Ieslēgta" : "Atslēgta"}</td>
                <td className="p-4 text-fg-subtle">{user.mustChangePassword ? "Pagaidu" : "Sava"}</td>
                <td className="whitespace-nowrap p-4 text-fg-subtle">{user.lastLoginAt === null ? "Nekad" : formatJournalTime(user.lastLoginAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </div>
  );
}
