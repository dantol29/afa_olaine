// The same scenarios through the server command (scripts/admin-user.mjs) and through the logic of «Lietotāji», each on
// a database file of its own: both must refuse the same things and leave the same rows. Invented people.
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { createClient } from "@libsql/client";
import { createDatabase } from "@olaine/database/client";
import { SCHEMA_STATEMENTS } from "@olaine/database/schema-sql";

import { createUser, disableUser, enableUser, resetUserPassword } from "@/app/admin/(protected)/lietotaji/user-writes";
import { loginLimitKey } from "@/lib/admin-credentials.mjs";

const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "afa-admin-parity-")));
after(() => rmSync(folder, { recursive: true, force: true }));

async function query(file: string, sql: string, args: (string | number)[] = []) {
  const client = createClient({ url: `file:${file}` });
  try {
    return (await client.execute({ sql, args })).rows.map((row) => ({ ...row }));
  } finally {
    client.close();
  }
}

async function makeDatabase(name: string) {
  const file = path.join(folder, `${name}.db`);
  for (const statement of SCHEMA_STATEMENTS) await query(file, statement);
  await query(file, "PRAGMA user_version = 1");
  await query(file, "INSERT INTO admin_users (login, display_name, password_hash, role, must_change_password, session_version, is_active, created_at) "
    + "VALUES ('galvenais', 'Galvenais', 'unusable', 'owner', 0, 1, 1, 0)");
  await query(file, "INSERT INTO admin_login_limits (key, count, reset_at) VALUES (?, 11, ?)",
    [loginLimitKey("login", "paraugs", process.env.SESSION_SECRET), Date.now() + 600_000]);
  return file;
}

async function state(file: string) {
  return {
    users: await query(file, "SELECT login, display_name, role, is_active, must_change_password, session_version FROM admin_users ORDER BY id"),
    lockouts: Number((await query(file, "SELECT count(*) AS n FROM admin_login_limits"))[0].n),
    journal: Number((await query(file, "SELECT count(*) AS n FROM audit_log"))[0].n),
  };
}

type Step =
  | { do: "create"; login: string; name: string; refused?: boolean }
  | { do: "disable" | "enable" | "reset"; login: string; refused?: boolean };

const STEPS: Step[] = [
  { do: "create", login: " Paraugs ", name: "  Pēteris Paraugs " },
  { do: "create", login: "PARAUGS", name: "Vēlreiz", refused: true },
  { do: "create", login: "jānis", name: "J", refused: true },
  { do: "create", login: "cits", name: "   ", refused: true },
  { do: "create", login: "cits", name: "a".repeat(101), refused: true },
  { do: "create", login: "cits", name: "a".repeat(100) },
  { do: "disable", login: "galvenais", refused: true },
  { do: "reset", login: "paraugs" },
  { do: "disable", login: "paraugs" },
  { do: "enable", login: "paraugs" },
  { do: "disable", login: "cits" },
  { do: "reset", login: "cits" },
];

async function byCommand(file: string, step: Step): Promise<boolean> {
  // Loaded as the module it is: a static import would be compiled to require(), which its top-level await refuses.
  const { runAdminUser } = await import("../scripts/admin-user.mjs");
  const args = step.do === "create" ? ["create", step.login, step.name] : [step.do, step.login];
  try {
    await runAdminUser(args, {
      root: folder, home: folder, log: () => {},
      env: { TURSO_DATABASE_URL: `file:${file}`, SESSION_SECRET: process.env.SESSION_SECRET },
    } as unknown as Parameters<typeof runAdminUser>[1]);
    return false;
  } catch (error) {
    assert.equal((error as Error).name, "Refused", String(error));
    return true;
  }
}

async function bySite(file: string, step: Step): Promise<boolean> {
  const database = createDatabase({ url: `file:${file}` });
  try {
    if (step.do === "create") {
      const data = new FormData();
      data.set("login", step.login);
      data.set("displayName", step.name);
      return "error" in await createUser(data, database);
    }
    const id = Number((await query(file, "SELECT id FROM admin_users WHERE login = ?", [step.login]))[0].id);
    // The owner is the one on the screen, always the first row.
    const ownerId = 1;
    const result = step.do === "disable" ? await disableUser(id, ownerId, database)
      : step.do === "enable" ? await enableUser(id, database)
      : await resetUserPassword(id, ownerId, database);
    return "error" in result;
  } finally {
    database.$client.close();
  }
}

test("the command and the screen's logic agree, step by step", async () => {
  const command = await makeDatabase("command");
  const site = await makeDatabase("site");
  for (const step of STEPS) {
    const label = `${step.do} ${step.login}`;
    assert.equal(await byCommand(command, step), Boolean(step.refused), `command: ${label}`);
    assert.equal(await bySite(site, step), Boolean(step.refused), `site: ${label}`);
    assert.deepEqual(await state(site), await state(command), label);
  }
  const end = await state(site);
  assert.equal(end.lockouts, 0, "the reset lifted the lockout in both");
  assert.equal(end.journal, 0);
});
