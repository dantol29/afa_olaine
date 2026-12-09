import "server-only";

import { lte, sql } from "drizzle-orm";

import { adminLoginLimits } from "@/db/schema";
import { type ServiceWriter, withServiceWrite } from "@/lib/write/service-write";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_IP_ATTEMPTS = 3;
const MAX_ACCOUNT_ATTEMPTS = 12;

// A service table: written through the service module, without the audit log; each check is one transaction, so
// concurrent logins and the background sync take turns in the write queue.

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

/** Reserve an attempt before comparing the password, so concurrent requests
 * cannot all pass a separate read-then-write check. The account-wide bucket
 * runs first, limiting distributed guesses and bounding IP-row growth. */
export function checkRateLimit(ip: string): Promise<boolean> {
  return withServiceWrite(async (service) => {
    const accountCount = await recordAttempt(service, "admin-account");
    if (accountCount > MAX_ACCOUNT_ATTEMPTS) return false;

    await service.delete(adminLoginLimits).where(lte(adminLoginLimits.resetAt, Date.now()));
    const ipCount = await recordAttempt(service, `ip:${ip}`);
    return ipCount <= MAX_IP_ATTEMPTS;
  });
}

export async function resetRateLimit(ip: string): Promise<void> {
  await withServiceWrite((service) =>
    service.delete(adminLoginLimits).where(sql`${adminLoginLimits.key} IN ('admin-account', ${`ip:${ip}`})`));
}
