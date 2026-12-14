// Shooting places in photos uploaded before the site cleaned them (plan У57). Without --clean it only reports, in
// three groups: (a) EXIF holds GPS coordinates; (b) the clean-up changes the file, but no coordinates: XMP, IPTC,
// Photoshop, PNG text, damaged or appended data; (c) files it cannot read, which stay as they are. With --clean it
// cleans (a) and (b) with the very function the site cleans every upload with (src/lib/photo-location.mjs), so a
// cleaned file is byte for byte what an upload of the same file stores now. The addresses of the photos stay.
//
// Usage (with the site's environment active, see docs/hosting.md):
//   node scripts/photo-location.mjs --role prod|test            the report; nothing is written
//   node scripts/photo-location.mjs --role prod|test --clean    the clean-up
//
// The clean-up refuses before its first write unless: the site's paths check out as for db-ops; the last
// installation finished; it holds the copies folder's lock (no copy or install runs meanwhile); the newest backup- set
// (format 1, made by the previous db-ops before the update) was made today by the server's clock, is intact (verify),
// belongs to this site and holds every file about to change with its present hash, so each original stays in a copy;
// and the disk has room. Then file by file: the cleaned bytes go next to the photo under a temporary name, flushed,
// the list line "path, hash before, hash after" goes into photo-location-<UTC>.jsonl in the copies folder, and one
// rename puts the file in place. A cut-off run leaves at most one temporary file, which the next run removes; the next
// run finds only what is not clean yet and finishes. There is no "undo": the originals are in that backup- set.
//
// Bare Node only (node: modules, db-ops.mjs and the photo module), so it runs right after git pull.
import {
  closeSync,
  existsSync,
  fchmodSync,
  fsyncSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statfsSync,
  writeSync,
} from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { inspectPhotoLocation, removePhotoLocation } from "../src/lib/photo-location.mjs";
import { acquireLock, FORMAT_VERSION, findTargetProblems, installStateProblem, Refused, resolveRole, verifySet } from "./db-ops.mjs";

/** The temporary name of a cleaned file before it replaces the photo, in the photo's own folder. */
const TEMPORARY_NAME = ".photo-location-cleaning";
/** Bigger files are no photo of this site (uploads are at most 5 MB) and are not read into memory. */
const MAX_FILE_BYTES = 64 * 1024 * 1024;
/** Room kept free on the disk besides the largest file being rewritten. */
const SPACE_RESERVE_BYTES = 64 * 1024 * 1024;
const MIN_FREE_FILES = 100;
const BACKUP_SET_NAME = /^backup-\d{8}-\d{6}$/;
/** The production release before this update: its db-ops makes the backup- copies that hold the originals. */
const PREVIOUS_DB_OPS_COMMIT = "2501329";
const LIST_FILE = 0o600;

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function timestamp(now) {
  return now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
}

/** "2026-12-14" in the server's own time zone: the day a copy counts for. */
function localDay(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** The role's paths, refused unless they check out as for db-ops (the active environment, the database, no links). */
function sitePaths({ role, env, home, cwd }) {
  const { paths, realHome } = resolveRole(role, home, cwd);
  const problems = findTargetProblems(paths, { env, home: realHome, operation: "photo-location" });
  if (problems.length > 0) throw new Refused(problems);
  return paths;
}

/** Every file under the photos folder in a fixed order, as [relative path with /, full path]; links are not followed. */
function listFiles(uploads) {
  const found = [];
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name !== TEMPORARY_NAME) found.push([path.relative(uploads, full).split(path.sep).join("/"), full, entry]);
    }
  };
  if (existsSync(uploads)) walk(uploads);
  return found;
}

/** What the clean-up would do to one file. */
function surveyFile(relative, full, entry) {
  if (entry.isSymbolicLink()) return { path: relative, group: "c", reason: "a link" };
  if (!entry.isFile()) return { path: relative, group: "c", reason: "not a file" };
  let bytes;
  try {
    if (lstatSync(full).size > MAX_FILE_BYTES) return { path: relative, group: "c", reason: "larger than 64 MB" };
    bytes = readFileSync(full);
  } catch (error) {
    return { path: relative, group: "c", reason: `cannot be read: ${error.code ?? error.message}` };
  }
  const found = inspectPhotoLocation(bytes);
  if (!found.format) return { path: relative, group: "c", reason: "not JPEG, PNG or WebP" };
  const item = { path: relative, full, size: bytes.length, before: sha256(bytes), after: sha256(found.cleaned), limited: found.limited };
  return { ...item, group: !found.changed ? "clean" : found.gps ? "a" : "b" };
}

function survey(uploads) {
  const groups = { a: [], b: [], c: [], clean: [] };
  for (const [relative, full, entry] of listFiles(uploads)) {
    const item = surveyFile(relative, full, entry);
    groups[item.group].push(item);
  }
  return { uploads, groups, limited: [...groups.a, ...groups.b].filter((item) => item.limited) };
}

/** The report: the photos of the role in three groups. Reads only; takes no lock. */
export function surveyPhotos({ role, env = process.env, home = os.homedir(), cwd = process.cwd() }) {
  return survey(sitePaths({ role, env, home, cwd }).uploads);
}

/**
 * The copy that holds the originals of `changing`: the newest backup- set, of format 1, made today, intact, of this
 * site. Throws Refused naming what is missing.
 */
function findOriginals(paths, changing, now) {
  // This db-ops makes manual- copies, whose photos go into the store: the backup- copy comes from the previous one.
  const make = `Make one with the db-ops of the previous release (docs/hosting.md, "Restoring a copy", step 6): `
    + `mkdir -p ~/db-ops-previous && git show ${PREVIOUS_DB_OPS_COMMIT}:scripts/db-ops.mjs > ~/db-ops-previous/db-ops.mjs, `
    + `then node ~/db-ops-previous/db-ops.mjs backup --role ${paths.role} and verify it.`;
  const newest = existsSync(paths.copies)
    ? readdirSync(paths.copies).filter((name) => BACKUP_SET_NAME.test(name) && lstatSync(path.join(paths.copies, name)).isDirectory()).sort().at(-1)
    : undefined;
  if (!newest) throw new Refused([`No backup- copy in ${paths.copies}: the originals of the photos must be in one. ${make}`]);
  const folder = path.join(paths.copies, newest);
  const damaged = verifySet(folder);
  if (damaged.length > 0) throw new Refused([`${newest} does not match its manifest: ${damaged.join(" ")}`]);
  const manifest = JSON.parse(readFileSync(path.join(folder, "manifest.json"), "utf8"));
  if (manifest.format !== FORMAT_VERSION) throw new Refused([`${newest} is not a copy of the previous kind (format ${manifest.format}).`]);
  if (manifest.role !== paths.role || manifest.source?.database?.path !== paths.database || manifest.source?.uploads?.path !== paths.uploads) {
    throw new Refused([`${newest} was made for ${manifest.role} from ${manifest.source?.uploads?.path}, not from this site's ${paths.uploads}.`]);
  }
  const made = new Date(manifest.createdAt);
  if (localDay(made) !== localDay(now)) throw new Refused([`${newest} was made on ${localDay(made)}, not today (${localDay(now)}). ${make}`]);
  const inCopy = new Map(manifest.source.uploads.files.map((file) => [file.path.split(path.sep).join("/"), file.sha256]));
  const missing = changing.filter((item) => inCopy.get(item.path) !== item.before);
  if (missing.length > 0) {
    throw new Refused(missing.map((item) => `${item.path} has no original in ${newest} (added or changed since): make a new copy. ${make}`));
  }
  return newest;
}

function checkSpace(paths, changing, statfs) {
  const disk = statfs(paths.uploads);
  const free = Number(disk.bavail) * Number(disk.bsize);
  const largest = Math.max(...changing.map((item) => item.size));
  const needed = largest + SPACE_RESERVE_BYTES;
  const problems = [];
  if (free < needed) problems.push(`Not enough free space on the disk of ${paths.uploads}: ${free} bytes, needed ${needed}.`);
  if (Number(disk.ffree) < MIN_FREE_FILES) problems.push(`Not enough free files (inodes) on the disk of ${paths.uploads}: ${disk.ffree}, needed ${MIN_FREE_FILES}.`);
  if (problems.length > 0) throw new Refused(problems);
}

/** A new list file, never an existing one: a run within the same second gets the next number. */
function createList(copies, now) {
  for (let attempt = 1; ; attempt += 1) {
    const list = path.join(copies, `photo-location-${timestamp(now)}${attempt > 1 ? `-${attempt}` : ""}.jsonl`);
    try {
      return { list, listFd: openSync(list, "wx", LIST_FILE) };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
}

function flushFolder(folder) {
  const fd = openSync(folder, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** The bytes of a file, or null when it is gone. */
function readIfThere(file) {
  try {
    return readFileSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** Replaces one photo by its cleaned bytes, or returns why not. `append` records the list line before the rename. */
function cleanFile(item, append, step) {
  const bytes = readIfThere(item.full);
  if (!bytes || sha256(bytes) !== item.before) return "changed or removed since the files were read";
  const cleaned = removePhotoLocation(bytes);
  if (sha256(cleaned) !== item.after) return "cleans differently than when the files were read";
  const temporary = path.join(path.dirname(item.full), TEMPORARY_NAME);
  const mode = lstatSync(item.full).mode & 0o777;
  const fd = openSync(temporary, "wx", mode);
  try {
    // The mode given to open is cut by the umask (077 would leave a photo the web server cannot read); fchmod is not.
    fchmodSync(fd, mode);
    for (let written = 0; written < cleaned.length;) written += writeSync(fd, cleaned, written, cleaned.length - written);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  if (sha256(readFileSync(temporary)) !== item.after) {
    rmSync(temporary, { force: true });
    return "the written file differs from the cleaned bytes";
  }
  append({ path: item.path, before: item.before, after: item.after });
  step("written", item.path);
  // The photo may have been deleted or replaced on the site meanwhile: the rename must not bring it back. Node has no
  // "rename only if the target exists", so a deletion in the moment between this check and the rename still returns
  // the cleaned file (never a lost one).
  const now = readIfThere(item.full);
  if (!now || sha256(now) !== item.before) {
    rmSync(temporary, { force: true });
    return "changed or removed while it was cleaned";
  }
  renameSync(temporary, item.full);
  flushFolder(path.dirname(item.full));
  step("replaced", item.path);
  return null;
}

/**
 * The clean-up of (a) and (b). Throws Refused when nothing was written. `statfs` and `step(name, path)` are for tests:
 * `step` runs after a file is written under its temporary name ("written") and after it replaced the photo
 * ("replaced").
 */
export function cleanPhotos({ role, env = process.env, home = os.homedir(), cwd = process.cwd(), now = new Date(), statfs = statfsSync, step = () => {}, notice }) {
  const paths = sitePaths({ role, env, home, cwd });
  const unfinished = installStateProblem({ role, home, cwd });
  if (unfinished) throw new Refused([unfinished]);
  if (!existsSync(paths.copies)) throw new Refused([`No backup- copy: there is no copies folder ${paths.copies}; the originals of the photos must be in a backup- copy there.`]);

  const lock = acquireLock(paths.copies, "photo-location", notice);
  try {
    // What a cut-off run left: only the temporary name; nothing else writes it while the lock is held.
    const leftovers = [];
    for (const file of readdirSync(paths.uploads, { recursive: true }).filter((name) => path.basename(name) === TEMPORARY_NAME)) {
      rmSync(path.join(paths.uploads, file), { force: true });
      leftovers.push(file);
    }
    const found = survey(paths.uploads);
    const changing = [...found.groups.a, ...found.groups.b].sort((a, b) => a.path.localeCompare(b.path));
    if (changing.length === 0) return { ...found, originals: null, list: null, cleaned: [], skipped: [], leftovers };
    const originals = findOriginals(paths, changing, now);
    checkSpace(paths, changing, statfs);

    // All checks passed: the first write is the list.
    const { list, listFd } = createList(paths.copies, now);
    const append = (record) => {
      writeSync(listFd, `${JSON.stringify(record)}\n`);
      fsyncSync(listFd);
    };
    const cleaned = [];
    const skipped = [];
    try {
      append({ originals, uploads: paths.uploads, startedAt: new Date().toISOString() });
      for (const item of changing) {
        const reason = cleanFile(item, append, step);
        if (reason) skipped.push({ path: item.path, reason });
        else cleaned.push(item);
      }
    } finally {
      closeSync(listFd);
    }
    return { ...found, originals, list, cleaned, skipped, leftovers };
  } finally {
    lock.release();
  }
}

function printGroups(found, print) {
  const line = (item) => `  ${item.path}${item.reason ? ` (${item.reason})` : ""}`;
  const block = (title, items) => print([`${title}: ${items.length}`, ...items.map(line)].join("\n"));
  print(`Photos in ${found.uploads}:`);
  block("(a) shooting place in EXIF (GPS coordinates)", found.groups.a);
  block("(b) blocks where a place may be, no coordinates", found.groups.b);
  block("(c) not read by the clean-up, left as they are", found.groups.c);
  block("Work limit reached (whole blocks dropped)", found.limited);
  print(`Nothing to clean: ${found.groups.clean.length}`);
}

function main(argv) {
  const role = argv[argv.indexOf("--role") + 1];
  const clean = argv.includes("--clean");
  try {
    if (!argv.includes("--role") || !role) throw new Refused(["Name the site: --role prod or --role test."]);
    if (!clean) {
      printGroups(surveyPhotos({ role }), console.log);
      console.log(`Nothing was changed. To clean (a) and (b): node scripts/photo-location.mjs --role ${role} --clean`);
      return 0;
    }
    const report = cleanPhotos({ role });
    if (report.leftovers.length > 0) console.log(`Removed what a cut-off run left: ${report.leftovers.join(", ")}`);
    if (!report.list) {
      console.log("Nothing to clean in (a) or (b).");
      return 0;
    }
    printGroups(report, console.log);
    console.log(`Originals: ${report.originals} (in ${path.dirname(report.list)})`);
    console.log(`List of the changes (path, hash before, hash after): ${report.list}`);
    for (const item of report.cleaned) console.log(`  cleaned ${item.path}`);
    const total = report.cleaned.length + report.skipped.length;
    console.log(`Cleaned ${report.cleaned.length} of ${total} files.`);
    if (report.skipped.length > 0) {
      console.error(`Not cleaned:\n${report.skipped.map((item) => `  - ${item.path}: ${item.reason}`).join("\n")}`);
      console.error("Run the same command again; it finds what is still not clean.");
      return 1;
    }
    return 0;
  } catch (error) {
    if (error instanceof Refused) {
      console.error(`Refused, nothing was changed:\n${error.problems.map((problem) => `  - ${problem}`).join("\n")}`);
      return 1;
    }
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
