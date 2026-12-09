// What a deploy on the cPanel host needs to know before and after it changes anything: whether the shared database
// package is installed in the version package.json pins, the newest copy set made by scripts/db-ops.mjs (with the
// command that restores it), and the commit to go back to. See docs/hosting.md. From database 1.0.0 on, AFA Olaine
// reads copies through db-ops.mjs; FK Olaine keeps its own version of this file.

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

/** The newest copy set of the site in `root` (scripts/db-ops.mjs), or null: its name, age (from its record) and the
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

/** The commit HEAD pointed to before the last pull or checkout, to go back to the whole previous version. */
export function previousCommit(root) {
  return git(root, ["rev-parse", "--short", "HEAD@{1}"]);
}

/** The lines that tell how to undo a deploy: the build, the database and the packages. */
export function recoveryLines(root, backup = readLastBackup(root)) {
  const previous = previousCommit(root);
  const database = backup?.restoreDatabase
    ? `stop the app in Setup Node.js App, run: ${backup.restoreDatabase} — then start the app (copy ${backup.ts}).`
    : `no backup recorded; run ${backupCommand(root)} before the next deploy.`;
  return [
    "If the new version misbehaves:",
    "  - Build (seconds): npm run build:rollback",
    `  - Database (only if this deploy ran db:migrate; a build rollback does not touch it): ${database}`,
    `  - Code and packages together: git checkout ${previous ?? "<commit before the deploy, see git reflog>"} && npm install && npm run build:hosting`
      + " (go back with git checkout main).",
  ];
}
