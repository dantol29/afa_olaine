// db-ops.mjs on a fake hosting account in a temporary folder. The script is copied into a separate "bundle" folder
// and run from there, as the operator will run it from the new release's bundle while the old site code is installed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";

const SOURCE_SCRIPT = path.join(import.meta.dirname, "db-ops.mjs");
const PROD_APP = "repositories/afa_olaine";
const TEST_APP = "repositories/afa_olaine_test";

let root;
let bundleScript;

function makeDatabase(file, marker) {
  mkdirSync(path.dirname(file), { recursive: true });
  const database = new DatabaseSync(file);
  database.exec(`CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO players (name) VALUES ('${marker}'); PRAGMA user_version = 0;`);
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
});

after(() => {
  makeWritable(root);
  rmSync(root, { recursive: true, force: true });
});

describe("backup", () => {
  test("copies the test site into its own copies folder, with a manifest naming every target", () => {
    const home = makeAccount("backup-ok");
    const prodBefore = treeHash(path.join(home, "afa_olaine-backups"));
    const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 0, result.stderr);

    const copies = path.join(home, "afa_olaine_test-backups");
    const [set] = readdirSync(copies);
    assert.match(set, /^backup-\d{8}-\d{6}$/);
    const manifest = JSON.parse(readFileSync(path.join(copies, set, "manifest.json"), "utf8"));
    assert.equal(manifest.format, 1);
    assert.equal(manifest.role, "test");
    assert.equal(manifest.source.database.path, path.join(home, "afa_olaine_test-data", "app.db"));
    assert.deepEqual(manifest.source.uploads.files.map((file) => file.path), [path.join("articles", "test.jpg"), path.join("partners", "test.png")]);
    for (const target of manifest.targets) assert.ok(target.startsWith(path.join(copies, set)), target);
    assert.equal(manifest.copy.database.sha256, sha256(path.join(copies, set, "app.db")));
    assert.equal(manifest.copy.database.integrity, "ok");
    assert.equal(manifest.copy.uploads.files, 2);
    // The copy holds password hashes: only the account may read it.
    assert.equal(lstatSync(copies).mode & 0o777, 0o700);
    assert.equal(lstatSync(path.join(copies, set)).mode & 0o777, 0o700);
    for (const name of readdirSync(path.join(copies, set))) assert.equal(lstatSync(path.join(copies, set, name)).mode & 0o777, 0o600, name);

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

  test("keeps the newest backups and never touches snapshots or other entries", () => {
    const home = makeAccount("rotation");
    const copies = path.join(home, "afa_olaine_test-backups");
    for (let day = 1; day <= 12; day += 1) writeFile(path.join(copies, `backup-202001${String(day).padStart(2, "0")}-000000`, "app.db"), "old");
    writeFile(path.join(copies, "t0-20200101-000000", "app.db"), "t0");
    writeFile(path.join(copies, "backup-20190101-000000.txt"), "not a set");
    symlinkSync(path.join(home, "decoy", "backup-20200101-000000"), path.join(copies, "backup-20180101-000000"));
    const decoyBefore = treeHash(path.join(home, "decoy"));

    const result = run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]);
    assert.equal(result.status, 0, result.stderr);
    const names = readdirSync(copies).sort();
    const realSets = names.filter((name) => /^backup-\d{8}-\d{6}$/.test(name) && !lstatSync(path.join(copies, name)).isSymbolicLink());
    assert.equal(realSets.length, 10);
    assert.ok(!names.includes("backup-20200101-000000") && !names.includes("backup-20200103-000000"), "oldest removed");
    assert.ok(names.includes("t0-20200101-000000"));
    assert.ok(names.includes("backup-20190101-000000.txt"));
    assert.ok(names.includes("backup-20180101-000000"), "a link is left alone");
    assert.equal(treeHash(path.join(home, "decoy")), decoyBefore);
  });

  test("a failed verification is reported when one byte of the copy changes", () => {
    const home = makeAccount("verify");
    assert.equal(run(siteEnv(home, TEST_APP), ["backup", "--role", "test"]).status, 0);
    const copies = path.join(home, "afa_olaine_test-backups");
    const [set] = readdirSync(copies);
    const archive = path.join(copies, set, "uploads.tar.gz");
    const bytes = readFileSync(archive);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(archive, bytes);
    const result = run({ PATH: process.env.PATH }, ["verify", path.join(copies, set)]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /uploads\.tar\.gz does not match its manifest/);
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

function makeSnapshot(home, app, role, kind) {
  const result = run(siteEnv(home, app), [kind, "--role", role]);
  assert.equal(result.status, 0, result.stderr);
  const copies = path.join(home, role === "prod" ? "afa_olaine-backups" : "afa_olaine_test-backups");
  const folder = path.join(copies, readdirSync(copies).filter((name) => name.startsWith(`${kind}-`)).sort().at(-1));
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

    // Prod's routine backup copied under the same name into the test site's copies folder.
    const copied = path.join(home, "afa_olaine_test-backups", "backup-20260101-000001");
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
    const database = new DatabaseSync(path.join(testData(home), "app.db"));
    database.exec("CREATE TABLE photos (id INTEGER PRIMARY KEY, url TEXT); INSERT INTO photos (url) VALUES ('/uploads/articles/test.jpg'), ('/uploads/articles/gone.jpg'); PRAGMA user_version = 1;");
    database.close();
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
