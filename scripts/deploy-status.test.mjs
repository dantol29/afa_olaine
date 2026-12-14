import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { installStateProblem, runOperation } from "./db-ops.mjs";
import { backupCommand, backupProblem, packageMismatches, readLastBackup, recoveryLines } from "./deploy-status.mjs";

/** A git checkout with two commits on `branch`; HEAD@{1} is the first. */
function checkout(branch) {
  const root = mkdtempSync(path.join(tmpdir(), "deploy-status-git-"));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  git("init", "--quiet", "--initial-branch", branch);
  for (const message of ["first", "second"]) {
    writeFileSync(path.join(root, "file.txt"), message);
    git("add", "file.txt");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--quiet", "-m", message);
  }
  return { root, git };
}

test("the code rollback names the branch the build came from and asks to check the commit against the journal", () => {
  const { root, git } = checkout("db_1_0_0");
  try {
    const first = git("rev-parse", "--short", "HEAD~1");
    const code = recoveryLines(root, null).find((line) => line.includes("Code and packages together"));
    assert.match(code, new RegExp(`git checkout ${first} && npm install && node scripts/db-ops\\.mjs backup --role \\S+ && BUILD_HEAP_MB=1536 npm run build:hosting`));
    assert.match(code, /check it against the commit you wrote down before the pull/);
    assert.match(code, /back to this version: git checkout db_1_0_0/);
    assert.doesNotMatch(code, /main/);

    git("checkout", "--quiet", "--detach");
    assert.match(recoveryLines(root, null).join("\n"), /back to this version: git checkout <the branch this was built from>/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

function site() {
  const root = mkdtempSync(path.join(tmpdir(), "deploy-status-"));
  // As on the host: the database package is pinned, the rest are ranges that npm there resolves to newer versions.
  writeFileSync(path.join(root, "package.json"), JSON.stringify({
    dependencies: { "@olaine/database": "npm:@dantol29/database@0.1.4", "lucide-react": "^1.40.0", next: "16.3.4" },
    devDependencies: { eslint: "^9", typescript: "^5" },
  }));
  const install = (name, version) => {
    mkdirSync(path.join(root, "node_modules", name), { recursive: true });
    writeFileSync(path.join(root, "node_modules", name, "package.json"), JSON.stringify({ version }));
  };
  return { root, install };
}

test("only the shared database package is checked: a wrong or missing version is named", () => {
  const { root, install } = site();
  try {
    assert.deepEqual(packageMismatches(root), ["@olaine/database: installed nothing, package.json pins 0.1.4"]);
    install("@olaine/database", "0.1.3");
    assert.deepEqual(packageMismatches(root), ["@olaine/database: installed 0.1.3, package.json pins 0.1.4"]);
    // Other packages may differ or be missing, as on the host: next pinned to 16.3.4 but absent, lucide-react newer.
    install("@olaine/database", "0.1.4");
    install("lucide-react", "1.48.0");
    assert.deepEqual(packageMismatches(root), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

/** A fake hosting account with the test site, its database and photos, and prod's copies folder. */
function account() {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), "deploy-status-home-")));
  const appRoot = path.join(home, "repositories", "afa_olaine_test");
  mkdirSync(path.join(appRoot, "public", "uploads", "articles"), { recursive: true });
  writeFileSync(path.join(appRoot, "public", "uploads", "articles", "a.jpg"), "photo");
  mkdirSync(path.join(home, "afa_olaine_test-data"));
  const database = new DatabaseSync(path.join(home, "afa_olaine_test-data", "app.db"));
  database.exec("CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO players (name) VALUES ('test');");
  database.close();
  const env = {
    CL_APP_ROOT: "repositories/afa_olaine_test",
    TURSO_DATABASE_URL: `file:${path.join(home, "afa_olaine_test-data", "app.db")}`,
    UPLOADS_DIR: "public/uploads",
  };
  const copies = path.join(home, "afa_olaine_test-backups");
  const makeSet = (operation, now) => runOperation({ operation, role: "test", env, home, cwd: home, now });
  const cleanup = () => {
    for (const entry of readdirSync(home, { withFileTypes: true, recursive: true })) chmodSync(path.join(entry.parentPath, entry.name), 0o755);
    rmSync(home, { recursive: true, force: true });
  };
  return { home, appRoot, env, copies, makeSet, cleanup };
}

const HOUR = 60 * 60 * 1000;

test("the newest copy set of the site is the backup: age from its record, restore command with its hash", () => {
  const { home, appRoot, env, makeSet, cleanup } = account();
  try {
    const read = (now) => readLastBackup(appRoot, { env, home, now });
    assert.equal(read(Date.now()), null);
    assert.match(backupProblem(null), /No database backup/);
    assert.equal(backupCommand(appRoot, home), "node scripts/db-ops.mjs backup --role test");

    const made = new Date("2026-12-10T08:00:00Z");
    const set = makeSet("backup", made);
    const fresh = read(made.getTime() + 30 * 60 * 1000);
    assert.equal(fresh.ts, set.set);
    assert.equal(fresh.ageMinutes, 30);
    assert.match(fresh.restoreDatabase, new RegExp(`^node scripts/db-ops\\.mjs install .*${set.set} --role test --expect ${set.copy.database.sha256} --app-stopped$`));
    assert.equal(backupProblem(fresh), null);
    assert.match(backupProblem(read(made.getTime() + 3 * HOUR)), /manual-20261210-080000\) is 180 minutes old/);
    const lines = recoveryLines(appRoot, fresh).join("\n");
    assert.match(lines, /run: node scripts\/db-ops\.mjs install .* --app-stopped — then, before the site opens for everyone, .* start the app \(copy manual-20261210-080000, /);
    // The users come back as they were at the copy: their list is looked at before the app starts.
    assert.ok(lines.indexOf("node scripts/admin-user.mjs list") > lines.indexOf("--app-stopped"));
    assert.ok(lines.indexOf("node scripts/admin-user.mjs list") < lines.indexOf("start the app"));
    assert.match(lines, /repeat the switch-offs and password changes made after the copy, change SESSION_SECRET/);
    assert.match(lines, /Build \(seconds\): npm run build:rollback; it keeps the database/);
    // The previous build would run on this deploy's packages: not after npm install changed Next.js or React.
    assert.match(lines, /build:rollback; .*not when this deploy's npm install changed Next\.js or React/);
    // After the checkout db-ops is the previous one; its build wants its own fresh copy first.
    assert.match(lines, /git checkout .+ && npm install && node scripts\/db-ops\.mjs backup --role \S+ && BUILD_HEAP_MB=1536 npm run build:hosting/);
    assert.match(lines, /Database: keep it unless db:migrate of this deploy changed it \(not after «nothing was changed»\)/);
    assert.match(lines, /everything entered after the copy is lost/);
  } finally { cleanup(); }
});

test("a fresh record of another site or an altered copy stops the deploy", () => {
  const { home, appRoot, env, copies, makeSet, cleanup } = account();
  try {
    const made = new Date("2026-12-10T08:00:00Z");
    makeSet("backup", made);
    // Prod's fresh set, copied under a newer name into the test site's copies folder.
    const foreign = path.join(copies, "manual-20261210-090000");
    cpSync(path.join(copies, "manual-20261210-080000"), foreign, { recursive: true });
    const manifestFile = path.join(foreign, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
    writeFileSync(manifestFile, JSON.stringify({ ...manifest, role: "prod", source: { ...manifest.source, database: { ...manifest.source.database, path: path.join(home, "afa_olaine-data", "app.db") } } }));
    const now = made.getTime() + 61 * 60 * 1000;
    assert.match(backupProblem(readLastBackup(appRoot, { env, home, now })), /manual-20261210-090000 was made for prod/);

    rmSync(foreign, { recursive: true });
    chmodSync(path.join(copies, "manual-20261210-080000", "app.db"), 0o600);
    writeFileSync(path.join(copies, "manual-20261210-080000", "app.db"), "substituted");
    assert.match(backupProblem(readLastBackup(appRoot, { env, home, now })), /does not match its manifest: app\.db/);

    // The settings of another site: the copies are not even looked at.
    assert.match(backupProblem(readLastBackup(appRoot, { env: { ...env, CL_APP_ROOT: "repositories/afa_olaine" }, home, now })), /paths do not check out/);
  } finally { cleanup(); }
});

test("a new copy after an expired one keeps the return point unchanged", () => {
  const { home, appRoot, env, copies, makeSet, cleanup } = account();
  try {
    const start = new Date("2026-12-10T08:00:00Z");
    const point = makeSet("return", start);
    const pointFolder = path.join(copies, point.set);
    const pointFiles = readdirSync(pointFolder).map((name) => readFileSync(path.join(pointFolder, name)).toString("base64")).join();
    const later = new Date(start.getTime() + 3 * HOUR);
    assert.match(backupProblem(readLastBackup(appRoot, { env, home, now: later.getTime() })), /return-20261210-080000\) is 180 minutes old/);
    makeSet("backup", later);
    assert.equal(backupProblem(readLastBackup(appRoot, { env, home, now: later.getTime() + 60_000 })), null);
    assert.equal(readdirSync(pointFolder).map((name) => readFileSync(path.join(pointFolder, name)).toString("base64")).join(), pointFiles);
  } finally { cleanup(); }
});

test("an unfinished snapshot installation holds the migration", () => {
  const { home, copies, makeSet, cleanup } = account();
  try {
    makeSet("backup", new Date("2026-12-10T08:00:00Z"));
    assert.equal(installStateProblem({ role: "test", home, cwd: home }), null);
    writeFileSync(path.join(copies, "install-state.json"), JSON.stringify({ format: 1, set: "/somewhere/t0-20261201-000000", status: "started" }));
    assert.match(installStateProblem({ role: "test", home, cwd: home }), /did not finish \(status started\).*check-install --role test/);
    writeFileSync(path.join(copies, "install-state.json"), JSON.stringify({ format: 1, set: "/somewhere/t0-20261201-000000", status: "complete" }));
    assert.equal(installStateProblem({ role: "test", home, cwd: home }), null);
  } finally { cleanup(); }
});
