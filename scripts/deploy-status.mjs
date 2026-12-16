// What a deploy on the cPanel host needs to know before and after it changes anything: whether the shared database
// package is installed in the version package.json pins, the newest copy set made by hand with scripts/db-ops.mjs
// (a manual- or old backup- set or a snapshot, never a nightly or monthly one) with the command that restores it, and
// the commit to go back to. See docs/hosting.md. From database 1.0.0 on, AFA Olaine reads copies through db-ops.mjs;
// FK Olaine keeps its own version of this file.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { readLatestSet, roleOfAppRoot } from "./db-ops.mjs";

/** A backup older than this does not count as "made before this deploy". */
export const BACKUP_MAX_AGE_MINUTES = 120;

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** The packages whose installed version must be the one package.json pins. Only the shared database package: it is
 *  built into the site, its schema must match the migrated database, and its releases are ours. The host's npm
 *  (CloudLinux) resolves everything else on its own (newer versions in range, package-lock.json ignored, some dev
 *  tools left out), and the sites have always run like that, so other packages are not checked. */
export const CHECKED_PACKAGES = ["@olaine/database"];
/** "0.1.4" from "0.1.4" or "npm:@dantol29/database@0.1.4". */
const EXACT_VERSION = /^(?:npm:(?:@[^/@]+\/)?[^@]+@)?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;

/** "name: installed 0.1.3, package.json pins 0.1.4" for a checked package (CHECKED_PACKAGES) that is installed in
 *  another version or not at all. A build with it would compile against the wrong database schema. */
export function packageMismatches(root) {
  const manifest = readJson(path.join(root, "package.json"));
  const specs = { ...manifest.dependencies, ...manifest.devDependencies };
  const problems = [];
  for (const name of CHECKED_PACKAGES) {
    const pinned = EXACT_VERSION.exec(String(specs[name] ?? ""))?.[1];
    if (!pinned) continue;
    const installedFile = path.join(root, "node_modules", name, "package.json");
    const installed = existsSync(installedFile) ? readJson(installedFile).version : null;
    if (installed !== pinned) problems.push(`${name}: installed ${installed ?? "nothing"}, package.json pins ${pinned}`);
  }
  return problems;
}

/** The command that makes a copy set for the site in `root`. */
export function backupCommand(root, home = os.homedir()) {
  return `node scripts/db-ops.mjs backup --role ${roleOfAppRoot(root, home)}`;
}

/** The newest manual copy set of the site in `root` (scripts/db-ops.mjs readLatestSet), or null: its name, age (from its record) and the
 *  command that restores it; { problem } when the set or its record does not belong to this site or was altered. */
export function readLastBackup(root, { env = process.env, home = os.homedir(), now = Date.now() } = {}) {
  return readLatestSet({ role: roleOfAppRoot(root, home), env, home, cwd: root, now });
}

/** Why a step that changes the live site must not start without a fresh backup, or null when there is one. */
export function backupProblem(backup, maxAgeMinutes = BACKUP_MAX_AGE_MINUTES) {
  if (backup?.problem) return backup.problem;
  if (!backup) return "No database backup has been recorded for this site.";
  if (backup.ageMinutes > maxAgeMinutes) return `The last database backup (${backup.ts}) is ${backup.ageMinutes} minutes old.`;
  return null;
}

function git(root, args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/** "abc1234 fix: …" for the code being built. */
export function currentCommit(root) {
  return git(root, ["log", "-1", "--format=%h %s"]) ?? "unknown (not a git checkout)";
}

/** The commit HEAD pointed to before the last pull or checkout, to go back to the whole previous version. Only a hint:
 *  any later git command moves it, so the commit written down before the deploy decides. */
export function previousCommit(root) {
  return git(root, ["rev-parse", "--short", "HEAD@{1}"]);
}

/** The branch being built ("db_1_0_0"), or null without one (a detached HEAD, not a git checkout). */
export function currentBranch(root) {
  const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  return branch && branch !== "HEAD" ? branch : null;
}

/** When the database must go back with the code, what that costs, and the command: a restore is not part of an
 *  ordinary rollback, because it throws away everything entered since the copy was made. */
export function databaseRecoveryLine(backup, noBackup = "no backup is recorded for this site.") {
  const rule = "Database: keep it unless db:migrate of this deploy changed it (not after «nothing was changed»)."
    + " Added tables alone do not count: the previous build runs on them.";
  if (!backup?.restoreDatabase) return `${rule} If it did: ${backup?.problem ?? noBackup}`;
  // The copy brings back the users as they were then, old passwords and accounts switched off since included.
  return `${rule} If it did, mind that everything entered after the copy is lost. Stop the app in Setup Node.js App, `
    + `run: ${backup.restoreDatabase} — then, before the site opens for everyone, run node scripts/admin-user.mjs list, `
    + "repeat the switch-offs and password changes made after the copy, change SESSION_SECRET, run npm run db:migrate if the site's code has newer tables than the copy, and only then "
    + `start the app (copy ${backup.ts}, check that it was made before this deploy).`;
}

/** The lines that tell how to undo a deploy: the build, the database and the packages. */
export function recoveryLines(root, backup = readLastBackup(root)) {
  const previous = previousCommit(root);
  return [
    "If the new version misbehaves:",
    "  - Build (seconds): npm run build:rollback; it keeps the database and the packages, so not when this deploy's"
      + " npm install changed Next.js or React (the previous build would run on the new packages): then code and packages together.",
    `  - ${databaseRecoveryLine(backup, `run ${backupCommand(root)} before the next deploy.`)}`,
    `  - Code and packages together: git checkout ${previous ?? "<commit before the deploy, see git reflog>"} && npm install && ${backupCommand(root)} && BUILD_HEAP_MB=1536 npm run build:hosting`
      + " (if that commit pins database package 1.0.x and this one a later one, first stop the app and run"
      + " npm run db:migrate -- --revert-to-1.0.0 --app-stopped, or the old db:migrate will refuse the database; press Start App after the build)"
      + " (after the checkout db-ops is that version's, and its build wants its own fresh copy; that commit is where HEAD was before the last git command: check it against the commit you wrote"
      + ` down before the pull; back to this version: git checkout ${currentBranch(root) ?? "<the branch this was built from>"}).`,
  ];
}
