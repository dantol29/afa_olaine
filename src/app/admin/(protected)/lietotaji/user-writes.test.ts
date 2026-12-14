import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { before, beforeEach, describe, mock, test } from "node:test";
import { inspect } from "node:util";

import { load } from "cheerio";
import { eq, sql } from "drizzle-orm";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { adminLoginLimits, adminUsers, auditLog } from "@/db/schema";
import { decideAccess } from "@/lib/admin-access";
import { normalizeDisplayName } from "@/lib/admin-user-rules.mjs";
import { loginLimitKey, passwordProblem, verifyPassword } from "@/lib/admin-credentials.mjs";
import { signIn } from "@/lib/admin-sign-in";
import { loadAdminUserCard, loadAdminUserList } from "@/lib/admin-user-list";
import { loadAdminUser } from "@/lib/admin-user-lookup";
import { MAX_ACTIVE_HASHES, runHash } from "@/lib/hash-queue";

import { cookieJar, fakeRequest, insertAdminUser, setSession, signInAs } from "../../../../../test/admin-session";
import { applySchema, db } from "../../../../../test/db";
import AdminLayout from "../layout";
import { createAdminUser, disableAdminUser, enableAdminUser, resetAdminUserPassword, updateAdminUser } from "./actions";
import AdminUsersPage from "./page";
import { createUser, disableUser, enableUser, OWN_DISABLE_REFUSAL, OWN_RESET_REFUSAL, resetUserPassword, saveUser } from "./user-writes";

// «Lietotāji»: what its saves do to the rows and to sign-in, who may call its actions, and what leaves the server.
// All people here are invented.

const nextCache = createRequire(path.join(process.cwd(), "package.json"))("next/cache") as { revalidatePath: () => void };

before(async () => {
  await applySchema();
});

beforeEach(async () => {
  fakeRequest();
  mock.method(nextCache, "revalidatePath", () => {});
  await db.delete(adminLoginLimits);
  await db.delete(adminUsers);
});

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

const row = async (id: number) => (await db.select().from(adminUsers).where(eq(adminUsers.id, id)))[0];
const enter = (login: string, password: string, address = "10.0.0.1") => signIn(db, { login, password, address });

async function created(values: Record<string, string> = {}) {
  const result = await createUser(form({ login: "paraugs", displayName: "Pēteris Paraugs", ...values }));
  assert.ok("ok" in result, JSON.stringify(result));
  return result.ok;
}

test("a user's whole life: no address, an address, none again, a new name, off, on, a new password", async () => {
  const owner = await insertAdminUser({ role: "owner" });
  const { id, temporaryPassword, login } = await created({ login: " Paraugs.P " });
  assert.equal(login, "paraugs.p");
  assert.equal(passwordProblem(temporaryPassword, login), null);
  let user = await row(id);
  assert.deepEqual(
    [user.email, user.role, user.isActive, user.mustChangePassword, user.sessionVersion, user.lastLoginAt],
    [null, "admin", true, true, 1, null],
  );
  assert.ok(await verifyPassword(temporaryPassword, user.passwordHash));

  assert.equal((await enter(login, "Wrong-guess-1!")).ok, false);
  assert.equal((await loadAdminUserCard(id))!.lastLoginAt, null, "a refused sign-in leaves no date");
  assert.equal((await enter(login, temporaryPassword)).ok, true);
  const signedInAt = (await loadAdminUserCard(id))!.lastLoginAt!;
  assert.ok(signedInAt > Date.now() - 60_000);

  assert.deepEqual(await saveUser(id, form({ displayName: "Pēteris Paraugs", email: " peteris@example.lv " })), { ok: null });
  assert.equal((await row(id)).email, "peteris@example.lv");
  assert.deepEqual(await saveUser(id, form({ displayName: "Pēteris Paraugs", email: "  " })), { ok: null });
  assert.equal((await row(id)).email, null);
  // A login or a role sent along is not read.
  assert.deepEqual(await saveUser(id, form({ displayName: " Pēteris P. ", email: "", login: "other", role: "owner" })), { ok: null });
  user = await row(id);
  assert.deepEqual([user.displayName, user.login, user.role, user.sessionVersion], ["Pēteris P.", login, "admin", 1]);

  const session = { userId: id, sessionVersion: user.sessionVersion };
  assert.deepEqual(await disableUser(id, owner.id), { ok: null });
  assert.equal(decideAccess(session, await loadAdminUser(db, id), "admin"), "login");
  assert.equal((await enter(login, temporaryPassword)).ok, false);
  assert.deepEqual(await enableUser(id), { ok: null });
  assert.equal(decideAccess(session, await loadAdminUser(db, id), "admin"), "login", "enabling does not bring the old session back");
  assert.equal((await row(id)).sessionVersion, 2);
  assert.equal((await enter(login, temporaryPassword)).ok, true);

  // Locked out by wrong guesses from other addresses, with the password the person had chosen meanwhile.
  await db.update(adminUsers).set({ mustChangePassword: false }).where(eq(adminUsers.id, id));
  for (let attempt = 0; attempt <= 10; attempt += 1) await enter(login, "Wrong-guess-1!", `10.1.0.${attempt}`);
  assert.equal((await enter(login, temporaryPassword, "10.2.0.1") as { reason: string }).reason, "limited");
  const reset = await resetUserPassword(id, owner.id);
  assert.ok("ok" in reset);
  user = await row(id);
  assert.deepEqual([user.mustChangePassword, user.sessionVersion], [true, 3]);
  const lockouts = await db.select().from(adminLoginLimits).where(eq(adminLoginLimits.key, loginLimitKey("login", login, process.env.SESSION_SECRET)));
  assert.deepEqual(lockouts, []);
  assert.equal((await enter(login, reset.ok.temporaryPassword, "10.2.0.2")).ok, true);
  assert.equal((await enter(login, temporaryPassword, "10.2.0.3")).ok, false);

  assert.deepEqual(await db.select().from(auditLog), [], "nothing about admin users is journalled");
});

test("refusals change nothing", async () => {
  const owner = await insertAdminUser({ role: "owner", login: "galvenais" });
  const refused = async (values: Record<string, string>, message: RegExp) => {
    const result = await createUser(form({ login: "jauns", displayName: "Jauns", ...values }));
    assert.match((result as { error: string }).error, message);
  };
  await refused({ login: "GALVENAIS" }, /„galvenais” jau ir/);
  await refused({ login: "jānis" }, /Lietotājvārds/);
  await refused({ login: "" }, /Lietotājvārds/);
  await refused({ displayName: "   " }, /Ierakstiet vārdu/);
  await refused({ displayName: "a".repeat(101) }, /garāks/);
  await refused({ email: "not an address" }, /E-pasta/);
  assert.equal((await db.select().from(adminUsers)).length, 1);

  const before = await row(owner.id);
  assert.deepEqual(await disableUser(owner.id, owner.id), { error: OWN_DISABLE_REFUSAL });
  assert.deepEqual(await resetUserPassword(owner.id, owner.id), { error: OWN_RESET_REFUSAL });
  assert.match((await saveUser(owner.id, form({ displayName: "" })) as { error: string }).error, /vārdu/);
  assert.deepEqual(await row(owner.id), before);
  for (const result of [await disableUser(999, owner.id), await enableUser(999), await resetUserPassword(999, owner.id), await saveUser(999, form({ displayName: "X" }))]) {
    assert.deepEqual(result, { error: "Lietotājs nav atrasts." });
  }
});

test("two creations of one login at once: one user, and the other is told so", async () => {
  const results = await Promise.all([created, created].map(() => createUser(form({ login: "divreiz", displayName: "Divreiz" }))));
  assert.equal(results.filter((result) => "ok" in result).length, 1);
  assert.match((results.find((result) => "error" in result) as { error: string }).error, /jau ir/);
  assert.equal((await db.select().from(adminUsers)).length, 1);
});

test("a full hashing queue answers «busy» and writes nothing", async () => {
  const user = await insertAdminUser();
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const jobs: Promise<void>[] = [];
  while (!runHash.isFull()) jobs.push(runHash(() => held));
  assert.ok(jobs.length > MAX_ACTIVE_HASHES);
  try {
    for (const result of [await createUser(form({ login: "jauns", displayName: "Jauns" })), await resetUserPassword(user.id, 0)]) {
      assert.match((result as { error: string }).error, /aizņemts/);
    }
    assert.equal((await db.select().from(adminUsers)).length, 1);
    assert.equal((await row(user.id)).sessionVersion, 1);
  } finally {
    release();
    await Promise.all(jobs);
  }
});

// The number comes back from the browser as whatever the request says it is.
describe("a user's number", () => {
  test("«1» is the owner 1 for the reset of one's own password too: refused, the password stays", async () => {
    const owner = await insertAdminUser({ role: "owner" });
    const before = (await row(owner.id)).passwordHash;
    for (const sent of [String(owner.id), owner.id]) {
      assert.deepEqual(await resetUserPassword(sent, owner.id), { error: OWN_RESET_REFUSAL });
    }
    assert.deepEqual(await disableUser(String(owner.id), owner.id), { error: OWN_DISABLE_REFUSAL });
    await setSession(owner);
    assert.deepEqual(await resetAdminUserPassword(String(owner.id) as unknown as number), { error: OWN_RESET_REFUSAL });
    assert.equal((await row(owner.id)).passwordHash, before);
  });

  test("anything but a positive whole number is nobody, in all four actions", async () => {
    const owner = await insertAdminUser({ role: "owner" });
    const { id } = await created();
    const before = await row(id);
    const notFound = { error: "Lietotājs nav atrasts." };
    for (const sent of [`${id}.0`, "1.0", `0${id}`, ` ${id}`, "1e0", -1, 0, 1.5, "0", "abc", "", null, [id], { id }, true]) {
      for (const result of [
        await saveUser(sent, form({ displayName: "X" })), await disableUser(sent, owner.id),
        await enableUser(sent), await resetUserPassword(sent, owner.id),
      ]) assert.deepEqual(result, notFound, JSON.stringify(sent));
    }
    assert.deepEqual(await row(id), before);
  });
});

describe("the actions", () => {
  /** What a refused or redirected action threw. */
  const thrown = async (action: () => Promise<unknown>) => {
    try {
      await action();
    } catch (error) {
      return String((error as { digest?: string }).digest ?? error);
    }
    return "passed";
  };

  test("called directly by an ordinary admin or by nobody, they are refused and change nothing", async () => {
    const target = await insertAdminUser();
    const calls = () => [
      () => createAdminUser(undefined, form({ login: "iebrucejs", displayName: "Iebrucējs" })),
      () => updateAdminUser(target.id, undefined, form({ displayName: "Cits", email: "cits@example.lv" })),
      () => disableAdminUser(target.id),
      () => enableAdminUser(target.id),
      () => resetAdminUserPassword(target.id),
    ];
    await signInAs();
    const before = await db.select().from(adminUsers);
    for (const call of calls()) assert.match(await thrown(call), /404/);
    fakeRequest();
    for (const call of calls()) assert.match(await thrown(call), /NEXT_REDIRECT;.*\/admin\/login/);
    assert.deepEqual(await db.select().from(adminUsers), before);
  });

  test("the temporary password is only in the answer", async () => {
    await signInAs({ role: "owner" });
    const cookies = JSON.stringify([...cookieJar]);
    const logged = mock.method(console, "log", () => {});
    const answer = await createAdminUser(undefined, form({ login: "jauns", displayName: "Jauns" }));
    const { id, temporaryPassword } = answer!.created!;
    assert.deepEqual(Object.keys(answer!), ["created"], "no `message`: that one is shown by the saved notice");
    const reset = await resetAdminUserPassword(id);
    assert.deepEqual(Object.keys(reset), ["temporaryPassword"]);
    assert.notEqual(reset.temporaryPassword, temporaryPassword);
    assert.equal(JSON.stringify([...cookieJar]), cookies);
    assert.equal(logged.mock.callCount(), 0);
    logged.mock.restore();
    assert.deepEqual(await disableAdminUser(id), {});
    assert.deepEqual(await enableAdminUser(id), {});
    assert.equal(await thrown(() => updateAdminUser(id, undefined, form({ displayName: "Jauns", email: "" }))), "NEXT_REDIRECT;replace;/admin/lietotaji?saglabats=1;307;");
  });
});

describe("what leaves the server", () => {
  const MARKER = "scrypt-marker-that-must-stay";

  test("no loader of a user returns the password hash or the session version", async () => {
    const user = await insertAdminUser({ passwordHash: MARKER });
    const loaded = [await loadAdminUserList(), await loadAdminUserCard(user.id), await loadAdminUser(db, user.id)];
    assert.equal(JSON.stringify(loaded).includes(MARKER), false);
    for (const record of [loaded[0], loaded[1]].flat()) {
      assert.deepEqual(Object.keys(record!).sort(), ["displayName", "email", "id", "isActive", "isOwner", "lastLoginAt", "login", "mustChangePassword"]);
    }
  });

  test("the list shows the last sign-in in Riga time and who has a temporary password", async () => {
    const owner = await insertAdminUser({ role: "owner", login: "a-owner", passwordHash: MARKER, lastLoginAt: Date.UTC(2026, 6, 1, 9, 5) });
    await insertAdminUser({ login: "b-new", mustChangePassword: true, isActive: false });
    await setSession(owner);
    const html = renderToStaticMarkup(await AdminUsersPage());
    const rows = load(html)("tbody tr").map((_, element) => load(html)(element).find("td").map((__, cell) => load(html)(cell).text()).get().join("|")).get();
    assert.match(rows[0], /^a-ownerGalvenais administrators, tas esat jūs\|.*\|Ieslēgta\|Sava\|.*12:05/);
    assert.match(rows[1], /^b-new\|.*\|Atslēgta\|Pagaidu\|Nekad$/);
    assert.equal(html.includes(MARKER), false);
  });

  test("the menu is drawn on the server with «Lietotāji» and «Diagnostika» for the owner only, and the layout refuses nobody", async () => {
    const links = async () => {
      const layout: ReactNode = await AdminLayout({ children: null });
      const $ = load(renderToStaticMarkup(createElement(PathnameContext.Provider, { value: "/admin" }, layout)));
      return $("nav a").map((_, element) => $(element).attr("href")).get();
    };
    const ownerOnly = ["/admin/lietotaji", "/admin/diagnostika"];

    await setSession(await insertAdminUser({ role: "owner" }));
    assert.deepEqual((await links()).filter((href) => ownerOnly.includes(href)), ownerOnly);
    for (const values of [{}, { role: "owner", mustChangePassword: true, isActive: false }]) {
      await setSession(await insertAdminUser(values));
      const shown = await links();
      assert.ok(shown.includes("/admin/zurnals"));
      assert.deepEqual(shown.filter((href) => ownerOnly.includes(href)), []);
    }
    fakeRequest();
    assert.ok((await links()).length > 0);
  });
});

test("invisible characters pasted with a name are dropped, and a name of nothing else is empty", () => {
  assert.equal(normalizeDisplayName(" Paraugs​ Persona\u0000 "), "Paraugs Persona");
  assert.equal(normalizeDisplayName("​‮"), "");
});

test("a write that fails does not carry the password hash into the error the host logs", async () => {
  const owner = await insertAdminUser({ role: "owner" });
  const { id } = await created();
  const hash = async () => "marker-password-hash";
  await db.run(sql`CREATE TRIGGER refuse_insert BEFORE INSERT ON admin_users BEGIN SELECT RAISE(ABORT, 'refused'); END`);
  await db.run(sql`CREATE TRIGGER refuse_update BEFORE UPDATE ON admin_users BEGIN SELECT RAISE(ABORT, 'refused'); END`);
  try {
    for (const write of [
      () => createUser(form({ login: "cits", displayName: "Cits Paraugs" }), db, { hash }),
      () => resetUserPassword(id, owner.id, db, { hash }),
    ]) {
      await assert.rejects(write, (error) => {
        const logged = inspect(error, { depth: null });
        assert.match(logged, /refused/, "the cause is still there");
        assert.doesNotMatch(logged, /marker-password-hash/);
        return true;
      });
    }
  } finally {
    await db.run(sql`DROP TRIGGER refuse_insert`);
    await db.run(sql`DROP TRIGGER refuse_update`);
  }
});
