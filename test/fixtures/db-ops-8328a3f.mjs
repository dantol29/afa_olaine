// File operations on the site's database and photos for the move to database 1.0.0: backups and named snapshots
// (t0-…, release-…, return-…). Every path it writes to must belong to the application it runs for; anything else is
// refused before the first write and before old copies are rotated. See docs/hosting.md.
//
// Self-contained on purpose: only node: modules and the system `tar`, nothing from the project or node_modules, so
// the operator can run this one file from the new release's bundle folder while the old site code is still
// installed. It never takes the application folder from its own location.
//
// Usage:
//   node db-ops.mjs backup|t0|release|return --role prod|test|local
//   node db-ops.mjs verify <set folder>
//   node db-ops.mjs install <set folder> --role prod|test|local --expect <database SHA-256> --app-stopped [--lingering-pid <pid>]
//   node db-ops.mjs check-install --role prod|test|local
//   node db-ops.mjs compare <t0 set> <later set of the same site>
//
// - backup: a routine copy set backup-<UTC time>; the newest KEEP_BACKUPS sets are kept.
// - t0, release, return: immutable snapshots (read-only files, never rotated or replaced). release and return need
//   the application stopped (no -journal/-wal next to the database).
// - install: puts a set in place of the role's database and photos (a rollback installs the return- set). The
//   application must be stopped. Photos already present with the same content are kept; one with other content stops
//   the installation before anything is written. install-state.json in the copies folder says started/complete;
//   check-install reports an interrupted installation by the inventory. --lingering-pid is for the test site only:
//   after Stop App Passenger may keep one idle process of the application for a long time; naming its exact number lets
//   the installation go on, and any other process of the application still stops it.
// - compare: in the window, the return point against T0, row by row and photo by photo. Only what the old site's
//   background jobs write is allowed (LFF games and scores, goals of an existing player and team, new LFF logos, job
//   statuses, login limits); anything else is a manual change the prepared database lacks: stop. Reads only.
// Each set holds app.db (a consistent copy made with VACUUM INTO, the source opened read-only), uploads.tar.gz (the
// photos, one file, because the account is short of inodes) and manifest.json (role, real paths, sizes and SHA-256
// of the source and the copy, the photo inventory and every path written).
// A database copy holds the password hashes of the admin users, so the copies folder, its sets and their files are
// readable by the account only, and an installed database is writable by it only.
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
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Version of manifest.json; later steps (installing a snapshot, freshness checks) refuse other versions. */
export const FORMAT_VERSION = 1;
export const KEEP_BACKUPS = 10;
export const SNAPSHOT_KINDS = ["t0", "release", "return"];
export const OPERATIONS = ["backup", ...SNAPSHOT_KINDS];
export const SET_FOLDER_NAME = /^(backup|t0|release|return)-\d{8}-\d{6}$/;
const PRIVATE_FOLDER = 0o700;
const PRIVATE_FILE = 0o600;
/** What an installed photo gets: the web server serves it. */
const PHOTO_FILE = 0o644;
/** The live site may be writing while T0 is taken; wait for its lock instead of failing at once. */
const BUSY_TIMEOUT_MS = 10_000;
const SET_NAME = SET_FOLDER_NAME;
const BACKUP_SET_NAME = /^backup-\d{8}-\d{6}$/;
const LOCAL_PACKAGE_NAME = "afaolaine_website";

/** Hosting folders, relative to the home folder (docs/hosting.md, "Where things are"). */
const HOSTED_ROLES = {
  prod: { appRoot: "repositories/afa_olaine", dataDir: "afa_olaine-data", copiesDir: "afa_olaine-backups" },
  test: { appRoot: "repositories/afa_olaine_test", dataDir: "afa_olaine_test-data", copiesDir: "afa_olaine_test-backups" },
};
/** Folders of the other site on the same account: never a target. */
const FOREIGN_FOLDERS = { "FK Olaine": ["repositories/fk_olaine_code", "fk_olaine-data", "fk_olaine-backups"] };

export class Refused extends Error {
  constructor(problems) {
    super(problems.join("\n"));
    this.name = "Refused";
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

function databasePathFromUrl(url, appRoot) {
  if (!url) return { problem: "TURSO_DATABASE_URL is not set." };
  if (!url.startsWith("file:")) return { problem: `TURSO_DATABASE_URL is not a local file (${url.split(":")[0]}:…).` };
  if (url.includes("?")) return { problem: "TURSO_DATABASE_URL has options after '?'; expected a plain file: path." };
  return { value: path.resolve(appRoot, url.slice("file:".length)) };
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

export function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function describeFile(file) {
  return { path: file, size: statSync(file).size, sha256: sha256(file) };
}

/** Name, size and SHA-256 of every photo, relative to the uploads folder; a link inside it is refused. */
function inventoryUploads(uploads) {
  if (!existsSync(uploads)) return [];
  const files = [];
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(folder, entry.name);
      if (entry.isSymbolicLink()) throw new Refused([`Links are not allowed inside the photos folder: ${full}.`]);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) files.push({ path: path.relative(uploads, full), size: statSync(full).size, sha256: sha256(full) });
    }
  };
  walk(uploads);
  return files;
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

/** Rotation runs only after the new set is complete: strict backup-<time> folders, never snapshots or links. */
function rotateBackups(copies) {
  const sets = readdirSync(copies)
    .filter((name) => BACKUP_SET_NAME.test(name))
    .filter((name) => {
      const stats = lstatSync(path.join(copies, name));
      return stats.isDirectory() && !stats.isSymbolicLink();
    })
    .sort()
    .reverse();
  const removed = sets.slice(KEEP_BACKUPS).map((name) => path.join(copies, name));
  for (const folder of removed) rmSync(folder, { recursive: true });
  return removed;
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

/** Runs one operation for a role. Throws Refused (nothing written) or returns the report. */
export function runOperation({ operation, role, env = process.env, home = os.homedir(), cwd = process.cwd(), now = new Date() }) {
  if (!OPERATIONS.includes(operation)) throw new Refused([`Unknown operation "${operation}". Use: ${OPERATIONS.join(", ")}.`]);
  const { paths, realHome } = resolveRole(role, home, cwd);
  const problems = findTargetProblems(paths, { env, home: realHome, operation });
  if (problems.length > 0) throw new Refused(problems);
  const photos = inventoryUploads(paths.uploads);

  // All checks passed: the first write is the copies folder itself.
  ensureCopiesFolder(paths.copies);
  const setFolder = path.join(paths.copies, `${operation}-${timestamp(now)}`);
  if (existsSync(setFolder) || isLink(setFolder)) throw new Refused([`${setFolder} already exists; it is never replaced. Run again in a second.`]);
  mkdirSync(setFolder, PRIVATE_FOLDER); // not recursive: an existing set with this name is never reused
  try {
    return writeSet({ operation, role, now, paths, photos, setFolder });
  } catch (error) {
    // A half-written set must not count as a backup or push complete ones out of the rotation.
    rmSync(setFolder, { recursive: true, force: true });
    throw error;
  }
}

function writeSet({ operation, role, now, paths, photos, setFolder }) {
  const targets = [setFolder];

  const sourceDatabase = describeFile(paths.database);
  const databaseCopy = path.join(setFolder, "app.db");
  const databaseCheck = copyDatabase(paths.database, databaseCopy);
  targets.push(databaseCopy);

  let archive = null;
  if (existsSync(paths.uploads)) {
    const archiveFile = path.join(setFolder, "uploads.tar.gz");
    archiveUploads(paths.uploads, archiveFile, photos.length);
    targets.push(archiveFile);
    archive = { file: "uploads.tar.gz", size: statSync(archiveFile).size, sha256: sha256(archiveFile), files: photos.length };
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

  if (SNAPSHOT_KINDS.includes(operation)) makeReadOnly(setFolder);
  const removed = operation === "backup" ? rotateBackups(paths.copies) : [];
  return { ...manifest, removed };
}

/** Differences between a set folder and its manifest; an empty list means the set is intact. */
export function verifySet(setFolder) {
  const manifestFile = path.join(setFolder, "manifest.json");
  if (!SET_NAME.test(path.basename(setFolder))) return [`${setFolder} is not a set folder (backup-, t0-, release-, return-).`];
  if (!existsSync(manifestFile)) return [`No manifest.json in ${setFolder}.`];
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  if (manifest.format !== FORMAT_VERSION) return [`Unknown manifest format ${manifest.format}.`];
  const expected = [manifest.copy.database, manifest.copy.uploads].filter(Boolean);
  const problems = [];
  for (const item of expected) {
    const file = path.join(setFolder, item.file);
    if (!existsSync(file)) problems.push(`Missing ${item.file}.`);
    else if (sha256(file) !== item.sha256 || statSync(file).size !== item.size) problems.push(`${item.file} does not match its manifest.`);
  }
  const extra = readdirSync(setFolder).filter((name) => name !== "manifest.json" && !expected.some((item) => item.file === name));
  if (extra.length > 0) problems.push(`Unexpected files: ${extra.join(", ")}.`);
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
  if (!SET_NAME.test(name)) return [`${realSet} is not a set folder (backup-, t0-, release-, return-).`];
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
    } else if (paths.role !== "test") {
      problems.push("--lingering-pid is for the test site only: on prod wait until the process ends.");
    } else {
      const running = processEntries().filter((entry) => isRunningApp(entry.args, paths.appRoot));
      if (running.length === 0 || running.some((entry) => entry.pid !== lingeringPid)) {
        problems.push(`--lingering-pid ${lingeringPid} does not match the processes of ${paths.appRoot} (found: ${running.map((entry) => entry.pid).join(", ") || "none"}).`);
      } else {
        lingering = lingeringPid;
      }
    }
  }
  const sourceProblems = findSourceProblems(path.resolve(cwd, setFolder ?? ""), paths, realHome);
  problems.push(...sourceProblems);
  if (problems.length > 0) throw new Refused(problems);

  const realSet = realpathSync(path.resolve(cwd, setFolder));
  const setProblems = verifySet(realSet);
  if (setProblems.length > 0) throw new Refused(setProblems.map((problem) => `The set is damaged: ${problem}`));
  const manifest = JSON.parse(readFileSync(path.join(realSet, "manifest.json"), "utf8"));
  if (!expectSha256) throw new Refused(["Give --expect with the database SHA-256 that the command printed when this set was made (copy.database.sha256 in its report)."]);
  if (manifest.copy.database.sha256 !== expectSha256) throw new Refused([`The set's database hash ${manifest.copy.database.sha256} is not the expected ${expectSha256}.`]);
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
  if (manifest.copy.uploads) {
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
 * The newest set in the role's copies folder, for the deploy checks: null when there is none, { problem } when the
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
  const newest = readdirSync(paths.copies)
    .filter((name) => SET_NAME.test(name) && lstatSync(path.join(paths.copies, name)).isDirectory())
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
  const stateFile = path.join(paths.copies, INSTALL_STATE_FILE);
  if (!existsSync(stateFile)) return null;
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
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
  if (command === "verify") {
    const problems = verifySet(path.resolve(rest[0] ?? ""));
    if (problems.length > 0) {
      console.error(`Set does not match its manifest:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
      return 1;
    }
    console.log("Set matches its manifest.");
    return 0;
  }
  const role = optionValue(rest, "--role");
  try {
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
    console.log(JSON.stringify({ ...report, source: { ...report.source, uploads: { path: report.source.uploads.path, files: report.source.uploads.files.length } } }, null, 2));
    return 0;
  } catch (error) {
    if (error instanceof Refused) {
      console.error(`Refused, nothing was written:\n${error.problems.map((problem) => `  - ${problem}`).join("\n")}`);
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
