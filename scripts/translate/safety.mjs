// What must hold before the translation reads or writes a database (technical plan 4.1а, 4.1б). Every check only
// reads; a failed one stops the command before the database is opened for writing.
//
// - Production is never a target: the translation runs on the test site or on a local copy only.
// - On the test site the active environment, the database setting and the photos folder must be the test site's
//   (db-ops.mjs findTargetProblems), and the target file must lie in the test site's data folder without links on the
//   way. The file is named with --database: on the host a setting given on the command line never reaches Node (the
//   CloudLinux wrapper sets the application's values over it, checked 2026-12-09), so the setting cannot name it.
// - A copy set (db-ops.mjs, of any queue or format) must have been made from exactly this file in its current state: same path, size and
//   SHA-256 as the source the set's manifest records. A fresh copy of another file, or of this file before a later
//   write, does not count.
// - Locally (no hosting environment) the target must lie in the project's .local folder, which git ignores; the
//   untouched snapshot there is read-only, so only working copies can be translated.

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";

import { findLink, findTargetProblems, isInside, Refused, resolveRole, SET_FOLDER_NAME, sha256, verifySet } from "../db-ops.mjs";

export const ROLES = Object.freeze(["test", "local"]);
const JOURNAL_SUFFIXES = ["-journal", "-wal", "-shm"];
const LOCAL_FOLDER = ".local";

/** The role's paths and the real path of the target database; throws Refused when they do not belong together. */
export function resolveTarget({ role, database, env, home, cwd }) {
  if (role === "prod") throw new Refused(["The translation never runs on production: production receives the database prepared on the test site."]);
  if (!ROLES.includes(role)) throw new Refused([`Unknown role "${role}". Use: ${ROLES.join(", ")}.`]);
  if (!database) throw new Refused(["Name the database to translate with --database <file>."]);
  const { paths, realHome } = resolveRole(role, home, cwd);
  const problems = [];
  if (role === "test") {
    // Environment, database setting and photos folder exactly as for a copy of the test site.
    problems.push(...findTargetProblems(paths, { env, home: realHome, operation: "backup" }));
  } else {
    if (env.CL_APP_ROOT) problems.push(`Role local, but a hosting environment is active (CL_APP_ROOT=${env.CL_APP_ROOT}).`);
    if (existsSync(path.join(realHome, "nodevenv"))) {
      problems.push("Role local is for a developer's computer; this is the hosting account (~/nodevenv). Use --role test.");
    }
  }

  const requested = path.resolve(cwd, database);
  if (!existsSync(requested)) {
    problems.push(`No database file at ${requested}.`);
    throw new Refused(problems);
  }
  const target = realpathSync(requested);
  const allowedFolder = role === "local" ? path.join(paths.appRoot, LOCAL_FOLDER) : path.dirname(paths.database);
  if (!isInside(target, allowedFolder) || target === allowedFolder) {
    problems.push(`${target} is outside ${allowedFolder}, the only folder role ${role} translates in.`);
  } else {
    const link = findLink(requested === target ? target : requested, paths.linkFreeRoot);
    if (link) problems.push(`Links are not allowed on the way to the database: ${link}.`);
  }
  if (!lstatSync(target).isFile()) problems.push(`${target} is not a file.`);
  for (const suffix of JOURNAL_SUFFIXES) {
    if (existsSync(target + suffix)) problems.push(`${target}${suffix} exists: stop the application that uses this database first.`);
  }
  if (problems.length > 0) throw new Refused(problems);
  return { paths, realHome, target };
}

/**
 * The copy set made from exactly this file in its current state, newest first; throws Refused when there is none.
 * Only the test site keeps copy sets for its database; local working copies are disposable (see the header).
 */
export function findCopyOfTarget({ paths, target }) {
  if (paths.role === "local") return null;
  const size = statSync(target).size;
  const hash = sha256(target);
  const sets = existsSync(paths.copies)
    ? readdirSync(paths.copies).filter((name) => SET_FOLDER_NAME.test(name)).sort((a, b) => b.slice(b.indexOf("-")).localeCompare(a.slice(a.indexOf("-"))))
    : [];
  for (const name of sets) {
    const folder = path.join(paths.copies, name);
    if (!lstatSync(folder).isDirectory() || !existsSync(path.join(folder, "manifest.json"))) continue;
    const source = JSON.parse(readFileSync(path.join(folder, "manifest.json"), "utf8")).source?.database;
    if (source?.path !== target || source.size !== size || source.sha256 !== hash) continue;
    const damaged = verifySet(folder);
    if (damaged.length > 0) throw new Refused([`The copy ${name} of this database does not match its manifest: ${damaged.join(" ")}`]);
    return { set: name, folder, source };
  }
  throw new Refused([
    `No copy set was made from ${target} in its current state (size ${size}, SHA-256 ${hash.slice(0, 12)}…). `
      + `Make one first: node scripts/db-ops.mjs backup --role ${paths.role}.`,
  ]);
}

/** Why a file the command writes (questions, report) must not go to `file`: never into a folder the site serves. */
export function outputProblem(file, paths) {
  const real = path.resolve(file);
  const parent = existsSync(path.dirname(real)) ? realpathSync(path.dirname(real)) : path.dirname(real);
  const target = path.join(parent, path.basename(real));
  for (const served of [path.join(paths.appRoot, "public"), paths.uploads]) {
    const realServed = existsSync(served) ? realpathSync(served) : served;
    if (isInside(target, realServed)) return `${target} is inside ${realServed}, which the site serves; write it elsewhere.`;
  }
  return null;
}
