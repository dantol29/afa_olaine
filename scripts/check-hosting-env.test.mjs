import assert from "node:assert/strict";
import { runningAppProblem } from "./db-migrate.mjs";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runAdminUser } from "./admin-user.mjs";
import { buildForHosting } from "./build-hosting.mjs";
import { runMigration } from "./db-migrate.mjs";
import { runOperation } from "./db-ops.mjs";
import { findSchemaPackage } from "./translate/package-path.mjs";

import { checkBeforeDatabaseChange, checkHostingEnv } from "./check-hosting-env.mjs";

/** A fake hosting account: both AFA sites with their data folders, and FK Olaine. Real paths (macOS puts the temporary
 *  folder behind a link). */
function host() {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hosting-env-")));
  mkdirSync(path.join(home, "nodevenv"));
  for (const site of ["afa_olaine", "afa_olaine_test", "fk_olaine_code"]) mkdirSync(path.join(home, "repositories", site), { recursive: true });
  for (const data of ["afa_olaine-data", "afa_olaine_test-data", "fk_olaine-data"]) {
    mkdirSync(path.join(home, data));
    writeFileSync(path.join(home, data, "app.db"), "");
  }
  return {
    home,
    root: path.join(home, "repositories", "afa_olaine"),
    testRoot: path.join(home, "repositories", "afa_olaine_test"),
    prodDb: `file:${path.join(home, "afa_olaine-data", "app.db")}`,
    testDb: `file:${path.join(home, "afa_olaine_test-data", "app.db")}`,
  };
}

const prodEnv = (database) => ({ CL_APP_ROOT: "repositories/afa_olaine", TURSO_DATABASE_URL: database });
const testEnv = (database) => ({ CL_APP_ROOT: "repositories/afa_olaine_test", TURSO_DATABASE_URL: database });

test("the site's own environment passes and reports its database", () => {
  const { home, root, prodDb } = host();
  try {
    assert.deepEqual(checkHostingEnv({ root, home, env: prodEnv(prodDb) }), { onHost: true, database: prodDb });
    assert.equal(checkHostingEnv({ root, home, env: { CL_APP_ROOT: root, TURSO_DATABASE_URL: prodDb } }).database, prodDb);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("another site's environment stops it", () => {
  const { home, root } = host();
  try {
    assert.throws(
      () => checkHostingEnv({ root, home, env: { CL_APP_ROOT: "repositories/fk_olaine_code", TURSO_DATABASE_URL: `file:${path.join(home, "fk_olaine-data", "app.db")}` } }),
      /belongs to fk_olaine_code, but this is afa_olaine[\s\S]*nodevenv\/repositories\/afa_olaine\/24\/bin\/activate/,
    );
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("no active environment, or no real database, stops it on the host", () => {
  const { home, root } = host();
  try {
    assert.throws(() => checkHostingEnv({ root, home, env: {} }), /No hosting environment is active/);
    assert.throws(() => checkHostingEnv({ root, home, env: { CL_APP_ROOT: "repositories/afa_olaine" } }), /not set/);
    assert.throws(() => checkHostingEnv({ root, home, env: prodEnv("file:./local.db") }), /file:\.\/local\.db/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("each site takes only a database in its own data folder: file:/… and file:///…, also through a link to the home folder", () => {
  const { home, root, testRoot } = host();
  const linkedHome = path.join(path.dirname(home), `${path.basename(home)}-link`);
  try {
    symlinkSync(home, linkedHome);
    for (const [siteRoot, env, data] of [[root, prodEnv, "afa_olaine-data"], [testRoot, testEnv, "afa_olaine_test-data"]]) {
      for (const database of [
        `file:${path.join(home, data, "app.db")}`,
        `file://${path.join(home, data, "app.db")}`,
        `file:${path.join(linkedHome, data, "app.db")}`,
        `file:${path.join(home, data, "not-yet-created.db")}`,
      ]) {
        assert.equal(checkHostingEnv({ root: siteRoot, home, env: env(database) }).database, database, database);
        assert.equal(checkHostingEnv({ root: siteRoot, home: linkedHome, env: env(database) }).database, database, `${database}, home through the link`);
      }
    }
  } finally {
    rmSync(linkedHome, { force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test("the other site's database, a link to it, a relative path or a remote database is refused with what to set", () => {
  const { home, root, testRoot, prodDb, testDb } = host();
  try {
    assert.throws(() => checkHostingEnv({ root, home, env: prodEnv(testDb) }),
      /TURSO_DATABASE_URL points to .*afa_olaine_test-data\/app\.db, outside the prod site's data folder .*afa_olaine-data[\s\S]*Setup Node\.js App/);
    assert.throws(() => checkHostingEnv({ root: testRoot, home, env: testEnv(prodDb) }),
      /points to .*afa_olaine-data\/app\.db, outside the test site's data folder .*afa_olaine_test-data/);
    assert.throws(() => checkHostingEnv({ root, home, env: prodEnv(`file:${path.join(home, "fk_olaine-data", "app.db")}`) }), /outside the prod site's data folder/);
    // A file in the site's own folder that is a link to the other site's database.
    symlinkSync(path.join(home, "afa_olaine-data", "app.db"), path.join(home, "afa_olaine_test-data", "linked.db"));
    assert.throws(() => checkHostingEnv({ root: testRoot, home, env: testEnv(`file:${path.join(home, "afa_olaine_test-data", "linked.db")}`) }),
      /points to .*afa_olaine-data\/app\.db, outside the test site's data folder/);
    assert.throws(() => checkHostingEnv({ root, home, env: prodEnv(`file:${path.join(home, "afa_olaine-data", "..", "afa_olaine_test-data", "app.db")}`) }), /outside the prod site's data folder/);
    for (const database of ["file:local.db", "file:./local.db", "file:afa_olaine-data/app.db"]) {
      assert.throws(() => checkHostingEnv({ root, home, env: prodEnv(database) }), /is not an absolute file: path/, database);
    }
    assert.throws(() => checkHostingEnv({ root, home, env: prodEnv(`file://localhost${path.join(home, "afa_olaine-data", "app.db")}`) }), /file:\/\/localhost.*is not a local path/);
    assert.throws(() => checkHostingEnv({ root, home, env: prodEnv(`${prodDb}?mode=ro`) }), /options after '\?'/);
    for (const database of ["libsql://afa.example.turso.io", "https://afa.example.turso.io"]) {
      assert.throws(() => checkHostingEnv({ root, home, env: prodEnv(database) }), /is not a local file/, database);
    }
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("on the host a folder that is neither the prod nor the test site is refused", () => {
  const { home } = host();
  const other = path.join(home, "repositories", "afa_olaine_copy");
  try {
    mkdirSync(other);
    assert.throws(() => checkHostingEnv({ root: other, home, env: { CL_APP_ROOT: "repositories/afa_olaine_copy", TURSO_DATABASE_URL: `file:${path.join(home, "afa_olaine-data", "app.db")}` } }),
      /afa_olaine_copy is neither the prod nor the test site/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("the revert to 1.0.0 is refused on the host while the site still runs, unless that process is named", () => {
  const running = [{ pid: 41, args: "Passenger NodeApp: /srv/site" }, { pid: 42, args: "node other.js" }];
  assert.match(runningAppProblem(running, "/srv/site", null), /is still running \(ps: 41\)/);
  assert.match(runningAppProblem(running, "/srv/site", 7), /is still running/);
  assert.equal(runningAppProblem(running, "/srv/site", 41), null);
  assert.equal(runningAppProblem(running, "/srv/other", null), null);
});

test("db:migrate, build:hosting and admin:user refuse the other site's database with the same words", async () => {
  const { home, testRoot, prodDb } = host();
  const env = testEnv(prodDb);
  const expected = /TURSO_DATABASE_URL points to .*afa_olaine-data\/app\.db, outside the test site's data folder/;
  const messages = [];
  try {
    await assert.rejects(runMigration({ root: testRoot, packageDir: findSchemaPackage().dir, env, home, log: () => {} }), (error) => { messages.push(error.message); return expected.test(error.message); });
    await assert.rejects(runAdminUser(["list"], { root: testRoot, env, home, log: () => {} }), (error) => { messages.push(error.message); return expected.test(error.message); });
    const unbuilt = () => { throw new Error("must not build"); };
    await assert.rejects(buildForHosting({ root: testRoot, hostEnv: env, home, runBuild: unbuilt }), (error) => { messages.push(error.message); return expected.test(error.message); });
    assert.equal(new Set(messages).size, 1, messages.join("\n"));
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("the check runs on bare Node: with db-ops.mjs and deploy-status.mjs in a folder without node_modules", () => {
  const folder = realpathSync(mkdtempSync(path.join(tmpdir(), "hosting-env-bare-")));
  try {
    for (const name of ["check-hosting-env.mjs", "db-ops.mjs", "deploy-status.mjs"]) {
      copyFileSync(fileURLToPath(new URL(name, import.meta.url)), path.join(folder, name));
    }
    const result = spawnSync(process.execPath, [path.join(folder, "check-hosting-env.mjs")], {
      cwd: folder,
      env: { PATH: process.env.PATH, HOME: folder, TURSO_DATABASE_URL: "file:./local.db" },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Hosting check passed\. Database: file:\.\/local\.db/);
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test("off the host it only reports the database, from the environment or a local env file", () => {
  const home = mkdtempSync(path.join(tmpdir(), "dev-home-"));
  const root = mkdtempSync(path.join(tmpdir(), "dev-site-"));
  try {
    assert.equal(checkHostingEnv({ root, home, env: {} }).database, "file:./local.db (development default)");
    writeFileSync(path.join(root, ".env.local"), "SITE_URL=http://localhost:3000\nTURSO_DATABASE_URL=file:./local.db\n");
    assert.deepEqual(checkHostingEnv({ root, home, env: {} }), { onHost: false, database: "file:./local.db" });
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("before a database change on the host a fresh copy set is required, unless the caller asks for no copy", () => {
  const { home, root, prodDb } = host();
  try {
    const env = prodEnv(prodDb);
    assert.throws(() => checkBeforeDatabaseChange({ root, home, env }), /Run node scripts\/db-ops\.mjs backup --role prod first/);
    assert.deepEqual(checkBeforeDatabaseChange({ root, home, env, requireBackup: false }), { onHost: true, database: prodDb });
    assert.throws(() => checkBeforeDatabaseChange({ root, home, env: {}, requireBackup: false }), /No hosting environment is active/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test("before a database change the newest manual copy counts: a newer nightly is not taken for it", () => {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "hosting-env-copies-")));
  const root = path.join(home, "repositories", "afa_olaine_test");
  try {
    mkdirSync(path.join(home, "nodevenv"));
    mkdirSync(path.join(root, "public", "uploads"), { recursive: true });
    writeFileSync(path.join(root, "public", "uploads", "a.jpg"), "photo");
    mkdirSync(path.join(home, "afa_olaine_test-data"));
    const database = new DatabaseSync(path.join(home, "afa_olaine_test-data", "app.db"));
    database.exec("CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT);");
    database.close();
    const env = { CL_APP_ROOT: "repositories/afa_olaine_test", TURSO_DATABASE_URL: `file:${path.join(home, "afa_olaine_test-data", "app.db")}`, UPLOADS_DIR: "public/uploads" };
    const copy = (operation, msAgo) => runOperation({ operation, role: "test", env, home, cwd: home, now: new Date(Date.now() - msAgo) });
    const check = () => checkBeforeDatabaseChange({ root, home, env });

    // A fresh nightly alone is no copy before a deploy.
    copy("nightly", 60_000);
    assert.throws(check, /No database backup has been recorded[\s\S]*db-ops\.mjs backup --role test first/);
    // A manual copy three hours old, with a nightly made after it: the manual one is taken, and it is too old.
    copy("backup", 3 * 60 * 60 * 1000);
    assert.throws(check, /The last database backup \(manual-.*\) is 180 minutes old/);
    // A fresh manual copy passes, however many nightlies are newer.
    copy("backup", 30 * 60 * 1000);
    assert.equal(check().database, env.TURSO_DATABASE_URL);
  } finally {
    for (const entry of readdirSync(home, { withFileTypes: true, recursive: true })) chmodSync(path.join(entry.parentPath, entry.name), 0o755);
    rmSync(home, { recursive: true, force: true });
  }
});
