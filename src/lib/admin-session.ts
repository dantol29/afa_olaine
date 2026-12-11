import "server-only";

import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { db } from "@/db/client";
import { type AccessLevel, decideAccess } from "@/lib/admin-access";
import { LOGIN_PATH } from "@/lib/admin-only";
import { type AdminUser, loadAdminUser } from "@/lib/admin-user-lookup";
import { PASSWORD_PATH, SESSION_COOKIE_NAME, SESSION_END_PATH, verifySessionToken } from "@/lib/auth";

// The guards of the admin. Proxy (src/proxy.ts) only checks the cookie's signature, and Server Actions are direct
// POSTs to a page's address that a proxy matcher can miss after a refactor, so every admin action, page and route
// handler calls its guard as its first statement (src/app/admin/admin-guard.test.ts lists which one).

async function decideRequest(level: AccessLevel) {
  const session = await verifySessionToken((await cookies()).get(SESSION_COOKIE_NAME)?.value);
  const user = session ? await loadAdminUser(db, session.userId) : null;
  return { session, user, access: decideAccess(session, user, level) };
}

async function guard(level: AccessLevel): Promise<AdminUser> {
  const { session, user, access } = await decideRequest(level);
  if (access === "allow") return user!;
  if (access === "change-password") redirect(PASSWORD_PATH);
  // Not a redirect: someone signed in but without the right has nowhere to be sent without going round in circles.
  if (access === "forbidden") notFound();
  // A signed cookie that no longer counts is removed on the way to the login page.
  redirect(session ? SESSION_END_PATH : LOGIN_PATH);
}

/** A signed-in, active person with their own password and a known role. */
export function requireAdmin(): Promise<AdminUser> {
  return guard("admin");
}

/** The same, and only the owner. */
export function requireOwner(): Promise<AdminUser> {
  return guard("owner");
}

/** For the password screen only: a temporary password is enough. */
export function requirePasswordAccess(): Promise<AdminUser> {
  return guard("password");
}

/** For the menu only: it refuses and redirects nobody. Every owner page and action has its own guard. */
export async function isOwnerSession(): Promise<boolean> {
  return (await decideRequest("owner")).access === "allow";
}
