import "server-only";

import { eq, inArray, lte, sql } from "drizzle-orm";

import { db } from "@/db/client";
import { adminLoginLimits } from "@/db/schema";
import { loginLimitKey } from "@/lib/admin-credentials.mjs";
import { type ServiceWriter, withServiceWrite } from "@/lib/write/service-write";
import type { Executor } from "@/lib/write/table-keys";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_ADDRESS_ATTEMPTS = 5;
const MAX_LOGIN_ATTEMPTS = 10;

/** Whose attempts are counted: the client's address and the login it names. */
export type AttemptSource = { address: string; login: string };

// A service table: written through the service module, without the audit log; each check is one transaction, so
// concurrent logins and the background sync take turns in the write queue. It holds fingerprints (HMAC), never an
// address or a typed login.

function keysOf({ address, login }: AttemptSource) {
  const secret = process.env.SESSION_SECRET;
  return { address: loginLimitKey("ip", address, secret), login: loginLimitKey("login", login, secret) };
}

async function recordAttempt(service: ServiceWriter, key: string): Promise<number> {
  const now = Date.now();
  const resetAt = now + WINDOW_MS;
  const [row] = await service.insert(adminLoginLimits)
    .values({ key, count: 1, resetAt })
    .onConflictDoUpdate({
      target: adminLoginLimits.key,
      set: {
        count: sql`CASE WHEN ${adminLoginLimits.resetAt} <= ${now} THEN 1 ELSE ${adminLoginLimits.count} + 1 END`,
        resetAt: sql`CASE WHEN ${adminLoginLimits.resetAt} <= ${now} THEN ${resetAt} ELSE ${adminLoginLimits.resetAt} END`,
      },
    })
    .returning({ count: adminLoginLimits.count });
  return row.count;
}

/**
 * Reserve an attempt before comparing a password, so concurrent requests cannot all pass a separate read-then-write
 * check. The address is counted first: once it is refused it adds nothing to the login's count, so one address cannot
 * keep somebody's login blocked by hammering it.
 */
export function reserveLoginAttempt(source: AttemptSource, database: Executor = db): Promise<boolean> {
  const keys = keysOf(source);
  return withServiceWrite(async (service) => {
    await service.delete(adminLoginLimits).where(lte(adminLoginLimits.resetAt, Date.now()));
    if ((await recordAttempt(service, keys.address)) > MAX_ADDRESS_ATTEMPTS) return false;
    return (await recordAttempt(service, keys.login)) <= MAX_LOGIN_ATTEMPTS;
  }, database);
}

/** After a right password, inside the transaction that accepts it. */
export async function clearLoginAttempts(service: ServiceWriter, source: AttemptSource): Promise<void> {
  const keys = keysOf(source);
  await service.delete(adminLoginLimits).where(inArray(adminLoginLimits.key, [keys.address, keys.login]));
}

/** A password reset lifts that login's lockout; the counter of a network address keeps running. */
export async function clearLoginLockout(service: ServiceWriter, login: string): Promise<void> {
  await service.delete(adminLoginLimits).where(eq(adminLoginLimits.key, loginLimitKey("login", login, process.env.SESSION_SECRET)));
}
