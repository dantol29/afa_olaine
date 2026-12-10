// `npm run db:migrate` and the first step of `npm run local:setup`: the standard migration of the installed
// @olaine/database package, then its "schema is clean" checks. Plain JavaScript, so bare Node on the host runs it.
//
//   node scripts/db-migrate.mjs [--new-install]
//
// 1. Prints the installed package version first, so the output of every run records what it ran with. A package
//    without the 1.0.0 migration (0.1.x) is refused without loading it.
// 2. The hosting check (scripts/check-hosting-env.mjs): on the host the site's own environment, a fresh copy set of
//    its database and a finished snapshot installation; off the host it only names the database.
// 3. The package's migration recognises the database before writing anything: it creates schema 1.0.0 only in an
//    empty or missing database and only with --new-install, leaves a current 1.0.0 database unchanged, brings a 1.0.0
//    database of an earlier shape up to date, and refuses an old 0.1.x database ("translate it first") or anything else
//    without changing it.
// 4. The package's checks (no old tables or columns, no photo addresses outside photos.url) must find nothing.
//
// The package is the one npm installed into node_modules, exactly as on the host; the schema is created only by it
// (no drizzle-kit push, no table created by the site itself).

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createClient } from "@libsql/client";

import { checkBeforeDatabaseChange } from "./check-hosting-env.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
export const PACKAGE_NAME = "@olaine/database";
export const NEW_INSTALL_FLAG = "--new-install";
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
 * Runs the steps above. Returns the package version, "created", "upgraded" or "unchanged" and the schema mark; throws
 * MigrationStopped (or the package's MigrationRefused) when something stops it.
 */
export async function runMigration({
  root = projectRoot,
  packageDir = path.join(root, "node_modules", ...PACKAGE_NAME.split("/")),
  env = process.env,
  home = homedir(),
  newInstall = false,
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

  if (env.NODE_ENV === "production" && !env.TURSO_DATABASE_URL) throw new MigrationStopped("Set TURSO_DATABASE_URL before running production migrations.");
  const url = env.TURSO_DATABASE_URL || DEVELOPMENT_DATABASE;
  const authToken = env.TURSO_AUTH_TOKEN || undefined;
  try {
    checkBeforeDatabaseChange({ root, env, home });
    // The address the migration will really use: the check also reads env files this command does not load.
    log(`Hosting check passed. Database: ${url}`);
  } catch (error) {
    throw new MigrationStopped(error.message);
  }

  const { migrateDatabase } = await importExport(installed, "migrate");
  const { findSchemaProblems } = await importExport(installed, "schema-checks");

  const result = await migrateDatabase({ url, authToken, newInstall });
  const client = createClient({ url, authToken });
  try {
    const schemaVersion = Number((await client.execute("PRAGMA user_version")).rows[0].user_version);
    const problems = await findSchemaProblems(client);
    if (problems.length > 0) throw new MigrationStopped(`Schema 1.0.0 is in place but not clean: ${problems.join("; ")}.`);
    const outcome = {
      created: `Created schema 1.0.0 (user_version ${schemaVersion})`,
      upgraded: `Upgraded the 1.0.0 database to the current schema (user_version ${schemaVersion})`,
      unchanged: `Schema 1.0.0 is in place (user_version ${schemaVersion}); nothing was changed`,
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
  try {
    await runMigration({ newInstall: process.argv.includes(NEW_INSTALL_FLAG) });
  } catch (error) {
    const stopped = error instanceof MigrationStopped || error?.name === "MigrationRefused";
    console.error(stopped ? `Refused: ${error.message}` : error);
    process.exitCode = 1;
  }
}
