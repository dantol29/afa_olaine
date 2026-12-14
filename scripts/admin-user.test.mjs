// The server command for admin users (scripts/admin-user.mjs) on real database files with invented people: the hosting
// check, the rules about the owner, and that reset and disable end sessions. Sign-in afterwards is the site's own code.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { SCHEMA_STATEMENTS } from "@olaine/database/schema-sql";

import { decideAccess } from "../src/lib/admin-access";
import { loginLimitKey, passwordProblem } from "../src/lib/admin-credentials.mjs";
import { signInOnFile } from "../test/sign-in-file";
import { runAdminUser } from "./admin-user.mjs";

const SECRET = process.env.SESSION_SECRET;
const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "afa-admin-user-")));
after(() => rmSync(folder, { recursive: true, force: true }));

let made = 0;
function makeDatabase() {
  const file = path.join(folder, `app-${made += 1}.db`);
  const database = new DatabaseSync(file);
  for (const statement of SCHEMA_STATEMENTS) database.exec(statement);
  database.exec("PRAGMA user_version = 1");
  database.close();
  return file;
}

/** The command off the host, as `node scripts/local/run.mjs node scripts/admin-user.mjs …`. */
async function run(file, ...args) {
  const lines = [];
  await runAdminUser(args, { root: folder, home: folder, env: { TURSO_DATABASE_URL: `file:${file}`, SESSION_SECRET: SECRET }, log: (line) => lines.push(line) });
  return lines.join("\n");
}

const passwordIn = (output) => /Temporary password \(shown only now\): (\S+)/.exec(output)[1];
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

function query(file, sql, ...parameters) {
  const database = new DatabaseSync(file);
  try {
    return database.prepare(sql).all(...parameters).map((row) => ({ ...row }));
  } finally {
    database.close();
  }
}

const user = (file, login) => query(file, "SELECT id, role, is_active AS isActive, session_version AS sessionVersion, must_change_password AS mustChangePassword FROM admin_users WHERE login = ?", login)[0];

const enter = (file, login, password, address = "10.0.0.1") => signInOnFile(file, { login, password, address });

describe("create and reset", () => {
  test("a temporary password is printed once, meets the rules, signs in and is stored only as a hash", async () => {
    const file = makeDatabase();
    const output = await run(file, "create", " Paraugs.P ", "Pēteris Paraugs", "--owner");
    const password = passwordIn(output);
    assert.equal(passwordProblem(password, "paraugs.p"), null);
    assert.match(output, new RegExp(`Database: ${file}`));
    assert.equal(readFileSync(file).includes(password), false);
    assert.deepEqual(user(file, "paraugs.p"), { id: 1, role: "owner", isActive: 1, sessionVersion: 1, mustChangePassword: 1 });
    assert.deepEqual(await enter(file, "paraugs.p", password), { ok: true, user: { id: 1, sessionVersion: 1, mustChangePassword: true } });

    const listed = await run(file, "list");
    assert.match(listed, /paraugs\.p \| Pēteris Paraugs \| owner \| enabled \| temporary password \| last sign-in /);
    assert.equal(listed.includes("scrypt"), false);
  });

  test("a bad login, a taken one, a second owner or a password as an argument are refused", async () => {
    const file = makeDatabase();
    await run(file, "create", "first", "First", "--owner");
    await assert.rejects(run(file, "create", "jānis", "J"), /characters a–z/);
    await assert.rejects(run(file, "create", "x".repeat(65), "J"), /characters a–z/);
    await assert.rejects(run(file, "create", "other", "  "), /display name is empty/);
    await assert.rejects(run(file, "create", "FIRST", "Again"), /already exists/);
    await assert.rejects(run(file, "create", "second", "Second", "--owner"), /already an owner: "first"/);
    await assert.rejects(run(file, "create", "second", "Second", "Zils-kalns-77"), /Usage/);
    await assert.rejects(run(file, "reset", "first", "Zils-kalns-77"), /Usage/);
    await assert.rejects(run(file, "create", "second", "Second", "--password=x"), /Usage/);
    await assert.rejects(run(file, "reset", "nobody"), /no user "nobody"/);
    assert.equal(query(file, "SELECT count(*) AS n FROM admin_users")[0].n, 1);
    await run(file, "create", "second", "Second");
    assert.equal(user(file, "second").role, "admin");
  });

  test("reset ends the sessions, replaces the password and lifts that login's lockout only", async () => {
    const file = makeDatabase();
    const first = passwordIn(await run(file, "create", "janis", "Janis"));
    for (let index = 0; index < 10; index++) await enter(file, "janis", "Wrong-guess-1!", `10.0.1.${index}`);
    await enter(file, "someone-else", "Wrong-guess-1!", "10.0.2.1");
    assert.deepEqual(await enter(file, "janis", first, "10.0.3.1"), { ok: false, reason: "limited" });
    const others = () => query(file, "SELECT key FROM admin_login_limits WHERE key = ?", loginLimitKey("login", "someone-else", SECRET)).length;

    const second = passwordIn(await run(file, "reset", "JANIS"));
    assert.equal(user(file, "janis").sessionVersion, 2);
    assert.equal(others(), 1);
    assert.deepEqual(await enter(file, "janis", first, "10.0.3.2"), { ok: false, reason: "invalid" });
    assert.equal((await enter(file, "janis", second, "10.0.3.3")).ok, true);
  });

  test("reset without the site's secret changes nothing", async () => {
    const file = makeDatabase();
    await run(file, "create", "janis", "Janis");
    const before = sha256(file);
    await assert.rejects(runAdminUser(["reset", "janis"], { root: folder, home: folder, env: { TURSO_DATABASE_URL: `file:${file}` }, log: () => {} }), /SESSION_SECRET/);
    assert.equal(sha256(file), before);
  });
});

describe("enable and disable", () => {
  test("the last enabled owner stays", async () => {
    const file = makeDatabase();
    await run(file, "create", "boss", "Boss", "--owner");
    await run(file, "create", "helper", "Helper");
    const before = sha256(file);
    await assert.rejects(run(file, "disable", "boss"), /last enabled owner/);
    assert.equal(sha256(file), before);
    await run(file, "disable", "helper");
    assert.equal(user(file, "helper").isActive, 0);
  });

  test("disable, then enable: the old session stays dead", async () => {
    const file = makeDatabase();
    const password = passwordIn(await run(file, "create", "helper", "Helper"));
    const row = () => {
      const found = user(file, "helper");
      return { ...found, isActive: Boolean(found.isActive), mustChangePassword: Boolean(found.mustChangePassword) };
    };
    const session = { userId: row().id, sessionVersion: row().sessionVersion };
    assert.equal(decideAccess(session, row(), "password"), "allow");

    await run(file, "disable", "helper");
    assert.equal(decideAccess(session, row(), "password"), "login");
    assert.deepEqual(await enter(file, "helper", password), { ok: false, reason: "invalid" });
    await run(file, "enable", "helper");
    assert.equal(decideAccess(session, row(), "password"), "login");
    assert.equal((await enter(file, "helper", password)).ok, true, "the password is kept");
  });
});

describe("where it works", () => {
  test("a missing database is not created; another schema is refused unchanged", async () => {
    const missing = path.join(folder, "nowhere", "app.db");
    await assert.rejects(run(missing, "list"), /No database file/);
    assert.equal(existsSync(missing), false);

    const old = path.join(folder, "old.db");
    const database = new DatabaseSync(old);
    database.exec("CREATE TABLE players (id INTEGER PRIMARY KEY)");
    database.close();
    const before = sha256(old);
    await assert.rejects(run(old, "create", "janis", "Janis"), /not a schema 1\.0\.0 database/);
    assert.equal(sha256(old), before);
    await assert.rejects(runAdminUser(["list"], { root: folder, home: folder, env: {}, log: () => {} }), /TURSO_DATABASE_URL is not set/);
  });

  test("on the host: no environment or another site's environment is refused before the database is touched", async () => {
    const home = path.join(folder, "account");
    const root = path.join(home, "repositories", "afa_olaine");
    mkdirSync(path.join(home, "nodevenv"), { recursive: true });
    mkdirSync(root, { recursive: true });
    mkdirSync(path.join(home, "repositories", "fk_olaine_code"));
    // On the host the database must lie in the site's own data folder (scripts/check-hosting-env.mjs).
    const file = path.join(home, "afa_olaine-data", "app.db");
    mkdirSync(path.dirname(file));
    renameSync(makeDatabase(), file);
    const before = sha256(file);
    const lines = [];
    const onHost = (appRoot) => runAdminUser(["create", "janis", "Janis", "--owner"], {
      root, home, env: { TURSO_DATABASE_URL: `file:${file}`, SESSION_SECRET: SECRET, ...(appRoot && { CL_APP_ROOT: appRoot }) }, log: (line) => lines.push(line),
    });
    await assert.rejects(onHost(), /No hosting environment is active/);
    await assert.rejects(onHost("repositories/fk_olaine_code"), /belongs to fk_olaine_code, but this is afa_olaine/);
    assert.equal(sha256(file), before);
    assert.deepEqual(lines, []);

    await onHost("repositories/afa_olaine");
    assert.deepEqual(lines.slice(0, 2), ["Site: afa_olaine", `Database: ${file}`]);
  });

  test("bare Node runs it, as on the host", () => {
    const file = makeDatabase();
    const script = fileURLToPath(new URL("./admin-user.mjs", import.meta.url));
    const result = spawnSync(process.execPath, [script, "create", "janis", "Janis"], {
      cwd: folder, encoding: "utf8", env: { PATH: process.env.PATH, HOME: folder, TURSO_DATABASE_URL: `file:${file}`, SESSION_SECRET: SECRET },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Temporary password \(shown only now\): /);
    assert.equal(user(file, "janis").mustChangePassword, 1);
  });
});
