import assert from "node:assert/strict";
import { test } from "node:test";

import { type AccessLevel, type AccessUser, decideAccess } from "@/lib/admin-access";

const SESSION = { userId: 1, sessionVersion: 4 };
const user = (values: Partial<AccessUser> = {}): AccessUser =>
  ({ id: 1, role: "admin", isActive: true, sessionVersion: 4, mustChangePassword: false, ...values });
const LEVELS: AccessLevel[] = ["password", "admin", "owner"];
const decide = (session: typeof SESSION | null, row: AccessUser | null) => LEVELS.map((level) => decideAccess(session, row, level));

// [password screen, admin, owner only]
test("who may open what", () => {
  const everywhere = (answer: string) => [answer, answer, answer];
  assert.deepEqual(decide(SESSION, user()), ["allow", "allow", "forbidden"], "an admin");
  assert.deepEqual(decide(SESSION, user({ role: "owner" })), ["allow", "allow", "allow"], "the owner");
  assert.deepEqual(decide(null, user()), everywhere("login"), "no valid cookie (none, expired, forged, old format)");
  assert.deepEqual(decide(SESSION, null), everywhere("login"), "no such user");
  assert.deepEqual(decide(SESSION, user({ id: 2 })), everywhere("login"), "another user's row");
  assert.deepEqual(decide(SESSION, user({ isActive: false, role: "owner" })), everywhere("login"), "switched off");
  assert.deepEqual(decide(SESSION, user({ sessionVersion: 5 })), everywhere("login"), "sessions ended meanwhile");
  assert.deepEqual(decide(SESSION, user({ sessionVersion: 3 })), everywhere("login"), "a version that is not the current one");
  assert.deepEqual(decide(SESSION, user({ mustChangePassword: true })), ["allow", "change-password", "change-password"], "temporary password");
  assert.deepEqual(decide(SESSION, user({ mustChangePassword: true, role: "owner" })), ["allow", "change-password", "change-password"]);
  for (const role of ["", "editor", "Owner", "ADMIN"]) {
    assert.deepEqual(decide(SESSION, user({ role })), everywhere("forbidden"), `unknown role "${role}"`);
  }
});
