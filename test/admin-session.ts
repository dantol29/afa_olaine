// A signed-in request for tests that call admin pages, route handlers or actions directly: next/headers answers from
// a cookie jar of the test instead of a running request, and the guards then run as on the site.
import { createRequire } from "node:module";
import path from "node:path";
import { mock } from "node:test";

import * as schema from "@/db/schema";
import { createSessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";

import { db } from "./db";

type Cookie = { value: string; options?: Record<string, unknown> };

const nextHeaders = createRequire(path.join(process.cwd(), "package.json"))("next/headers") as {
  cookies: () => unknown;
  headers: () => unknown;
};

export const cookieJar = new Map<string, Cookie>();

/** Replaces cookies() and headers() for this test process; the jar starts empty. */
export function fakeRequest({ address = "203.0.113.5" } = {}): Map<string, Cookie> {
  cookieJar.clear();
  mock.method(nextHeaders, "cookies", async () => ({
    get: (name: string) => (cookieJar.has(name) ? { name, value: cookieJar.get(name)!.value } : undefined),
    set: (name: string, value: string, options?: Record<string, unknown>) => cookieJar.set(name, { value, options }),
    delete: (name: string) => cookieJar.delete(name),
  }));
  mock.method(nextHeaders, "headers", async () => new Headers({ "x-forwarded-for": address }));
  return cookieJar;
}

let added = 0;

/** An active user with their own password (the hash matches nothing unless one is given). */
export async function insertAdminUser(values: Partial<typeof schema.adminUsers.$inferInsert> = {}, database: typeof db = db) {
  added += 1;
  const [user] = await database.insert(schema.adminUsers).values({
    login: `test-user-${added}`,
    displayName: `Testa lietotājs ${added}`,
    passwordHash: "unusable",
    role: "admin",
    mustChangePassword: false,
    createdAt: Date.UTC(2026, 0, 1),
    ...values,
  }).returning();
  return user;
}

export async function setSession(user: { id: number; sessionVersion: number }): Promise<void> {
  cookieJar.set(SESSION_COOKIE_NAME, { value: await createSessionToken(user.id, user.sessionVersion) });
}

/** The usual start of a test of a guarded page: a new signed-in user of the given role. */
export async function signInAs(values: Parameters<typeof insertAdminUser>[0] = {}) {
  fakeRequest();
  const user = await insertAdminUser(values);
  await setSession(user);
  return user;
}
