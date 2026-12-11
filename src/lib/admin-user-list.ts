import "server-only";

import { asc, eq } from "drizzle-orm";

import { db } from "@/db/client";
import { adminUsers } from "@/db/schema";
import { OWNER_ROLE } from "@/lib/admin-access";
import type { Executor } from "@/lib/write/table-keys";

// What «Lietotāji» shows. The columns are named one by one: the password hash must not reach a page or the browser.

const SHOWN = {
  id: adminUsers.id,
  login: adminUsers.login,
  displayName: adminUsers.displayName,
  email: adminUsers.email,
  role: adminUsers.role,
  isActive: adminUsers.isActive,
  mustChangePassword: adminUsers.mustChangePassword,
  lastLoginAt: adminUsers.lastLoginAt,
};

const shown = ({ role, ...user }: { role: string } & Omit<AdminUserRow, "isOwner">): AdminUserRow => ({ ...user, isOwner: role === OWNER_ROLE });

export type AdminUserRow = {
  id: number;
  login: string;
  displayName: string;
  email: string | null;
  isOwner: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: number | null;
};

export async function loadAdminUserList(database: Executor = db): Promise<AdminUserRow[]> {
  return (await database.select(SHOWN).from(adminUsers).orderBy(asc(adminUsers.login))).map(shown);
}

export async function loadAdminUserCard(userId: number, database: Executor = db): Promise<AdminUserRow | null> {
  const [user] = await database.select(SHOWN).from(adminUsers).where(eq(adminUsers.id, userId));
  return user ? shown(user) : null;
}
