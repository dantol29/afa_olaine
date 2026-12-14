import { notFound } from "next/navigation";

import { requireOwner } from "@/lib/admin-session";
import { loadAdminUserCard } from "@/lib/admin-user-list";

import { UserAccess } from "./user-access";
import { UserForm } from "./user-form";

export default async function AdminUserCardPage({ params }: { params: Promise<{ id: string }> }) {
  const owner = await requireOwner();
  const { id } = await params;
  if (id === "new") return <UserForm mode="create" />;

  const userId = Number(id);
  if (!Number.isSafeInteger(userId)) notFound();
  const user = await loadAdminUserCard(userId);
  if (!user) notFound();

  return (
    <div>
      <h1 className="mb-1 text-2xl font-extrabold text-club-navy">{user.displayName}</h1>
      <p className="mb-6 text-sm text-slate-500">Lietotājvārds: <span className="font-semibold">{user.login}</span> (to nevar mainīt)</p>
      <UserForm mode="edit" user={{ id: user.id, displayName: user.displayName, email: user.email }} />
      <UserAccess
        key={user.id}
        userId={user.id}
        login={user.login}
        isActive={user.isActive}
        mustChangePassword={user.mustChangePassword}
        isSelf={user.id === owner.id}
      />
    </div>
  );
}
