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
//
// - backup: a routine copy set backup-<UTC time>; the newest KEEP_BACKUPS sets are kept.
// - t0, release, return: immutable snapshots (read-only files, never rotated or replaced). release and return need
//   the application stopped (no -journal/-wal next to the database).
// Each set holds app.db (a consistent copy made with VACUUM INTO, the source opened read-only), uploads.tar.gz (the
// photos, one file, because the account is short of inodes) and manifest.json (role, real paths, sizes and SHA-256
// of the source and the copy, the photo inventory and every path written).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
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
import { pathToFileURL } from "node:url";

/** Version of manifest.json; later steps (installing a snapshot, freshness checks) refuse other versions. */
export const FORMAT_VERSION = 1;
export const KEEP_BACKUPS = 10;
export const SNAPSHOT_KINDS = ["t0", "release", "return"];
export const OPERATIONS = ["backup", ...SNAPSHOT_KINDS];
/** The live site may be writing while T0 is taken; wait for its lock instead of failing at once. */
const BUSY_TIMEOUT_MS = 10_000;
const SET_NAME = /^(backup|t0|release|return)-\d{8}-\d{6}$/;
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

function isInside(target, folder) {
  const relative = path.relative(folder, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** The first symbolic link on the way from `root` down to `target`, or null. Stops at the first missing part. */
function findLink(target, root) {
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

  if (!existsSync(paths.database) || !statSync(paths.database).isFile()) {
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

function sha256(file) {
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
  for (const name of readdirSync(folder)) chmodSync(path.join(folder, name), 0o444);
  chmodSync(folder, 0o555);
}

/** Runs one operation for a role. Throws Refused (nothing written) or returns the report. */
export function runOperation({ operation, role, env = process.env, home = os.homedir(), cwd = process.cwd(), now = new Date() }) {
  if (!OPERATIONS.includes(operation)) throw new Refused([`Unknown operation "${operation}". Use: ${OPERATIONS.join(", ")}.`]);
  if (role !== "local" && !HOSTED_ROLES[role]) throw new Refused([`Unknown role "${role}". Use: prod, test, local.`]);
  const realHome = realpathSync(home);
  const realCwd = realpathSync(cwd);
  if (role === "local") {
    const manifest = path.join(realCwd, "package.json");
    const name = existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")).name : null;
    if (name !== LOCAL_PACKAGE_NAME) throw new Refused([`Role local runs in the project folder (${LOCAL_PACKAGE_NAME}); this is ${realCwd}.`]);
  }
  const paths = rolePaths(role, { home: realHome, cwd: realCwd });
  const problems = findTargetProblems(paths, { env, home: realHome, operation });
  if (problems.length > 0) throw new Refused(problems);
  const photos = inventoryUploads(paths.uploads);

  // All checks passed: the first write is the copies folder itself.
  mkdirSync(paths.copies, { recursive: true });
  const setFolder = path.join(paths.copies, `${operation}-${timestamp(now)}`);
  if (existsSync(setFolder) || isLink(setFolder)) throw new Refused([`${setFolder} already exists; it is never replaced. Run again in a second.`]);
  mkdirSync(setFolder); // not recursive: an existing set with this name is never reused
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
  const roleIndex = rest.indexOf("--role");
  const role = roleIndex === -1 ? undefined : rest[roleIndex + 1];
  try {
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

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
