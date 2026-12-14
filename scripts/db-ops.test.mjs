// db-ops.mjs on a fake hosting account in a temporary folder. The script is copied into a separate "bundle" folder
// and run from there, as the operator will run it from the new release's bundle while the old site code is installed.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";

const SOURCE_SCRIPT = path.join(import.meta.dirname, "db-ops.mjs");
/** db-ops.mjs as production runs it before this update (commit 2501329), frozen: the old code must keep working next
 *  to the new folders, and old-format sets in the tests are made by it rather than imitated. */
const OLD_SCRIPT = path.join(import.meta.dirname, "..", "test", "fixtures", "db-ops-2501329.mjs");
const PROD_APP = "repositories/afa_olaine";
const TEST_APP = "repositories/afa_olaine_test";

let root;
let bundleScript;
let oldScript;

function makeDatabase(file, marker) {
  mkdirSync(path.dirname(file), { recursive: true });
  const database = new DatabaseSync(file);
  database.exec(`CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO players (name) VALUES ('${marker}'); PRAGMA user_version = 0;`);
  database.close();
}

/** Turns a fake database into the shape db-ops looks at on schema 1.0.0; `load` is the status of its one run row. */
function toNewSchema(file, load = "success") {
  const database = new DatabaseSync(file);
  database.exec(`CREATE TABLE photos (id INTEGER PRIMARY KEY, url TEXT);
    CREATE TABLE sync_runs (id INTEGER PRIMARY KEY, status TEXT NOT NULL, started_at INTEGER NOT NULL);
    INSERT INTO sync_runs (status, started_at) VALUES ('${load}', ${Date.now()}); PRAGMA user_version = 1;`);
  database.close();
}

function execute(file, sql) {
  const database = new DatabaseSync(file);
  database.exec(sql);
  database.close();
}

function writeFile(file, content) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** A fake home folder with the prod and test sites, FK Olaine and a decoy folder outside all of them. */
function makeAccount(name) {
  const home = path.join(root, name);
  for (const [app, data, marker] of [[PROD_APP, "afa_olaine-data", "prod"], [TEST_APP, "afa_olaine_test-data", "test"], ["repositories/fk_olaine_code", "fk_olaine-data", "fk"]]) {
    makeDatabase(path.join(home, data, "app.db"), marker);
    writeFile(path.join(home, app, "public", "uploads", "articles", `${marker}.jpg`), `${marker} photo`);
    writeFile(path.join(home, app, "public", "uploads", "partners", `${marker}.png`), `${marker} logo`);
  }
  mkdirSync(path.join(home, "afa_olaine-backups", "backup-20260101-000000"), { recursive: true });
  writeFile(path.join(home, "afa_olaine-backups", "backup-20260101-000000", "app.db"), "old prod copy");
  makeDatabase(path.join(home, "decoy", "app.db"), "decoy");
  writeFile(path.join(home, "decoy", "backup-20200101-000000", "app.db"), "decoy copy");
  return home;
}

function siteEnv(home, app, overrides = {}) {
  return {
    PATH: process.env.PATH,
    HOME: home,
    NODE_ENV: "production",
    CL_APP_ROOT: app,
    TURSO_DATABASE_URL: `file:${path.join(home, app === PROD_APP ? "afa_olaine-data" : "afa_olaine_test-data", "app.db")}`,
    UPLOADS_DIR: "public/uploads",
    ...overrides,
  };
}

function run(env, args, cwd = root) {
  return spawnSync(process.execPath, [bundleScript, ...args], { env, cwd, encoding: "utf8" });
}

function runOld(env, args, cwd = root) {
  return spawnSync(process.execPath, [oldScript, ...args], { env, cwd, encoding: "utf8" });
}

/** Copy sets in a copies folder (old and new names), without the store, the lock or other entries. */
function setNames(copies) {
  return readdirSync(copies).filter((name) => /^(backup|t0|release|return|manual|nightly|monthly)-\d{8}-\d{6}$/.test(name)).sort();
}

function storeFile(copies, hash) {
  return path.join(copies, "photo-store", hash.slice(0, 2), hash);
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/** Names, kinds, sizes and contents of everything under a folder: any write, removal or rename changes it. */
function treeHash(folder) {
  const hash = createHash("sha256");
  const walk = (current) => {
    for (const name of readdirSync(current).sort()) {
      const full = path.join(current, name);
      const stats = lstatSync(full);
      hash.update(`${path.relative(folder, full)}|${stats.isDirectory() ? "d" : stats.isSymbolicLink() ? "l" : "f"}|${stats.size}\n`);
      if (stats.isDirectory()) walk(full);
      else if (stats.isFile()) hash.update(readFileSync(full));
    }
  };
  walk(folder);
  return hash.digest("hex");
}

function makeWritable(folder) {
  if (!existsSync(folder)) return;
  for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
    if (!entry.isSymbolicLink()) chmodSync(path.join(entry.parentPath, entry.name), 0o755);
  }
  chmodSync(folder, 0o755);
}

before(() => {
  // The real path: on macOS the temporary folder sits behind the /var -> /private/var link.
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "db-ops-")));
  bundleScript = path.join(root, "bundle", "db-ops.mjs");
  mkdirSync(path.dirname(bundleScript));
  copyFileSync(SOURCE_SCRIPT, bundleScript);
  oldScript = path.join(root, "old-release", "db-ops.mjs");
  mkdirSync(path.dirname(oldScript));
  copyFileSync(OLD_SCRIPT, oldScript);
});

after(() => {
  makeWritable(root);
  rmSync(root, { recursive: true, force: true });
});

describe("backup", () => {
  test("copies the test site into its own copies folder: a manual set of format 2 and its photos in the store", () => {
    const home = makeAccount("backup-ok");
    const prodBefore = treeHash(path.join(home, "afa_olaine-backups"));
    const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 0, result.stderr);

    const copies = path.join(home, "afa_olaine_test-backups");
    const [set] = setNames(copies);
    assert.match(set, /^manual-\d{8}-\d{6}$/);
    assert.deepEqual(readdirSync(path.join(copies, set)).sort(), ["app.db", "manifest.json"], "no archive: the photos are in the store");
    const manifest = JSON.parse(readFileSync(path.join(copies, set, "manifest.json"), "utf8"));
    assert.equal(manifest.format, 2);
    assert.equal(manifest.operation, "manual");
    assert.equal(manifest.role, "test");
    assert.equal(manifest.source.database.path, path.join(home, "afa_olaine_test-data", "app.db"));
    assert.deepEqual(manifest.source.uploads.files.map((file) => file.path), [path.join("articles", "test.jpg"), path.join("partners", "test.png")]);
    assert.equal(manifest.copy.database.sha256, sha256(path.join(copies, set, "app.db")));
    assert.equal(manifest.copy.database.integrity, "ok");
    assert.deepEqual({ ...manifest.copy.photos, bytes: undefined }, { store: "photo-store", files: 2, added: 2, bytes: undefined });
    // Each photo lies in the store under the hash of its content, read-only.
    for (const file of manifest.source.uploads.files) {
      const stored = storeFile(copies, file.sha256);
      assert.equal(sha256(stored), sha256(path.join(home, TEST_APP, "public", "uploads", file.path)));
      assert.equal(lstatSync(stored).mode & 0o777, 0o400, file.path);
      assert.equal(lstatSync(path.dirname(stored)).mode & 0o777, 0o700);
    }
    // The copy holds password hashes: only the account may read it.
    assert.equal(lstatSync(copies).mode & 0o777, 0o700);
    assert.equal(lstatSync(path.join(copies, "photo-store")).mode & 0o777, 0o700);
    assert.equal(lstatSync(path.join(copies, set)).mode & 0o777, 0o700);
    for (const name of readdirSync(path.join(copies, set))) assert.equal(lstatSync(path.join(copies, set, name)).mode & 0o777, 0o600, name);
    assert.equal(existsSync(path.join(copies, ".lock")), false, "the lock is released");

    const copy = new DatabaseSync(path.join(copies, set, "app.db"), { readOnly: true });
    assert.equal(copy.prepare("SELECT name FROM players").get().name, "test");
    copy.close();
    assert.equal(treeHash(path.join(home, "afa_olaine-backups")), prodBefore, "prod copies untouched");

    const verified = run({ PATH: process.env.PATH }, ["verify", path.join(copies, set)]);
    assert.equal(verified.status, 0, verified.stderr);
  });

  test("a copies folder made earlier is closed to others by the next copy", () => {
    const home = makeAccount("old-copies");
    const copies = path.join(home, "afa_olaine_test-backups");
    mkdirSync(copies, { recursive: true });
    chmodSync(copies, 0o755);
    const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(lstatSync(copies).mode & 0o777, 0o700);
  });

  test("a manual copy never rotates the old backup- sets, snapshots or other entries", () => {
    const home = makeAccount("rotation");
    const copies = path.join(home, "afa_olaine_test-backups");
    for (let day = 1; day <= 12; day += 1) writeFile(path.join(copies, `backup-202001${String(day).padStart(2, "0")}-000000`, "app.db"), "old");
    writeFile(path.join(copies, "t0-20200101-000000", "app.db"), "t0");
    writeFile(path.join(copies, "backup-20190101-000000.txt"), "not a set");
    symlinkSync(path.join(home, "decoy", "backup-20200101-000000"), path.join(copies, "backup-20180101-000000"));
    const decoyBefore = treeHash(path.join(home, "decoy"));
    const before = readdirSync(copies).sort();

    const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 0, result.stderr);
    const names = readdirSync(copies).sort();
    // The old sets hold the photos as they were before the clean-up of shooting places: removed only by the owner.
    for (const name of before) assert.ok(names.includes(name), name);
    assert.equal(treeHash(path.join(home, "decoy")), decoyBefore);
  });

  test("a failed verification is reported when one byte of the copy changes", () => {
    const home = makeAccount("verify");
    assert.equal(run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]).status, 0);
    const copies = path.join(home, "afa_olaine_test-backups");
    const [set] = setNames(copies);
    const database = path.join(copies, set, "app.db");
    const bytes = readFileSync(database);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(database, bytes);
    const result = run({ PATH: process.env.PATH }, ["verify", path.join(copies, set)]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /app\.db does not match its manifest/);
  });
});

describe("refusals: nothing is written, old copies are not rotated, the decoy does not change", () => {
  test("every substituted path is refused before the first write", () => {
    const home = makeAccount("refusals");
    const copies = path.join(home, "afa_olaine_test-backups");
    for (let day = 1; day <= 12; day += 1) writeFile(path.join(copies, `backup-202001${String(day).padStart(2, "0")}-000000`, "app.db"), "old");
    const watched = ["decoy", "afa_olaine-backups", "afa_olaine-data", "afa_olaine_test-data", "afa_olaine_test-backups", "fk_olaine-data"];
    const before = Object.fromEntries(watched.map((folder) => [folder, treeHash(path.join(home, folder))]));

    const cases = [
      ["prod database for role test", siteEnv(home, TEST_APP, { TURSO_DATABASE_URL: `file:${path.join(home, "afa_olaine-data", "app.db")}` }), "test", /the prod site/],
      ["FK database", siteEnv(home, TEST_APP, { TURSO_DATABASE_URL: `file:${path.join(home, "fk_olaine-data", "app.db")}` }), "test", /FK Olaine/],
      ["decoy database", siteEnv(home, TEST_APP, { TURSO_DATABASE_URL: `file:${path.join(home, "decoy", "app.db")}` }), "test", /no known site/],
      ["prod photos", siteEnv(home, TEST_APP, { UPLOADS_DIR: path.join(home, PROD_APP, "public", "uploads") }), "test", /UPLOADS_DIR points to .*the prod site/],
      ["prod environment active", siteEnv(home, TEST_APP, { CL_APP_ROOT: PROD_APP }), "test", /needs the environment of repositories\/afa_olaine_test/],
      ["no environment active", siteEnv(home, TEST_APP, { CL_APP_ROOT: "" }), "test", /active: none/],
      ["remote database", siteEnv(home, TEST_APP, { TURSO_DATABASE_URL: "libsql://example.turso.io" }), "test", /not a local file/],
      ["database URL with options", siteEnv(home, TEST_APP, { TURSO_DATABASE_URL: `file:${path.join(home, "afa_olaine_test-data", "app.db")}?mode=ro` }), "test", /options after/],
      ["role prod with the test settings", siteEnv(home, TEST_APP), "prod", /needs the environment of repositories\/afa_olaine;/],
      ["unknown role", siteEnv(home, TEST_APP), "staging", /Unknown role/],
    ];
    for (const [label, env, role, message] of cases) {
      const result = run(env, ["backup", "--role", role]);
      assert.equal(result.status, 1, label);
      assert.match(result.stderr, /Refused, nothing was written/, label);
      assert.match(result.stderr, message, label);
    }
    for (const folder of watched) assert.equal(treeHash(path.join(home, folder)), before[folder], folder);
  });

  test("a link to another folder on the way to a target is refused", () => {
    const home = makeAccount("links");
    // The test copies folder is a link to the decoy; the test data folder is a link to prod's data.
    symlinkSync(path.join(home, "decoy"), path.join(home, "afa_olaine_test-backups"));
    const decoyBefore = treeHash(path.join(home, "decoy"));
    let result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /afa_olaine_test-backups is a link/);

    rmSync(path.join(home, "afa_olaine_test-backups"));
    rmSync(path.join(home, "afa_olaine_test-data"), { recursive: true });
    symlinkSync(path.join(home, "afa_olaine-data"), path.join(home, "afa_olaine_test-data"));
    const prodBefore = treeHash(path.join(home, "afa_olaine-data"));
    result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /afa_olaine_test-data is a link/);
    assert.equal(existsSync(path.join(home, "afa_olaine_test-backups")), false, "no copies folder created");
    assert.equal(treeHash(path.join(home, "afa_olaine-data")), prodBefore);
    assert.equal(treeHash(path.join(home, "decoy")), decoyBefore);
  });

  test("a missing database is refused and not created", () => {
    const home = makeAccount("missing");
    rmSync(path.join(home, "afa_olaine_test-data", "app.db"));
    const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No database file/);
    assert.deepEqual(readdirSync(path.join(home, "afa_olaine_test-data")), []);
  });

  test("a link inside the photos folder is refused", () => {
    const home = makeAccount("photo-link");
    symlinkSync(path.join(home, PROD_APP, "public", "uploads", "articles"), path.join(home, TEST_APP, "public", "uploads", "prod-articles"));
    const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Links are not allowed inside the photos folder/);
    assert.equal(existsSync(path.join(home, "afa_olaine_test-backups")), false);
  });
});

describe("snapshots", () => {
  test("T0 of the live prod database: read-only source, read-only set, not replaced by later backups", () => {
    const home = makeAccount("t0");
    const prodData = treeHash(path.join(home, "afa_olaine-data"));
    const result = run(siteEnv(home, PROD_APP), ["t0", "--role", "prod"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(treeHash(path.join(home, "afa_olaine-data")), prodData, "the source is only read");

    const copies = path.join(home, "afa_olaine-backups");
    const t0 = readdirSync(copies).find((name) => name.startsWith("t0-"));
    const t0Folder = path.join(copies, t0);
    assert.equal(lstatSync(t0Folder).mode & 0o777, 0o500);
    for (const name of readdirSync(t0Folder)) assert.equal(lstatSync(path.join(t0Folder, name)).mode & 0o777, 0o400, name);
    const t0Hash = treeHash(t0Folder);
    const backup = run(siteEnv(home, PROD_APP), ["backup", "--role", "prod"]);
    assert.equal(backup.status, 0, backup.stderr);
    assert.equal(treeHash(t0Folder), t0Hash);
    assert.equal(run({ PATH: process.env.PATH }, ["verify", t0Folder]).status, 0);
  });

  test("a snapshot with an existing name is refused and the old one is kept", async () => {
    const home = makeAccount("same-name");
    toNewSchema(path.join(home, "afa_olaine_test-data", "app.db"));
    const { runOperation } = await import(bundleScript);
    const now = new Date("2026-12-10T08:00:00Z");
    const options = { operation: "release", role: "test", env: siteEnv(home, TEST_APP), home, cwd: root, now };
    runOperation(options);
    const folder = path.join(home, "afa_olaine_test-backups", "release-20261210-080000");
    const before = treeHash(folder);
    assert.throws(() => runOperation(options), /already exists; it is never replaced/);
    assert.equal(treeHash(folder), before);
  });

  test("release and return need the application stopped", () => {
    const home = makeAccount("running");
    writeFile(path.join(home, "afa_olaine_test-data", "app.db-wal"), "");
    for (const operation of ["release", "return"]) {
      const result = run(siteEnv(home, TEST_APP), [operation, "--role", "test"]);
      assert.equal(result.status, 1, operation);
      assert.match(result.stderr, /app\.db-wal exists: stop the application first/);
    }
    assert.equal(existsSync(path.join(home, "afa_olaine_test-backups")), false);
  });
});

function readManifest(folder) {
  return JSON.parse(readFileSync(path.join(folder, "manifest.json"), "utf8"));
}

/** A set made by the command line: `backup` gives a manual- set; `old` runs the frozen db-ops of 2501329 instead. */
function makeSnapshot(home, app, role, kind, { old = false } = {}) {
  const result = (old ? runOld : run)(siteEnv(home, app), [kind, "--role", role]);
  assert.equal(result.status, 0, result.stderr);
  const copies = path.join(home, role === "prod" ? "afa_olaine-backups" : "afa_olaine_test-backups");
  const prefix = kind === "backup" && !old ? "manual" : kind;
  const folder = path.join(copies, readdirSync(copies).filter((name) => name.startsWith(`${prefix}-`)).sort().at(-1));
  return { folder, sha: readManifest(folder).copy.database.sha256 };
}

function playerName(file) {
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    return database.prepare("SELECT name FROM players ORDER BY id DESC").get().name;
  } finally {
    database.close();
  }
}

describe("install", () => {
  const testData = (home) => path.join(home, "afa_olaine_test-data");
  const testUploads = (home) => path.join(home, TEST_APP, "public", "uploads");

  test("the test site gets prod's T0: old journal removed, photos added by inventory, state complete", () => {
    const home = makeAccount("install-t0");
    const t0 = makeSnapshot(home, PROD_APP, "prod", "t0");
    const prodCopies = treeHash(path.join(home, "afa_olaine-backups"));
    writeFile(path.join(testData(home), "app.db-journal"), "rollback journal");
    writeFile(path.join(testData(home), "app.db-wal"), "newer test journal");
    writeFile(path.join(testData(home), "app.db-shm"), "shared memory");
    // One of prod's photos is already on the test site with the same content: kept, not copied again.
    writeFile(path.join(testUploads(home), "articles", "prod.jpg"), "prod photo");

    const result = run(siteEnv(home, TEST_APP), ["install", t0.folder, "--role", "test", "--expect", t0.sha, "--app-stopped"]);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.deepEqual(report.removedServiceFiles.map((file) => path.basename(file)), ["app.db-journal", "app.db-wal", "app.db-shm"]);
    assert.deepEqual(report.photos, { path: testUploads(home), copied: 1, alreadyPresent: 1 });
    assert.deepEqual(readdirSync(testData(home)), ["app.db"]);
    assert.equal(sha256(path.join(testData(home), "app.db")), t0.sha);
    assert.equal(playerName(path.join(testData(home), "app.db")), "prod");
    assert.equal(readFileSync(path.join(testUploads(home), "partners", "prod.png"), "utf8"), "prod logo");
    assert.ok(existsSync(path.join(testUploads(home), "articles", "test.jpg")), "the site's own photos stay");
    assert.equal(JSON.parse(readFileSync(path.join(home, "afa_olaine_test-backups", "install-state.json"), "utf8")).status, "complete");
    assert.equal(treeHash(path.join(home, "afa_olaine-backups")), prodCopies, "prod's snapshot is only read");
    assert.equal(run(siteEnv(home, TEST_APP), ["check-install", "--role", "test"]).status, 0);
    // The snapshot is read-only; what is installed from it must be writable, or the site cannot save anything.
    const installed = new DatabaseSync(path.join(testData(home), "app.db"));
    installed.exec("CREATE TABLE written_after_install (id INTEGER); DROP TABLE written_after_install;");
    installed.close();
    assert.equal(lstatSync(path.join(testData(home), "app.db")).mode & 0o777, 0o600);
    assert.equal(lstatSync(path.join(testUploads(home), "partners", "prod.png")).mode & 0o777, 0o644, "the web server reads photos");
  });

  test("refusals change nothing on the target", async () => {
    const home = makeAccount("install-refusals");
    const t0 = makeSnapshot(home, PROD_APP, "prod", "t0");
    const backup = path.join(home, "afa_olaine-backups", "backup-20260101-000000");
    const watched = () => [testData(home), testUploads(home), path.join(home, "afa_olaine-backups"), path.join(home, "decoy")].map(treeHash).join();
    const before = watched();
    const env = siteEnv(home, TEST_APP);
    const cases = [
      ["application not stopped", ["install", t0.folder, "--role", "test", "--expect", t0.sha], /--app-stopped/],
      ["no expected hash", ["install", t0.folder, "--role", "test", "--app-stopped"], /--expect/],
      ["other expected hash", ["install", t0.folder, "--role", "test", "--expect", "0".repeat(64), "--app-stopped"], /is not the expected/],
      ["prod's routine backup", ["install", backup, "--role", "test", "--expect", t0.sha, "--app-stopped"], /only t0- snapshots may be installed on test/],
      ["decoy set", ["install", path.join(home, "decoy", "backup-20200101-000000"), "--role", "test", "--expect", t0.sha, "--app-stopped"], /is not a set this site may install/],
      ["prod's settings for role test", ["install", t0.folder, "--role", "prod", "--expect", t0.sha, "--app-stopped"], /needs the environment/],
      ["process number that is not a number", ["install", t0.folder, "--role", "test", "--expect", t0.sha, "--app-stopped", "--lingering-pid", "abc"], /needs a process number/],
    ];
    for (const [label, args, message] of cases) {
      const result = run(env, args);
      assert.equal(result.status, 1, label);
      assert.match(result.stderr, /Refused, nothing was written/, label);
      assert.match(result.stderr, message, label);
    }

    const { installSet } = await import(bundleScript);
    const options = { setFolder: t0.folder, role: "test", expectSha256: t0.sha, appStopped: true, env, home, cwd: root };
    const running = () => [`Passenger NodeApp: ${path.join(home, TEST_APP)}`];
    assert.throws(() => installSet({ ...options, processes: running }), /still running/);
    writeFile(path.join(testUploads(home), "partners", "prod.png"), "another logo under the same name");
    const withConflict = watched();
    assert.throws(() => installSet({ ...options, processes: () => [] }), /exists with other content; it is never overwritten/);
    assert.equal(watched(), withConflict);
    rmSync(path.join(testUploads(home), "partners", "prod.png"));
    assert.equal(watched(), before);
    assert.equal(existsSync(path.join(home, "afa_olaine_test-backups", "install-state.json")), false);
  });

  test("install passes an idle process of the application only by its exact number", async () => {
    const home = makeAccount("install-lingering");
    const t0 = makeSnapshot(home, PROD_APP, "prod", "t0");
    const env = siteEnv(home, TEST_APP);
    const { installSet } = await import(bundleScript);
    const appLine = `Passenger NodeApp: ${path.join(home, TEST_APP)}`;
    const options = { setFolder: t0.folder, role: "test", expectSha256: t0.sha, appStopped: true, env, home, cwd: root, processes: () => [appLine] };
    const watched = () => [testData(home), testUploads(home), path.join(home, "afa_olaine-backups")].map(treeHash).join();
    const before = watched();

    // Another number, or a second process of the application, stops the installation before anything is written.
    assert.throws(() => installSet({ ...options, lingeringPid: 41, processEntries: () => [{ pid: 40, args: appLine }] }), /does not match/);
    assert.throws(() => installSet({ ...options, lingeringPid: 41, processEntries: () => [{ pid: 41, args: appLine }, { pid: 42, args: appLine }] }), /does not match/);
    // Prod passes a running process by its exact number too, and refuses any other, or none at all.
    const prodLine = `Passenger NodeApp: ${path.join(home, PROD_APP)}`;
    const prodOptions = { ...options, setFolder: t0.folder, role: "prod", env: siteEnv(home, PROD_APP), processes: () => [prodLine] };
    assert.throws(() => installSet({ ...prodOptions, lingeringPid: 51, processEntries: () => [{ pid: 50, args: prodLine }] }), /does not match/);
    assert.throws(() => installSet(prodOptions), /still running/);
    assert.equal(watched(), before);

    const report = installSet({ ...options, lingeringPid: 41, processEntries: () => [{ pid: 41, args: appLine }] });
    assert.equal(report.lingeringProcess.pid, 41);
    assert.match(report.lingeringProcess.notice, /different process number/);
    assert.equal(sha256(path.join(testData(home), "app.db")), t0.sha);

    const prodReport = installSet({ ...prodOptions, expectSha256: t0.sha, lingeringPid: 51, processEntries: () => [{ pid: 51, args: prodLine }] });
    assert.equal(prodReport.lingeringProcess.pid, 51);
  });

  test("a link inside the photos folder or a set that is not this site's is refused", () => {
    const home = makeAccount("install-ownership");
    const t0 = makeSnapshot(home, PROD_APP, "prod", "t0");
    const watched = () => [testData(home), path.join(home, "afa_olaine-data"), path.join(home, PROD_APP, "public", "uploads"), path.join(home, "decoy")].map(treeHash).join();

    rmSync(path.join(testUploads(home), "partners"), { recursive: true });
    symlinkSync(path.join(home, PROD_APP, "public", "uploads", "partners"), path.join(testUploads(home), "partners"));
    let before = watched();
    let result = run(siteEnv(home, TEST_APP), ["install", t0.folder, "--role", "test", "--expect", t0.sha, "--app-stopped"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /uploads\/partners is a link/);
    assert.equal(watched(), before);
    assert.equal(existsSync(path.join(home, "afa_olaine_test-backups", "install-state.json")), false);
    rmSync(path.join(testUploads(home), "partners"));

    // Prod's manual copy copied under a fresh name into the test site's copies folder.
    const copied = path.join(home, "afa_olaine_test-backups", "manual-20260101-000001");
    const prodBackup = makeSnapshot(home, PROD_APP, "prod", "backup");
    mkdirSync(copied, { recursive: true });
    for (const name of readdirSync(prodBackup.folder)) copyFileSync(path.join(prodBackup.folder, name), path.join(copied, name));
    before = watched();
    result = run(siteEnv(home, TEST_APP), ["install", copied, "--role", "test", "--expect", prodBackup.sha, "--app-stopped"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /was made for prod/);

    // A T0 taken on the test site does not go to prod: T0 only travels from prod to test.
    const testT0 = makeSnapshot(home, TEST_APP, "test", "t0");
    result = run(siteEnv(home, PROD_APP), ["install", testT0.folder, "--role", "prod", "--expect", testT0.sha, "--app-stopped"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /only release- snapshots may be installed on prod/);
    assert.equal(watched(), before);
  });

  test("a running application is recognised by its Passenger line", async () => {
    const { isRunningApp } = await import(bundleScript);
    const app = path.join(root, "app");
    assert.ok(isRunningApp(`Passenger NodeApp: ${app}`, app));
    assert.ok(isRunningApp(`Passenger NodeApp: ${app}/`, app));
    assert.ok(!isRunningApp(`Passenger NodeApp: ${app}_test`, app));
    assert.ok(!isRunningApp(`node ${app}/server.js`, app));
  });

  test("a damaged set is refused", () => {
    const home = makeAccount("install-damaged");
    toNewSchema(path.join(home, "afa_olaine_test-data", "app.db"));
    const release = makeSnapshot(home, TEST_APP, "test", "release");
    chmodSync(release.folder, 0o755);
    chmodSync(path.join(release.folder, "uploads.tar.gz"), 0o644);
    writeFileSync(path.join(release.folder, "uploads.tar.gz"), "broken");
    const result = run(siteEnv(home, PROD_APP), ["install", release.folder, "--role", "prod", "--expect", release.sha, "--app-stopped"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /The set is damaged: uploads\.tar\.gz does not match/);
  });

  test("an interrupted photo transfer stays visible: state started, missing photos by inventory", () => {
    const home = makeAccount("install-interrupted");
    const t0 = makeSnapshot(home, PROD_APP, "prod", "t0");
    chmodSync(path.join(testUploads(home), "partners"), 0o555);
    const result = run(siteEnv(home, TEST_APP), ["install", t0.folder, "--role", "test", "--expect", t0.sha, "--app-stopped"]);
    chmodSync(path.join(testUploads(home), "partners"), 0o755);
    assert.notEqual(result.status, 0);
    assert.equal(JSON.parse(readFileSync(path.join(home, "afa_olaine_test-backups", "install-state.json"), "utf8")).status, "started");
    const check = run(siteEnv(home, TEST_APP), ["check-install", "--role", "test"]);
    assert.equal(check.status, 1);
    assert.match(check.stderr, /did not finish \(status started\)/);
    assert.match(check.stderr, /Missing photo partners\/prod\.png/);
    assert.match(result.stderr, /stopped after it started writing \(state: started\)/);

    const again = run(siteEnv(home, TEST_APP), ["install", t0.folder, "--role", "test", "--expect", t0.sha, "--app-stopped"]);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(run(siteEnv(home, TEST_APP), ["check-install", "--role", "test"]).status, 0);
  });

  test("a photo address in schema 1.0.0 without its file fails the check after installation", () => {
    const home = makeAccount("install-photo-links");
    toNewSchema(path.join(testData(home), "app.db"));
    execute(path.join(testData(home), "app.db"), "INSERT INTO photos (url) VALUES ('/uploads/articles/test.jpg'), ('/uploads/articles/gone.jpg')");
    const release = makeSnapshot(home, TEST_APP, "test", "release");
    const result = run(siteEnv(home, PROD_APP), ["install", release.folder, "--role", "prod", "--expect", release.sha, "--app-stopped"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Photo \/uploads\/articles\/gone\.jpg has no file/);
    assert.doesNotMatch(result.stderr, /test\.jpg has no file/);
    assert.equal(run(siteEnv(home, PROD_APP), ["check-install", "--role", "prod"]).status, 1);
  });

  test("rollback: the return point puts the database back", () => {
    const home = makeAccount("rollback");
    const point = makeSnapshot(home, TEST_APP, "test", "return");
    const database = new DatabaseSync(path.join(testData(home), "app.db"));
    database.exec("INSERT INTO players (name) VALUES ('after the window')");
    database.close();
    assert.equal(playerName(path.join(testData(home), "app.db")), "after the window");

    const result = run(siteEnv(home, TEST_APP), ["install", point.folder, "--role", "test", "--expect", point.sha, "--app-stopped"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(playerName(path.join(testData(home), "app.db")), "test");
    assert.equal(sha256(path.join(testData(home), "app.db")), point.sha);
    assert.equal(run(siteEnv(home, TEST_APP), ["check-install", "--role", "test"]).status, 0);
  });
});

describe("a set must be a finished database of a known schema", () => {
  const testData = (home) => path.join(home, "afa_olaine_test-data");
  const testDatabase = (home) => path.join(testData(home), "app.db");
  const prodDatabase = (home) => path.join(home, "afa_olaine-data", "app.db");

  test("release, t0 and return are refused on a wrong schema or during a load, with nothing written", () => {
    const home = makeAccount("make-unfinished");
    const copies = path.join(home, "afa_olaine_test-backups");
    const refused = (operation, message) => {
      const result = run(siteEnv(home, TEST_APP), [operation, "--role", "test"]);
      assert.equal(result.status, 1, operation);
      assert.match(result.stderr, message, operation);
      assert.equal(existsSync(copies), false, operation);
    };
    refused("release", /release needs schema 1\.0\.0 \(user_version 1\), this database has user_version 0/);
    toNewSchema(testDatabase(home), "running");
    // A copy of any kind is held to the same checks: one made during a load, or of an unknown schema, could not be
    // put back, so it must not count as a successful copy and push a good one out of its queue.
    for (const operation of ["release", "t0", "return", "backup", "nightly"]) refused(operation, /a load is running/);
    execute(testDatabase(home), "UPDATE sync_runs SET status = 'error'; PRAGMA user_version = 2;");
    for (const operation of ["release", "t0", "return", "backup", "nightly"]) refused(operation, /user_version 2/);
    execute(testDatabase(home), "PRAGMA user_version = 1;");
    assert.equal(run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]).status, 0);
  });

  test("install refuses a set made earlier that is not finished, before anything is replaced", () => {
    const home = makeAccount("install-unfinished");
    const prodBefore = () => treeHash(path.join(home, "afa_olaine-data"));
    const before = prodBefore();
    const cases = [
      // An old-schema set under the release name, as an older db-ops made it.
      ["release", () => {}, /release needs schema 1\.0\.0/],
      ["release", () => toNewSchema(testDatabase(home), "running"), /a load is running/],
    ];
    for (const [kind, prepare, message] of cases) {
      prepare();
      // The old db-ops made a backup without these checks; under a release's name it stands for such a set.
      const made = makeSnapshot(home, TEST_APP, "test", "backup", { old: true });
      const folder = made.folder.replace("backup-", `${kind}-`);
      rmSync(folder, { recursive: true, force: true });
      renameSync(made.folder, folder);
      const result = run(siteEnv(home, PROD_APP), ["install", folder, "--role", "prod", "--expect", made.sha, "--app-stopped"]);
      assert.equal(result.status, 1, result.stdout);
      assert.match(result.stderr, /Refused, nothing was written/);
      assert.match(result.stderr, message);
      assert.equal(prodBefore(), before);
      assert.equal(existsSync(path.join(home, "afa_olaine-backups", "install-state.json")), false);
      rmSync(folder, { recursive: true });
    }
    // A new-schema backup made during a load (by the old db-ops) is not put back either.
    const running = makeSnapshot(home, TEST_APP, "test", "backup", { old: true });
    const result = run(siteEnv(home, TEST_APP), ["install", running.folder, "--role", "test", "--expect", running.sha, "--app-stopped"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /a load is running/);
  });

  test("the newest copy made during a load is not offered for a restore", async () => {
    const home = makeAccount("latest-unfinished");
    toNewSchema(testDatabase(home), "running");
    makeSnapshot(home, TEST_APP, "test", "backup", { old: true });
    const { readLatestSet } = await import(bundleScript);
    const latest = readLatestSet({ role: "test", env: siteEnv(home, TEST_APP), home, cwd: root });
    assert.match(latest.problem, /a load is running/);
  });

  test("--lingering-pid needs no load running on the live database, on either schema", async () => {
    const home = makeAccount("lingering-load");
    toNewSchema(testDatabase(home));
    const release = makeSnapshot(home, TEST_APP, "test", "release");
    const { installSet } = await import(bundleScript);
    const line = `Passenger NodeApp: ${path.join(home, PROD_APP)}`;
    const options = {
      setFolder: release.folder, role: "prod", expectSha256: release.sha, appStopped: true, env: siteEnv(home, PROD_APP), home, cwd: root,
      processes: () => [line], processEntries: () => [{ pid: 7, args: line }], lingeringPid: 7,
    };
    const lives = [
      () => toNewSchema(prodDatabase(home), "running"),
      () => {
        rmSync(prodDatabase(home));
        execute(prodDatabase(home), `CREATE TABLE cron_job_statuses (job TEXT PRIMARY KEY, status TEXT NOT NULL, started_at INTEGER NOT NULL); INSERT INTO cron_job_statuses VALUES ('sync-fixtures', 'running', ${Date.now()});`);
      },
    ];
    for (const prepare of lives) {
      prepare();
      const before = treeHash(path.join(home, "afa_olaine-data"));
      assert.throws(() => installSet(options), /a load is running/);
      assert.equal(treeHash(path.join(home, "afa_olaine-data")), before);
    }
    execute(prodDatabase(home), "UPDATE cron_job_statuses SET status = 'ok'");
    assert.equal(installSet(options).lingeringProcess.pid, 7);
  });

  test("a load cut off more than an hour ago blocks no snapshot", () => {
    const home = makeAccount("cut-off-load");
    toNewSchema(testDatabase(home), "running");
    execute(testDatabase(home), `UPDATE sync_runs SET started_at = ${Date.now() - 61 * 60 * 1000}`);
    assert.ok(makeSnapshot(home, TEST_APP, "test", "release").sha);
  });

  test("an old-schema set is still installed for a rollback: t0 and return with user_version 0", () => {
    const home = makeAccount("old-rollback");
    const t0 = makeSnapshot(home, PROD_APP, "prod", "t0");
    toNewSchema(prodDatabase(home));
    const result = run(siteEnv(home, PROD_APP), ["install", t0.folder, "--role", "prod", "--expect", t0.sha, "--app-stopped"]);
    assert.equal(result.status, 0, result.stderr);
  });
});

describe("compare with T0", () => {
  const OLD_SCHEMA = readFileSync(path.join(import.meta.dirname, "..", "test", "fixtures", "schema-0.1.5.sql"), "utf8");
  const prodDatabase = (home) => path.join(home, "afa_olaine-data", "app.db");
  const prodUploads = (home) => path.join(home, PROD_APP, "public", "uploads");

  /** Prod on the old schema 0.1.5 with made-up rows, its T0, then `change` to the live site, then the return point. */
  function compareAfter(name, change) {
    const home = makeAccount(name);
    rmSync(prodDatabase(home));
    const database = new DatabaseSync(prodDatabase(home));
    database.exec(OLD_SCHEMA);
    database.close();
    const t0 = makeSnapshot(home, PROD_APP, "prod", "t0");
    const live = new DatabaseSync(prodDatabase(home));
    change(live, home);
    live.close();
    const point = makeSnapshot(home, PROD_APP, "prod", "return");
    return run({ PATH: process.env.PATH }, ["compare", t0.folder, point.folder]);
  }

  function stops(result) {
    return JSON.parse(result.stdout).differences.filter((item) => item.verdict === "stop").map((item) => `${item.table}: ${item.reason}`);
  }

  test("no change at all is allowed", () => {
    const result = compareAfter("compare-same", () => {});
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).differences, []);
  });

  test("allowed: goals only; a new LFF game with its counter, job status, login limit and LFF logo; an LFF score", () => {
    const result = compareAfter("compare-allowed", (live) => {
      live.exec(`
        UPDATE player_teams SET goals = 5 WHERE player_id = 1 AND team_id = 1;
        INSERT INTO games (league_source_id, team_id, home_team, away_team, date, start_time, end_time, location, source, league, created_at)
          VALUES (1, 1, 'Example Visitors', 'Example First Team', '2026-12-13', '14:00', '15:45', 'Away Ground', 'lff', 'Example League', 1767312000000);
        UPDATE games SET home_score = 3, away_score = 1 WHERE id = 1;
        UPDATE cron_job_statuses SET finished_at = 1767312060000, imported_count = 2 WHERE job = 'sync-fixtures';
        INSERT INTO cron_job_statuses (job, status, started_at) VALUES ('sync-top-scorers', 'ok', 1767312000000);
        UPDATE admin_login_limits SET count = 2 WHERE key = 'ip:example';
        INSERT INTO club_logos (logo_url, created_at) VALUES ('https://lff.lv/files/images_comet/new.png', 1767312000000);
        INSERT INTO club_logo_names (club_logo_id, name) VALUES (3, 'New Opponent');`);
    });
    assert.equal(result.status, 0, result.stderr);
    const tables = JSON.parse(result.stdout).differences.map((item) => `${item.table} ${item.change}`).sort();
    assert.deepEqual(tables, [
      "admin_login_limits changed",
      "club_logo_names added",
      "club_logos added",
      "cron_job_statuses added",
      "cron_job_statuses changed",
      "games added",
      "games changed",
      "player_teams changed",
      "sqlite_sequence changed",
      "sqlite_sequence changed",
      "sqlite_sequence changed",
    ]);
    assert.match(result.stderr, /Allowed: 11 change\(s\) after T0/);
  });

  const stopCases = [
    ["a player removed from a team, with another player's goals changed", (live) => live.exec("UPDATE player_teams SET goals = 4 WHERE player_id = 1; DELETE FROM player_teams WHERE player_id = 2 AND team_id = 2;"), ["player_teams: player removed from the team"]],
    ["a new manual game", (live) => live.exec("INSERT INTO games (team_id, home_team, away_team, date, start_time, end_time, location, source, created_at) VALUES (2, 'Example U15', 'Guests', '2026-12-20', '10:00', '11:00', 'Hall', 'manual', 1767312000000);"), ["games: game added by hand (source manual)"]],
    ["an uploaded logo", (live) => live.exec("INSERT INTO club_logos (logo_url, created_at) VALUES ('/uploads/logos/new.png', 1767312000000);"), ["club_logos: added by hand"]],
    ["a team edit", (live) => live.exec("UPDATE teams SET name = 'Renamed Team' WHERE id = 2;"), ["teams: changed by hand"]],
    ["an LFF game edited beyond its score", (live) => live.exec("UPDATE games SET location = 'Other Stadium' WHERE id = 1;"), ["games: game changed by hand (source lff)"]],
    ["an LFF game deleted", (live) => live.exec("DELETE FROM games WHERE id = 1;"), ["games: game deleted"]],
    ["a changed, a new and a removed photo", (_live, home) => {
      writeFileSync(path.join(prodUploads(home), "articles", "prod.jpg"), "edited photo");
      writeFile(path.join(prodUploads(home), "articles", "new.jpg"), "new photo");
      rmSync(path.join(prodUploads(home), "partners", "prod.png"));
    }, ["uploads: photo changed", "uploads: photo added", "uploads: photo removed"]],
    ["a new table", (live) => live.exec("CREATE TABLE scratch (id INTEGER PRIMARY KEY);"), ["scratch: the table's structure differs"]],
  ];
  for (const [label, change, expected] of stopCases) {
    test(`stop: ${label}`, () => {
      const result = compareAfter(`compare-${label.replace(/\W+/g, "-")}`, change);
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /^STOP: /);
      for (const reason of expected) assert.ok(stops(result).some((stop) => stop.startsWith(reason)), `${reason} in ${stops(result).join(" | ")}`);
    });
  }

  test("sets of different sites or a set that is not T0 are refused", () => {
    const home = makeAccount("compare-refused");
    toNewSchema(path.join(home, "afa_olaine_test-data", "app.db"));
    const prodT0 = makeSnapshot(home, PROD_APP, "prod", "t0");
    const testRelease = makeSnapshot(home, TEST_APP, "test", "release");
    let result = run({ PATH: process.env.PATH }, ["compare", prodT0.folder, testRelease.folder]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /come from different sites/);
    result = run({ PATH: process.env.PATH }, ["compare", testRelease.folder, testRelease.folder]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /is not a t0- snapshot/);
  });
});

// ---- Copies of format 2: the photo store, the lock, the three queues (Б5.1, Б5.2) ----

const testCopies = (home) => path.join(home, "afa_olaine_test-backups");
const testUploadsOf = (home) => path.join(home, TEST_APP, "public", "uploads");
const testDatabaseOf = (home) => path.join(home, "afa_olaine_test-data", "app.db");

/** Every file of the store: its hash names and nothing else. */
function storeHashes(copies) {
  const store = path.join(copies, "photo-store");
  if (!existsSync(store)) return [];
  return readdirSync(store).filter((name) => /^[0-9a-f]{2}$/.test(name)).flatMap((folder) => readdirSync(path.join(store, folder))).sort();
}

/** The same make-a-copy call the command line makes, at a chosen time, from the bundle. */
async function copyAt(home, operation, iso, extra = {}) {
  const { runOperation } = await import(bundleScript);
  return runOperation({ operation, role: "test", env: siteEnv(home, TEST_APP), home, cwd: root, now: new Date(iso), ...extra });
}

describe("photo store", () => {
  test("a second copy without new photos writes nothing to the store; the same content under two names is one file", async () => {
    const home = makeAccount("store-dedup");
    writeFile(path.join(testUploadsOf(home), "articles", "same.jpg"), "test photo");
    const first = await copyAt(home, "backup", "2026-12-10T08:00:00Z");
    assert.equal(first.copy.photos.files, 3);
    assert.equal(first.copy.photos.added, 2, "test.jpg and same.jpg have one content");
    const before = storeHashes(testCopies(home));
    const second = await copyAt(home, "backup", "2026-12-10T09:00:00Z");
    assert.equal(second.copy.photos.added, 0);
    assert.deepEqual(storeHashes(testCopies(home)), before);
    // A photo cleaned in place (same name, other content) is a new store file; the old one stays for the old copy.
    writeFileSync(path.join(testUploadsOf(home), "partners", "test.png"), "test logo, cleaned");
    const third = await copyAt(home, "backup", "2026-12-10T10:00:00Z");
    assert.equal(third.copy.photos.added, 1);
    assert.equal(storeHashes(testCopies(home)).length, before.length + 1);
    for (const set of setNames(testCopies(home))) assert.equal(run({ PATH: process.env.PATH }, ["verify", path.join(testCopies(home), set)]).status, 0, set);
  });

  test("the temporary file a cut-off clean-up of shooting places left is no photo of the copy", async () => {
    const home = makeAccount("store-cleaning-leftover");
    writeFile(path.join(testUploadsOf(home), "articles", ".photo-location-cleaning"), "half a cleaned photo");
    const copy = await copyAt(home, "backup", "2026-12-10T08:00:00Z");
    assert.deepEqual(copy.source.uploads.files.map((file) => file.path).sort(), [path.join("articles", "test.jpg"), path.join("partners", "test.png")]);
    assert.equal(storeHashes(testCopies(home)).length, 2);
  });

  test("the photo list is taken after the database copy: a photo added meanwhile is in the copy, the copy is whole", async () => {
    const home = makeAccount("store-added-during");
    toNewSchema(testDatabaseOf(home));
    execute(testDatabaseOf(home), "INSERT INTO photos (url) VALUES ('/uploads/articles/test.jpg')");
    const report = await copyAt(home, "backup", "2026-12-10T08:00:00Z", {
      afterDatabaseCopy: () => {
        writeFile(path.join(testUploadsOf(home), "articles", "late.jpg"), "uploaded during the copy");
        execute(testDatabaseOf(home), "INSERT INTO photos (url) VALUES ('/uploads/articles/late.jpg')");
      },
    });
    assert.ok(report.source.uploads.files.some((file) => file.path === path.join("articles", "late.jpg")));
    assert.equal(run({ PATH: process.env.PATH }, ["verify", path.join(testCopies(home), report.set)]).status, 0);
  });

  test("a photo the database copy refers to and the folder lacks fails the copy; older copies and the queue stay", async () => {
    const home = makeAccount("store-missing-reference");
    toNewSchema(testDatabaseOf(home));
    execute(testDatabaseOf(home), "INSERT INTO photos (url) VALUES ('/uploads/articles/test.jpg')");
    await copyAt(home, "backup", "2026-12-10T08:00:00Z");
    const before = treeHash(testCopies(home));
    const { CopyFailed } = await import(bundleScript);
    await assert.rejects(copyAt(home, "backup", "2026-12-10T09:00:00Z", {
      afterDatabaseCopy: () => rmSync(path.join(testUploadsOf(home), "articles", "test.jpg")),
    }), (error) => error instanceof CopyFailed && /\/uploads\/articles\/test\.jpg.*no file in the photos folder/.test(error.message));
    assert.equal(treeHash(testCopies(home)), before, "no new set, no half-written folder, nothing rotated");
  });

  test("a damaged store file: verify names it and the photo, install refuses before the database is touched", () => {
    const home = makeAccount("store-damaged");
    const made = makeSnapshot(home, TEST_APP, "test", "backup");
    const manifest = readManifest(made.folder);
    const photo = manifest.source.uploads.files.find((file) => file.path.endsWith("test.png"));
    const stored = storeFile(testCopies(home), photo.sha256);
    chmodSync(stored, 0o600);
    const bytes = readFileSync(stored);
    bytes[0] ^= 1;
    writeFileSync(stored, bytes);
    const verified = run({ PATH: process.env.PATH }, ["verify", made.folder]);
    assert.equal(verified.status, 1);
    assert.match(verified.stderr, new RegExp(`photo-store/${photo.sha256.slice(0, 2)}/${photo.sha256} does not match its name.*partners/test\\.png`));

    // Install into an emptied photo folder: refused, the database and the photos stay as they are.
    rmSync(testUploadsOf(home), { recursive: true });
    execute(testDatabaseOf(home), "INSERT INTO players (name) VALUES ('after the copy')");
    const watched = () => [path.join(home, "afa_olaine_test-data"), path.join(home, TEST_APP, "public")].map(treeHash).join();
    const before = watched();
    const result = run(siteEnv(home, TEST_APP), ["install", made.folder, "--role", "test", "--expect", made.sha, "--app-stopped"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Refused, nothing was written[\s\S]*The set is damaged: .*does not match its name/);
    assert.equal(watched(), before);
    assert.equal(existsSync(path.join(testCopies(home), "install-state.json")), false);
  });

  test("a store file of the wrong size stops the next copy; it is never overwritten", async () => {
    const home = makeAccount("store-wrong-size");
    const report = await copyAt(home, "backup", "2026-12-10T08:00:00Z");
    const made = { folder: path.join(testCopies(home), report.set) };
    const photo = readManifest(made.folder).source.uploads.files[0];
    const stored = storeFile(testCopies(home), photo.sha256);
    chmodSync(stored, 0o600);
    writeFileSync(stored, "short");
    const before = treeHash(testCopies(home));
    const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /The copy failed; the older copies were not touched[\s\S]*has 5 bytes.*damaged/);
    assert.equal(treeHash(testCopies(home)), before);
  });

  test("a write that fails in the middle leaves the older copies and the store as they were", async () => {
    const home = makeAccount("store-write-fails");
    await copyAt(home, "backup", "2026-12-10T08:00:00Z");
    writeFile(path.join(testUploadsOf(home), "articles", "new.jpg"), "a new photo");
    const before = treeHash(testCopies(home));
    chmodSync(path.join(testCopies(home), "photo-store", ".incoming"), 0o500);
    const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    chmodSync(path.join(testCopies(home), "photo-store", ".incoming"), 0o700);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /The copy failed; the older copies were not touched/);
    assert.equal(treeHash(testCopies(home)), before);
    assert.equal(run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]).status, 0, "the next run works");
  });

  test("a store file goes only when no kept copy refers to it", async () => {
    const home = makeAccount("store-collect");
    const gone = path.join(testUploadsOf(home), "articles", "gone.jpg");
    writeFile(gone, "a photo deleted later");
    const first = await copyAt(home, "backup", "2026-12-01T08:00:00Z");
    const goneHash = first.source.uploads.files.find((file) => file.path.endsWith("gone.jpg")).sha256;
    const nightly = await copyAt(home, "nightly", "2026-12-01T09:00:00Z");
    rmSync(gone);
    for (let hour = 10; hour < 20; hour += 1) await copyAt(home, "backup", `2026-12-01T${hour}:00:00Z`);
    // The first manual copy is gone, but the nightly (and its monthly) still refer to the photo.
    assert.ok(!existsSync(path.join(testCopies(home), first.set)));
    assert.ok(storeHashes(testCopies(home)).includes(goneHash));
    for (let day = 2; day <= 11; day += 1) await copyAt(home, "nightly", `2026-12-${String(day).padStart(2, "0")}T09:00:00Z`);
    assert.ok(!existsSync(path.join(testCopies(home), nightly.set)), "the nightly left its queue");
    assert.ok(storeHashes(testCopies(home)).includes(goneHash), "the monthly of December still refers to it");
    rmSync(path.join(testCopies(home), "monthly-20261201-090000"), { recursive: true });
    const last = await copyAt(home, "nightly", "2026-12-12T09:00:00Z");
    assert.ok(!storeHashes(testCopies(home)).includes(goneHash), "no kept copy refers to it any more");
    assert.ok(last.store.removed.some((file) => file.endsWith(goneHash)));
    for (const file of last.source.uploads.files) assert.ok(storeHashes(testCopies(home)).includes(file.sha256), file.path);
  });

  test("a copy folder whose record cannot be read stops the clean-up of the store, loudly; the new copy is kept", async () => {
    const home = makeAccount("store-unreadable");
    const gone = path.join(testUploadsOf(home), "articles", "gone.jpg");
    writeFile(gone, "only in the broken set");
    await copyAt(home, "backup", "2026-12-01T08:00:00Z");
    rmSync(gone);
    mkdirSync(path.join(testCopies(home), "manual-20261201-083000"));
    const storeBefore = storeHashes(testCopies(home));
    const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /is complete, but the store was not cleaned[\s\S]*manual-20261201-083000 has no manifest\.json/);
    assert.deepEqual(storeHashes(testCopies(home)), storeBefore);
    assert.equal(setNames(testCopies(home)).filter((name) => name.startsWith("manual-")).length, 3);
  });

  // The store already holds 29 000 of the photos, as after an earlier copy: the run is then the ordinary nightly one,
  // which hashes all 30 000, lists them and writes 1 000 new store files, and verify reads all 30 000 store files in
  // full. Writing all 30 000 anew differs only by 29 000 more of the same flushed write (some 4 ms each here, two
  // minutes in all); the one-by-one write itself is covered by the other tests of the store.
  test("30 000 small photos: the copy and verify pass", { timeout: 300_000 }, () => {
    const home = makeAccount("store-many");
    const uploads = testUploadsOf(home);
    const store = path.join(testCopies(home), "photo-store");
    for (let folder = 0; folder < 30; folder += 1) {
      mkdirSync(path.join(uploads, "gallery", String(folder)), { recursive: true });
      for (let file = 0; file < 1000; file += 1) {
        const content = `photo ${folder}/${file}`;
        writeFileSync(path.join(uploads, "gallery", String(folder), `${file}.jpg`), content);
        if (folder === 0) continue;
        const stored = storeFile(testCopies(home), createHash("sha256").update(content).digest("hex"));
        mkdirSync(path.dirname(stored), { recursive: true, mode: 0o700 });
        writeFileSync(stored, content, { mode: 0o400 });
      }
    }
    chmodSync(testCopies(home), 0o700);
    assert.equal(storeHashes(testCopies(home)).length, 29_000);
    const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 0, result.stderr);
    const [set] = setNames(testCopies(home));
    const manifest = readManifest(path.join(testCopies(home), set));
    assert.equal(manifest.copy.photos.files, 30_002);
    assert.equal(manifest.copy.photos.added, 1_002);
    assert.equal(storeHashes(testCopies(home)).length, 30_002);
    assert.ok(existsSync(store));
    const verified = run({ PATH: process.env.PATH }, ["verify", path.join(testCopies(home), set)]);
    assert.equal(verified.status, 0, verified.stderr);
  });
});

describe("one lock in the copies folder", () => {
  /** A second process that takes the lock and holds it until its input closes. */
  async function holdLock(copies) {
    const child = spawn(process.execPath, ["--input-type=module", "-e", `
      import { acquireLock } from ${JSON.stringify(pathToFileURL(bundleScript).href)};
      const lock = acquireLock(${JSON.stringify(copies)}, "nightly");
      console.log("held");
      process.stdin.resume();
      process.stdin.on("end", () => lock.release());`], { stdio: ["pipe", "pipe", "inherit"] });
    await new Promise((resolve, reject) => {
      child.stdout.on("data", (data) => { if (String(data).includes("held")) resolve(); });
      child.on("exit", (code) => reject(new Error(`the lock holder ended with ${code}`)));
    });
    return { pid: child.pid, release: () => new Promise((resolve) => { child.on("exit", resolve); child.stdin.end(); }) };
  }

  test("while another process holds it, copy, install and verify refuse and name it; afterwards they run", async () => {
    const home = makeAccount("lock-held");
    const made = makeSnapshot(home, TEST_APP, "test", "backup");
    const holder = await holdLock(testCopies(home));
    try {
      const before = treeHash(testCopies(home));
      for (const args of [["backup", "--role", "test"], ["nightly", "--role", "test"], ["t0", "--role", "test"], ["install", made.folder, "--role", "test", "--expect", made.sha, "--app-stopped"]]) {
        const result = run(siteEnv(home, TEST_APP), args);
        assert.equal(result.status, 1, args[0]);
        assert.match(result.stderr, new RegExp(`Another db-ops operation holds .*\\.lock: nightly by process ${holder.pid}`), args[0]);
      }
      const verified = run({ PATH: process.env.PATH }, ["verify", made.folder]);
      assert.equal(verified.status, 1);
      assert.match(verified.stderr, /Another db-ops operation holds/);
      assert.equal(treeHash(testCopies(home)), before);
    } finally {
      await holder.release();
    }
    assert.ok((await copyAt(home, "backup", "2026-12-10T08:00:00Z")).set, "released: the next copy runs");
  });

  /** The number of a process that has ended. */
  function deadPid() {
    return Number(spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" }).stdout.trim());
  }

  /** A lock record as db-ops writes it, for this machine, with fields changed by `overrides`. */
  async function leaveLock(copies, overrides = {}) {
    const { processIdentity } = await import(bundleScript);
    mkdirSync(path.join(copies, ".lock"), { recursive: true });
    const owner = { pid: deadPid(), ...processIdentity(), operation: "nightly", startedAt: "2026-12-10T01:30:00.000Z", ...overrides };
    for (const [key, value] of Object.entries(owner)) if (value === undefined) delete owner[key];
    writeFileSync(path.join(copies, ".lock", "owner.json"), JSON.stringify(owner));
    return owner;
  }

  test("a lock left by a killed run is taken over by the next one, which says so", async () => {
    const home = makeAccount("lock-killed");
    makeSnapshot(home, TEST_APP, "test", "backup");
    const holder = await holdLock(testCopies(home));
    process.kill(holder.pid, "SIGKILL");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.ok(existsSync(path.join(testCopies(home), ".lock")), "the killed run left its lock");
    const result = run(siteEnv(home, TEST_APP), ["nightly", "--role", "test"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, new RegExp(`Took over the lock .*nightly by process ${holder.pid} .*: that process no longer runs`));
    assert.equal(existsSync(path.join(testCopies(home), ".lock")), false, "released after the copy");
    assert.deepEqual(readdirSync(testCopies(home)).filter((name) => name.startsWith(".lock")), []);
  });

  test("a lock is not taken over when its process runs, is on another machine or in another process space, or has no full record", async () => {
    const cases = [
      ["a running process", { pid: process.pid }, /Wait until it ends/],
      ["another machine", { host: "another-host.invalid" }, /on another-host\.invalid/],
      ["another process space", { pidNamespace: "pid:[1]" }, /in another process space/],
      ["no process space recorded", { pidNamespace: undefined }, /no full record/],
      ["no process number", { pid: "123" }, /no full record/],
    ];
    for (const [name, overrides, hint] of cases) {
      const home = makeAccount(`lock-kept-${cases.findIndex((item) => item[0] === name)}`);
      makeSnapshot(home, TEST_APP, "test", "backup");
      await leaveLock(testCopies(home), overrides);
      const before = treeHash(testCopies(home));
      const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
      assert.equal(result.status, 1, name);
      assert.match(result.stderr, /Another db-ops operation holds .*\.lock/, name);
      assert.match(result.stderr, hint, name);
      assert.match(result.stderr, /rm -r .*\.lock/, name);
      assert.equal(treeHash(testCopies(home)), before, name);
    }
    // A lock folder without its record (the run was cut off between the two steps): held.
    const home = makeAccount("lock-no-record");
    makeSnapshot(home, TEST_APP, "test", "backup");
    mkdirSync(path.join(testCopies(home), ".lock"));
    const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /holds .*\.lock: no owner recorded/);
  });

  test("two runs that find the same left lock at once: exactly one takes it", async () => {
    const home = makeAccount("lock-race");
    makeSnapshot(home, TEST_APP, "test", "backup");
    const copies = testCopies(home);
    const contender = () => spawn(process.execPath, ["--input-type=module", "-e", `
      import { acquireLock } from ${JSON.stringify(pathToFileURL(bundleScript).href)};
      let lock;
      try { lock = acquireLock(${JSON.stringify(copies)}, "nightly", () => {}); console.log("held"); }
      catch (error) { console.log(error.name === "Refused" ? "refused" : "error " + error.message); }
      process.stdin.resume();
      process.stdin.on("end", () => lock?.release());`], { stdio: ["pipe", "pipe", "inherit"] });
    for (let round = 0; round < 6; round += 1) {
      await leaveLock(copies);
      const runs = [contender(), contender()];
      const answers = await Promise.all(runs.map((child) => new Promise((resolve) => child.stdout.once("data", (data) => resolve(String(data).trim())))));
      assert.deepEqual(answers.sort(), ["held", "refused"], `round ${round}`);
      await Promise.all(runs.map((child) => new Promise((resolve) => { child.on("exit", resolve); child.stdin.end(); })));
      assert.deepEqual(readdirSync(copies).filter((name) => name.startsWith(".lock")), [], `round ${round}: nothing left`);
    }
  });

  test("after a killed install the taken-over lock still leaves copies refused until the install is finished", async () => {
    const home = makeAccount("lock-killed-install");
    const made = makeSnapshot(home, TEST_APP, "test", "backup");
    await leaveLock(testCopies(home), { operation: "install" });
    writeFileSync(path.join(testCopies(home), "install-state.json"), JSON.stringify({ format: 1, role: "test", set: made.folder, status: "started" }));
    const copy = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(copy.status, 1);
    assert.match(copy.stderr, /installation of .* did not finish/);
    const install = run(siteEnv(home, TEST_APP), ["install", made.folder, "--role", "test", "--expect", made.sha, "--app-stopped"]);
    assert.equal(install.status, 0, `${install.stderr}${install.stdout}`);
    assert.match(install.stderr, /Took over the lock .*install by process/);
    assert.equal(run(siteEnv(home, TEST_APP), ["check-install", "--role", "test"]).status, 0);
    assert.equal(existsSync(path.join(testCopies(home), ".lock")), false);
  });

  test("a copy is refused while the last installation is unfinished", () => {
    const home = makeAccount("lock-install-started");
    makeSnapshot(home, TEST_APP, "test", "backup");
    writeFileSync(path.join(testCopies(home), "install-state.json"), JSON.stringify({ format: 1, set: "/somewhere/manual-20261201-000000", status: "started" }));
    const before = treeHash(testCopies(home));
    for (const operation of ["backup", "nightly"]) {
      const result = run(siteEnv(home, TEST_APP), [operation, "--role", "test"]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Refused, nothing was written[\s\S]*installation of .* did not finish/);
    }
    assert.equal(treeHash(testCopies(home)), before);
  });
});

describe("three queues", () => {
  test("the 11th nightly removes the oldest nightly only; manual, monthly and old sets stay", async () => {
    const home = makeAccount("queue-nightly");
    for (let day = 1; day <= 12; day += 1) writeFile(path.join(testCopies(home), `backup-202001${String(day).padStart(2, "0")}-000000`, "app.db"), "old");
    await copyAt(home, "backup", "2026-11-30T08:00:00Z");
    for (let day = 1; day <= 10; day += 1) await copyAt(home, "nightly", `2026-12-${String(day).padStart(2, "0")}T01:30:00Z`);
    const before = setNames(testCopies(home));
    assert.equal(before.filter((name) => name.startsWith("nightly-")).length, 10);
    const eleventh = await copyAt(home, "nightly", "2026-12-11T01:30:00Z");
    const after = setNames(testCopies(home));
    assert.deepEqual(eleventh.removed.map((folder) => path.basename(folder)), ["nightly-20261201-013000"]);
    assert.deepEqual(after.filter((name) => !before.includes(name)), ["nightly-20261211-013000"]);
    assert.deepEqual(before.filter((name) => !after.includes(name)), ["nightly-20261201-013000"]);
    assert.ok(after.includes("monthly-20261201-013000") && after.includes("manual-20261130-080000"));
    assert.equal(after.filter((name) => name.startsWith("backup-")).length, 12);
  });

  test("the 11th manual removes the oldest manual only; the nightlies stay", async () => {
    const home = makeAccount("queue-manual");
    await copyAt(home, "nightly", "2026-12-01T01:30:00Z");
    for (let hour = 8; hour <= 18; hour += 1) await copyAt(home, "backup", `2026-12-01T${String(hour).padStart(2, "0")}:00:00Z`);
    const names = setNames(testCopies(home));
    assert.equal(names.filter((name) => name.startsWith("manual-")).length, 10);
    assert.ok(!names.includes("manual-20261201-080000"));
    assert.ok(names.includes("nightly-20261201-013000") && names.includes("monthly-20261201-013000"));
  });

  test("a monthly is the first successful nightly of the month; 12 are kept", async () => {
    const home = makeAccount("queue-monthly");
    toNewSchema(testDatabaseOf(home), "running");
    // A failed nightly on the 1st (a load is running) makes no monthly and removes nothing.
    await assert.rejects(copyAt(home, "nightly", "2026-01-01T01:30:00Z"), /a load is running/);
    assert.equal(existsSync(testCopies(home)), false);
    execute(testDatabaseOf(home), "UPDATE sync_runs SET status = 'success'");
    const first = await copyAt(home, "nightly", "2026-01-02T01:30:00Z");
    assert.equal(first.monthly.set, "monthly-20260102-013000");
    assert.equal(readManifest(path.join(testCopies(home), first.monthly.set)).operation, "monthly");
    assert.equal(run({ PATH: process.env.PATH }, ["verify", path.join(testCopies(home), first.monthly.set)]).status, 0);
    assert.equal((await copyAt(home, "nightly", "2026-01-03T01:30:00Z")).monthly, null, "the second of the month is no monthly");
    assert.equal((await copyAt(home, "backup", "2026-02-01T00:10:00Z")).monthly, undefined, "a manual copy is no monthly");
    for (let month = 2; month <= 13; month += 1) {
      const year = 2026 + Math.floor((month - 1) / 12);
      await copyAt(home, "nightly", `${year}-${String(((month - 1) % 12) + 1).padStart(2, "0")}-05T01:30:00Z`);
    }
    const monthlies = setNames(testCopies(home)).filter((name) => name.startsWith("monthly-"));
    assert.equal(monthlies.length, 12);
    assert.ok(!monthlies.includes("monthly-20260102-013000"), "the 13th month pushes out the oldest");
    assert.equal(monthlies[0], "monthly-20260205-013000");
  });
});

describe("restore into an empty photos folder", () => {
  test("every photo comes back with its hash; an interrupted restore shows in check-install and a rerun finishes it", () => {
    const home = makeAccount("restore-empty");
    writeFile(path.join(testUploadsOf(home), "articles", "nested", "deep.webp"), "deep photo");
    const made = makeSnapshot(home, TEST_APP, "test", "backup");
    const files = readManifest(made.folder).source.uploads.files;
    rmSync(testUploadsOf(home), { recursive: true });
    execute(testDatabaseOf(home), "INSERT INTO players (name) VALUES ('after the copy')");

    // The first attempt stops in the middle: one photo folder cannot be written.
    mkdirSync(path.join(testUploadsOf(home), "partners"), { recursive: true });
    chmodSync(path.join(testUploadsOf(home), "partners"), 0o555);
    const stopped = run(siteEnv(home, TEST_APP), ["install", made.folder, "--role", "test", "--expect", made.sha, "--app-stopped"]);
    chmodSync(path.join(testUploadsOf(home), "partners"), 0o755);
    assert.equal(stopped.status, 1);
    assert.match(stopped.stderr, /stopped after it started writing \(state: started\)/);
    const check = run(siteEnv(home, TEST_APP), ["check-install", "--role", "test"]);
    assert.equal(check.status, 1);
    assert.match(check.stderr, /did not finish \(status started\)[\s\S]*Missing photo partners\/test\.png/);
    assert.equal(run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]).status, 1, "no copy of a half-installed site");

    const again = run(siteEnv(home, TEST_APP), ["install", made.folder, "--role", "test", "--expect", made.sha, "--app-stopped"]);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(run(siteEnv(home, TEST_APP), ["check-install", "--role", "test"]).status, 0);
    for (const file of files) {
      const restored = path.join(testUploadsOf(home), file.path);
      assert.equal(sha256(restored), file.sha256, file.path);
      assert.equal(lstatSync(restored).mode & 0o777, 0o644, file.path);
    }
    assert.equal(playerName(testDatabaseOf(home)), "test");
  });

  test("an old-format set made by the old db-ops is verified and restored into an empty folder", () => {
    const home = makeAccount("restore-old-format");
    const old = makeSnapshot(home, TEST_APP, "test", "backup", { old: true });
    assert.equal(readManifest(old.folder).format, 1);
    assert.equal(run({ PATH: process.env.PATH }, ["verify", old.folder]).status, 0);
    rmSync(testUploadsOf(home), { recursive: true });
    const result = run(siteEnv(home, TEST_APP), ["install", old.folder, "--role", "test", "--expect", old.sha, "--app-stopped"]);
    assert.equal(result.status, 0, result.stderr);
    for (const file of readManifest(old.folder).source.uploads.files) assert.equal(sha256(path.join(testUploadsOf(home), file.path)), file.sha256);
  });

  test("the unpacked photos a killed install of the old format left in the copies folder go with the next install", () => {
    const home = makeAccount("restore-old-leftover");
    const old = makeSnapshot(home, TEST_APP, "test", "backup", { old: true });
    // What a killed install leaves: its mkdtemp folder with the whole unpacked photo tree.
    const left = path.join(testCopies(home), "install-Ab3xYz");
    writeFile(path.join(left, "uploads", "articles", "test.jpg"), "test photo");
    const unrelated = path.join(testCopies(home), "install-notes");
    writeFile(path.join(unrelated, "keep.txt"), "not an install leftover");
    const result = run(siteEnv(home, TEST_APP), ["install", old.folder, "--role", "test", "--expect", old.sha, "--app-stopped"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(left), false);
    assert.equal(readFileSync(path.join(unrelated, "keep.txt"), "utf8"), "not an install leftover");
    assert.deepEqual(readdirSync(testCopies(home)).filter((name) => /^install-[A-Za-z0-9]{6}$/.test(name)), []);
  });

  test("a set of format 2 is installed only on its own site", () => {
    const home = makeAccount("restore-foreign");
    const prodCopy = makeSnapshot(home, PROD_APP, "prod", "backup");
    const result = run(siteEnv(home, TEST_APP), ["install", prodCopy.folder, "--role", "test", "--expect", prodCopy.sha, "--app-stopped"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /only t0- snapshots may be installed on test/);
  });
});

describe("the copy before a deploy is the newest manual one", () => {
  test("a nightly newer than the manual copy is not taken; only nightlies count as none; an old backup- counts", async () => {
    const home = makeAccount("latest-manual");
    const { readLatestSet } = await import(bundleScript);
    const latest = (iso) => readLatestSet({ role: "test", env: siteEnv(home, TEST_APP), home, cwd: root, now: Date.parse(iso) });
    await copyAt(home, "nightly", "2026-12-10T01:30:00Z");
    assert.equal(latest("2026-12-10T01:40:00Z"), null, "a nightly is no copy before a deploy");
    const manual = await copyAt(home, "backup", "2026-12-10T08:00:00Z");
    await copyAt(home, "nightly", "2026-12-10T09:00:00Z");
    const found = latest("2026-12-10T09:10:00Z");
    assert.equal(found.ts, manual.set);
    assert.equal(found.ageMinutes, 70);
    assert.match(found.restoreDatabase, new RegExp(`install .*${manual.set} --role test --expect ${manual.copy.database.sha256} --app-stopped$`));
    // An old-format backup made later by the old db-ops is the newest manual copy.
    const old = makeSnapshot(home, TEST_APP, "test", "backup", { old: true });
    assert.equal(latest(new Date().toISOString()).ts, path.basename(old.folder));
  });
});

describe("the old db-ops (2501329) next to the new folders", () => {
  test("its backup, rotation, verify, latest copy and install work as before; the new folders are not touched", async () => {
    const home = makeAccount("old-next-to-new");
    const copies = testCopies(home);
    await copyAt(home, "backup", "2026-12-10T08:00:00Z");
    await copyAt(home, "nightly", "2026-12-10T01:30:00Z");
    for (let day = 1; day <= 12; day += 1) writeFile(path.join(copies, `backup-202001${String(day).padStart(2, "0")}-000000`, "app.db"), "old");
    const newEntries = readdirSync(copies).filter((name) => !name.startsWith("backup-"));
    const newBefore = newEntries.map((name) => treeHash(path.join(copies, name))).join();
    mkdirSync(path.join(copies, ".lock"));
    writeFileSync(path.join(copies, ".lock", "owner.json"), JSON.stringify({ pid: process.pid, host: hostname(), operation: "nightly", startedAt: new Date().toISOString() }));

    const made = makeSnapshot(home, TEST_APP, "test", "backup", { old: true });
    assert.equal(readManifest(made.folder).format, 1);
    assert.equal(setNames(copies).filter((name) => name.startsWith("backup-")).length, 10, "its own rotation, of its own sets");
    assert.equal(runOld({ PATH: process.env.PATH }, ["verify", made.folder]).status, 0);
    const { readLatestSet } = await import(pathToFileURL(oldScript).href);
    assert.equal(readLatestSet({ role: "test", env: siteEnv(home, TEST_APP), home, cwd: root }).ts, path.basename(made.folder));
    const installed = runOld(siteEnv(home, TEST_APP), ["install", made.folder, "--role", "test", "--expect", made.sha, "--app-stopped"]);
    assert.equal(installed.status, 0, installed.stderr);
    assert.equal(runOld(siteEnv(home, TEST_APP), ["check-install", "--role", "test"]).status, 0);

    rmSync(path.join(copies, ".lock"), { recursive: true });
    assert.equal(newEntries.map((name) => treeHash(path.join(copies, name))).join(), newBefore);
    // And the new code reads the old code's install state and set.
    assert.equal(run(siteEnv(home, TEST_APP), ["check-install", "--role", "test"]).status, 0);
  });
});
