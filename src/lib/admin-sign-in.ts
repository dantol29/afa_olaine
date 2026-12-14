import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { adminUsers } from "@/db/schema";
import { isKnownRole } from "@/lib/admin-access";
import {
  canonicalPassword, DUMMY_PASSWORD_HASH, hashPassword, isPasswordTooLong, normalizeLogin, passwordProblem, verifyPassword,
} from "@/lib/admin-credentials.mjs";
import { HashQueueFull, runHash } from "@/lib/hash-queue";
import { clearLoginAttempts, reserveLoginAttempt } from "@/lib/rate-limit";
import { withoutQueryValues } from "@/lib/without-query-values";
import { withServiceWrite } from "@/lib/write/service-write";
import type { Executor } from "@/lib/write/table-keys";

// Signing in, signing out and changing one's own password. Hashing happens outside the write transaction (it is slow and the write
// queue is shared); the transaction then re-reads the person and goes on only if nothing changed meanwhile, so a reset
// or a switch-off that happened during the comparison wins.

/** `verify` and `hash` are given by tests that change the database between the comparison and the write. */
type Hashing = { verify?: typeof verifyPassword; hash?: typeof hashPassword };

export type SignInResult =
  | { ok: true; user: { id: number; sessionVersion: number; mustChangePassword: boolean } }
  /** "invalid": unknown login, switched off and wrong password are not told apart. */
  | { ok: false; reason: "invalid" | "limited" | "busy" };

export async function signIn(
  database: Executor,
  { login: typedLogin, password, address }: { login: string; password: string; address: string },
  { verify = verifyPassword }: Hashing = {},
): Promise<SignInResult> {
  const login = normalizeLogin(typedLogin);
  // Asked before an attempt is counted: a crowded server must not use up the person's attempts.
  if (runHash.isFull()) return { ok: false, reason: "busy" };
  if (!(await reserveLoginAttempt({ address, login }, database))) return { ok: false, reason: "limited" };
  if (!password || isPasswordTooLong(password)) return { ok: false, reason: "invalid" };

  const [found] = await database.select().from(adminUsers).where(eq(adminUsers.login, login));
  const account = found && found.isActive && isKnownRole(found.role) ? found : null;
  let matches: boolean;
  try {
    matches = await runHash(() => verify(password, account?.passwordHash ?? DUMMY_PASSWORD_HASH));
  } catch (error) {
    if (error instanceof HashQueueFull) return { ok: false, reason: "busy" };
    throw error;
  }
  if (!account || !matches) return { ok: false, reason: "invalid" };

  return withoutQueryValues(() => withServiceWrite(async (service): Promise<SignInResult> => {
    const [user] = await service.update(adminUsers)
      .set({ lastLoginAt: Date.now() })
      .where(and(
        eq(adminUsers.id, account.id),
        eq(adminUsers.isActive, true),
        eq(adminUsers.role, account.role),
        eq(adminUsers.sessionVersion, account.sessionVersion),
        eq(adminUsers.passwordHash, account.passwordHash),
      ))
      .returning({ id: adminUsers.id, sessionVersion: adminUsers.sessionVersion, mustChangePassword: adminUsers.mustChangePassword });
    if (!user) return { ok: false, reason: "invalid" };
    await clearLoginAttempts(service, { address, login });
    return { ok: true, user };
  }, database));
}

/** Signing out: raising the version makes every token issued so far worthless, on this device and any other. A token
 *  of an earlier version changes nothing, so an old cookie cannot sign its owner out again. */
export async function endSessions(database: Executor, { userId, sessionVersion }: { userId: number; sessionVersion: number }): Promise<void> {
  await withServiceWrite(async (service) => {
    await service.update(adminUsers)
      .set({ sessionVersion: sql`${adminUsers.sessionVersion} + 1` })
      .where(and(eq(adminUsers.id, userId), eq(adminUsers.sessionVersion, sessionVersion)));
  }, database);
}

export type PasswordChange = {
  userId: number;
  /** Of the session asking: a session ended meanwhile changes nothing. */
  sessionVersion: number;
  currentPassword: string;
  newPassword: string;
  address: string;
};

export type PasswordChangeResult =
  | { ok: true; sessionVersion: number }
  | { ok: false; reason: "stale" | "limited" | "busy" | "wrong-current" }
  | { ok: false; reason: "rejected"; message: string };

export async function changeOwnPassword(
  database: Executor,
  { userId, sessionVersion, currentPassword, newPassword, address }: PasswordChange,
  { verify = verifyPassword, hash = hashPassword }: Hashing = {},
): Promise<PasswordChangeResult> {
  const [account] = await database.select().from(adminUsers).where(eq(adminUsers.id, userId));
  if (!account || !account.isActive || account.sessionVersion !== sessionVersion) return { ok: false, reason: "stale" };

  // What the new password lacks says nothing about the current one: answered without counting an attempt.
  const problem = passwordProblem(newPassword, account.login)
    ?? (canonicalPassword(newPassword) === canonicalPassword(currentPassword) ? "Jaunajai parolei jāatšķiras no pašreizējās." : null);
  if (problem) return { ok: false, reason: "rejected", message: problem };

  // Guessing the current password from a session left open is limited like signing in.
  const source = { address, login: account.login };
  if (runHash.isFull()) return { ok: false, reason: "busy" };
  if (!(await reserveLoginAttempt(source, database))) return { ok: false, reason: "limited" };

  let passwordHash: string;
  try {
    if (isPasswordTooLong(currentPassword) || !(await runHash(() => verify(currentPassword, account.passwordHash)))) {
      return { ok: false, reason: "wrong-current" };
    }
    passwordHash = await runHash(() => hash(newPassword));
  } catch (error) {
    if (error instanceof HashQueueFull) return { ok: false, reason: "busy" };
    throw error;
  }

  return withoutQueryValues(() => withServiceWrite(async (service): Promise<PasswordChangeResult> => {
    // The new hash and the end of every other session are one statement.
    const [changed] = await service.update(adminUsers)
      .set({ passwordHash, mustChangePassword: false, sessionVersion: sql`${adminUsers.sessionVersion} + 1` })
      .where(and(
        eq(adminUsers.id, account.id),
        eq(adminUsers.isActive, true),
        eq(adminUsers.sessionVersion, account.sessionVersion),
        eq(adminUsers.passwordHash, account.passwordHash),
      ))
      .returning({ sessionVersion: adminUsers.sessionVersion });
    if (!changed) return { ok: false, reason: "stale" };
    await clearLoginAttempts(service, source);
    return { ok: true, sessionVersion: changed.sessionVersion };
  }, database));
}
