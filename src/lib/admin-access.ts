// Who may open what, decided from the session cookie's data and the person's row as it is now. No database and no
// request here, so every case is testable; the guards of src/lib/admin-session.ts act on the answer.

export const OWNER_ROLE = "owner";
/** The database keeps no list of roles; a value this list does not name gives no access. */
const KNOWN_ROLES: readonly string[] = [OWNER_ROLE, "admin"];

export const isKnownRole = (role: string) => KNOWN_ROLES.includes(role);

/** "password": the password screen, open with a temporary password too. */
export type AccessLevel = "password" | "admin" | "owner";
export type Access = "allow" | "login" | "change-password" | "forbidden";

export type AccessUser = { id: number; role: string; isActive: boolean; sessionVersion: number; mustChangePassword: boolean };

export function decideAccess(
  session: { userId: number; sessionVersion: number } | null,
  user: AccessUser | null | undefined,
  level: AccessLevel,
): Access {
  // No session, no such person, switched off, or the sessions were ended (reset, disable, password change).
  if (!session || !user || user.id !== session.userId || !user.isActive || user.sessionVersion !== session.sessionVersion) return "login";
  if (!isKnownRole(user.role)) return "forbidden";
  if (level === "password") return "allow";
  if (user.mustChangePassword) return "change-password";
  if (level === "owner" && user.role !== OWNER_ROLE) return "forbidden";
  return "allow";
}
