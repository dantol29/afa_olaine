import "server-only";

import { and, count, eq, ne, sql } from "drizzle-orm";

import { db } from "@/db/client";
import { adminUsers } from "@/db/schema";
import { OWNER_ROLE } from "@/lib/admin-access";
import {
  generateTemporaryPassword, hashPassword, isValidLogin, LOGIN_MAX_LENGTH, normalizeLogin,
} from "@/lib/admin-credentials.mjs";
import {
  DISPLAY_NAME_MAX_LENGTH, displayNameProblem, emailProblem, isLastEnabledOwner, normalizeDisplayName, normalizeEmail,
} from "@/lib/admin-user-rules.mjs";
import { HashQueueFull, runHash } from "@/lib/hash-queue";
import { clearLoginLockout } from "@/lib/rate-limit";
import { withServiceWrite } from "@/lib/write/service-write";
import { withoutQueryValues } from "@/lib/without-query-values";
import type { Executor } from "@/lib/write/table-keys";

// Saves of «Lietotāji», kept apart from the Server Actions so tests can run them. admin_users is a service table:
// nothing here goes into the journal. Whatever depends on the stored rows is checked inside the transaction that
// writes; a password is hashed before it, outside the write queue.

export type UserResult<T = null> = { ok: T } | { error: string };

const NEW_ADMIN_ROLE = "admin";
const NOT_FOUND = "Lietotājs nav atrasts.";
const BUSY = "Serveris šobrīd ir aizņemts. Mēģini vēlreiz pēc brīža.";
export const OWN_RESET_REFUSAL = "Savu paroli maina sadaļā „Mans konts”.";
export const OWN_DISABLE_REFUSAL = "Sevi atslēgt nevar: jūs esat vienīgais aktīvais galvenais administrators.";
const LAST_OWNER_REFUSAL = "Vienīgo aktīvo galveno administratoru atslēgt nevar.";

/** `hash` is given by tests. */
type Hashing = { hash?: typeof hashPassword };

const taken = (login: string) => `Lietotājs ar lietotājvārdu „${login}” jau ir.`;

function parseDetails(formData: FormData): { displayName: string; email: string | null } | { error: string } {
  const displayName = normalizeDisplayName(formData.get("displayName"));
  const email = normalizeEmail(formData.get("email"));
  const nameProblem = displayNameProblem(displayName);
  if (nameProblem === "empty") return { error: "Ierakstiet vārdu." };
  if (nameProblem) return { error: `Vārds nedrīkst būt garāks par ${DISPLAY_NAME_MAX_LENGTH} rakstzīmēm.` };
  if (emailProblem(email)) return { error: "E-pasta adrese nav pareiza." };
  return { displayName, email };
}

/** A temporary password and its hash; null when too many passwords are being checked at once. */
async function makeTemporaryPassword(login: string, hash: typeof hashPassword) {
  const password = generateTemporaryPassword(login);
  try {
    return { password, passwordHash: await runHash(() => hash(password)) };
  } catch (error) {
    if (error instanceof HashQueueFull) return null;
    throw error;
  }
}

/**
 * The number of a user as a Server Action gets it: whatever the request says. Only a positive whole number is one (as
 * it is, or written plainly): the database would also find the record for "1" or "1.0", which the comparison with the
 * one who asks would not.
 */
function userNumber(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : null;
  return number !== null && Number.isSafeInteger(number) && number > 0 ? number : null;
}

async function findUser(executor: Executor, userId: number) {
  const [user] = await executor
    .select({ id: adminUsers.id, login: adminUsers.login, role: adminUsers.role, isActive: adminUsers.isActive })
    .from(adminUsers)
    .where(eq(adminUsers.id, userId));
  return user;
}

async function findByLogin(executor: Executor, login: string) {
  const [user] = await executor.select({ id: adminUsers.id }).from(adminUsers).where(eq(adminUsers.login, login));
  return user;
}

/** An ordinary admin with a temporary password. The owner is only ever made by the server command. */
export async function createUser(
  formData: FormData,
  database: Executor = db,
  { hash = hashPassword }: Hashing = {},
): Promise<UserResult<{ id: number; login: string; temporaryPassword: string }>> {
  const login = normalizeLogin(formData.get("login") ?? "");
  if (!isValidLogin(login)) return { error: `Lietotājvārds: no 1 līdz ${LOGIN_MAX_LENGTH} rakstzīmēm a–z, 0–9, punkts, _ vai -.` };
  const details = parseDetails(formData);
  if ("error" in details) return details;
  // Asked first so that a taken login costs no hashing; asked again where it counts.
  if (await findByLogin(database, login)) return { error: taken(login) };
  const secret = await makeTemporaryPassword(login, hash);
  if (!secret) return { error: BUSY };

  return withoutQueryValues(() => withServiceWrite(async (service, transaction) => {
    if (await findByLogin(transaction, login)) return { error: taken(login) };
    const [{ id }] = await service.insert(adminUsers)
      .values({ ...details, login, passwordHash: secret.passwordHash, role: NEW_ADMIN_ROLE, mustChangePassword: true, createdAt: Date.now() })
      .returning({ id: adminUsers.id });
    return { ok: { id, login, temporaryPassword: secret.password } };
  }, database));
}

/** Name and address; the login, the role and the access stay as they are. */
export async function saveUser(sent: unknown, formData: FormData, database: Executor = db): Promise<UserResult> {
  const userId = userNumber(sent);
  if (userId === null) return { error: NOT_FOUND };
  const details = parseDetails(formData);
  if ("error" in details) return details;
  return withServiceWrite(async (service) => {
    const [saved] = await service.update(adminUsers).set(details).where(eq(adminUsers.id, userId)).returning({ id: adminUsers.id });
    return saved ? { ok: null } : { error: NOT_FOUND };
  }, database);
}

export async function disableUser(sent: unknown, actorId: number, database: Executor = db): Promise<UserResult> {
  const userId = userNumber(sent);
  if (userId === null) return { error: NOT_FOUND };
  return withServiceWrite(async (service, transaction) => {
    const user = await findUser(transaction, userId);
    if (!user) return { error: NOT_FOUND };
    const [others] = await transaction.select({ n: count() }).from(adminUsers)
      .where(and(eq(adminUsers.role, OWNER_ROLE), eq(adminUsers.isActive, true), ne(adminUsers.id, userId)));
    if (isLastEnabledOwner(user, others.n)) return { error: user.id === actorId ? OWN_DISABLE_REFUSAL : LAST_OWNER_REFUSAL };
    // The version goes up so that enabling again does not bring the old sessions back.
    await service.update(adminUsers)
      .set({ isActive: false, sessionVersion: sql`${adminUsers.sessionVersion} + 1` })
      .where(eq(adminUsers.id, userId));
    return { ok: null };
  }, database);
}

export async function enableUser(sent: unknown, database: Executor = db): Promise<UserResult> {
  const userId = userNumber(sent);
  if (userId === null) return { error: NOT_FOUND };
  return withServiceWrite(async (service) => {
    const [enabled] = await service.update(adminUsers).set({ isActive: true }).where(eq(adminUsers.id, userId)).returning({ id: adminUsers.id });
    return enabled ? { ok: null } : { error: NOT_FOUND };
  }, database);
}

/** A new temporary password: the person is signed out everywhere and may try to sign in again at once. */
export async function resetUserPassword(
  sent: unknown,
  actorId: number,
  database: Executor = db,
  { hash = hashPassword }: Hashing = {},
): Promise<UserResult<{ temporaryPassword: string }>> {
  const userId = userNumber(sent);
  const user = userId === null ? undefined : await findUser(database, userId);
  if (userId === null || !user) return { error: NOT_FOUND };
  // One's own password is changed with the current one («Mans konts»), not replaced from a session left open. Compared
  // with the number of the record found, not with what was sent.
  if (user.id === actorId) return { error: OWN_RESET_REFUSAL };
  const secret = await makeTemporaryPassword(user.login, hash);
  if (!secret) return { error: BUSY };

  return withoutQueryValues(() => withServiceWrite(async (service) => {
    const [reset] = await service.update(adminUsers)
      .set({ passwordHash: secret.passwordHash, mustChangePassword: true, sessionVersion: sql`${adminUsers.sessionVersion} + 1` })
      .where(eq(adminUsers.id, userId))
      .returning({ login: adminUsers.login });
    if (!reset) return { error: NOT_FOUND };
    await clearLoginLockout(service, reset.login);
    return { ok: { temporaryPassword: secret.password } };
  }, database));
}
