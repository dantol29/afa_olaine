import "server-only";

import { eq } from "drizzle-orm";

import { adminUsers } from "@/db/schema";
import type { Executor } from "@/lib/write/table-keys";

/** The person behind a session, without the password hash. */
export type AdminUser = {
  id: number;
  login: string;
  displayName: string;
  role: string;
  isActive: boolean;
  sessionVersion: number;
  mustChangePassword: boolean;
};

export async function loadAdminUser(database: Executor, userId: number): Promise<AdminUser | null> {
  const [user] = await database
    .select({
      id: adminUsers.id,
      login: adminUsers.login,
      displayName: adminUsers.displayName,
      role: adminUsers.role,
      isActive: adminUsers.isActive,
      sessionVersion: adminUsers.sessionVersion,
      mustChangePassword: adminUsers.mustChangePassword,
    })
    .from(adminUsers)
    .where(eq(adminUsers.id, userId));
  return user ?? null;
}
