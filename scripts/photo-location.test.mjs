// The clean-up of shooting places in old photos (scripts/photo-location.mjs) on a fake hosting account with invented
// photos (test/photo-fixtures.mjs). The copy with the originals is made by the real previous db-ops (2501329), as in
// the deploy (С6 step 2).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { saveUploadedPhoto, UPLOADS_ROOT } from "../src/lib/uploads.ts";
import { LATE_PHOTO, PHOTOS } from "../test/photo-fixtures.mjs";
import { acquireLock } from "./db-ops.mjs";
import { cleanPhotos, surveyPhotos } from "./photo-location.mjs";

const SCRIPT = fileURLToPath(new URL("./photo-location.mjs", import.meta.url));
const OLD_DB_OPS = fileURLToPath(new URL("../test/fixtures/db-ops-2501329.mjs", import.meta.url));
const TEST_APP = "repositories/afa_olaine_test";
const TYPES = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

let root;
let oldScript;

before(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "photo-location-")));
  oldScript = path.join(root, "old-release", "db-ops.mjs");
  mkdirSync(path.dirname(oldScript));
  writeFileSync(oldScript, readFileSync(OLD_DB_OPS));
});

after(() => {
  for (const entry of readdirSync(root, { withFileTypes: true, recursive: true })) {
    if (!entry.isSymbolicLink()) chmodSync(path.join(entry.parentPath, entry.name), 0o755);
  }
  rmSync(root, { recursive: true, force: true });
});

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** The test site of a fake account with every invented photo. */
function makeAccount(name) {
  const home = path.join(root, name);
  const database = path.join(home, "afa_olaine_test-data", "app.db");
  mkdirSync(path.dirname(database), { recursive: true });
  const handle = new DatabaseSync(database);
  handle.exec("CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT); PRAGMA user_version = 0;");
  handle.close();
  const uploads = path.join(home, TEST_APP, "public", "uploads");
  for (const [file, { bytes }] of Object.entries(PHOTOS)) {
    mkdirSync(path.dirname(path.join(uploads, file)), { recursive: true });
    writeFileSync(path.join(uploads, file), bytes, { mode: 0o644 });
  }
  const env = { PATH: process.env.PATH, HOME: home, CL_APP_ROOT: TEST_APP, TURSO_DATABASE_URL: `file:${database}`, UPLOADS_DIR: "public/uploads" };
  return { home, uploads, copies: path.join(home, "afa_olaine_test-backups"), env };
}

/** The copy before the update, by the previous db-ops: backup-<now>, format 1. */
function oldBackup({ env, copies }) {
  const result = spawnSync(process.execPath, [oldScript, "backup", "--role", "test"], { env, cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return path.join(copies, readdirSync(copies).filter((name) => name.startsWith("backup-")).sort().at(-1));
}

function run(env, args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { env, cwd: root, encoding: "utf8" });
}

/** Names, sizes and contents of everything under a folder. */
function treeHash(folder) {
  const hash = createHash("sha256");
  for (const name of readdirSync(folder, { recursive: true }).sort()) {
    const full = path.join(folder, name);
    const stats = lstatSync(full);
    hash.update(`${name}|${stats.isDirectory() ? "d" : "f"}|${stats.mode}\n`);
    if (stats.isFile()) hash.update(readFileSync(full));
  }
  return hash.digest("hex");
}

const fileHashes = (uploads) => Object.fromEntries(Object.keys(PHOTOS).map((file) => [file, sha256(readFileSync(path.join(uploads, file)))]));
const changing = Object.entries(PHOTOS).filter(([, photo]) => photo.group === "a" || photo.group === "b").map(([file]) => file);

describe("the report", () => {
  test("sorts the photos into three groups, names the limited ones, and changes nothing", () => {
    const account = makeAccount("show");
    oldBackup(account);
    const before = [treeHash(account.uploads), treeHash(account.copies)];
    const survey = surveyPhotos({ role: "test", env: account.env, home: account.home, cwd: root });
    for (const [file, photo] of Object.entries(PHOTOS)) {
      const groups = Object.entries(survey.groups).filter(([, files]) => files.some((item) => item.path === file)).map(([group]) => group);
      assert.deepEqual(groups, [photo.group], file);
    }
    assert.deepEqual(survey.limited.map((item) => item.path), ["events/tail-trick.jpg"]);

    const shown = run(account.env, ["--role", "test"]);
    assert.equal(shown.status, 0, shown.stderr);
    assert.match(shown.stdout, /\(a\) shooting place in EXIF \(GPS coordinates\): 2\n {2}articles\/gps\.jpg\n {2}events\/webp-gps\.webp/);
    assert.match(shown.stdout, /\(b\) blocks where a place may be, no coordinates: 4\n/);
    assert.match(shown.stdout, /\(c\) not read by the clean-up, left as they are: 2\n {2}homepage\/animation\.gif \(not JPEG, PNG or WebP\)\n {2}notes\.txt/);
    assert.match(shown.stdout, /Work limit reached \(whole blocks dropped\): 1\n {2}events\/tail-trick\.jpg/);
    assert.match(shown.stdout, /Nothing to clean: 1\n/);
    assert.match(shown.stdout, /Nothing was changed\. To clean \(a\) and \(b\): node scripts\/photo-location\.mjs --role test --clean/);
    assert.deepEqual([treeHash(account.uploads), treeHash(account.copies)], before);
  });
});

describe("the clean-up", () => {
  test("cleans (a) and (b) as an upload through the site would, writes the list, and a second run finds nothing", async () => {
    const account = makeAccount("clean");
    const copy = oldBackup(account);
    const original = fileHashes(account.uploads);
    const result = run(account.env, ["--role", "test", "--clean"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`Originals: ${path.basename(copy)}`));
    assert.match(result.stdout, /Cleaned 6 of 6 files/);

    const cleaned = fileHashes(account.uploads);
    for (const [file, photo] of Object.entries(PHOTOS)) {
      if (!changing.includes(file)) {
        assert.equal(cleaned[file], original[file], `${file} is left as it was`);
        continue;
      }
      // The site's own upload of the same bytes stores exactly what the clean-up wrote.
      const stored = await saveUploadedPhoto(new File([photo.bytes], path.basename(file), { type: TYPES[path.extname(file)] }), "articles");
      assert.equal(sha256(readFileSync(path.join(UPLOADS_ROOT, stored.slice("/uploads/".length)))), cleaned[file], file);
      assert.notEqual(cleaned[file], original[file], file);
      assert.equal(lstatSync(path.join(account.uploads, file)).mode & 0o777, 0o644, `${file} keeps its permissions`);
    }

    const lists = readdirSync(account.copies).filter((name) => /^photo-location-\d{8}-\d{6}\.jsonl$/.test(name));
    assert.equal(lists.length, 1);
    const listFile = path.join(account.copies, lists[0]);
    assert.equal(lstatSync(listFile).mode & 0o777, 0o600);
    const [head, ...lines] = readFileSync(listFile, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(head.originals, path.basename(copy));
    assert.deepEqual(lines.map((line) => line.path).sort(), [...changing].sort());
    for (const line of lines) assert.deepEqual([line.before, line.after], [original[line.path], cleaned[line.path]], line.path);
    assert.deepEqual(readdirSync(account.uploads, { recursive: true }).filter((name) => name.includes(".photo-location")), []);

    const again = run(account.env, ["--role", "test", "--clean"]);
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /Nothing to clean in \(a\) or \(b\)/);
    assert.deepEqual(fileHashes(account.uploads), cleaned);
    assert.equal(readdirSync(account.copies).filter((name) => name.startsWith("photo-location-")).length, 1, "no new list");
    const survey = surveyPhotos({ role: "test", env: account.env, home: account.home, cwd: root });
    assert.deepEqual([survey.groups.a.length, survey.groups.b.length], [0, 0]);
  });

  test("refuses before the first write without a same-day, intact copy of this site that holds every file to change", async () => {
    const refuse = async (name, prepare, expected, options = {}) => {
      const account = makeAccount(`refuse-${name}`);
      prepare(account);
      const before = [treeHash(account.uploads), existsSync(account.copies) ? treeHash(account.copies) : null];
      assert.throws(() => cleanPhotos({ role: "test", env: account.env, home: account.home, cwd: root, ...options }), (error) => error.name === "Refused" && expected.test(error.message), name);
      assert.deepEqual([treeHash(account.uploads), existsSync(account.copies) ? treeHash(account.copies) : null], before, name);
    };
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await refuse("no-copy", () => {}, /No backup- copy/);
    // Every refusal that wants a copy names the db-ops that makes a backup- one: this db-ops makes manual- copies.
    const previousDbOps = /git show 2501329:scripts\/db-ops\.mjs > ~\/db-ops-previous\/db-ops\.mjs.*node ~\/db-ops-previous\/db-ops\.mjs backup --role test/;
    await refuse("no-copy-recipe", (account) => mkdirSync(account.copies, { recursive: true }), previousDbOps);
    await refuse("yesterday", oldBackup, /made on .*, not today.*git show 2501329/, { now: tomorrow });
    await refuse("damaged", (account) => {
      const copy = oldBackup(account);
      chmodSync(copy, 0o700);
      chmodSync(path.join(copy, "uploads.tar.gz"), 0o600);
      writeFileSync(path.join(copy, "uploads.tar.gz"), "substituted");
    }, /does not match its manifest: uploads\.tar\.gz/);
    await refuse("other-site", (account) => {
      const copy = oldBackup(account);
      const manifestFile = path.join(copy, "manifest.json");
      const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
      chmodSync(copy, 0o700);
      chmodSync(manifestFile, 0o600);
      writeFileSync(manifestFile, JSON.stringify({ ...manifest, role: "prod" }));
    }, /was made for prod/);
    await refuse("not-in-copy", (account) => {
      oldBackup(account);
      writeFileSync(path.join(account.uploads, "articles", "late.jpg"), LATE_PHOTO);
    }, /articles\/late\.jpg has no original in backup-.*make a new copy.*git show 2501329/);
    await refuse("changed-since-copy", (account) => {
      oldBackup(account);
      writeFileSync(path.join(account.uploads, "articles", "gps.jpg"), LATE_PHOTO);
    }, /articles\/gps\.jpg has no original in backup-/);
    await refuse("no-space", oldBackup, /Not enough free space/, { statfs: () => ({ bavail: 10, bsize: 4096, ffree: 1_000_000 }) });
    await refuse("no-files", oldBackup, /Not enough free files/, { statfs: () => ({ bavail: 1e9, bsize: 4096, ffree: 5 }) });
    await refuse("unfinished-install", (account) => {
      oldBackup(account);
      writeFileSync(path.join(account.copies, "install-state.json"), JSON.stringify({ format: 1, set: "/somewhere/backup-20260101-000000", status: "started" }));
    }, /installation of .* did not finish/);

    const account = makeAccount("refuse-locked");
    oldBackup(account);
    const lock = acquireLock(account.copies, "nightly", () => {});
    try {
      const before = treeHash(account.uploads);
      const result = run(account.env, ["--role", "test", "--clean"]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Refused, nothing was changed[\s\S]*Another db-ops operation holds/);
      assert.equal(treeHash(account.uploads), before);
    } finally { lock.release(); }
  });

  test("killed between writing a file and putting it in place: every photo stays whole, and the next run finishes", async () => {
    const account = makeAccount("killed");
    oldBackup(account);
    const original = fileHashes(account.uploads);
    // A real SIGKILL at a fixed point: the second cleaned file is written under its temporary name, not yet renamed.
    const child = spawn(process.execPath, ["--input-type=module", "-e", `
      import { cleanPhotos } from ${JSON.stringify(pathToFileURL(SCRIPT).href)};
      let written = 0;
      cleanPhotos({ role: "test", env: ${JSON.stringify(account.env)}, home: ${JSON.stringify(account.home)}, cwd: ${JSON.stringify(root)},
        step: (name) => { if (name === "written" && ++written === 2) process.kill(process.pid, "SIGKILL"); } });`], { stdio: "ignore" });
    const signal = await new Promise((resolve) => child.on("exit", (code, killed) => resolve(killed)));
    assert.equal(signal, "SIGKILL");

    const temporary = readdirSync(account.uploads, { recursive: true }).filter((name) => name.endsWith(".photo-location-cleaning"));
    assert.equal(temporary.length, 1, "one temporary file left");
    const now = fileHashes(account.uploads);
    assert.equal(Object.keys(PHOTOS).filter((file) => now[file] !== original[file]).length, 1, "only the first file was replaced");
    assert.ok(existsSync(path.join(account.copies, ".lock")), "the killed run left its lock");

    const again = run(account.env, ["--role", "test", "--clean"]);
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stderr, /Took over the lock/);
    assert.match(again.stdout, /Cleaned 5 of 5 files/);
    assert.deepEqual(readdirSync(account.uploads, { recursive: true }).filter((name) => name.includes(".photo-location")), []);
    const survey = surveyPhotos({ role: "test", env: account.env, home: account.home, cwd: root });
    assert.deepEqual([survey.groups.a.length, survey.groups.b.length], [0, 0]);
  });

  test("a cleaned photo keeps its permissions whatever the umask of the run", () => {
    const account = makeAccount("umask");
    chmodSync(path.join(account.uploads, "players", "xmp-author.jpg"), 0o664);
    oldBackup(account);
    const previous = process.umask(0o077);
    try {
      cleanPhotos({ role: "test", env: account.env, home: account.home, cwd: root });
    } finally {
      process.umask(previous);
    }
    assert.equal(lstatSync(path.join(account.uploads, "articles", "gps.jpg")).mode & 0o777, 0o644);
    assert.equal(lstatSync(path.join(account.uploads, "players", "xmp-author.jpg")).mode & 0o777, 0o664);
  });

  test("a photo deleted while the clean-up runs is not brought back", () => {
    const account = makeAccount("deleted-meanwhile");
    oldBackup(account);
    const gone = path.join(account.uploads, "articles", "gps.jpg");
    const report = cleanPhotos({ role: "test", env: account.env, home: account.home, cwd: root, step: (name, file) => {
      if (name === "written" && file === "articles/gps.jpg") rmSync(gone);
    } });
    assert.equal(existsSync(gone), false);
    assert.deepEqual(report.skipped.map((item) => item.path), ["articles/gps.jpg"]);
    assert.equal(report.cleaned.length, changing.length - 1);
    assert.deepEqual(readdirSync(account.uploads, { recursive: true }).filter((name) => name.includes(".photo-location")), []);
  });
});
