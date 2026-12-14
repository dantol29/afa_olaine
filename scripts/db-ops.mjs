// File operations on the site's database and photos: copies on a schedule and by hand, and named snapshots
// (t0-…, release-…, return-…) for moving a database between the sites. Every path it writes to must belong to the
// application it runs for; anything else is refused before the first write and before old copies are rotated. See
// docs/hosting.md, "Backups".
//
// Self-contained on purpose: only node: modules and the system `tar`, nothing from the project or node_modules, so
// the operator can run this one file from the new release's bundle folder while the old site code is still
// installed, and cron can run it without the site's packages. It never takes the application folder from its own
// location.
//
// Usage:
//   node db-ops.mjs backup|nightly|t0|release|return --role prod|test|local
//   node db-ops.mjs verify <set folder>
//   node db-ops.mjs install <set folder> --role prod|test|local --expect <database SHA-256> --app-stopped [--lingering-pid <pid>]
//   node db-ops.mjs check-install --role prod|test|local
//   node db-ops.mjs compare <t0 set> <later set of the same site>
//
// Copies (format 2): `backup` makes manual-<UTC time> (the copy before a deploy), `nightly` makes nightly-<UTC time>
// (cron), and the first successful nightly of a month also a monthly-<same time>. Each queue keeps its newest
// KEEP_COPIES sets; one queue never pushes out another. A set holds app.db (a consistent copy made with VACUUM INTO,
// the source opened read-only) and manifest.json (role, real paths, sizes and SHA-256 of the source and the copy, and
// the photo inventory: path, size, SHA-256). The photos themselves lie once in the copies folder's photo-store, under
// the SHA-256 of their content, read-only: a copy adds only photos the store does not have yet. A store file is
// removed only when no kept set refers to it. A copy counts (and only then goes into its queue, may become a monthly
// and push anything out) when its database passed the checks, holds no running load, and the photo inventory, taken
// after the database copy, has every photo that database refers to.
// Old sets keep format 1: backup-<time> made before this version (never rotated by it, the owner removes them) and
// the snapshots t0/release/return, which hold the photos in one uploads.tar.gz. verify and install read both formats.
// - t0, release, return: immutable snapshots (read-only files, never rotated or replaced). release and return need
//   the application stopped (no -journal/-wal next to the database). A release is schema 1.0.0 (user_version 1); t0
//   and return may also be the old schema (user_version 0). No copy of schema 1.0.0 of any kind is made while a load
//   is running (a run older than an hour was cut off and does not count).
// - install: puts a set in place of the role's database and photos (a rollback installs the return- set). The set's
//   database must pass the same schema and no-running-load checks, and every photo it needs must be in the set with
//   its hash before anything is replaced. The application must be stopped. Photos already present with the same content are kept; one with other content stops
//   the installation before anything is written. install-state.json in the copies folder says started/complete;
//   check-install reports an interrupted installation by the inventory. --lingering-pid: after Stop App Passenger may
//   keep one idle process of the application for a long time; naming its exact number lets the installation go on, and
//   any other process of the application still stops it. On prod use it only when waiting did not help. With it the
//   live database must show no running load either: an idle-looking process may still be loading.
// - compare: in the window, the return point against T0, row by row and photo by photo. Only what the old site's
//   background jobs write is allowed (LFF games and scores, goals of an existing player and team, new LFF logos, job
//   statuses, login limits); anything else is a manual change the prepared database lacks: stop. Reads only.
// One lock (.lock in the copies folder) keeps copies, installs, verify of a format-2 set and the clean-up of shooting
// places in old photos (scripts/photo-location.mjs) from running together; one left by a killed run is taken over
// when its process is provably gone (acquireLock).
// The names of the new folders (manual-, nightly-, monthly-, photo-store, .lock, .partial-) are ones the previous
// db-ops does not recognise, so it neither removes nor stumbles on them.
// A database copy holds the password hashes of the admin users, so the copies folder, its sets and their files are
// readable by the account only, and an installed database is writable by it only.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

/** manifest.json of a snapshot (and of a backup- set made before format 2), with the photos in uploads.tar.gz; also
 *  the version of install-state.json, which the previous db-ops reads too. */
export const FORMAT_VERSION = 1;
/** manifest.json of a manual, nightly or monthly set: the photos are in the copies folder's photo store. */
export const STORE_FORMAT_VERSION = 2;
/** How many sets each queue keeps; a queue only ever pushes out its own sets. */
export const KEEP_COPIES = { manual: 10, nightly: 10, monthly: 12 };
export const SNAPSHOT_KINDS = ["t0", "release", "return"];
/** `backup` is the manual copy (manual-<time>); `nightly` is the scheduled one. */
export const OPERATIONS = ["backup", "nightly", ...SNAPSHOT_KINDS];
const QUEUE_OF_OPERATION = { backup: "manual", nightly: "nightly" };
/** Sets of format 1: what the previous db-ops makes and recognises. */
const FORMAT_1_SET_NAME = /^(backup|t0|release|return)-\d{8}-\d{6}$/;
const QUEUE_SET_NAME = /^(manual|nightly|monthly)-\d{8}-\d{6}$/;
/** Every copy set of either format. */
export const SET_FOLDER_NAME = /^(backup|t0|release|return|manual|nightly|monthly)-\d{8}-\d{6}$/;
/** Sets that count as the copy made before a deploy: by hand, never the nightly or monthly ones. */
const DEPLOY_COPY_NAME = /^(backup|manual|t0|release|return)-\d{8}-\d{6}$/;
/** A set being written; renamed to its final name only when complete, so a final name always means a whole set. */
const PARTIAL_PREFIX = ".partial-";
const PARTIAL_SET_NAME = /^\.partial-(manual|nightly|monthly)-\d{8}-\d{6}$/;
export const PHOTO_STORE = "photo-store";
/** Store files being written, under a temporary name; renamed to the hash of what was written. */
const STORE_INCOMING = ".incoming";
const STORE_FOLDER_NAME = /^[0-9a-f]{2}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
export const LOCK_FOLDER = ".lock";
const LOCK_OWNER_FILE = "owner.json";
/** Taken while a left lock is removed, so only one run removes it (breakLeftLock). */
const LOCK_BREAKER_FOLDER = ".lock-breaker";
/** Hashes and copies go through this buffer: no photo, archive or database is read into memory whole. */
const CHUNK_BYTES = 1024 * 1024;
const chunk = Buffer.allocUnsafe(CHUNK_BYTES);
const STORE_FILE = 0o400;
/** The temporary name of scripts/photo-location.mjs; its next run removes a left one. */
const CLEANING_LEFTOVER = ".photo-location-cleaning";
/** mkdtemp folders of a format-1 install that unpack its photos; one a killed install left holds them all. */
const INSTALL_UNPACK_NAME = /^install-[A-Za-z0-9]{6}$/;
/** PRAGMA user_version of schema 1.0.0 and of the old 0.1.x one, which a rollback still puts back. */
const NEW_SCHEMA_VERSION = 1;
const OLD_SCHEMA_VERSION = 0;
const PRIVATE_FOLDER = 0o700;
const PRIVATE_FILE = 0o600;
/** What an installed photo gets: the web server serves it. */
const PHOTO_FILE = 0o644;
/** The live site may be writing while T0 is taken; wait for its lock instead of failing at once. */
const BUSY_TIMEOUT_MS = 10_000;
/** The loader's own write right (WRITE_RIGHT_MS, src/lib/sync/run/limits.ts): an older run can write no more. */
const LOAD_RIGHT_MS = 60 * 60 * 1000;
const SET_NAME = SET_FOLDER_NAME;
const LOCAL_PACKAGE_NAME = "afaolaine_website";

/** Hosting folders, relative to the home folder (docs/hosting.md, "Where things are"). */
const HOSTED_ROLES = {
  prod: { appRoot: "repositories/afa_olaine", dataDir: "afa_olaine-data", copiesDir: "afa_olaine-backups" },
  test: { appRoot: "repositories/afa_olaine_test", dataDir: "afa_olaine_test-data", copiesDir: "afa_olaine_test-backups" },
};
/** Folders of the other site on the same account: never a target. */
const FOREIGN_FOLDERS = { "FK Olaine": ["repositories/fk_olaine_code", "fk_olaine-data", "fk_olaine-backups"] };

/** Nothing was written. */
export class Refused extends Error {
  constructor(problems) {
    super(problems.join("\n"));
    this.name = "Refused";
    this.problems = problems;
  }
}

/** A copy stopped after it started writing: its own half-written set is gone, older sets and the queues were not
 *  touched; store files it added stay until a later successful copy finds no set referring to them. */
export class CopyFailed extends Error {
  constructor(problems) {
    super(problems.join("\n"));
    this.name = "CopyFailed";
    this.problems = problems;
  }
}

/** Canonical paths of a role. `home` and `cwd` must already be real paths. */
export function rolePaths(role, { home, cwd }) {
  if (role === "local") {
    return {
      role,
      appRoot: cwd,
      database: path.join(cwd, "local.db"),
      uploads: path.join(cwd, "uploads"),
      copies: path.join(cwd, ".local", "backups"),
      linkFreeRoot: cwd,
    };
  }
  const folders = HOSTED_ROLES[role];
  return {
    role,
    appRoot: path.join(home, folders.appRoot),
    database: path.join(home, folders.dataDir, "app.db"),
    uploads: path.join(home, folders.appRoot, "public", "uploads"),
    copies: path.join(home, folders.copiesDir),
    linkFreeRoot: home,
  };
}

/** Which known folder a path falls into, for a refusal that says "this is prod's database" rather than "wrong path". */
function describeOwner(target, home) {
  const owners = [
    ...Object.entries(HOSTED_ROLES).map(([role, folders]) => [`the ${role} site`, Object.values(folders)]),
    ...Object.entries(FOREIGN_FOLDERS),
  ];
  for (const [owner, folders] of owners) {
    if (folders.some((folder) => isInside(target, path.join(home, folder)))) return owner;
  }
  return "no known site";
}

export function isInside(target, folder) {
  const relative = path.relative(folder, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** The first symbolic link on the way from `root` down to `target`, or null. Stops at the first missing part. */
export function findLink(target, root) {
  if (!isInside(target, root)) return `${target} is outside ${root}`;
  let current = root;
  for (const part of path.relative(root, target).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stats;
    try {
      stats = lstatSync(current);
    } catch {
      return null;
    }
    if (stats.isSymbolicLink()) return `${current} is a link`;
  }
  return null;
}

function isLink(file) {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * The file a TURSO_DATABASE_URL names: { path, absolute } or { problem }. Only a plain local file is taken: `file:/abs`,
 * `file:///abs` or a relative `file:x` (absolute false; the development default). The one parser for db-ops and
 * scripts/check-hosting-env.mjs.
 */
export function parseDatabaseUrl(url) {
  if (!url) return { problem: "TURSO_DATABASE_URL is not set." };
  if (!url.startsWith("file:")) return { problem: `TURSO_DATABASE_URL is not a local file (${url.split(":")[0]}:…).` };
  if (url.includes("?")) return { problem: "TURSO_DATABASE_URL has options after '?'; expected a plain file: path." };
  const rest = url.slice("file:".length);
  if (rest.startsWith("//") && !rest.startsWith("///")) {
    return { problem: `TURSO_DATABASE_URL ${url} is not a local path; use file:/<path> or file:///<path>.` };
  }
  return path.isAbsolute(rest) ? { path: path.resolve(rest), absolute: true } : { path: rest, absolute: false };
}

function databasePathFromUrl(url, appRoot) {
  const parsed = parseDatabaseUrl(url);
  return parsed.problem ? parsed : { value: path.resolve(appRoot, parsed.path) };
}

/** Every reason the operation must not run; an empty list means all targets belong to the role. */
export function findTargetProblems(paths, { env, home, operation }) {
  const problems = [];
  const appRootSetting = env.CL_APP_ROOT;
  if (paths.role === "local") {
    if (appRootSetting) problems.push(`Role local, but a hosting environment is active (CL_APP_ROOT=${appRootSetting}).`);
  } else if (appRootSetting !== HOSTED_ROLES[paths.role].appRoot) {
    problems.push(
      `Role ${paths.role} needs the environment of ${HOSTED_ROLES[paths.role].appRoot}; active: ${appRootSetting || "none"}. ` +
        `Run: source ~/nodevenv/${HOSTED_ROLES[paths.role].appRoot}/24/bin/activate`,
    );
  }

  const database = databasePathFromUrl(env.TURSO_DATABASE_URL, paths.appRoot);
  if (database.problem) problems.push(database.problem);
  else if (database.value !== paths.database) {
    problems.push(`The database setting points to ${database.value} (${describeOwner(database.value, home)}); role ${paths.role} uses ${paths.database}.`);
  }
  const uploads = path.resolve(paths.appRoot, env.UPLOADS_DIR || "uploads");
  if (uploads !== paths.uploads) {
    problems.push(`UPLOADS_DIR points to ${uploads} (${describeOwner(uploads, home)}); role ${paths.role} uses ${paths.uploads}.`);
  }

  for (const target of [paths.appRoot, paths.database, paths.uploads, paths.copies]) {
    const link = findLink(target, paths.linkFreeRoot);
    if (link) problems.push(`Links are not allowed on the way to ${target}: ${link}.`);
  }

  if (operation === "install") {
    if (existsSync(paths.database) && !statSync(paths.database).isFile()) problems.push(`${paths.database} is not a file.`);
  } else if (!existsSync(paths.database) || !statSync(paths.database).isFile()) {
    problems.push(`No database file at ${paths.database}.`);
  }
  if (operation === "release" || operation === "return") {
    for (const suffix of ["-journal", "-wal"]) {
      if (existsSync(paths.database + suffix)) problems.push(`${paths.database}${suffix} exists: stop the application first.`);
    }
  }
  if (existsSync(paths.uploads) && !lstatSync(paths.uploads).isDirectory()) problems.push(`${paths.uploads} is not a folder.`);
  return problems;
}

/** SHA-256 and size of a file, read in chunks. */
export function hashFile(file) {
  const hash = createHash("sha256");
  const fd = openSync(file, "r");
  let size = 0;
  try {
    for (let read; (read = readSync(fd, chunk, 0, CHUNK_BYTES, null)) > 0;) {
      hash.update(chunk.subarray(0, read));
      size += read;
    }
  } finally {
    closeSync(fd);
  }
  return { sha256: hash.digest("hex"), size };
}

export function sha256(file) {
  return hashFile(file).sha256;
}

/** Copies `source` to a new file `target` (never an existing one), flushed to disk, and returns the SHA-256 and size
 *  of the bytes actually written: a source that changes meanwhile cannot give the copy a hash it does not have. */
function copyWithHash(source, target, mode) {
  const hash = createHash("sha256");
  let size = 0;
  const input = openSync(source, "r");
  try {
    const output = openSync(target, "wx", mode);
    try {
      for (let read; (read = readSync(input, chunk, 0, CHUNK_BYTES, null)) > 0;) {
        for (let written = 0; written < read;) written += writeSync(output, chunk, written, read - written);
        hash.update(chunk.subarray(0, read));
        size += read;
      }
      fsyncSync(output);
    } finally {
      closeSync(output);
    }
  } finally {
    closeSync(input);
  }
  return { sha256: hash.digest("hex"), size };
}

function flushFile(file) {
  const fd = openSync(file, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function describeFile(file) {
  return { path: file, ...hashFile(file) };
}

/** Name, size and SHA-256 of every photo, relative to the uploads folder; a link inside it is refused. */
function inventoryUploads(uploads) {
  const files = [];
  walkPhotos(uploads, (full) => files.push({ path: path.relative(uploads, full), ...hashFile(full) }));
  return files;
}

/** Calls `visit` for every file under the photos folder in a fixed order; a link inside it is refused. */
function walkPhotos(uploads, visit) {
  if (!existsSync(uploads)) return;
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(folder, entry.name);
      if (entry.isSymbolicLink()) throw new Refused([`Links are not allowed inside the photos folder: ${full}.`]);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) visit(full);
    }
  };
  walk(uploads);
}

function timestamp(now) {
  return now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

function runTar(args) {
  const result = spawnSync("tar", args, { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`tar ${args[0]} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

/** Why the database says a load is running, or null: sync_runs on schema 1.0.0, the job statuses on the old one. A run
 *  older than the loader's write right was cut off (the application was stopped under it) and blocks nothing. */
function findRunningLoad(database, now = Date.now()) {
  for (const table of ["sync_runs", "cron_job_statuses"]) {
    if (!database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) continue;
    const latest = database.prepare(`SELECT max(started_at) AS started FROM ${table} WHERE status = 'running' AND started_at > ?`).get(now - LOAD_RIGHT_MS);
    if (latest.started !== null) {
      return `a load is running (${table} has a row in status 'running'). Wait until it ends; if it was cut off, try again after `
        + `${new Date(Number(latest.started) + LOAD_RIGHT_MS).toISOString()}.`;
    }
  }
  return null;
}

function readOnly(file, read) {
  const database = new DatabaseSync(file, { readOnly: true, timeout: BUSY_TIMEOUT_MS });
  try {
    return read(database);
  } finally {
    database.close();
  }
}

/**
 * Why a database must not become, or be put back from, a set of this kind (the operation that made it); an empty list
 * means it may. A release is always schema 1.0.0; the others may also be the old schema, for a rollback.
 */
export function findDataProblems(file, kind, now = Date.now()) {
  return readOnly(file, (database) => {
    const version = Number(database.prepare("PRAGMA user_version").get().user_version);
    if (kind === "release" && version !== NEW_SCHEMA_VERSION) {
      return [`A release needs schema 1.0.0 (user_version ${NEW_SCHEMA_VERSION}), this database has user_version ${version}.`];
    }
    if (version === OLD_SCHEMA_VERSION) return [];
    if (version !== NEW_SCHEMA_VERSION) return [`Unknown schema: user_version ${version}.`];
    if (!database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sync_runs'").get()) {
      return ["Schema 1.0.0 without the sync_runs table."];
    }
    const running = findRunningLoad(database, now);
    return running ? [`In this database ${running}`] : [];
  });
}

/** Copies the database consistently and checks the copy: integrity, schema version, number of tables. */
function copyDatabase(source, target) {
  const partial = `${target}.partial`;
  const reader = new DatabaseSync(source, { readOnly: true, timeout: BUSY_TIMEOUT_MS });
  try {
    reader.prepare("VACUUM INTO ?").run(partial);
  } finally {
    reader.close();
  }
  renameSync(partial, target);
  const copy = new DatabaseSync(target, { readOnly: true });
  try {
    const integrity = copy.prepare("PRAGMA integrity_check").all().map((row) => row.integrity_check).join("; ");
    if (integrity !== "ok") throw new Error(`The copy failed the integrity check: ${integrity}`);
    return {
      integrity,
      userVersion: Number(copy.prepare("PRAGMA user_version").get().user_version),
      tables: Number(copy.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get().n),
    };
  } finally {
    copy.close();
  }
}

function archiveUploads(uploads, target, expectedFiles) {
  const partial = `${target}.partial`;
  runTar(["-czf", partial, "-C", path.dirname(uploads), path.basename(uploads)]);
  const archived = runTar(["-tzf", partial]).split("\n").filter((line) => line && !line.endsWith("/")).length;
  if (archived !== expectedFiles) throw new Error(`The photo archive has ${archived} files, the folder has ${expectedFiles}.`);
  renameSync(partial, target);
}

function makeReadOnly(folder) {
  for (const name of readdirSync(folder)) chmodSync(path.join(folder, name), 0o400);
  chmodSync(folder, 0o500);
}

/** The copies folder, also one made before its sets held password hashes. */
function ensureCopiesFolder(copies) {
  mkdirSync(copies, { recursive: true, mode: PRIVATE_FOLDER });
  chmodSync(copies, PRIVATE_FOLDER);
}

// ---- The lock ----

function describeLockOwner(owner) {
  return owner ? `${owner.operation} by process ${owner.pid} on ${owner.host}, since ${owner.startedAt}` : "no owner recorded";
}

function readText(file) {
  try {
    return readFileSync(file, "utf8").trim() || null;
  } catch {
    return null;
  }
}

/**
 * What makes a process number mean one process: the machine, its PID namespace (Linux: a cron job and a terminal in
 * different namespaces would see different processes under one number; macOS has no PID namespaces) and, where the
 * system tells it, the boot (after a restart every number is new). null where it cannot be read.
 */
export function processIdentity() {
  let pidNamespace = null;
  if (process.platform === "linux") {
    try {
      pidNamespace = readlinkSync("/proc/self/ns/pid");
    } catch {
      // Unreadable: the lock of this run is never taken over by another.
    }
  } else if (process.platform === "darwin") {
    pidNamespace = "darwin";
  }
  const bootId = process.platform === "linux" ? readText("/proc/sys/kernel/random/boot_id") : null;
  return { host: os.hostname(), pidNamespace, bootId };
}

/**
 * Why a left lock's process is provably gone, or null when it may still run (or that cannot be told): the record is
 * complete, from this machine and PID namespace, and the system has restarted since or has no process of that number.
 */
function lockOwnerGone(owner, me = processIdentity()) {
  if (!owner || !Number.isInteger(owner.pid) || typeof owner.host !== "string" || typeof owner.pidNamespace !== "string") return null;
  if (owner.host !== me.host || owner.pidNamespace !== me.pidNamespace) return null;
  if (owner.bootId && me.bootId && owner.bootId !== me.bootId) return "the system has restarted since";
  try {
    process.kill(owner.pid, 0);
    return null;
  } catch (error) {
    return error.code === "ESRCH" ? "that process no longer runs" : null;
  }
}

/** Why a lock that is kept cannot be taken over, for the refusal. */
function keptLockHint(owner, lock) {
  const me = processIdentity();
  const reason = !owner || !Number.isInteger(owner.pid) || typeof owner.host !== "string" || typeof owner.pidNamespace !== "string"
    ? "It has no full record, so it is not taken over."
    : owner.host !== me.host
      ? `It was taken on ${owner.host}, so it is not taken over from here.`
      : owner.pidNamespace !== me.pidNamespace
        ? "It was taken in another process space, so it is not taken over from here."
        : "Wait until it ends and run again.";
  return `${reason} If ps shows no db-ops running (ps -u "$USER" -o pid,args | grep '[d]b-ops'), it was left behind: rm -r ${lock}`;
}

function readLockOwner(lock) {
  try {
    return JSON.parse(readFileSync(path.join(lock, LOCK_OWNER_FILE), "utf8"));
  } catch {
    // Being written this moment, or left without its record: either way it is held.
    return null;
  }
}

/**
 * Removes a lock whose process is gone. One run at a time does it, under a second lock folder (.lock-breaker): it reads
 * the record again there and removes the lock only when it is still the same left one, so a lock another run has just
 * taken anew is never removed. Returns whether this run removed it. A breaker left by a killed run (its few steps
 * take no time) stops it, loudly.
 */
function breakLeftLock(copies, lock, owner) {
  const breaker = path.join(copies, LOCK_BREAKER_FOLDER);
  try {
    mkdirSync(breaker, { mode: PRIVATE_FOLDER });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    // Another run is removing it this moment, or was cut off doing so.
    if (existsSync(breaker)) {
      throw new Refused([`Another db-ops run is clearing the lock left in ${lock}, or was cut off doing so. Run again; if this repeats and ps shows no db-ops running, rm -r ${breaker}`]);
    }
    return false;
  }
  try {
    const now = readLockOwner(lock);
    if (!now || JSON.stringify(now) !== JSON.stringify(owner) || !lockOwnerGone(now)) return false;
    // Renamed first: a lock folder name is free again at once, and what is left of it is no lock.
    const left = path.join(copies, `${LOCK_FOLDER}-left-${process.pid}`);
    renameSync(lock, left);
    rmSync(left, { recursive: true, force: true });
    return true;
  } finally {
    rmdirSync(breaker);
  }
}

/**
 * Takes the copies folder's one lock (a folder: creating it either succeeds or finds it there). Copies, installs and
 * the verify of a format-2 set take it, so the store is never cleaned under a running install or verify. A second
 * operation is refused, never queued. A lock left by a run that was killed is taken over when its process is provably
 * gone (lockOwnerGone), and `notice` says so; otherwise the refusal names the holder and how to clear it by hand.
 */
export function acquireLock(copies, operation, notice = (line) => console.error(line)) {
  const lock = path.join(copies, LOCK_FOLDER);
  const take = () => {
    try {
      mkdirSync(lock, { mode: PRIVATE_FOLDER });
      return true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      return false;
    }
  };
  if (!take()) {
    const owner = readLockOwner(lock);
    const gone = lockOwnerGone(owner);
    if (!gone) throw new Refused([`Another db-ops operation holds ${lock}: ${describeLockOwner(owner)}. ${keptLockHint(owner, lock)}`]);
    const removed = breakLeftLock(copies, lock, owner);
    // Whoever removed it, the next taker is decided by the one atomic step again.
    if (!take()) {
      const holder = readLockOwner(lock);
      throw new Refused([`Another db-ops operation holds ${lock}: ${describeLockOwner(holder)}. ${keptLockHint(holder, lock)}`]);
    }
    if (removed) notice(`Took over the lock left in ${lock} (${describeLockOwner(owner)}): ${gone}.`);
  }
  writeFileSync(path.join(lock, LOCK_OWNER_FILE), `${JSON.stringify({ pid: process.pid, ...processIdentity(), operation, startedAt: new Date().toISOString() })}\n`, { flag: "wx" });
  return {
    release() {
      rmSync(path.join(lock, LOCK_OWNER_FILE), { force: true });
      rmdirSync(lock);
    },
  };
}

function withLock(copies, operation, work) {
  const lock = acquireLock(copies, operation);
  try {
    return work();
  } finally {
    lock.release();
  }
}

// ---- The photo store ----

function storePath(store, hash) {
  if (!SHA256_HEX.test(hash)) throw new Error(`${JSON.stringify(hash)} is not a SHA-256.`);
  return path.join(store, hash.slice(0, 2), hash);
}

function storeOf(copies) {
  return path.join(copies, PHOTO_STORE);
}

function ensureStore(store) {
  for (const folder of [store, path.join(store, STORE_INCOMING)]) {
    mkdirSync(folder, { recursive: true, mode: PRIVATE_FOLDER });
    const stats = lstatSync(folder);
    if (stats.isSymbolicLink() || !stats.isDirectory()) throw new Error(`${folder} must be a folder, not a link.`);
  }
}

/**
 * Puts one photo into the store unless the store has its content already, and returns its inventory entry, or null
 * when the file disappeared meanwhile. An existing store file is never overwritten: one of another size is damaged
 * and stops the copy. A store file that is already there is checked by its size only (verify reads it in full).
 */
function storePhoto({ full, uploads, store, incoming }) {
  let source;
  try {
    source = hashFile(full);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  const entry = (found, added) => ({ path: path.relative(uploads, full), size: found.size, sha256: found.sha256, added });
  const checkExisting = (target, size) => {
    const actual = statSync(target).size;
    if (actual !== size) {
      throw new Error(`The store file ${target} has ${actual} bytes, its content has ${size}: it is damaged. verify names the copies that need it; nothing was overwritten.`);
    }
  };
  const known = storePath(store, source.sha256);
  if (existsSync(known)) {
    checkExisting(known, source.size);
    return entry(source, false);
  }
  const temporary = path.join(incoming, `${process.pid}-${source.sha256}`);
  let written;
  try {
    written = copyWithHash(full, temporary, STORE_FILE);
  } catch (error) {
    rmSync(temporary, { force: true });
    if (error.code === "ENOENT" && !existsSync(full)) return null;
    throw error;
  }
  // The name is the hash of what was written, whatever happened to the source in between.
  const target = storePath(store, written.sha256);
  mkdirSync(path.dirname(target), { recursive: true, mode: PRIVATE_FOLDER });
  if (existsSync(target)) {
    rmSync(temporary);
    checkExisting(target, written.size);
    return entry(written, false);
  }
  chmodSync(temporary, STORE_FILE);
  renameSync(temporary, target);
  return entry(written, true);
}

/** The addresses /uploads/… the database refers to (schema 1.0.0 keeps them in photos.url). */
function readPhotoReferences(databaseFile) {
  return readOnly(databaseFile, (database) => {
    if (!database.prepare("SELECT 1 FROM pragma_table_info('photos') WHERE name = 'url'").get()) return [];
    return database.prepare("SELECT DISTINCT url FROM photos WHERE url LIKE '/uploads/%' ORDER BY url").all().map((row) => row.url);
  });
}

/**
 * Removes store files no kept set refers to. A set is any folder of the copies folder with a manifest of format 2,
 * whatever its name. When one cannot be read, nothing is removed and the problem is returned instead.
 */
function collectStore(copies) {
  const referenced = new Set();
  for (const entry of readdirSync(copies, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === PHOTO_STORE) continue;
    const manifestFile = path.join(copies, entry.name, "manifest.json");
    if (!existsSync(manifestFile)) {
      if (QUEUE_SET_NAME.test(entry.name)) return { removed: [], problem: `${entry.name} has no manifest.json.` };
      continue;
    }
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
    } catch (error) {
      return { removed: [], problem: `${entry.name}/manifest.json cannot be read: ${error.message}` };
    }
    if (manifest.format !== STORE_FORMAT_VERSION) {
      if (QUEUE_SET_NAME.test(entry.name)) return { removed: [], problem: `${entry.name} has manifest format ${manifest.format}.` };
      continue;
    }
    const files = manifest.source?.uploads?.files;
    if (!Array.isArray(files) || files.some((file) => !SHA256_HEX.test(file?.sha256))) {
      return { removed: [], problem: `${entry.name}/manifest.json has no valid photo list.` };
    }
    for (const file of files) referenced.add(file.sha256);
  }
  const store = storeOf(copies);
  const removed = [];
  if (!existsSync(store)) return { removed, problem: null };
  for (const folder of readdirSync(store).filter((name) => STORE_FOLDER_NAME.test(name)).sort()) {
    for (const name of readdirSync(path.join(store, folder)).sort()) {
      if (!SHA256_HEX.test(name) || !name.startsWith(folder) || referenced.has(name)) continue;
      rmSync(path.join(store, folder, name));
      removed.push(path.join(store, folder, name));
    }
  }
  return { removed, problem: null };
}

/** What an interrupted run left: its half-written set and store files under a temporary name. Under the lock nothing
 *  writes them, and neither is a copy. */
function removeLeftovers(copies) {
  const removed = [];
  for (const entry of readdirSync(copies, { withFileTypes: true })) {
    if (entry.isDirectory() && PARTIAL_SET_NAME.test(entry.name)) {
      rmSync(path.join(copies, entry.name), { recursive: true, force: true });
      removed.push(path.join(copies, entry.name));
    }
  }
  const incoming = path.join(storeOf(copies), STORE_INCOMING);
  if (existsSync(incoming) && lstatSync(incoming).isDirectory()) {
    for (const name of readdirSync(incoming)) {
      rmSync(path.join(incoming, name), { force: true });
      removed.push(path.join(incoming, name));
    }
  }
  return removed;
}

/** The sets of one queue, newest first: strict names, real folders only. */
function queueSets(copies, queue) {
  const pattern = new RegExp(`^${queue}-\\d{8}-\\d{6}$`);
  return readdirSync(copies)
    .filter((name) => pattern.test(name))
    .filter((name) => {
      const stats = lstatSync(path.join(copies, name));
      return stats.isDirectory() && !stats.isSymbolicLink();
    })
    .sort()
    .reverse();
}

/** Runs only after a new set of this queue is complete; touches no other queue, no snapshot, no backup- set. */
function rotateQueue(copies, queue) {
  const removed = queueSets(copies, queue).slice(KEEP_COPIES[queue]).map((name) => path.join(copies, name));
  for (const folder of removed) rmSync(folder, { recursive: true });
  return removed;
}

/** The role's canonical paths, refusing an unknown role and a local run outside the project folder. */
export function resolveRole(role, home, cwd) {
  if (role !== "local" && !HOSTED_ROLES[role]) throw new Refused([`Unknown role "${role}". Use: prod, test, local.`]);
  const realHome = realpathSync(home);
  const realCwd = realpathSync(cwd);
  if (role === "local") {
    const manifest = path.join(realCwd, "package.json");
    const name = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")).name : null;
    if (name !== LOCAL_PACKAGE_NAME) throw new Refused([`Role local runs in the project folder (${LOCAL_PACKAGE_NAME}); this is ${realCwd}.`]);
  }
  return { paths: rolePaths(role, { home: realHome, cwd: realCwd }), realHome };
}

/** Runs one operation for a role. Throws Refused (nothing written), CopyFailed (the copy stopped after it started
 *  writing; older sets untouched) or returns the report. `afterDatabaseCopy` is for tests: it runs between the
 *  database copy and the photo inventory. */
export function runOperation({ operation, role, env = process.env, home = os.homedir(), cwd = process.cwd(), now = new Date(), afterDatabaseCopy = () => {} }) {
  if (!OPERATIONS.includes(operation)) throw new Refused([`Unknown operation "${operation}". Use: ${OPERATIONS.join(", ")}.`]);
  const { paths, realHome } = resolveRole(role, home, cwd);
  const problems = findTargetProblems(paths, { env, home: realHome, operation });
  // Every copy is something a site may be installed from, so it must be fit for that.
  if (problems.length === 0) problems.push(...findDataProblems(paths.database, operation));
  // A link inside the photos folder is refused before the first write; the photos are read later, under the lock.
  if (problems.length === 0) walkPhotos(paths.uploads, () => {});
  const unfinished = existsSync(paths.copies) ? unfinishedInstall(paths.copies, paths.role) : null;
  if (unfinished) problems.push(`${unfinished} No copy is made of a half-installed site.`);
  if (problems.length > 0) throw new Refused(problems);

  // All checks passed: the first write is the copies folder itself.
  ensureCopiesFolder(paths.copies);
  return withLock(paths.copies, operation, () => {
    if (!SNAPSHOT_KINDS.includes(operation)) return makeQueueCopy({ queue: QUEUE_OF_OPERATION[operation], role, now, paths, afterDatabaseCopy });
    const photos = inventoryUploads(paths.uploads);
    const setFolder = path.join(paths.copies, `${operation}-${timestamp(now)}`);
    if (existsSync(setFolder) || isLink(setFolder)) throw new Refused([`${setFolder} already exists; it is never replaced. Run again in a second.`]);
    mkdirSync(setFolder, PRIVATE_FOLDER); // not recursive: an existing set with this name is never reused
    try {
      return writeSnapshot({ operation, role, now, paths, photos, setFolder });
    } catch (error) {
      rmSync(setFolder, { recursive: true, force: true });
      throw error;
    }
  });
}

function makeQueueCopy({ queue, role, now, paths, afterDatabaseCopy }) {
  const name = `${queue}-${timestamp(now)}`;
  const finalFolder = path.join(paths.copies, name);
  if (existsSync(finalFolder) || isLink(finalFolder)) throw new Refused([`${finalFolder} already exists; it is never replaced. Run again in a second.`]);
  const leftovers = removeLeftovers(paths.copies);
  const partial = path.join(paths.copies, `${PARTIAL_PREFIX}${name}`);
  let manifest;
  try {
    manifest = writeQueueSet({ queue, role, now, paths, partial, name, afterDatabaseCopy });
    renameSync(partial, finalFolder);
    flushFile(paths.copies);
  } catch (error) {
    // A half-written set must not count as a copy or push complete ones out of their queue.
    rmSync(partial, { recursive: true, force: true });
    throw error instanceof CopyFailed ? error : new CopyFailed(error instanceof Refused ? error.problems : [error.message]);
  }

  // The new set is complete: only now may anything be removed.
  const monthly = queue === "nightly" ? makeMonthly(paths.copies, manifest) : undefined;
  const removed = [...rotateQueue(paths.copies, queue), ...(monthly ? rotateQueue(paths.copies, "monthly") : [])];
  return { ...manifest, monthly, removed, leftovers, store: collectStore(paths.copies) };
}

function writeQueueSet({ queue, role, now, paths, partial, name, afterDatabaseCopy }) {
  mkdirSync(partial, PRIVATE_FOLDER);
  const sourceDatabase = describeFile(paths.database);
  const databaseCopy = path.join(partial, "app.db");
  const databaseCheck = copyDatabase(paths.database, databaseCopy);
  chmodSync(databaseCopy, PRIVATE_FILE);
  flushFile(databaseCopy);
  // The site runs during a copy: a load may have started after the check of the source.
  const copyProblems = findDataProblems(databaseCopy, queue);
  if (copyProblems.length > 0) throw new CopyFailed(copyProblems);
  afterDatabaseCopy();

  // The photos are listed after the database copy, so every photo the copy refers to was saved before.
  const store = storeOf(paths.copies);
  ensureStore(store);
  const incoming = path.join(store, STORE_INCOMING);
  const files = [];
  let added = 0;
  let bytes = 0;
  walkPhotos(paths.uploads, (full) => {
    // Half a cleaned photo that a cut-off clean-up of shooting places left (scripts/photo-location.mjs): not a photo.
    if (path.basename(full) === CLEANING_LEFTOVER) return;
    const stored = storePhoto({ full, uploads: paths.uploads, store, incoming });
    if (!stored) return;
    const { added: isNew, ...file } = stored;
    files.push(file);
    bytes += file.size;
    if (isNew) added += 1;
  });
  const listed = new Set(files.map((file) => file.path.split(path.sep).join("/")));
  const missing = readPhotoReferences(databaseCopy).filter((url) => !listed.has(url.slice("/uploads/".length)));
  if (missing.length > 0) {
    throw new CopyFailed(missing.map((url) => `The database copy refers to ${url}, which has no file in the photos folder.`));
  }

  const manifest = {
    format: STORE_FORMAT_VERSION,
    operation: queue,
    role,
    createdAt: now.toISOString(),
    set: name,
    // The source of a live database changes between reads and VACUUM rewrites pages: its hash is an observation;
    // the copy's hash is what later steps check.
    source: { database: sourceDatabase, uploads: { path: paths.uploads, files } },
    copy: {
      database: { file: "app.db", ...hashFile(databaseCopy), ...databaseCheck },
      photos: { store: PHOTO_STORE, files: files.length, bytes, added },
    },
  };
  const manifestFile = path.join(partial, "manifest.json");
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx", mode: PRIVATE_FILE });
  chmodSync(manifestFile, PRIVATE_FILE);
  flushFile(manifestFile);
  return manifest;
}

/** The first successful nightly of a (UTC) month is kept as that month's copy too: its own app.db and record, the
 *  same store files. Returns { set } of the new monthly, or null when the month has one. */
function makeMonthly(copies, nightly) {
  const stamp = setStamp(nightly.set);
  if (queueSets(copies, "monthly").some((name) => setStamp(name).startsWith(stamp.slice(0, 6)))) return null;
  const name = `monthly-${stamp}`;
  const partial = path.join(copies, `${PARTIAL_PREFIX}${name}`);
  try {
    mkdirSync(partial, PRIVATE_FOLDER);
    const copied = copyWithHash(path.join(copies, nightly.set, "app.db"), path.join(partial, "app.db"), PRIVATE_FILE);
    if (copied.sha256 !== nightly.copy.database.sha256) throw new Error(`the copy of ${nightly.set}/app.db does not match its record`);
    const manifestFile = path.join(partial, "manifest.json");
    writeFileSync(manifestFile, `${JSON.stringify({ ...nightly, operation: "monthly", set: name, madeFrom: nightly.set }, null, 2)}\n`, { flag: "wx", mode: PRIVATE_FILE });
    flushFile(manifestFile);
    renameSync(partial, path.join(copies, name));
    return { set: name };
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    throw new CopyFailed([`${nightly.set} is complete, but its monthly copy failed: ${error.message}`]);
  }
}

/** A snapshot (format 1): app.db and the photos in one uploads.tar.gz, read-only. */
function writeSnapshot({ operation, role, now, paths, photos, setFolder }) {
  const targets = [setFolder];

  const sourceDatabase = describeFile(paths.database);
  const databaseCopy = path.join(setFolder, "app.db");
  const databaseCheck = copyDatabase(paths.database, databaseCopy);
  targets.push(databaseCopy);
  // Prod's T0 is taken from the running site: a load may have started after the check of the source.
  const copyProblems = findDataProblems(databaseCopy, operation);
  if (copyProblems.length > 0) throw new Refused(copyProblems);

  let archive = null;
  if (existsSync(paths.uploads)) {
    const archiveFile = path.join(setFolder, "uploads.tar.gz");
    archiveUploads(paths.uploads, archiveFile, photos.length);
    targets.push(archiveFile);
    archive = { file: "uploads.tar.gz", ...hashFile(archiveFile), files: photos.length };
  }

  const manifestFile = path.join(setFolder, "manifest.json");
  targets.push(manifestFile);
  const manifest = {
    format: FORMAT_VERSION,
    operation,
    role,
    createdAt: now.toISOString(),
    set: path.basename(setFolder),
    // The source of a live database changes between reads and VACUUM rewrites pages: its hash is an observation;
    // the copy's hash is what later steps check.
    source: { database: sourceDatabase, uploads: { path: paths.uploads, files: photos } },
    copy: { database: { file: "app.db", ...describeFile(databaseCopy), ...databaseCheck }, uploads: archive },
    targets,
  };
  delete manifest.copy.database.path;
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
  // VACUUM INTO and tar create their files with the shell's default permissions.
  for (const file of targets.slice(1)) chmodSync(file, PRIVATE_FILE);

  makeReadOnly(setFolder);
  return { ...manifest, removed: [] };
}

/** Differences between a set folder and its manifest (for format 2 also every store file it needs, by its full hash);
 *  an empty list means the set is intact. Reads only and takes no lock; the command line's verify takes it. */
export function verifySet(setFolder) {
  const name = path.basename(setFolder);
  const manifestFile = path.join(setFolder, "manifest.json");
  if (!SET_NAME.test(name)) return [`${setFolder} is not a set folder (manual-, nightly-, monthly-, backup-, t0-, release-, return-).`];
  if (!existsSync(manifestFile)) return [`No manifest.json in ${setFolder}.`];
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  } catch (error) {
    return [`manifest.json cannot be read: ${error.message}`];
  }
  if (manifest.format !== FORMAT_VERSION && manifest.format !== STORE_FORMAT_VERSION) return [`Unknown manifest format ${manifest.format}.`];
  if (manifest.format === FORMAT_VERSION && !FORMAT_1_SET_NAME.test(name)) return [`${name} holds a set of format 1, which only backup-, t0-, release- and return- folders hold.`];
  if (manifest.format === STORE_FORMAT_VERSION && !QUEUE_SET_NAME.test(name)) return [`${name} holds a set of format 2, which only manual-, nightly- and monthly- folders hold.`];
  const expected = [manifest.copy?.database, manifest.format === FORMAT_VERSION ? manifest.copy?.uploads : null].filter(Boolean);
  const problems = [];
  for (const item of expected) {
    const file = path.join(setFolder, item.file);
    if (!existsSync(file)) {
      problems.push(`Missing ${item.file}.`);
      continue;
    }
    const found = hashFile(file);
    if (found.sha256 !== item.sha256 || found.size !== item.size) problems.push(`${item.file} does not match its manifest.`);
  }
  const extra = readdirSync(setFolder).filter((entry) => entry !== "manifest.json" && !expected.some((item) => item.file === entry));
  if (extra.length > 0) problems.push(`Unexpected files: ${extra.join(", ")}.`);
  if (manifest.format === STORE_FORMAT_VERSION) problems.push(...verifyStoreFiles(path.dirname(setFolder), manifest));
  return problems;
}

/** Every store file a format-2 set needs: present, of its size and of its hash, read in full. */
function verifyStoreFiles(copies, manifest) {
  const files = manifest.source?.uploads?.files;
  if (manifest.copy?.photos?.store !== PHOTO_STORE || !Array.isArray(files)) return ["The manifest has no photo list in the store."];
  const byHash = new Map();
  for (const file of files) {
    if (!SHA256_HEX.test(file?.sha256)) return [`The photo ${file?.path} has no valid SHA-256 in the manifest.`];
    byHash.set(file.sha256, [...(byHash.get(file.sha256) ?? []), file]);
  }
  const store = storeOf(copies);
  const problems = [];
  for (const [hash, users] of byHash) {
    const target = storePath(store, hash);
    const shown = path.relative(copies, target);
    const photos = users.map((file) => file.path).join(", ");
    if (!existsSync(target)) {
      problems.push(`${shown} is missing (${photos}).`);
      continue;
    }
    const found = hashFile(target);
    if (users.some((file) => file.size !== found.size)) problems.push(`${shown} has ${found.size} bytes, the manifest says ${users[0].size} (${photos}).`);
    else if (found.sha256 !== hash) problems.push(`${shown} does not match its name: it is damaged (${photos}).`);
  }
  return problems;
}

/** Written into the role's copies folder while a set is installed; later steps refuse to run until it says complete. */
export const INSTALL_STATE_FILE = "install-state.json";

/** Command lines of the account's processes; a running site shows as "Passenger NodeApp: <application folder>". */
export function listProcesses() {
  return listProcessEntries().map((entry) => entry.args);
}

/** The same processes with their numbers: [{ pid, args }]. */
export function listProcessEntries() {
  const result = spawnSync("ps", ["-u", os.userInfo().username, "-o", "pid=,args="], { encoding: "utf8" });
  if (result.error || result.status !== 0) throw new Error(`ps failed: ${result.error?.message ?? result.stderr.trim()}`);
  return result.stdout.split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(.+)$/.exec(line);
    return match ? [{ pid: Number(match[1]), args: match[2].trim() }] : [];
  });
}

/** Sets one site may take from the other: prod's T0 goes to the test site, the test site's release goes to prod. */
const CROSS_SITE_SETS = { test: { from: "prod", kind: "t0" }, prod: { from: "test", kind: "release" } };

/** Whether a process line is Passenger running this application folder (a trailing slash or a link is allowed). */
export function isRunningApp(line, appRoot) {
  const match = /^Passenger NodeApp:\s+(.+?)\/*$/.exec(line.trim());
  if (!match) return false;
  const running = existsSync(match[1]) ? realpathSync(match[1]) : match[1];
  return running === appRoot;
}

/** Where a set may come from: any set the role made itself; from the other site only CROSS_SITE_SETS. The set's own
 *  record must say the same, so a set copied into another site's folder is refused too. */
function findSourceProblems(setFolder, paths, realHome) {
  if (!existsSync(setFolder)) return [`No set folder at ${setFolder}.`];
  const realSet = realpathSync(setFolder);
  const name = path.basename(realSet);
  if (!SET_NAME.test(name)) return [`${realSet} is not a set folder (manual-, nightly-, monthly-, backup-, t0-, release-, return-).`];
  const manifestFile = path.join(realSet, "manifest.json");
  const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, "utf8")) : {};
  if (path.dirname(realSet) === paths.copies) {
    if (manifest.role !== paths.role || manifest.source?.database?.path !== paths.database) {
      return [`${name} was made for ${manifest.role ?? "an unknown site"} from ${manifest.source?.database?.path ?? "an unknown database"}, not from ${paths.database}.`];
    }
    return [];
  }
  const allowed = CROSS_SITE_SETS[paths.role];
  if (allowed && path.dirname(realSet) === path.join(realHome, HOSTED_ROLES[allowed.from].copiesDir)) {
    if (!name.startsWith(`${allowed.kind}-`)) return [`From the ${allowed.from} site only ${allowed.kind}- snapshots may be installed on ${paths.role}; ${name} is not one.`];
    const expectedDatabase = rolePaths(allowed.from, { home: realHome, cwd: realHome }).database;
    if (manifest.role !== allowed.from || manifest.source?.database?.path !== expectedDatabase) {
      return [`${name} in the ${allowed.from} copies was made for ${manifest.role ?? "an unknown site"}, not by the ${allowed.from} site.`];
    }
    return [];
  }
  return [`${realSet} is not a set this site may install (${describeOwner(realSet, realHome)}).`];
}

/** Photos of the set that would land behind a link or over a file with other content: never written. */
function findPhotoConflicts(files, uploads) {
  const problems = [];
  for (const file of files) {
    const target = path.join(uploads, file.path);
    const link = findLink(target, uploads);
    if (link) problems.push(`Links are not allowed on the way to ${target}: ${link}.`);
    else if (existsSync(target) && sha256(target) !== file.sha256) problems.push(`${target} exists with other content; it is never overwritten.`);
  }
  return problems;
}

function writeInstallState(paths, state) {
  ensureCopiesFolder(paths.copies);
  const file = path.join(paths.copies, INSTALL_STATE_FILE);
  writeFileSync(`${file}.partial`, `${JSON.stringify({ format: FORMAT_VERSION, ...state }, null, 2)}\n`);
  renameSync(`${file}.partial`, file);
}

/** Puts a photo from the store in place under a temporary name first; what was written must have the expected hash. */
function installFromStore(source, target, expectedSha256) {
  mkdirSync(path.dirname(target), { recursive: true });
  const partial = `${target}.installing`;
  rmSync(partial, { force: true });
  const written = copyWithHash(source, partial, PHOTO_FILE);
  if (written.sha256 !== expectedSha256) {
    rmSync(partial, { force: true });
    throw new Error(`${source} gave content other than its name; ${target} was not written.`);
  }
  chmodSync(partial, PHOTO_FILE);
  renameSync(partial, target);
}

function copyThroughTemporaryName(source, target, mode) {
  mkdirSync(path.dirname(target), { recursive: true });
  const partial = `${target}.installing`;
  rmSync(partial, { force: true });
  copyFileSync(source, partial);
  // A snapshot's files are read-only and a copy keeps that; the site must be able to write to what is installed.
  chmodSync(partial, mode);
  renameSync(partial, target);
}

/** What does not match the installed set: database, its photo links and the photos of the inventory. */
function findInstallProblems(paths, manifest) {
  const problems = [];
  if (!existsSync(paths.database)) return [`No database at ${paths.database}.`];
  if (sha256(paths.database) !== manifest.copy.database.sha256) problems.push("The installed database differs from the set.");
  const database = new DatabaseSync(paths.database, { readOnly: true });
  try {
    const integrity = database.prepare("PRAGMA integrity_check").all().map((row) => row.integrity_check).join("; ");
    if (integrity !== "ok") problems.push(`Integrity check: ${integrity}`);
    const userVersion = Number(database.prepare("PRAGMA user_version").get().user_version);
    if (userVersion !== manifest.copy.database.userVersion) problems.push(`Schema version ${userVersion}, the set has ${manifest.copy.database.userVersion}.`);
    const tables = Number(database.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get().n);
    if (tables !== manifest.copy.database.tables) problems.push(`${tables} tables, the set has ${manifest.copy.database.tables}.`);
    // Schema 1.0.0 keeps photo addresses in one table: each must open a file of this site.
    const hasPhotos = database.prepare("SELECT 1 FROM pragma_table_info('photos') WHERE name = 'url'").get();
    if (!hasPhotos && userVersion === 1) problems.push("Schema 1.0.0 without photos.url.");
    if (hasPhotos) {
      for (const { url } of database.prepare("SELECT url FROM photos WHERE url LIKE '/uploads/%'").all()) {
        if (!existsSync(path.join(paths.uploads, url.slice("/uploads/".length)))) problems.push(`Photo ${url} has no file.`);
      }
    }
  } finally {
    database.close();
  }
  for (const file of manifest.source.uploads.files) {
    const target = path.join(paths.uploads, file.path);
    if (!existsSync(target)) problems.push(`Missing photo ${file.path}.`);
    else if (sha256(target) !== file.sha256) problems.push(`Photo ${file.path} differs from the set.`);
  }
  return problems;
}

/**
 * Installs a set (a snapshot, or the return point for a rollback) as the role's database and photos, with the
 * application stopped. Throws Refused when nothing was written; any later failure leaves install-state.json at
 * "started", which check-install reports.
 */
export function installSet({ setFolder, role, expectSha256, appStopped = false, lingeringPid = null, env = process.env, home = os.homedir(), cwd = process.cwd(), now = new Date(), processes = listProcesses, processEntries = listProcessEntries }) {
  const { paths, realHome } = resolveRole(role, home, cwd);
  const problems = findTargetProblems(paths, { env, home: realHome, operation: "install" });
  if (!appStopped) problems.push("Stop the application in Setup Node.js App, then run again with --app-stopped.");
  let lingering = null;
  if (paths.role !== "local" && processes().some((line) => isRunningApp(line, paths.appRoot))) {
    if (lingeringPid === null) {
      problems.push(`The application ${paths.appRoot} is still running (ps). Stop it in Setup Node.js App first.`);
    } else {
      const running = processEntries().filter((entry) => isRunningApp(entry.args, paths.appRoot));
      if (running.length === 0 || running.some((entry) => entry.pid !== lingeringPid)) {
        problems.push(`--lingering-pid ${lingeringPid} does not match the processes of ${paths.appRoot} (found: ${running.map((entry) => entry.pid).join(", ") || "none"}).`);
      } else {
        lingering = lingeringPid;
      }
    }
  }
  if (lingering !== null && existsSync(paths.database)) {
    const running = readOnly(paths.database, (database) => findRunningLoad(database));
    if (running) problems.push(`--lingering-pid: in the live database ${paths.database} ${running}`);
  }
  const sourceProblems = findSourceProblems(path.resolve(cwd, setFolder ?? ""), paths, realHome);
  problems.push(...sourceProblems);
  if (problems.length > 0) throw new Refused(problems);

  // The lock keeps a copy (and its clean-up of the store) from running while the set is checked and put in place.
  ensureCopiesFolder(paths.copies);
  return withLock(paths.copies, "install", () => installLocked({ setFolder, paths, cwd, expectSha256, now, lingering }));
}

function installLocked({ setFolder, paths, cwd, expectSha256, now, lingering }) {
  const realSet = realpathSync(path.resolve(cwd, setFolder));
  // Format 2: every store file the set needs is read in full here, before anything is replaced.
  const setProblems = verifySet(realSet);
  if (setProblems.length > 0) throw new Refused(setProblems.map((problem) => `The set is damaged: ${problem}`));
  const manifest = JSON.parse(readFileSync(path.join(realSet, "manifest.json"), "utf8"));
  if (!expectSha256) throw new Refused(["Give --expect with the database SHA-256 that the command printed when this set was made (copy.database.sha256 in its report)."]);
  if (manifest.copy.database.sha256 !== expectSha256) throw new Refused([`The set's database hash ${manifest.copy.database.sha256} is not the expected ${expectSha256}.`]);
  // The folder's name decides what may travel to another site, so a release by its name is held to a release's checks.
  const kind = path.basename(realSet).startsWith("release-") ? "release" : manifest.operation;
  const dataProblems = findDataProblems(path.join(realSet, "app.db"), kind);
  if (dataProblems.length > 0) throw new Refused(dataProblems);
  const conflicts = findPhotoConflicts(manifest.source.uploads.files, paths.uploads);
  if (conflicts.length > 0) throw new Refused(conflicts);

  // All checks passed. From here on the state file tells an interrupted installation from a finished one.
  writeInstallState(paths, { role: paths.role, set: realSet, status: "started", startedAt: now.toISOString() });

  // A newer database's -journal/-wal/-shm would be replayed onto the installed file, so they go first.
  const removedServiceFiles = [];
  for (const suffix of ["-journal", "-wal", "-shm"]) {
    if (existsSync(paths.database + suffix)) {
      rmSync(paths.database + suffix);
      removedServiceFiles.push(paths.database + suffix);
    }
  }
  copyThroughTemporaryName(path.join(realSet, "app.db"), paths.database, PRIVATE_FILE);

  let copied = 0;
  let skipped = 0;
  if (manifest.format === STORE_FORMAT_VERSION) {
    const store = storeOf(path.dirname(realSet));
    for (const file of manifest.source.uploads.files) {
      const target = path.join(paths.uploads, file.path);
      if (existsSync(target)) {
        skipped += 1;
        continue;
      }
      installFromStore(storePath(store, file.sha256), target, file.sha256);
      copied += 1;
    }
  } else if (manifest.copy.uploads) {
    // Under the lock no other install unpacks here: what is left is a killed install's, a whole photo tree.
    for (const entry of readdirSync(paths.copies, { withFileTypes: true })) {
      if (entry.isDirectory() && INSTALL_UNPACK_NAME.test(entry.name)) rmSync(path.join(paths.copies, entry.name), { recursive: true, force: true });
    }
    const unpacked = mkdtempSync(path.join(paths.copies, "install-"));
    try {
      runTar(["-xzf", path.join(realSet, manifest.copy.uploads.file), "-C", unpacked]);
      const unpackedRoot = path.join(unpacked, path.basename(manifest.source.uploads.path));
      for (const file of manifest.source.uploads.files) {
        const source = path.join(unpackedRoot, file.path);
        if (sha256(source) !== file.sha256) throw new Error(`Photo ${file.path} in the archive differs from the inventory.`);
        const target = path.join(paths.uploads, file.path);
        if (existsSync(target)) {
          skipped += 1;
          continue;
        }
        copyThroughTemporaryName(source, target, PHOTO_FILE);
        copied += 1;
      }
    } finally {
      rmSync(unpacked, { recursive: true, force: true });
    }
  }

  const installProblems = findInstallProblems(paths, manifest);
  if (installProblems.length > 0) throw new Error(`Installed, but the result does not match the set:\n${installProblems.join("\n")}`);
  writeInstallState(paths, { role: paths.role, set: realSet, status: "complete", startedAt: now.toISOString(), finishedAt: new Date().toISOString() });
  return {
    role: paths.role,
    set: realSet,
    database: { path: paths.database, sha256: manifest.copy.database.sha256 },
    removedServiceFiles,
    photos: { path: paths.uploads, copied, alreadyPresent: skipped },
    state: path.join(paths.copies, INSTALL_STATE_FILE),
    ...(lingering === null ? {} : { lingeringProcess: { pid: lingering, notice: LINGERING_NOTICE } }),
  };
}

const LINGERING_NOTICE = "The idle process of the application is not replaced by the install and may still hold the old database file. Before Start App: send it `kill -TERM <pid>`, then check with ps that the application now has a different process number (Passenger starts a new one, which reads the installed database). Press Start App only after that: a process with the old number would serve the replaced file and its saves would be lost.";

/** Whether the last installation for the role finished and still matches its set; an empty list means it does. */
export function checkInstall({ role, home = os.homedir(), cwd = process.cwd() }) {
  const { paths } = resolveRole(role, home, cwd);
  const stateFile = path.join(paths.copies, INSTALL_STATE_FILE);
  if (!existsSync(stateFile)) return [`No installation recorded in ${stateFile}.`];
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  const problems = state.status === "complete" ? [] : [`The installation of ${state.set} did not finish (status ${state.status}).`];
  const manifestFile = path.join(state.set, "manifest.json");
  if (!existsSync(manifestFile)) return [...problems, `The installed set ${state.set} is gone.`];
  return [...problems, ...findInstallProblems(paths, JSON.parse(readFileSync(manifestFile, "utf8")))];
}

/** What the old site's background jobs may change after T0 (league-sync, club-logos, top-scorers-sync, the cron
 *  routes): everything else that differs is a manual edit that the prepared database would lose. */
const FREE_TABLES = new Set(["cron_job_statuses", "admin_login_limits"]);
const SEQUENCE_TABLES_ALLOWED = new Set(["games", "club_logos", "club_logo_names"]);
const LFF_ADDRESS = /^https?:\/\/(www\.)?lff\.lv\//;
const LFF_SCORE_COLUMNS = new Set(["home_score", "away_score"]);

function readValue(value) {
  return value instanceof Uint8Array ? `blob:${Buffer.from(value).toString("hex")}` : value;
}

/** Rows of every table by key (the primary key, or rowid without one), and each table's columns. */
function readDatabase(file) {
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = new Map();
    const names = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => row.name);
    for (const name of names) {
      const info = database.prepare("SELECT name, pk FROM pragma_table_info(?) ORDER BY cid").all(name);
      const columns = info.map((column) => column.name);
      const keyColumns = name === "sqlite_sequence" ? ["name"] : info.filter((column) => column.pk > 0).sort((a, b) => a.pk - b.pk).map((column) => column.name);
      const quoted = `"${name.replaceAll('"', '""')}"`;
      const rows = new Map();
      for (const row of database.prepare(`SELECT rowid AS "__rowid", * FROM ${quoted}`).all()) {
        const values = Object.fromEntries(columns.map((column) => [column, readValue(row[column])]));
        const key = keyColumns.length > 0 ? keyColumns.map((column) => values[column]) : [row.__rowid];
        rows.set(JSON.stringify(key), values);
      }
      tables.set(name, { columns, rows });
    }
    return tables;
  } finally {
    database.close();
  }
}

function changedColumns(before, after) {
  return Object.keys(after).filter((column) => JSON.stringify(before[column]) !== JSON.stringify(after[column]));
}

/** "allowed" with the reason, or "stop" with the reason, for one differing row. */
function judgeRow(table, change, before, after, columns, allowedLogoIds) {
  if (FREE_TABLES.has(table)) return ["allowed", "written by the background jobs"];
  if (table === "sqlite_sequence") {
    const owner = (after ?? before).name;
    return SEQUENCE_TABLES_ALLOWED.has(owner) ? ["allowed", `row counter of ${owner}`] : ["stop", `row counter of ${owner} changed`];
  }
  if (table === "games") {
    if (change === "added" && after.source === "lff") return ["allowed", "new LFF game"];
    if (change === "changed" && before.source === "lff" && after.source === "lff" && columns.every((column) => LFF_SCORE_COLUMNS.has(column))) {
      return ["allowed", "LFF score"];
    }
    return ["stop", change === "removed" ? "game deleted" : `game ${change} by hand (source ${(after ?? before).source})`];
  }
  if (table === "player_teams") {
    if (change === "changed" && columns.length === 1 && columns[0] === "goals") return ["allowed", "goals of the same player and team"];
    return ["stop", change === "removed" ? "player removed from the team" : `player and team ${change}`];
  }
  if (table === "club_logos" && change === "added" && LFF_ADDRESS.test(after.logo_url)) return ["allowed", "opponent logo from LFF"];
  if (table === "club_logo_names" && change === "added" && allowedLogoIds.has(after.club_logo_id)) return ["allowed", "name of a new LFF logo"];
  return ["stop", `${change} by hand`];
}

/**
 * Compares a later set of a site (the return point taken in the window) with its T0 snapshot, row by row and photo by
 * photo. Returns every difference with its verdict; any "stop" means a manual change the prepared database lacks.
 */
export function compareWithT0(t0Folder, laterFolder) {
  for (const [label, folder] of [["T0", t0Folder], ["later", laterFolder]]) {
    const problems = verifySet(folder);
    if (problems.length > 0) throw new Refused(problems.map((problem) => `The ${label} set is damaged: ${problem}`));
  }
  if (!path.basename(t0Folder).startsWith("t0-")) throw new Refused([`${t0Folder} is not a t0- snapshot.`]);
  const t0Manifest = JSON.parse(readFileSync(path.join(t0Folder, "manifest.json"), "utf8"));
  const laterManifest = JSON.parse(readFileSync(path.join(laterFolder, "manifest.json"), "utf8"));
  if (t0Manifest.role !== laterManifest.role || t0Manifest.source.database.path !== laterManifest.source.database.path) {
    throw new Refused([`The sets come from different sites: ${t0Manifest.source.database.path} and ${laterManifest.source.database.path}.`]);
  }

  const differences = [];
  const before = readDatabase(path.join(t0Folder, "app.db"));
  const after = readDatabase(path.join(laterFolder, "app.db"));
  for (const name of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(name);
    const b = after.get(name);
    if (!a || !b || JSON.stringify(a.columns) !== JSON.stringify(b.columns)) {
      differences.push({ table: name, change: "structure", verdict: "stop", reason: "the table's structure differs" });
    }
  }
  const allowedLogoIds = new Set();
  const logosBefore = before.get("club_logos")?.rows ?? new Map();
  for (const [key, row] of after.get("club_logos")?.rows ?? []) {
    if (!logosBefore.has(key) && LFF_ADDRESS.test(row.logo_url)) allowedLogoIds.add(row.id);
  }
  for (const [name, b] of after) {
    const a = before.get(name);
    if (!a || JSON.stringify(a.columns) !== JSON.stringify(b.columns)) continue;
    for (const key of new Set([...a.rows.keys(), ...b.rows.keys()])) {
      const rowBefore = a.rows.get(key);
      const rowAfter = b.rows.get(key);
      const change = !rowBefore ? "added" : !rowAfter ? "removed" : "changed";
      const columns = change === "changed" ? changedColumns(rowBefore, rowAfter) : [];
      if (change === "changed" && columns.length === 0) continue;
      const [verdict, reason] = judgeRow(name, change, rowBefore, rowAfter, columns, allowedLogoIds);
      differences.push({ table: name, key: JSON.parse(key), change, ...(columns.length ? { columns } : {}), verdict, reason });
    }
  }

  const photosBefore = new Map(t0Manifest.source.uploads.files.map((file) => [file.path, file.sha256]));
  const photosAfter = new Map(laterManifest.source.uploads.files.map((file) => [file.path, file.sha256]));
  for (const photo of new Set([...photosBefore.keys(), ...photosAfter.keys()])) {
    const change = !photosBefore.has(photo) ? "added" : !photosAfter.has(photo) ? "removed" : photosBefore.get(photo) !== photosAfter.get(photo) ? "changed" : null;
    if (change) differences.push({ table: "uploads", key: [photo], change, verdict: "stop", reason: `photo ${change}` });
  }
  return { t0: t0Folder, later: laterFolder, verdict: differences.some((item) => item.verdict === "stop") ? "stop" : "allowed", differences };
}

/** The role of an application folder on this account: prod or test by its place, anything else local. */
export function roleOfAppRoot(appRoot, home = os.homedir()) {
  const realApp = existsSync(appRoot) ? realpathSync(appRoot) : path.resolve(appRoot);
  const realHome = realpathSync(home);
  for (const [role, folders] of Object.entries(HOSTED_ROLES)) {
    if (realApp === path.join(realHome, folders.appRoot)) return role;
  }
  return "local";
}

function setStamp(name) {
  return name.slice(name.indexOf("-") + 1);
}

/**
 * The newest set made by hand in the role's copies folder (manual-, or backup- of format 1, or a snapshot), for the
 * deploy checks: null when there is none, { problem } when the
 * paths, the set or its record do not belong to this site, else its age (from the record, not the file time) and the
 * command that restores it.
 */
export function readLatestSet({ role, env = process.env, home = os.homedir(), cwd = process.cwd(), now = Date.now() }) {
  let paths;
  try {
    const resolved = resolveRole(role, home, cwd);
    paths = resolved.paths;
    const problems = findTargetProblems(paths, { env, home: resolved.realHome, operation: "backup" });
    if (problems.length > 0) return { problem: `The site's paths do not check out: ${problems.join(" ")}` };
  } catch (error) {
    if (error instanceof Refused) return { problem: error.problems.join(" ") };
    throw error;
  }
  if (!existsSync(paths.copies)) return null;
  // The copy before a deploy is one made by hand: a nightly or monthly copy is never taken for it, however new.
  const newest = readdirSync(paths.copies)
    .filter((name) => DEPLOY_COPY_NAME.test(name) && lstatSync(path.join(paths.copies, name)).isDirectory())
    .sort((a, b) => setStamp(a).localeCompare(setStamp(b)))
    .at(-1);
  if (!newest) return null;
  const folder = path.join(paths.copies, newest);
  const damaged = verifySet(folder);
  if (damaged.length > 0) return { problem: `The newest copy ${newest} does not match its manifest: ${damaged.join(" ")}` };
  const manifest = JSON.parse(readFileSync(path.join(folder, "manifest.json"), "utf8"));
  if (manifest.role !== paths.role || manifest.source.database.path !== paths.database) {
    return { problem: `The newest copy ${newest} was made for ${manifest.role} from ${manifest.source.database.path}, not from this site's ${paths.database}.` };
  }
  const unfit = findDataProblems(path.join(folder, "app.db"), manifest.operation, now);
  if (unfit.length > 0) return { problem: `The newest copy ${newest} cannot be restored, make a new one: ${unfit.join(" ")}` };
  return {
    ts: newest,
    ageMinutes: Math.floor((now - Date.parse(manifest.createdAt)) / 60_000),
    restoreDatabase: `node scripts/db-ops.mjs install ${folder} --role ${paths.role} --expect ${manifest.copy.database.sha256} --app-stopped`,
    restorePhotos: null,
  };
}

/** Why the standard migration must wait for the last snapshot installation, or null. */
export function installStateProblem({ role, home = os.homedir(), cwd = process.cwd() }) {
  const { paths } = resolveRole(role, home, cwd);
  return unfinishedInstall(paths.copies, role);
}

/** The installation recorded in a copies folder that did not finish, or null. An unreadable record counts as one. */
function unfinishedInstall(copies, role) {
  const stateFile = path.join(copies, INSTALL_STATE_FILE);
  if (!existsSync(stateFile)) return null;
  let state;
  try {
    state = JSON.parse(readFileSync(stateFile, "utf8"));
  } catch (error) {
    return `${stateFile} cannot be read (${error.message}); run node scripts/db-ops.mjs check-install --role ${role}.`;
  }
  return state.status === "complete" ? null : `The installation of ${state.set} did not finish (status ${state.status}); run node scripts/db-ops.mjs check-install --role ${role}.`;
}

function optionValue(args, name) {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

function parseLingeringPid(value) {
  if (value === undefined) return null;
  if (!/^[1-9]\d*$/.test(value)) throw new Refused(["--lingering-pid needs a process number (the first column of ps -o pid,args)."]);
  return Number(value);
}

function main(argv) {
  const [command, ...rest] = argv;
  const role = optionValue(rest, "--role");
  try {
    if (command === "verify") {
      const folder = path.resolve(rest[0] ?? "");
      // A set of format 2 needs the store, which a copy running meanwhile may clean: verify takes the lock.
      const usesStore = QUEUE_SET_NAME.test(path.basename(folder)) && existsSync(folder);
      const problems = usesStore ? withLock(path.dirname(folder), "verify", () => verifySet(folder)) : verifySet(folder);
      if (problems.length > 0) {
        console.error(`Set does not match its manifest:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
        return 1;
      }
      console.log("Set matches its manifest.");
      return 0;
    }
    if (command === "compare") {
      const report = compareWithT0(path.resolve(rest[0] ?? ""), path.resolve(rest[1] ?? ""));
      const stops = report.differences.filter((item) => item.verdict === "stop");
      console.log(JSON.stringify(report, null, 2));
      if (stops.length > 0) {
        console.error(`STOP: ${stops.length} change(s) after T0 that the prepared database does not have:`);
        for (const item of stops) console.error(`  - ${item.table} ${JSON.stringify(item.key ?? "")}: ${item.reason}`);
        return 1;
      }
      console.error(`Allowed: ${report.differences.length} change(s) after T0, all written by the background jobs.`);
      return 0;
    }
    if (command === "check-install") {
      const problems = checkInstall({ role });
      if (problems.length > 0) {
        console.error(`The installation is not complete or does not match its set:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
        return 1;
      }
      console.log("The installation is complete and matches its set.");
      return 0;
    }
    if (command === "install") {
      try {
        const report = installSet({ setFolder: rest[0], role, expectSha256: optionValue(rest, "--expect"), appStopped: rest.includes("--app-stopped"), lingeringPid: parseLingeringPid(optionValue(rest, "--lingering-pid")) });
        console.log(JSON.stringify(report, null, 2));
        return 0;
      } catch (error) {
        if (error instanceof Refused) throw error;
        console.error(`The installation stopped after it started writing (state: started): ${error.message}`);
        console.error(`Fix the cause and run the same install again; check-install --role ${role} shows what is missing.`);
        return 1;
      }
    }
    const report = runOperation({ operation: command, role });
    const store = report.store ? { removed: report.store.removed.length, problem: report.store.problem } : undefined;
    console.log(JSON.stringify({ ...report, source: { ...report.source, uploads: { path: report.source.uploads.path, files: report.source.uploads.files.length } }, store }, null, 2));
    if (report.store?.problem) {
      console.error(`The copy ${report.set} is complete, but the store was not cleaned (nothing was removed from it): ${report.store.problem}`);
      console.error("Look at that folder; verify tells whether it is a whole set.");
      return 1;
    }
    return 0;
  } catch (error) {
    if (error instanceof Refused) {
      console.error(`Refused, nothing was written:\n${error.problems.map((problem) => `  - ${problem}`).join("\n")}`);
      return 1;
    }
    if (error instanceof CopyFailed) {
      console.error(`The copy failed; the older copies were not touched:\n${error.problems.map((problem) => `  - ${problem}`).join("\n")}`);
      return 1;
    }
    throw error;
  }
}

// The file name check keeps the command line off when another command bundles this file (scripts/translate): in a
// bundle import.meta.url is the bundle's own address, so the first check alone would run db-ops on its arguments.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
  && path.basename(fileURLToPath(import.meta.url)) === "db-ops.mjs") {
  process.exitCode = main(process.argv.slice(2));
}
