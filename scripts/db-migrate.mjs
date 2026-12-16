// `npm run db:migrate` and the first step of `npm run local:setup`: the standard migration of the installed
// @olaine/database package, then its "schema is clean" checks. Plain JavaScript, so bare Node on the host runs it.
//
//   node scripts/db-migrate.mjs [--new-install]
//   node scripts/db-migrate.mjs --revert-to-1.0.0 --app-stopped [--lingering-pid <pid>]
//
// 1. Prints the installed package version first, so the output of every run records what it ran with. A package
//    without the 1.0.0 migration (0.1.x) is refused without loading it.
// 2. The hosting check (scripts/check-hosting-env.mjs): on the host the site's own environment, a fresh copy set of
//    its database and a finished snapshot installation; off the host it only names the database.
// 3. The package's migration recognises the database before writing anything: it creates the schema only in an empty or
//    missing database and only with --new-install, leaves a current database unchanged, adds the new tables to a 1.0.0
//    one, and refuses an old 0.1.x database ("translate it first") or anything else without changing it.
//    --revert-to-1.0.0 (with the site stopped, before going back to code built for database 1.0.0) drops those tables
//    and their rows again. On the host it also looks at ps, as db-ops install does (docs/hosting.md, "A stopped
//    application").
// 4. The package's checks (no old tables or columns, no photo addresses outside photos.url) must find nothing.
//
// The package is the one npm installed into node_modules, exactly as on the host; the schema is created only by it
// (no drizzle-kit push, no table created by the site itself).

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createClient } from "@libsql/client";

import { checkBeforeDatabaseChange } from "./check-hosting-env.mjs";
import { isRunningApp, listProcessEntries } from "./db-ops.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
export const PACKAGE_NAME = "@olaine/database";
export const NEW_INSTALL_FLAG = "--new-install";
export const REVERT_FLAG = "--revert-to-1.0.0";
export const APP_STOPPED_FLAG = "--app-stopped";
export const LINGERING_PID_FLAG = "--lingering-pid";

/** Why the running site still counts as not stopped, or null. A lingering idle process may be named by its number. */
export function runningAppProblem(entries, appRoot, lingeringPid) {
  const running = entries.filter((entry) => isRunningApp(entry.args, appRoot)).map((entry) => entry.pid);
  if (running.every((pid) => pid === lingeringPid)) return null;
  return `The application ${appRoot} is still running (ps: ${running.join(", ")}). Stop it in Setup Node.js App; for a process `
    + `Passenger has not closed yet see "A stopped application" in docs/hosting.md (${LINGERING_PID_FLAG}). Nothing was changed.`;
}
const DEVELOPMENT_DATABASE = "file:./local.db";

/** A stop before or instead of a change; the database was left as it was. */
export class MigrationStopped extends Error {
  name = "MigrationStopped";
}

/** The installed package: its folder, name and version, read from its package.json (its exports do not list it). */
export function readInstalledPackage(packageDir) {
  const manifestFile = path.join(packageDir, "package.json");
  if (!existsSync(manifestFile)) throw new MigrationStopped(`${PACKAGE_NAME} is not installed (${manifestFile} is missing). Run npm install first.`);
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  return { dir: packageDir, name: manifest.name, version: manifest.version, exports: manifest.exports ?? {} };
}

/** Exports only a 1.0.0 package has. A 0.1.x package's migrate.mjs runs its own migrations as soon as it is imported,
 *  so it must not even be loaded. */
const SCHEMA_1_EXPORTS = ["./migrate", "./schema-checks", "./schema-sql"];

function importExport(installed, subpath) {
  return import(pathToFileURL(path.join(installed.dir, installed.exports[`./${subpath}`])).href);
}

/**
 * Runs the steps above. Returns the package version, "created", "upgraded", "reverted" or "unchanged" and the schema mark; throws
 * MigrationStopped (or the package's MigrationRefused) when something stops it.
 */
export async function runMigration({
  root = projectRoot,
  packageDir = path.join(root, "node_modules", ...PACKAGE_NAME.split("/")),
  env = process.env,
  home = homedir(),
  newInstall = false,
  revert = false,
  appStopped = false,
  lingeringPid = null,
  processEntries = listProcessEntries,
  log = console.log,
} = {}) {
  const installed = readInstalledPackage(packageDir);
  const where = path.relative(root, installed.dir);
  log(`${PACKAGE_NAME} ${installed.version} (${installed.name}) from ${where && !where.startsWith("..") ? where : installed.dir}`);

  const missing = SCHEMA_1_EXPORTS.filter((subpath) => typeof installed.exports[subpath] !== "string");
  if (missing.length > 0) {
    throw new MigrationStopped(`${PACKAGE_NAME} ${installed.version} is not a schema 1.0.0 package (no ${missing.join(", ")}). `
      + "The site needs @olaine/database 1.0.0 or later. Nothing was changed.");
  }

  if (revert) {
    if (newInstall) throw new MigrationStopped(`${REVERT_FLAG} and ${NEW_INSTALL_FLAG} do not go together. Nothing was changed.`);
    if (!appStopped) {
      throw new MigrationStopped(`${REVERT_FLAG} removes tables the running site reads: stop the application first and add ${APP_STOPPED_FLAG}. Nothing was changed.`);
    }
    if (typeof installed.exports["./schema-sql-1.0.0"] !== "string") {
      throw new MigrationStopped(`${PACKAGE_NAME} ${installed.version} cannot revert to schema 1.0.0 (it needs 1.1.0 or later). Nothing was changed.`);
    }
  }

  if (env.NODE_ENV === "production" && !env.TURSO_DATABASE_URL) throw new MigrationStopped("Set TURSO_DATABASE_URL before running production migrations.");
  const url = env.TURSO_DATABASE_URL || DEVELOPMENT_DATABASE;
  const authToken = env.TURSO_AUTH_TOKEN || undefined;
  try {
    const found = checkBeforeDatabaseChange({ root, env, home });
    const running = revert && found.onHost ? runningAppProblem(processEntries(), realpathSync(root), lingeringPid) : null;
    if (running) throw new Error(running);
    // The address the migration will really use: the check also reads env files this command does not load.
    log(`Hosting check passed. Database: ${url}`);
  } catch (error) {
    throw new MigrationStopped(error.message);
  }

  const { migrateDatabase, revertToSchema100 } = await importExport(installed, "migrate");
  const { findSchemaProblems, EXPECTED_TABLES_1_0_0 } = await importExport(installed, "schema-checks");

  const result = revert ? await revertToSchema100({ url, authToken }) : await migrateDatabase({ url, authToken, newInstall });
  const client = createClient({ url, authToken });
  try {
    const schemaVersion = Number((await client.execute("PRAGMA user_version")).rows[0].user_version);
    const problems = await findSchemaProblems(client, revert ? EXPECTED_TABLES_1_0_0 : undefined);
    if (problems.length > 0) throw new MigrationStopped(`The schema is in place but not clean: ${problems.join("; ")}.`);
    const outcome = {
      created: `Created the schema (user_version ${schemaVersion})`,
      upgraded: `Upgraded schema 1.0.0: the new tables were added (user_version ${schemaVersion})`,
      reverted: `Reverted to schema 1.0.0: the added tables and their rows were removed (user_version ${schemaVersion})`,
      unchanged: `The schema is in place (user_version ${schemaVersion}); nothing was changed`,
    }[result];
    log(`${outcome}; the schema checks found nothing.`);
    return { packageVersion: installed.version, result, schemaVersion };
  } finally {
    client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // As the package's own command does: values from .env apply unless the environment already has them.
  await import("dotenv/config");
  const pidAt = process.argv.indexOf(LINGERING_PID_FLAG);
  try {
    await runMigration({
      lingeringPid: pidAt === -1 ? null : Number(process.argv[pidAt + 1]),
      newInstall: process.argv.includes(NEW_INSTALL_FLAG),
      revert: process.argv.includes(REVERT_FLAG),
      appStopped: process.argv.includes(APP_STOPPED_FLAG),
    });
  } catch (error) {
    const stopped = error instanceof MigrationStopped || error?.name === "MigrationRefused";
    console.error(stopped ? `Refused: ${error.message}` : error);
    process.exitCode = 1;
  }
}
