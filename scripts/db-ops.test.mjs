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

    const copy = new DatabaseSync(path.join(copies, set, "app.db"), { readOnly: true });
    assert.equal(copy.prepare("SELECT name FROM players").get().name, "test");
    copy.close();
    assert.equal(treeHash(path.join(home, "afa_olaine-backups")), prodBefore, "prod copies untouched");

    const verified = run({ PATH: process.env.PATH }, ["verify", path.join(copies, set)]);
    assert.equal(verified.status, 0, verified.stderr);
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
    assert.equal(lstatSync(t0Folder).mode & 0o777, 0o555);
    for (const name of readdirSync(t0Folder)) assert.equal(lstatSync(path.join(t0Folder, name)).mode & 0o777, 0o444, name);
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
