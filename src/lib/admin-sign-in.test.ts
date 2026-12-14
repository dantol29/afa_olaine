import assert from "node:assert/strict";
import { before, beforeEach, describe, test } from "node:test";
import { inspect } from "node:util";

import { eq, sql } from "drizzle-orm";

import { adminLoginLimits, adminUsers, auditLog } from "@/db/schema";
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from "@/lib/admin-credentials.mjs";
import { changeOwnPassword, signIn } from "@/lib/admin-sign-in";
import { insertAdminUser } from "../../test/admin-session";
import { applySchema, db } from "../../test/db";

const PASSWORD = "Zils-kalns-77";
const NEXT_PASSWORD = "Sarkans-krasts-88";
const THIRD_PASSWORD = "Zals-mezs-99!";
let hash: string;

before(async () => {
  await applySchema();
  hash = await hashPassword(PASSWORD);
});

beforeEach(async () => {
  await db.delete(adminLoginLimits);
  await db.delete(adminUsers);
});

const addUser = (values: Parameters<typeof insertAdminUser>[0] = {}) => insertAdminUser({ login: "janis", passwordHash: hash, ...values });
const row = async (id: number) => (await db.select().from(adminUsers).where(eq(adminUsers.id, id)))[0];
const enter = (login: string, password: string, address = "10.0.0.1", options?: Parameters<typeof signIn>[2]) =>
  signIn(db, { login, password, address }, options);
/** What `npm run admin:user -- reset` does to the row. */
const reset = async (id: number) => {
  await db.update(adminUsers)
    .set({ passwordHash: await hashPassword(THIRD_PASSWORD), mustChangePassword: true, sessionVersion: sql`${adminUsers.sessionVersion} + 1` })
    .where(eq(adminUsers.id, id));
};

describe("signing in", () => {
  test("the login as typed is trimmed and lower-cased; the time is recorded, the version kept", async () => {
    const user = await addUser({ sessionVersion: 6 });
    const before = Date.now();
    assert.deepEqual(await enter("  JANIS ", PASSWORD), { ok: true, user: { id: user.id, sessionVersion: 6, mustChangePassword: false } });
    const after = await row(user.id);
    assert.ok(after.lastLoginAt! >= before);
    assert.equal(after.sessionVersion, 6);
    assert.equal((await db.select().from(adminLoginLimits)).length, 0, "the counts are cleared");
    assert.equal((await db.select().from(auditLog)).length, 0, "admin_users is not journalled");
  });

  test("a temporary password signs in and says so", async () => {
    await addUser({ mustChangePassword: true });
    const result = await enter("janis", PASSWORD);
    assert.equal(result.ok && result.user.mustChangePassword, true);
  });

  test("unknown, switched off, unknown role and wrong password answer alike and each costs one comparison", async () => {
    await addUser();
    await addUser({ login: "off", isActive: false });
    await addUser({ login: "odd", role: "editor" });
    const compared: string[] = [];
    const verify: typeof verifyPassword = (password, stored) => {
      compared.push(stored);
      return verifyPassword(password, stored);
    };
    let address = 0;
    for (const [login, password] of [["nobody", PASSWORD], ["off", PASSWORD], ["odd", PASSWORD], ["janis", "Wrong-guess-1!"], ["jān is", PASSWORD]]) {
      assert.deepEqual(await enter(login, password, `10.0.9.${address++}`, { verify }), { ok: false, reason: "invalid" }, login);
    }
    assert.deepEqual(compared, [DUMMY_PASSWORD_HASH, DUMMY_PASSWORD_HASH, DUMMY_PASSWORD_HASH, hash, DUMMY_PASSWORD_HASH]);
    assert.equal((await db.select().from(adminUsers)).every((user) => user.lastLoginAt === null), true);
  });

  test("a password over 128 characters is refused without hashing", async () => {
    await addUser();
    const verify = () => assert.fail("no comparison");
    assert.deepEqual(await enter("janis", "x".repeat(129), "10.0.0.1", { verify }), { ok: false, reason: "invalid" });
    assert.deepEqual(await enter("janis", "", "10.0.0.1", { verify }), { ok: false, reason: "invalid" });
  });

  test("after five wrong tries from an address even the right password waits", async () => {
    await addUser();
    for (let index = 0; index < 5; index++) await enter("janis", "Wrong-guess-1!");
    const verify = () => assert.fail("no comparison once limited");
    assert.deepEqual(await enter("janis", PASSWORD, "10.0.0.1", { verify }), { ok: false, reason: "limited" });
    assert.equal((await enter("janis", PASSWORD, "10.0.0.2")).ok, true, "from elsewhere the login still has room");
  });

  for (const [name, change] of [
    ["a reset", reset],
    ["a switch-off", async (id: number) => { await db.update(adminUsers).set({ isActive: false, sessionVersion: 2 }).where(eq(adminUsers.id, id)); }],
    ["only a new hash", async (id: number) => { await db.update(adminUsers).set({ passwordHash: await hashPassword(THIRD_PASSWORD) }).where(eq(adminUsers.id, id)); }],
  ] as const) {
    test(`${name} while the password is being compared wins: no session by the old password`, async () => {
      const user = await addUser();
      const verify: typeof verifyPassword = async (password, stored) => {
        await change(user.id);
        return verifyPassword(password, stored);
      };
      assert.deepEqual(await enter("janis", PASSWORD, "10.0.0.1", { verify }), { ok: false, reason: "invalid" });
      assert.equal((await row(user.id)).lastLoginAt, null);
    });
  }
});

describe("changing one's own password", () => {
  const change = (user: { id: number; sessionVersion: number }, values: Partial<Parameters<typeof changeOwnPassword>[1]> = {}, options?: Parameters<typeof changeOwnPassword>[2]) =>
    changeOwnPassword(db, { userId: user.id, sessionVersion: user.sessionVersion, currentPassword: PASSWORD, newPassword: NEXT_PASSWORD, address: "10.0.0.1", ...values }, options);

  test("a new hash, no longer temporary, and every older session ended", async () => {
    const user = await addUser({ mustChangePassword: true });
    assert.deepEqual(await change(user), { ok: true, sessionVersion: 2 });
    const after = await row(user.id);
    assert.equal(after.mustChangePassword, false);
    assert.equal(after.sessionVersion, 2);
    assert.equal(await verifyPassword(NEXT_PASSWORD, after.passwordHash), true);
    assert.equal((await enter("janis", PASSWORD)).ok, false);
    assert.deepEqual(await change(user, { currentPassword: NEXT_PASSWORD, newPassword: THIRD_PASSWORD }), { ok: false, reason: "stale" }, "the old session");
  });

  test("needs the current password, the rules, and a password that differs", async () => {
    const user = await addUser({ mustChangePassword: true });
    assert.deepEqual(await change(user, { currentPassword: "Wrong-guess-1!" }), { ok: false, reason: "wrong-current" });
    assert.deepEqual(await change(user, { currentPassword: "x".repeat(129) }), { ok: false, reason: "wrong-current" });
    const same = await change(user, { newPassword: PASSWORD });
    assert.match(same.ok === false && same.reason === "rejected" ? same.message : "", /atšķiras/);
    const weak = await change(user, { newPassword: "short" });
    assert.equal(weak.ok === false && weak.reason, "rejected");
    assert.equal((await row(user.id)).passwordHash, hash);
    assert.equal((await row(user.id)).mustChangePassword, true);
  });

  test("guessing the current password is limited like signing in", async () => {
    const user = await addUser();
    for (let index = 0; index < 5; index++) await change(user, { currentPassword: "Wrong-guess-1!" });
    assert.deepEqual(await change(user), { ok: false, reason: "limited" });
    assert.deepEqual(await enter("janis", PASSWORD), { ok: false, reason: "limited" }, "one count for both");
  });

  test("a switched-off or stale session changes nothing", async () => {
    const off = await addUser({ isActive: false });
    assert.deepEqual(await change(off), { ok: false, reason: "stale" });
    const user = await addUser({ login: "peteris", sessionVersion: 3 });
    assert.deepEqual(await change({ id: user.id, sessionVersion: 2 }), { ok: false, reason: "stale" });
  });

  test("a reset while the change is under way wins", async () => {
    const user = await addUser();
    const result = await change(user, {}, { hash: async (password) => { await reset(user.id); return hashPassword(password); } });
    assert.deepEqual(result, { ok: false, reason: "stale" });
    const after = await row(user.id);
    assert.equal(await verifyPassword(THIRD_PASSWORD, after.passwordHash), true);
    assert.equal(after.mustChangePassword, true);
    assert.equal(after.sessionVersion, 2);
  });

  test("of two changes at once from the same session only one takes effect", async () => {
    const user = await addUser();
    let other: Awaited<ReturnType<typeof change>> | undefined;
    // The second change runs completely between the first one's comparison and its write.
    const first = await change(user, {}, {
      hash: async (password) => {
        other = await change(user, { newPassword: THIRD_PASSWORD, address: "10.0.0.2" });
        return hashPassword(password);
      },
    });
    assert.deepEqual(other, { ok: true, sessionVersion: 2 });
    assert.deepEqual(first, { ok: false, reason: "stale" });
    assert.equal(await verifyPassword(THIRD_PASSWORD, (await row(user.id)).passwordHash), true);

    const again = await addUser({ login: "peteris" });
    const both = await Promise.all([change(again, { address: "10.0.0.3" }), change(again, { newPassword: THIRD_PASSWORD, address: "10.0.0.4" })]);
    assert.equal(both.filter((result) => result.ok).length, 1);
    assert.equal((await row(again.id)).sessionVersion, 2);
  });
});

test("a failed write at sign-in or password change does not carry a password hash into the error the host logs", async () => {
  const user = await addUser();
  await db.run(sql`CREATE TRIGGER refuse_update BEFORE UPDATE ON admin_users BEGIN SELECT RAISE(ABORT, 'refused'); END`);
  try {
    for (const write of [
      () => enter("janis", PASSWORD),
      () => changeOwnPassword(
        db,
        { userId: user.id, sessionVersion: user.sessionVersion, currentPassword: PASSWORD, newPassword: NEXT_PASSWORD, address: "10.0.0.1" },
        { hash: async () => "marker-password-hash" },
      ),
    ]) {
      await assert.rejects(write, (error) => {
        const logged = inspect(error, { depth: null });
        assert.match(logged, /refused/, "the cause is still there");
        assert.ok(!logged.includes(hash), "the stored hash is not there");
        assert.doesNotMatch(logged, /marker-password-hash/);
        return true;
      });
    }
  } finally {
    await db.run(sql`DROP TRIGGER refuse_update`);
  }
});
