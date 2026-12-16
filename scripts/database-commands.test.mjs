// The database commands `npm run db:migrate` (scripts/db-migrate.mjs) and `npm run local:setup` (the same with
// --new-install, then scripts/local/seed.mjs) on real database files: an empty or missing database, an old 0.1.x one
// before and after its translation, and a repeat on each. The package is the olaine-database checkout the tests use
// (test/setup.ts); the commands themselves read the one npm installed, see scripts/db-migrate.mjs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createDatabase } from "@olaine/database/client";
import { SCHEMA_STATEMENTS } from "@olaine/database/schema-sql";
import { REMOVED_TABLES } from "@olaine/database/schema-checks";
import { SCHEMA_STATEMENTS as STATEMENTS_1_0_0 } from "@olaine/database-1.0.0/schema-sql";

import { passwordProblem, verifyPassword } from "../src/lib/admin-credentials.mjs";
import { runMigration } from "./db-migrate.mjs";
import { ensureLocalOwner, localOwnerSettings, seedDatabase } from "./local/seed.mjs";
import { runTranslate } from "./translate/cli.mjs";
import { findSchemaPackage } from "./translate/package-path.mjs";
import { buildQuestions } from "./translate/questions.mjs";
import { createOldDatabase, filledAnswers, scratch } from "../test/old-database.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const packageDir = findSchemaPackage().dir;
const VERSION_LINE = /^@olaine\/database \S+ \(@dantol29\/database\) from /;

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** db:migrate on `file`, as the command runs it off the host; `lines` collects what it prints. */
function migrate(file, { newInstall = false, revert = false, appStopped = false, home }) {
  const lines = [];
  const run = runMigration({ root: projectRoot, packageDir, env: { TURSO_DATABASE_URL: `file:${file}` }, home, newInstall, revert, appStopped, log: (line) => lines.push(line) });
  return { lines, run };
}

/** local:setup on `file`: the migration with --new-install, then the seed. */
async function localSetup(file, home) {
  const { lines, run } = migrate(file, { newInstall: true, home });
  const migrated = await run;
  const database = createDatabase({ url: `file:${file}` });
  try {
    return { lines, migrated, seeded: await seedDatabase(database) };
  } finally {
    database.$client.close();
  }
}

/** Every table's rows in rowid order, and the columns of site_settings. */
function readAll(file) {
  const handle = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = handle.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => String(row.name));
    return {
      tables,
      rows: Object.fromEntries(tables.map((table) => [table, handle.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all().map((row) => ({ ...row }))])),
      siteSettingsColumns: handle.prepare("SELECT name FROM pragma_table_info('site_settings')").all().map((row) => String(row.name)),
      userVersion: Number(handle.prepare("PRAGMA user_version").get()?.user_version),
    };
  } finally {
    handle.close();
  }
}

function assertCleanSchema(file) {
  const { tables, siteSettingsColumns, userVersion } = readAll(file);
  assert.equal(userVersion, 1);
  assert.deepEqual(tables.filter((table) => REMOVED_TABLES.includes(table) || table.startsWith("old_")), []);
  assert.ok(!siteSettingsColumns.includes("futsal_description"));
  assert.ok(!siteSettingsColumns.includes("sakumlapas_atteli"));
}

test("an empty or missing database: refused without --new-install, created and seeded with it; a repeat changes nothing", async () => {
  const dir = scratch("database-commands-empty-");
  try {
    const missing = path.join(dir, "data", "app.db");
    const refusedMissing = migrate(missing, { home: dir });
    await assert.rejects(refusedMissing.run, /No database file at .*app\.db\. To create a new database there, run with --new-install/);
    assert.match(refusedMissing.lines[0], VERSION_LINE);
    assert.ok(!existsSync(missing), "a refused run creates no file");

    const empty = path.join(dir, "empty.db");
    writeFileSync(empty, "");
    const refusedEmpty = migrate(empty, { home: dir });
    await assert.rejects(refusedEmpty.run, /The database is empty\. To create schema 1\.1\.0 in it, run with --new-install/);
    assert.equal(statSync(empty).size, 0);

    const first = await localSetup(missing, dir);
    assert.match(first.lines[0], VERSION_LINE);
    assert.equal(first.migrated.result, "created");
    assert.equal(first.migrated.schemaVersion, 1);
    assert.match(first.lines.at(-1), /Created the schema \(user_version 1\); the schema checks found nothing/);
    assert.equal(first.seeded, true);
    assertCleanSchema(missing);
    const seeded = readAll(missing);
    assert.equal(seeded.rows.sports.length, 2);
    assert.equal(seeded.rows.site_settings.length, 1);
    assert.deepEqual(seeded.rows.admin_login_limits, []);

    const hash = sha256(missing);
    const again = await localSetup(missing, dir);
    assert.equal(again.migrated.result, "unchanged");
    assert.equal(again.seeded, false);
    const migrateAgain = migrate(missing, { home: dir });
    assert.equal((await migrateAgain.run).result, "unchanged");
    assert.match(migrateAgain.lines[0], VERSION_LINE);
    assert.equal(sha256(missing), hash, "repeating both commands leaves the file byte for byte as it was");
    assert.deepEqual(readAll(missing), seeded);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an old 0.1.x database is refused until translated; then both commands pass and a repeat changes nothing", async () => {
  // The translation translates only inside the project's .local folder (scripts/translate/safety.mjs).
  const dir = path.join(projectRoot, ".local", `database-commands-test-${process.pid}`);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  try {
    const database = path.join(dir, "app.db");
    createOldDatabase(database);
    const before = sha256(database);
    for (const newInstall of [false, true]) {
      const refused = migrate(database, { newInstall, home: dir });
      await assert.rejects(refused.run, /This is the old schema 0\.1\.x \(.*\)\. Translate it to 1\.0\.0 first\. Nothing was changed\./);
      assert.match(refused.lines[0], VERSION_LINE);
    }
    assert.equal(sha256(database), before, "the refused database is unchanged");
    assert.ok(readAll(database).siteSettingsColumns.includes("futsal_description"));

    const handle = new DatabaseSync(database, { readOnly: true });
    const answers = filledAnswers(buildQuestions(handle));
    handle.close();
    const answersFile = path.join(dir, "answers.json");
    writeFileSync(answersFile, JSON.stringify(answers));
    runTranslate({ command: "translate", role: "local", database, answers: answersFile, reportOut: path.join(dir, "report.json"), env: {}, home: dir, cwd: projectRoot, now: 1800000000000 });

    // The translation creates schema 1.0.0; the ordinary migration then adds what the installed package adds.
    const first = migrate(database, { home: dir });
    assert.equal((await first.run).result, "upgraded");
    assertCleanSchema(database);
    const translated = readAll(database);
    const hash = sha256(database);

    const setup = await localSetup(database, dir);
    assert.equal(setup.migrated.result, "unchanged");
    assert.equal(setup.seeded, false, "the seed leaves a database with data alone");
    assert.equal((await migrate(database, { home: dir }).run).result, "unchanged");
    assert.equal(sha256(database), hash);
    assert.deepEqual(readAll(database), translated);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a 1.0.0 database is upgraded; the revert needs the stopped application and gives 1.0.0 back", async () => {
  const dir = scratch("database-commands-upgrade-");
  const database = path.join(dir, "app.db");
  const handle = new DatabaseSync(database);
  for (const statement of STATEMENTS_1_0_0) handle.exec(statement);
  handle.exec("PRAGMA user_version = 1");
  handle.close();
  const filled = new DatabaseSync(database);
  filled.exec("INSERT INTO sports (key, name, created_at) VALUES ('football', 'Futbols', 1)");
  filled.close();
  const tables = () => readAll(database).tables;
  const sports = () => readAll(database).rows.sports;
  const kept = sports();
  const old = tables();

  const upgrade = migrate(database, { home: dir });
  assert.equal((await upgrade.run).result, "upgraded");
  assert.match(upgrade.lines.at(-1), /Upgraded schema 1\.0\.0: the new tables were added/);
  assert.ok(tables().includes("opponent_protocols"));
  assert.deepEqual(sports(), kept);
  const written = new DatabaseSync(database);
  written.exec("PRAGMA foreign_keys = OFF");
  written.exec("INSERT INTO opponent_protocols (game_source_id, tried_at, created_at) VALUES (1, 1, 1)");
  written.close();

  const hash = sha256(database);
  await assert.rejects(migrate(database, { revert: true, home: dir }).run, /stop the application first and add --app-stopped/);
  await assert.rejects(migrate(database, { revert: true, appStopped: true, newInstall: true, home: dir }).run, /do not go together/);
  assert.equal(sha256(database), hash);

  const revert = migrate(database, { revert: true, appStopped: true, home: dir });
  assert.equal((await revert.run).result, "reverted");
  assert.match(revert.lines.at(-1), /Reverted to schema 1\.0\.0/);
  assert.deepEqual(tables(), old);
  assert.deepEqual(sports(), kept);
  assert.equal((await migrate(database, { revert: true, appStopped: true, home: dir }).run).result, "unchanged");
});

test("on the host the check runs first: no active environment stops it before the database is touched", async () => {
  const home = scratch("database-commands-host-");
  try {
    mkdirSync(path.join(home, "nodevenv"));
    const file = path.join(home, "app.db");
    const stopped = migrate(file, { newInstall: true, home });
    await assert.rejects(stopped.run, /No hosting environment is active/);
    assert.match(stopped.lines[0], VERSION_LINE, "the version is printed before any refusal");
    assert.ok(!existsSync(file));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a 0.1.x package is refused before its migrate.mjs is loaded (it migrates on import)", async () => {
  const dir = scratch("database-commands-old-package-");
  try {
    const oldPackage = path.join(dir, "package");
    mkdirSync(oldPackage);
    writeFileSync(path.join(oldPackage, "package.json"), JSON.stringify({ name: "@dantol29/database", version: "0.1.5", exports: { "./migrate": "./migrate.mjs" } }));
    const marker = path.join(dir, "loaded");
    writeFileSync(path.join(oldPackage, "migrate.mjs"), `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "");`);
    const lines = [];
    const file = path.join(dir, "app.db");
    await assert.rejects(
      runMigration({ root: projectRoot, packageDir: oldPackage, env: { TURSO_DATABASE_URL: `file:${file}` }, home: dir, newInstall: true, log: (line) => lines.push(line) }),
      /@olaine\/database 0\.1\.5 is not a schema 1\.0\.0 package \(no \.\/schema-checks, \.\/schema-sql\)\. .*Nothing was changed\./,
    );
    assert.deepEqual(lines, [`@olaine/database 0.1.5 (@dantol29/database) from ${oldPackage}`]);
    assert.ok(!existsSync(marker));
    assert.ok(!existsSync(file));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("admin_login_limits is created only by the package's schema statements, never by the site's code", () => {
  assert.equal(SCHEMA_STATEMENTS.filter((statement) => /^CREATE TABLE `admin_login_limits`/.test(statement)).length, 1);
  const creates = /CREATE\s+TABLE[^;(]*admin_login_limits/i;
  const found = [];
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|mjs|js)$/.test(entry.name) && !entry.name.includes(".test.") && creates.test(readFileSync(full, "utf8"))) found.push(path.relative(projectRoot, full));
    }
  };
  for (const folder of ["src", "scripts"]) walk(path.join(projectRoot, folder));
  assert.deepEqual(found, []);
  assert.ok(!existsSync(path.join(projectRoot, "scripts", "migrate-futsal.mjs")));
});

test("local:setup adds the owner of the admin once, with the example's made-up values, and a rerun keeps it", async () => {
  const dir = scratch("database-commands-owner-");
  try {
    const file = path.join(dir, "app.db");
    await localSetup(file, dir);
    const settings = localOwnerSettings({});
    assert.equal(passwordProblem(settings.password, settings.login), null, "the example's password meets the rules");
    assert.deepEqual(localOwnerSettings({ LOCAL_ADMIN_LOGIN: " Mine ", LOCAL_ADMIN_PASSWORD: "Zils-kalns-77" }), { login: "mine", password: "Zils-kalns-77" });

    const database = createDatabase({ url: `file:${file}` });
    try {
      await assert.rejects(ensureLocalOwner(database, { login: "local-owner", password: "weak" }), /was not added/);
      assert.equal(await ensureLocalOwner(database, settings), true);
      const first = readAll(file).rows.admin_users;
      assert.equal(first.length, 1);
      assert.deepEqual([first[0].login, first[0].role, first[0].must_change_password, first[0].is_active], [settings.login, "owner", 0, 1]);
      assert.equal(await verifyPassword(settings.password, first[0].password_hash), true);

      assert.equal(await ensureLocalOwner(database, settings), false);
      assert.equal(await ensureLocalOwner(database, { login: "another", password: "Zils-kalns-77" }), false, "never a second owner");
      assert.deepEqual(readAll(file).rows.admin_users, first);
    } finally {
      database.$client.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
