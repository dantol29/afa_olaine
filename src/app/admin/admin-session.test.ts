import assert from "node:assert/strict";
import { before, beforeEach, describe, test } from "node:test";

import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";

import { adminLoginLimits, adminUsers } from "@/db/schema";
import { hashPassword } from "@/lib/admin-credentials.mjs";
import { requireAdmin, requireOwner, requirePasswordAccess } from "@/lib/admin-session";
import { createSessionToken, SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth";

import { cookieJar, fakeRequest, insertAdminUser, setSession } from "../../../test/admin-session";
import { applySchema, db } from "../../../test/db";
import { GET as endSession } from "./beigt-sesiju/route";
import { login, logout } from "./login/actions";
import { changePassword } from "./parole/actions";

// The guards, the sign-in and password actions and the cookie-clearing address as a request meets them.

const PASSWORD = "Zils-kalns-77";
const NEXT_PASSWORD = "Sarkans-krasts-88";
let hash: string;

before(async () => {
  await applySchema();
  hash = await hashPassword(PASSWORD);
});

beforeEach(async () => {
  fakeRequest();
  await db.delete(adminLoginLimits);
  await db.delete(adminUsers);
});

/** Where a thrown redirect() goes, or the status of notFound(). */
async function outcome(action: () => Promise<unknown>): Promise<string> {
  try {
    await action();
    return "passed";
  } catch (error) {
    const digest = String((error as { digest?: string }).digest ?? "");
    if (digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2];
    if (digest.includes("404")) return "not found";
    throw error;
  }
}

const guards = async () => [await outcome(requirePasswordAccess), await outcome(requireAdmin), await outcome(requireOwner)];
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe("guards", () => {
  test("return the user, and refuse each case its own way", async () => {
    assert.deepEqual(await guards(), ["/admin/login", "/admin/login", "/admin/login"]);

    const admin = await insertAdminUser();
    await setSession(admin);
    assert.equal((await requireAdmin()).id, admin.id);
    assert.deepEqual(await guards(), ["passed", "passed", "not found"]);

    const owner = await insertAdminUser({ role: "owner" });
    await setSession(owner);
    assert.deepEqual(await guards(), ["passed", "passed", "passed"]);

    await db.update(adminUsers).set({ mustChangePassword: true }).where(eq(adminUsers.id, owner.id));
    assert.deepEqual(await guards(), ["passed", "/admin/parole", "/admin/parole"]);

    await db.update(adminUsers).set({ isActive: false }).where(eq(adminUsers.id, owner.id));
    assert.deepEqual(await guards(), Array(3).fill("/admin/beigt-sesiju"));

    await setSession({ id: admin.id, sessionVersion: admin.sessionVersion + 1 });
    assert.deepEqual(await guards(), Array(3).fill("/admin/beigt-sesiju"));

    const odd = await insertAdminUser({ role: "editor" });
    await setSession(odd);
    assert.deepEqual(await guards(), ["not found", "not found", "not found"]);
  });
});

describe("the address that ends a session", () => {
  const visit = async (token?: string) => {
    const headers = token ? { cookie: `${SESSION_COOKIE_NAME}=${token}` } : undefined;
    const response = await endSession(new NextRequest("http://localhost:3000/admin/beigt-sesiju", { headers }));
    // Not a 3xx: Next would follow that itself after a Server Action, and the browser would keep the cookie.
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("location"), null);
    assert.match(await response.text(), /http-equiv="refresh" content="0;url=\/admin\/login"/);
    return response.headers.get("set-cookie");
  };

  test("removes a cookie that no longer counts and leaves a good one", async () => {
    const user = await insertAdminUser();
    const token = await createSessionToken(user.id, user.sessionVersion);
    assert.equal(await visit(token), null);
    await db.update(adminUsers).set({ mustChangePassword: true }).where(eq(adminUsers.id, user.id));
    assert.equal(await visit(token), null, "a temporary password is still a session");
    for (const stale of [await createSessionToken(user.id, 9), await createSessionToken(999, 1), "garbage"]) {
      assert.match((await visit(stale))!, new RegExp(`^${SESSION_COOKIE_NAME}=;.*Max-Age=0`, "i"));
    }
  });
});

describe("signing in and changing the password through the actions", () => {
  test("a temporary password leads to the password screen; changing it re-issues the cookie", async () => {
    const user = await insertAdminUser({ login: "janis", passwordHash: hash, mustChangePassword: true });
    assert.equal(await outcome(() => login(undefined, form({ login: "Janis", password: PASSWORD }))), "/admin/parole");
    const first = cookieJar.get(SESSION_COOKIE_NAME)!;
    assert.equal(first.options?.httpOnly, true);
    assert.equal(await outcome(requireAdmin), "/admin/parole", "nothing else is open yet");

    const mismatch = await changePassword(undefined, form({ currentPassword: PASSWORD, newPassword: NEXT_PASSWORD, repeatedPassword: "other" }));
    assert.match(mismatch!.error!, /nesakrīt/);
    const change = () => changePassword(undefined, form({ currentPassword: PASSWORD, newPassword: NEXT_PASSWORD, repeatedPassword: NEXT_PASSWORD }));
    assert.equal(await outcome(change), "/admin?saglabats=1");
    const second = cookieJar.get(SESSION_COOKIE_NAME)!;
    assert.equal((await verifySessionToken(second.value))!.sessionVersion, user.sessionVersion + 1);
    assert.equal((await requireAdmin()).id, user.id);

    // Another device still holding the first cookie is out at once.
    cookieJar.set(SESSION_COOKIE_NAME, first);
    assert.equal(await outcome(requireAdmin), "/admin/beigt-sesiju");
    assert.equal(await outcome(change), "/admin/beigt-sesiju", "and cannot change the password either");

    assert.equal(await outcome(logout), "/admin/login");
    assert.equal(cookieJar.has(SESSION_COOKIE_NAME), false);
  });

  test("signing out ends the session on the server, so the old cookie is refused", async () => {
    const user = await insertAdminUser({ sessionVersion: 3 });
    const other = await insertAdminUser();
    const version = async (id: number) => (await db.select().from(adminUsers).where(eq(adminUsers.id, id)))[0].sessionVersion;
    await setSession(user);
    const kept = cookieJar.get(SESSION_COOKIE_NAME)!;

    assert.equal(await outcome(logout), "/admin/login");
    assert.equal(cookieJar.has(SESSION_COOKIE_NAME), false);
    assert.equal(await version(user.id), 4);
    assert.equal(await version(other.id), other.sessionVersion);

    cookieJar.set(SESSION_COOKIE_NAME, kept);
    assert.equal(await outcome(requireAdmin), "/admin/beigt-sesiju");
  });

  test("signing out with a cookie that no longer counts only removes it", async () => {
    const user = await insertAdminUser({ sessionVersion: 5 });
    for (const stale of [await createSessionToken(user.id, 4), "garbage", undefined]) {
      if (stale) cookieJar.set(SESSION_COOKIE_NAME, { value: stale });
      assert.equal(await outcome(logout), "/admin/login");
      assert.equal(cookieJar.has(SESSION_COOKIE_NAME), false);
    }
    const [after] = await db.select().from(adminUsers).where(eq(adminUsers.id, user.id));
    assert.equal(after.sessionVersion, 5);
  });

  test("a refusal keeps the typed login and sets no cookie", async () => {
    await insertAdminUser({ login: "janis", passwordHash: hash });
    const result = await login(undefined, form({ login: "janis", password: "Wrong-guess-1!" }));
    assert.deepEqual(result, { error: "Nepareizs lietotājvārds vai parole.", login: "janis" });
    assert.equal(cookieJar.size, 0);
    assert.equal(await outcome(() => login(undefined, form({ login: "janis", password: PASSWORD }))), "/admin");
  });
});
